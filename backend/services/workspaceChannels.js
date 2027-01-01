const { byTemplate } = require('../utils/whatsappRules');
const { currentWorkspace } = require('../saas/tenantContext');
const { createGraphRequest, templateProjection } = require('./whatsappService');

// The operator supplies a secret map keyed by the real workspace id. No user
// input or account-recovery credentials are accepted as a provider fallback.
function channelConfig(env = process.env, workspace = currentWorkspace()) {
  if (!workspace || (env.STUDIO_LOCAL_PREVIEW === 'true' && env.NODE_ENV !== 'production')) return {};
  try {
    const records = JSON.parse(env.SAAS_STUDIO_CHANNELS || '{}');
    const channels = Object.hasOwn(records, workspace._id) && records[workspace._id] || {};
    const linked = require('./studioMetaConnection').current(workspace);
    return linked ? { ...channels, whatsapp: linked } : channels;
  } catch { return {}; }
}

const singleAddress = value => typeof value === 'string' && value.length <= 254 &&
  /^[a-z0-9._%+'-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(value);

function studioSmtp(config = channelConfig().smtp) {
  if (!config || !singleAddress(config.from) || typeof config.host !== 'string' ||
      !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(config.host) ||
      ![config.user, config.pass].every(v => typeof v === 'string' && v.trim())) return null;
  const port = Number(config.port ?? 587);
  if (![465, 587].includes(port)) return null;
  return {
    address: config.from,
    transport: {
      host: config.host, port, secure: port === 465, requireTLS: true,
      tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
      auth: { user: config.user, pass: config.pass },
      connectionTimeout: 15000, socketTimeout: 30000, greetingTimeout: 15000,
      disableFileAccess: true, disableUrlAccess: true,
    },
  };
}

function whatsAppConfig(kind, config = channelConfig().whatsapp) {
  return byTemplate.has(kind) ? senderConfig(config, config?.[kind]) : null;
}

function senderConfig(config, template) {
  if (config?.provider !== undefined && config.provider !== 'meta') return null;
  if (![template, config?.version, config?.language, config?.phoneNumberId, config?.businessAccountId].every(v => typeof v === 'string') ||
      !/^\d{5,30}$/.test(config?.phoneNumberId) || !/^\d{5,30}$/.test(config?.businessAccountId) ||
      typeof config?.token !== 'string' || !/^\S{20,10000}$/.test(config.token) ||
      !/^v\d{1,3}\.\d{1,2}$/.test(config.version) || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(config.language || '') ||
      !/^[a-z0-9_]{1,512}$/.test(template || '')) return null;
  return { ...config, template };
}

async function checkSender(config, graph) {
  const { businessAccountId, phoneNumberId, version, token } = config;
  let after;
  for (let page = 0; page < 5; page++) {
    const result = await graph({ token, version, path: businessAccountId + '/phone_numbers',
      query: { fields: 'id,status', limit: 100, ...(after ? { after } : {}) } });
    const phone = Array.isArray(result.data) && result.data.find(item => item?.id === phoneNumberId);
    if (phone) {
      if (phone.status !== 'CONNECTED') throw Object.assign(new Error('Sender is offline'), { senderUnavailable: true });
      const appId = process.env.SAAS_WHATSAPP_APP_ID;
      if (appId || process.env.NODE_ENV === 'production') {
        if (!/^\d{5,30}$/.test(appId || '') ||
            !await require('./studioMetaConnection').subscribed({ businessAccountId, appId, version, token }, graph))
          throw Object.assign(new Error('Subscription missing'), { subscriptionMissing: true });
      }
      return;
    }
    after = result.paging?.cursors?.after;
    if (typeof after !== 'string' || !after || after.length > 2048 || !result.paging?.next) break;
  }
  throw new Error('Cannot verify sender for this business');
}

async function approvedTemplate(config, count, graph) {
  const { token, version, language, businessAccountId, template: name } = config;
  const list = await graph({ token, version, path: businessAccountId + '/message_templates',
    query: { name, fields: 'name,language,status,category,components,parameter_format', limit: 100 } });
  return !!list.data?.map(templateProjection).some(item => item && item.name === name &&
    item.category === 'UTILITY' && item.language === language && item.parameterCount === count);
}

// Owner-initiated verification. Fetch provider metadata only. Never accept a
// recipient, credential or template name from the request, or send a message.
async function inspectTemplates(graph = createGraphRequest()) {
  const config = channelConfig().whatsapp;
  const items = [...byTemplate].map(([kind, rule]) => [rule, whatsAppConfig(kind, config)]);
  if (!items.some(([, value]) => value)) throw new Error('No sender configured');
  await checkSender(config, graph);
  const templates = {};
  for (let i = 0; i < items.length; i += 3) {
    await Promise.all(items.slice(i, i + 3).map(async ([rule, value]) => {
      if (!value) { templates[rule.key] = 'missing'; return; }
      try { templates[rule.key] = await approvedTemplate(value, rule.count, graph) ? 'approved' : 'ineligible'; }
      catch { templates[rule.key] = 'unavailable'; }
    }));
  }
  return templates;
}

// Only operator-mapped, approved utility templates. No arbitrary body or URL.
async function submitTemplate(kind, to, parameters, graph = createGraphRequest(), config = whatsAppConfig(kind), hooks = {}) {
  if (!config || !byTemplate.has(kind) || !Array.isArray(parameters) || parameters.length !== byTemplate.get(kind).count ||
      typeof to !== 'string' || !/^[1-9]\d{6,14}$/.test(to) ||
      !parameters.every(value => typeof value === 'string' && value.trim() && value.length <= 200 && !/[\x00-\x1f]/.test(value))) {
    throw new Error('Template or destination unavailable');
  }
  const { token, version, language, phoneNumberId, template: name } = config;
  try {
    await checkSender(config, graph);
    if (!await approvedTemplate(config, parameters.length, graph)) throw new Error('Approved WhatsApp utility template unavailable');
    // Checking a template can take seconds. Recheck consent and the live document
    // after that network call, immediately before handing it to the provider.
    if (hooks.authorize && !await hooks.authorize()) return { skipped: true };
  } catch (error) {
    throw Object.assign(error, { beforeSubmission: true });
  }
  const result = await graph({ method: 'POST', token, version, path: phoneNumberId + '/messages',
    body: { messaging_product: 'whatsapp', to, type: 'template',
      template: { name, language: { code: language }, components: [{ type: 'body',
        parameters: parameters.map(text => ({ type: 'text', text })) }] } } });
  const messageId = result?.messages?.[0]?.id;
  if (typeof messageId !== 'string' || !messageId || messageId.length > 300) throw Object.assign(new Error('Submission could not be confirmed'), { ambiguous: true });
  if (hooks.accepted) await hooks.accepted(messageId);
  return { submitted: true };
}

module.exports = { channelConfig, singleAddress, studioSmtp, whatsAppConfig, submitTemplate, inspectTemplates,
  senderConfig, checkSender };
