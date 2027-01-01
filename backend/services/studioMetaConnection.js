const { AsyncLocalStorage } = require('node:async_hooks');
const { randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');
const { currentWorkspace } = require('../saas/tenantContext');
const { createGraphRequest } = require('./whatsappService');
const binding = () => require('../saas/models').CalendarBinding;
const webhook = () => require('../routes/studioWhatsAppWebhook');
const scope = new AsyncLocalStorage();
const id = value => typeof value === 'string' && /^\d{5,30}$/.test(value);
const reject = (intakeStatus, message) => { throw Object.assign(new Error(message), { intakeStatus }); };
const templates = {
  ownerAlert: 'studio_new_enquiry', welcome: 'studio_booking_welcome', crewAssignment: 'studio_crew_assigned',
  editorAssignment: 'studio_edit_assigned', eventReminder: 'studio_event_brief',
  acknowledgment: 'studio_enquiry_received', quote: 'studio_quote', quoteReminder: 'studio_quote_review',
  invoice: 'studio_invoice', invoiceReminder: 'studio_invoice_review', payment: 'studio_payment_due',
  receipt: 'studio_payment_recorded', delivery: 'studio_delivery', deliveryReminder: 'studio_album_review',
};

async function subscribed({ businessAccountId, token, version, appId }, graph = createGraphRequest()) {
  let after;
  for (let page = 0; page < 5; page++) {
    const result = await graph({ token, version, path: businessAccountId + '/subscribed_apps',
      query: { limit: 100, ...(after ? { after } : {}) } });
    if (!Array.isArray(result.data)) throw new Error('Cannot verify subscription');
    if (result.data.some(item => item?.whatsapp_business_api_data?.id === appId)) return true;
    after = result.paging?.cursors?.after;
    if (!result.paging?.next) return false;
    if (typeof after !== 'string' || !after || after.length > 2048) break;
  }
  throw new Error('Cannot verify subscription');
}

function settings() {
  const { SAAS_WHATSAPP_APP_ID: appId, SAAS_WHATSAPP_CONFIG_ID: configId,
    SAAS_WHATSAPP_GRAPH_VERSION: version, SAAS_WHATSAPP_VAULT_KEY: key } = process.env;
  if (!webhook().configured() || !id(appId) || !/^v\d{1,3}\.\d{1,2}$/.test(version || '') ||
      !/^[A-Za-z0-9+/]{43}=$/.test(key || '') || Buffer.from(key, 'base64').toString('base64') !== key) return null;
  return { appId, version, configId: id(configId) ? configId : '', key: Buffer.from(key, 'base64') };
}

function operatorMap() {
  try {
    const records = JSON.parse(process.env.SAAS_STUDIO_CHANNELS || '{}');
    return records && typeof records === 'object' && !Array.isArray(records) ? records : null;
  } catch { return null; }
}

// A token belongs to this precise combination of owner, app, studio and sender.
function context(row) {
  return Buffer.from(JSON.stringify([String(row.workspaceId), String(row.ownerId), row.appId, row.businessAccountId, row._id]));
}
function seal(row, token, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(context(row));
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
}
function open(row, key) {
  const b = Buffer.from(row.encrypted, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  decipher.setAAD(context(row));
  decipher.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([decipher.update(b.subarray(28)), decipher.final()]).toString('utf8');
}

function current(workspace = currentWorkspace()) {
  const entry = scope.getStore();
  if (!entry || entry.workspace !== workspace) return null;
  return entry.sender;
}

// Scope the decrypted token to one settings request or one job, never the
// Workspace object returned to clients, and never a shared process cache.
async function withSender(action) {
  const workspace = currentWorkspace();
  if (!workspace || workspace.planId === 'free' || scope.getStore()?.workspace === workspace) return action();
  const options = settings();
  if (!options) return action();
  const records = operatorMap();
  if (!records) return action();
  const managed = records[workspace._id]?.whatsapp;
  const candidates = [{ workspaceId: workspace._id }];
  if (id(managed?.phoneNumberId)) candidates.push({ _id: managed.phoneNumberId });
  const row = await binding().findOne({ kind: 'whatsapp', $or: candidates }).select('+encrypted').maxTimeMS(3500).lean();
  if (!row) return action();
  const duplicate = managed || Object.values(records).some(r => r?.whatsapp?.phoneNumberId === row._id);
  let sender = null;
  if (!duplicate && row.stage === 'ready' && row.appId === options.appId &&
      String(row.ownerId) === String(workspace.ownerAccountId) && String(row.workspaceId) === workspace._id) {
    try {
      sender = { ...templates, token: open(row, options.key), version: options.version, language: 'en_US',
        phoneNumberId: row._id, businessAccountId: row.businessAccountId };
    } catch { /* Unreadable credentials never enable a sender. */ }
  }
  return scope.run({ workspace, sender, last4: row.last4, reserved: true }, action);
}

function blocked() {
  const entry = scope.getStore();
  return entry?.workspace === currentWorkspace() && !!entry?.reserved && !entry.sender;
}

function ownerStatus() {
  const options = settings();
  const workspace = currentWorkspace();
  const records = operatorMap();
  if (!records) return { available: false, linked: false, managed: false, needsReview: true, last4: '' };
  const managed = !!records[workspace._id]?.whatsapp;
  const linked = !!current() || (!blocked() && managed && webhook().mapped(workspace._id));
  const available = !!options?.configId && !blocked() && !linked && !managed && workspace.planId !== 'free';
  return { available, linked, managed, needsReview: blocked(), last4: current() ? scope.getStore().last4 : '',
    ...(available ? { appId: options.appId, configId: options.configId, version: options.version } : {}) };
}

// Only called on a signature-verified payload. Fetch matching routing metadata
// without selecting the encrypted token. Ambiguous IDs never select a studio.
async function includeSenders(payload, directory) {
  if (!process.env.SAAS_WHATSAPP_APP_ID || !Array.isArray(payload?.entry)) return;
  const ids = new Set();
  for (const entry of payload.entry) {
    if (!Array.isArray(entry?.changes)) continue;
    for (const change of entry.changes) {
      const number = change?.value?.metadata?.phone_number_id;
      if (change?.field === 'messages' && id(number)) ids.add(number);
    }
  }
  if (!ids.size) return;
  const rows = await binding().find({ kind: 'whatsapp', _id: { $in: [...ids] } }).select('workspaceId businessAccountId appId').maxTimeMS(3000).lean();
  for (const row of rows) {
    directory.set(row._id, directory.has(row._id) || row.appId !== process.env.SAAS_WHATSAPP_APP_ID ? null :
      { studio: String(row.workspaceId), businessAccountId: row.businessAccountId });
  }
}

// Only the documented authorization code exchange and onboarding actions.
// Never propagate errors containing provider responses, URLs or credentials.
async function onboarding({ version, appId }, path, token, body) {
  const url = new URL('https://graph.facebook.com/' + version + '/' + path);
  const exchange = path === 'oauth/access_token';
  if (exchange) {
    url.searchParams.set('client_id', appId);
    url.searchParams.set('client_secret', process.env.SAAS_WHATSAPP_APP_SECRET);
    url.searchParams.set('code', body.code);
  }
  try {
    const response = await fetch(url.href, {
      redirect: 'error', signal: AbortSignal.timeout(12000),
      ...(exchange ? { method: 'GET' } : { method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (!data || data.error) throw new Error();
    return data;
  } catch { throw new Error('Meta onboarding unavailable'); }
}

async function choosePhone({ token, version, businessAccountId, phoneNumberId }, graph) {
  const response = await graph({ token, version, path: businessAccountId + '/phone_numbers',
    query: { fields: 'id,status', limit: 100 } });
  const list = response?.data;
  if (!Array.isArray(list)) throw new Error('Number lookup unavailable');
  if (!phoneNumberId && (list.length !== 1 || response.paging?.next))
    reject(409, 'Select one specific business number in Meta and try again.');
  const match = phoneNumberId ? list.find(p => p.id === phoneNumberId) : list[0];
  if (!id(match?.id) || match.status !== 'CONNECTED')
    reject(409, 'Check that this number is connected to the selected business in WhatsApp Manager.');
  const phone = await graph({ token, version, path: match.id,
    query: { fields: 'id,is_on_biz_app,platform_type,display_phone_number' } });
  if (phone?.id !== match.id || phone.platform_type !== 'CLOUD_API' || phone.is_on_biz_app !== true)
    reject(409, 'Choose the existing WhatsApp Business app connection in Meta. Keep the phone registered.');
  return { phoneNumberId: match.id, last4: String(phone.display_phone_number || '').replace(/\D/g, '').slice(-4) };
}

async function connect(input) {
  const workspace = currentWorkspace();
  const opts = settings();
  if (!opts || !ownerStatus().available) reject(409, 'Check the existing connection and Meta app setup before continuing.');
  if (input?.allowSync !== true || !id(input.businessAccountId) ||
      (input.phoneNumberId !== undefined && !id(input.phoneNumberId)) ||
      typeof input.code !== 'string' || !/^[!-~]{8,4096}$/.test(input.code) ||
      Object.keys(input).some(k => !['businessAccountId', 'phoneNumberId', 'code', 'allowSync'].includes(k)))
    reject(400, 'Approve synchronization and complete the Meta sign-in in this window.');
  const { appId, version } = opts;
  const { businessAccountId } = input;
  const { access_token: token } = await onboarding(opts, 'oauth/access_token', null, input);
  if (typeof token !== 'string' || !/^\S{20,10000}$/.test(token)) throw new Error('Invalid business token');
  const { phoneNumberId, last4 } = await choosePhone({ token, version, businessAccountId,
    phoneNumberId: input.phoneNumberId }, createGraphRequest());
  const directory = operatorMap();
  if (!directory) reject(503, 'Check the server messaging settings before continuing.');
  if (Object.values(directory).some(c => c?.whatsapp?.phoneNumberId === phoneNumberId))
    reject(409, 'This number is already assigned. Check with your administrator.');
  const registry = binding();
  await registry.init();
  const indexes = await registry.collection.indexes();
  if (!indexes.some(i => i.unique && i.key.workspaceId === 1 && Object.keys(i.key).length === 1 &&
      i.partialFilterExpression?.kind === 'whatsapp' && Object.keys(i.partialFilterExpression).length === 1))
    throw new Error('Sender registry is not ready');
  const record = { kind: 'whatsapp', _id: phoneNumberId, appId, last4, businessAccountId, workspaceId: workspace._id,
    ownerId: workspace.ownerAccountId, stage: 'subscribing' };
  // Reserve both unique keys before any subscription change. An interrupted
  // one-time sync stays paused for review instead of being submitted again.
  try { await registry.create({ ...record, encrypted: seal(record, token, opts.key) }); }
  catch (error) {
    if (error.code === 11000) reject(409, 'This studio or number already has a connection. Refresh to check it.');
    throw error;
  }
  async function advance(stage, next) {
    const updated = await registry.updateOne({ kind: 'whatsapp', _id: phoneNumberId, workspaceId: workspace._id, stage },
      { $set: { stage: next } });
    if (updated.modifiedCount !== 1) throw new Error('Sender changed');
  }
  try {
    const account = { businessAccountId, token, version, appId };
    if (!await subscribed(account)) {
      const result = await onboarding(opts, businessAccountId + '/subscribed_apps', token, {});
      if (result.success !== true || !await subscribed(account)) throw new Error('Subscription pending');
    }
    await advance('subscribing', 'contacts');
    for (const [type, stage, next] of [['smb_app_state_sync', 'contacts', 'history'], ['history', 'history', 'ready']]) {
      const result = await onboarding(opts, phoneNumberId + '/smb_app_data', token,
        { messaging_product: 'whatsapp', sync_type: type });
      if (typeof result.request_id !== 'string' || !result.request_id || result.messaging_product !== 'whatsapp') throw new Error('Sync request unconfirmed');
      await advance(stage, next);
    }
  } catch {
    reject(503, 'Meta setup is incomplete. Ask your administrator to review the subscription and sync status before retrying.');
  }
  return { linked: true, last4 };
}

module.exports = { withSender, ownerStatus, current, blocked, includeSenders, subscribed, connect };
