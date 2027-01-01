const { randomUUID } = require('node:crypto');
const { templateProjection } = require('./whatsappService');

const matches = (value, pattern) => typeof value === 'string' && pattern.test(value);
const uuid = value => matches(value, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i);

function validRouting(config) {
  return config?.provider === 'telnyx' && matches(config.from, /^\+[1-9]\d{6,14}$/) &&
    uuid(config.messagingProfileId) && matches(config.businessAccountId, /^\d{5,30}$/);
}

function validPublicKey(value) {
  return matches(value, /^[A-Za-z0-9+/]{43}=$/) && Buffer.from(value, 'base64').toString('base64') === value;
}

function validConfig(config) {
  return validRouting(config) && validPublicKey(config.publicKey) &&
    matches(config.apiKey, /^[!-~]{20,1024}$/) && matches(config.language, /^[a-z]{2,3}(?:_[A-Z]{2})?$/);
}

// Keep credentials, phone numbers, provider response bodies and client data out
// of exceptions. A timeout after POST is not evidence that a send failed.
function unavailable(method, status) {
  const uncertain = !status || status < 400 || status >= 500 || [408, 409].includes(status);
  return Object.assign(new Error('Telnyx request unavailable'), {
    ambiguous: method === 'POST' && uncertain, ...(status ? { httpStatus: status } : {}),
  });
}

// Only called with fixed paths and validated phone/UUID components below.
// Never follow redirects or provider-supplied pagination URLs.
async function request({ method = 'GET', path, apiKey, query = {}, body }) {
  const url = new URL('https://api.telnyx.com/v2/' + path);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  const headers = { Authorization: 'Bearer ' + apiKey };
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = randomUUID();
  }
  let status;
  try {
    const response = await fetch(url.href, {
      method, headers, redirect: 'error', signal: AbortSignal.timeout(10000),
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      status = response.status;
      await response.body?.cancel();
      throw unavailable(method, status);
    }
    let bytes = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > 1024 * 1024) throw unavailable(method);
      chunks.push(Buffer.from(chunk));
    }
    const result = JSON.parse(Buffer.concat(chunks, bytes).toString('utf8'));
    // A mixed success/error envelope is not proof of approval or submission.
    if (result?.errors != null && (!Array.isArray(result.errors) || result.errors.length)) {
      throw unavailable(method);
    }
    return result;
  } catch {
    throw unavailable(method, status);
  }
}

function callbackUrl() {
  try {
    const url = new URL(process.env.API_PUBLIC_URL);
    if (url.protocol === 'https:' && !url.username && !url.password) {
      return url.origin + '/api/studio-whatsapp/telnyx';
    }
  } catch { /* Missing or invalid server configuration. */ }
  return null;
}

// The WhatsApp profile is the source of the assignment for bring-your-own
// numbers. They do not necessarily exist in Telnyx's SMS number inventory.
async function checkSender(config, transport = request) {
  const callback = callbackUrl();
  if (!validConfig(config) || !callback) throw new Error('Telnyx setup incomplete');
  const { from, apiKey, businessAccountId, messagingProfileId } = config;
  const number = 'whatsapp/phone_numbers/' + encodeURIComponent(from);
  const get = async path => (await transport({ method: 'GET', path, apiKey }))?.data;
  const phone = await get(number);
  if (phone?.phone_number !== from || phone.waba_id !== businessAccountId || phone.enabled !== true ||
      phone.is_on_biz_app !== true || phone.coexistence_state !== 'active' ||
      (phone.status != null && !matches(phone.status, /^(?:connected|active|verified)$/i))) {
    throw new Error('Cannot verify Telnyx WhatsApp coexistence');
  }
  const [assignment, profile] = await Promise.all([get(number + '/profile'), get('messaging_profiles/' + messagingProfileId)]);
  if (assignment?.profile_id !== messagingProfileId ||
      (assignment.phone_number_id != null && assignment.phone_number_id !== phone.phone_number_id) ||
      profile?.id !== messagingProfileId || profile.enabled !== true || profile.webhook_api_version !== '2' ||
      profile.webhook_url !== callback) {
    throw new Error('Cannot verify Telnyx messaging profile and webhook');
  }
  return true;
}

