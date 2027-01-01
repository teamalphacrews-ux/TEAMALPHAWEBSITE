const telnyx = require('./telnyxWhatsApp');
const { byTemplate } = require('../utils/whatsappRules');
const { currentWorkspace } = require('../saas/tenantContext');
const { createGraphRequest, templateProjection } = require('./whatsappService');

// The operator supplies a secret map keyed by the real workspace id. No user
// input or account-recovery credentials are accepted as a provider fallback.
function channelConfig(env = process.env, workspace = currentWorkspace()) {
  if (!workspace || !env.SAAS_STUDIO_CHANNELS || (env.STUDIO_LOCAL_PREVIEW === 'true' && env.NODE_ENV !== 'production')) return {};
  try {
    const records = JSON.parse(env.SAAS_STUDIO_CHANNELS);
    return Object.hasOwn(records, workspace._id) && records[workspace._id] || {};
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
  if (!byTemplate.has(kind)) return null;
  const template = config?.[kind];
  if (config?.provider === 'telnyx') {
    return typeof template === 'string' && /^[a-z0-9_]{1,512}$/.test(template) && telnyx.validConfig(config)
      ? { ...config, template } : null;
  }
  return senderConfig(config, template);
}

// Approval codes use a separate Meta authentication template. Never route one
// through a utility provider, even if legacy Meta fields remain in the map.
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
      query: { fields: 'id', limit: 100, ...(after ? { after } : {}) } });
    if (Array.isArray(result.data) && result.data.some(item => item?.id === phoneNumberId)) return;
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

async function send(config, to, parameters, graph) {
  const { token, version, language, phoneNumberId, template: name } = config;
  const result = await graph({ method: 'POST', token, version, path: phoneNumberId + '/messages',
    body: { messaging_product: 'whatsapp', to, type: 'template',
      template: { name, language: { code: language }, components: [{ type: 'body',
        parameters: parameters.map(text => ({ type: 'text', text })) }] } } });
  return result?.messages?.[0]?.id;
}

const meta = { checkSender, approvedTemplate, send };
function transport(config, request) {
  if (config.provider === 'telnyx') return { provider: telnyx, request };
  if (config.provider === undefined || config.provider === 'meta') {
    return { provider: meta, request: request || createGraphRequest() };
  }
  throw new Error('Unsupported WhatsApp provider');
}

// Owner-initiated verification. Fetch provider metadata only. Never accept a
// recipient, credential or template name from the request, or send a message.
async function inspectTemplates(client) {
  const config = channelConfig().whatsapp;
  const items = [...byTemplate].map(([kind, rule]) => [rule, whatsAppConfig(kind, config)]);
  if (!items.some(([, value]) => value)) throw new Error('No sender configured');
  const { provider, request } = transport(config, client);
  await provider.checkSender(config, request);
  const templates = {};
  for (let i = 0; i < items.length; i += 3) {
    await Promise.all(items.slice(i, i + 3).map(async ([rule, value]) => {
      if (!value) { templates[rule.key] = 'missing'; return; }
      try { templates[rule.key] = await provider.approvedTemplate(value, rule.count, request) ? 'approved' : 'ineligible'; }
      catch { templates[rule.key] = 'unavailable'; }
    }));
  }
  return templates;
}

// Only operator-mapped, approved utility templates. No arbitrary body or URL.
async function submitTemplate(kind, to, parameters, client, config = whatsAppConfig(kind), hooks = {}) {
  if (!config || !whatsAppConfig(kind, config) || config.template !== config[kind] ||
      !Array.isArray(parameters) || parameters.length !== byTemplate.get(kind).count ||
      typeof to !== 'string' || !/^[1-9]\d{6,14}$/.test(to) ||
      !parameters.every(value => typeof value === 'string' && value.trim() && value.length <= 200 && !/[\x00-\x1f]/.test(value))) {
    throw new Error('Template or destination unavailable');
  }
  const { provider, request } = transport(config, client);
  try {
    await provider.checkSender(config, request);
    if (!await provider.approvedTemplate(config, parameters.length, request)) throw new Error('Approved WhatsApp utility template unavailable');
    // Checking a template can take seconds. Recheck consent and the live document
    // after that network call, immediately before handing it to the provider.
    if (hooks.authorize && !await hooks.authorize()) return { skipped: true };
  } catch (error) {
    throw Object.assign(error, { beforeSubmission: true });
  }
  const messageId = await provider.send(config, to, parameters, request);
  if (typeof messageId !== 'string' || !messageId || messageId.length > 300) throw Object.assign(new Error('Submission could not be confirmed'), { ambiguous: true });
  if (hooks.accepted) await hooks.accepted(messageId);
  return { submitted: true };
}

module.exports = { channelConfig, singleAddress, studioSmtp, whatsAppConfig, submitTemplate, inspectTemplates,
  senderConfig, checkSender };