function templateMatches(item, config, count) {
  if (item?.name !== config.template || item.language !== config.language || item.category !== 'UTILITY') return false;
  const projected = templateProjection(item);
  if (!projected || projected.body.length > 1024 || projected.parameterCount !== count) return false;
  const indexes = [...projected.body.matchAll(/{{\s*(\d+)\s*}}/g)];
  return indexes.length === count && indexes.every((match, index) => match[1] === String(index + 1));
}

async function approvedTemplate(config, count, transport = request) {
  if (!validConfig(config) || !matches(config.template, /^[a-z0-9_]{1,512}$/) ||
      !Number.isInteger(count) || count < 1 || count > 20) return false;
  const { apiKey, businessAccountId, template } = config;
  for (let page = 1; page <= 5; page++) {
    const result = await transport({ method: 'GET', apiKey, path: 'whatsapp/message_templates', query: {
      'filter[waba_id]': businessAccountId, 'filter[search]': template, 'filter[status]': 'APPROVED',
      'filter[category]': 'UTILITY', 'page[size]': 50, 'page[number]': page,
    } });
    if (!Array.isArray(result?.data)) return false;
    const item = result.data.find(row => templateMatches(row, config, count));
    if (item) {
      // The account relation can identify a Telnyx UUID. Resolve it to the
      // numeric Meta WABA rather than trusting template name or search alone.
      const id = item.whatsapp_business_account?.id;
      if (id === businessAccountId) return true;
      if (!uuid(id)) return false;
      const account = await transport({ method: 'GET', apiKey, path: 'whatsapp/business_accounts/' + id });
      return account?.data?.id === id && account.data.waba_id === businessAccountId;
    }
    if (result.meta?.page_number !== page || !(result.meta.total_pages > page)) break;
  }
  return false;
}

// The caller checks sender and template, then rechecks live consent and
// document state immediately before this single, non-retried submission.
async function send(config, toDigits, parameters, transport = request) {
  if (!validConfig(config) || !matches(config.template, /^[a-z0-9_]{1,512}$/) ||
      !matches(toDigits, /^[1-9]\d{6,14}$/) || !Array.isArray(parameters) ||
      !parameters.length || parameters.length > 20 ||
      !parameters.every(text => typeof text === 'string' && text.trim() && text.length <= 200 && !/[\x00-\x1f]/.test(text))) {
    throw Object.assign(new Error('Telnyx template or destination unavailable'), { beforeSubmission: true });
  }
  const { apiKey, from, messagingProfileId, language, template: name } = config;
  const to = '+' + toDigits;
  const body = {
    type: 'WHATSAPP', from, to, messaging_profile_id: messagingProfileId,
    whatsapp_message: { type: 'template', template: { name, language: { code: language },
      components: [{ type: 'body', parameters: parameters.map(text => ({ type: 'text', text })) }] } },
  };
  let data;
  try {
    ({ data } = await transport({ method: 'POST', apiKey, path: 'messages/whatsapp', body }));
  } catch (err) {
    throw unavailable('POST', Number.isInteger(err?.httpStatus) ? err.httpStatus : undefined);
  }
  if (!uuid(data?.id) || (data.record_type != null && data.record_type !== 'message') ||
      (data.type != null && data.type !== 'WHATSAPP') ||
      (data.direction != null && data.direction !== 'outbound') ||
      (data.messaging_profile_id != null && data.messaging_profile_id !== messagingProfileId) ||
      (data.from != null && data.from?.phone_number !== from) ||
      (data.to != null && (!Array.isArray(data.to) || data.to.length !== 1 || data.to[0]?.phone_number !== to))) {
    throw unavailable('POST');
  }
  return data.id;
}

module.exports = { validRouting, validPublicKey, validConfig, checkSender, approvedTemplate, send };
