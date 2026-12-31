'use strict';

const { pairFor, query: sampleQuery } = require('./metaTestPair');
const { GRAPH_VERSION, DASHBOARD_GRAPH_VERSION } = require('./metaConnect');
const { validMediaURL, validTemplateQuery } = require('./metaAssets');
const { currentWorkspace } = require('../saas/tenantContext');
const { sandbox } = require('../saas/metaRegistry');
const { subscriberMode } = require('../saas/metaRelease');
const { validBusinessUser } = require('./metaInboxEvents');

const matches = (value, pattern) => typeof value === 'string' && pattern.test(value);
function deny() {
  throw Object.assign(new Error('Check the dedicated WhatsApp test configuration.'), {
    code: 'META_CONFIGURATION', status: 503, ambiguous: false,
  });
}

const studioPattern = /^[a-f0-9]{24}$/;
const assetPattern = /^\d{5,30}$/;
const recipientPattern = /^[1-9]\d{6,14}$/;
const hasSinglePins = env => ['STUDIO_ID', 'PORTFOLIO_ID', 'WABA_ID', 'PHONE_NUMBER_ID', 'RECIPIENT']
  .some(field => env['STUDIO_META_TEST_' + field] !== undefined);

// The map is server-owned. Parse it once per grant and fail closed on partial
// configuration, duplicate JSON keys, duplicate account/phone IDs or drift.
function studioPins(env, selectedStudio) {
  const raw = env.STUDIO_META_TEST_STUDIOS, allowed = env.STUDIO_META_WORKSPACES;
  if (typeof raw !== 'string' || raw.length > 65536 || typeof allowed !== 'string' ||
      !matches(selectedStudio, studioPattern) || hasSinglePins(env) || env.STUDIO_META_TEST_RUN === 'true' ||
      env.STUDIO_META_DASHBOARD_PROOF !== undefined || !sandbox(env)) deny();
  let map;
  try { map = JSON.parse(raw); } catch { deny(); }
  const studios = allowed.split(',');
  if (!map || Object.getPrototypeOf(map) !== Object.prototype ||
      JSON.stringify(map) !== raw.replace(/[ \n\r\t]/g, '') ||
      Object.keys(map).length !== studios.length || new Set(studios).size !== studios.length ||
      !studios.includes(selectedStudio)) deny();
  const seen = new Set();
  for (const studio of studios) {
    if (!matches(studio, studioPattern) || !Object.hasOwn(map, studio)) deny();
    const pins = map[studio];
    if (!pins || Object.getPrototypeOf(pins) !== Object.prototype || Object.keys(pins).length !== 4 ||
        !['portfolioId', 'businessAccountId', 'phoneNumberId'].every(k =>
          Object.hasOwn(pins, k) && matches(pins[k], assetPattern)) ||
        !Object.hasOwn(pins, 'recipient') || !matches(pins.recipient, recipientPattern)) deny();
    for (const value of [pins.businessAccountId, pins.phoneNumberId]) {
      if (seen.has(value)) deny();
      seen.add(value);
    }
  }
  return map[selectedStudio];
}

// A pilot operator must verify these particular assets and recipient in Meta
// first. No client-selected ID or incoming contact can expand the allowlist.
function createMetaTestGuard(env, selectedStudio) {
  const raw = env.STUDIO_META_TEST_STUDIOS, workspaces = env.STUDIO_META_WORKSPACES;
  const multi = raw !== undefined;
  const studioId = multi ? selectedStudio : env.STUDIO_META_TEST_STUDIO_ID;
  const { portfolioId, businessAccountId, phoneNumberId, recipient } = multi ? studioPins(env, studioId) : {
    portfolioId: env.STUDIO_META_TEST_PORTFOLIO_ID, businessAccountId: env.STUDIO_META_TEST_WABA_ID,
    phoneNumberId: env.STUDIO_META_TEST_PHONE_NUMBER_ID, recipient: env.STUDIO_META_TEST_RECIPIENT,
  };
  const proof = env.STUDIO_META_DASHBOARD_PROOF;
  const dashboard = proof === 'confirmed';
  if (!matches(studioId, studioPattern) || (selectedStudio !== undefined && selectedStudio !== studioId) ||
      ![portfolioId, businessAccountId, phoneNumberId].every(value => matches(value, assetPattern)) ||
      !matches(recipient, recipientPattern)) deny();

  function configured() {
    if (env.STUDIO_META_DASHBOARD_PROOF !== proof || (proof !== undefined && (!dashboard ||
        env.STUDIO_META_TEST_RUN !== 'true' || env.STUDIO_META_SIGNUP_ENABLED !== 'false' ||
        env.STUDIO_META_COEXISTENCE_ENABLED !== 'false' || env.STUDIO_META_HISTORY_ENABLED !== 'false'))) deny();
    if (env.STUDIO_META_TEST_STUDIOS !== raw || env.STUDIO_META_WORKSPACES !== workspaces) deny();
    if (multi) {
      if (hasSinglePins(env) || env.STUDIO_META_TEST_RUN === 'true' || !sandbox(env) ||
          currentWorkspace()?._id !== studioId) deny();
      return;
    }
    if (env.STUDIO_META_WORKSPACES !== studioId || env.STUDIO_META_TEST_STUDIO_ID !== studioId ||
        env.STUDIO_META_TEST_PORTFOLIO_ID !== portfolioId || env.STUDIO_META_TEST_WABA_ID !== businessAccountId ||
        env.STUDIO_META_TEST_PHONE_NUMBER_ID !== phoneNumberId || env.STUDIO_META_TEST_RECIPIENT !== recipient) deny();
  }
  configured();

  function assets(row) {
    configured();
    if (row?.studioId !== studioId || row.businessAccountId !== businessAccountId ||
        row.portfolioId !== portfolioId || row.phoneNumberId !== phoneNumberId) deny();
  }

  function signup(row) {
    // Coexistence callbacks may omit both IDs. Preserve the adapter's
    // single-number check and restrict the subsequent GET to the pinned ID.
    if (env.STUDIO_META_SIGNUP_ENABLED !== 'true') deny();
    const selected = { ...row };
    if (selected.mode === 'coexistence') {
      if (env.STUDIO_META_COEXISTENCE_ENABLED !== 'true') deny();
      if (selected.portfolioId === undefined) selected.portfolioId = portfolioId;
      if (selected.phoneNumberId === undefined) selected.phoneNumberId = phoneNumberId;
    }
    assets(selected);
    // Preserve a missing phone ID for the single-sender check, but pin
    // the portfolio at the first account read even if the popup omitted it.
    return portfolioId;
  }

  // Shared developer senders can receive other testers' events. Bind
  // each item independently. Contact profiles and sync payloads are out of
  // scope even when they appear beside an authorized inbound message.
  function intake(binding, change) {
    assets(binding);
    const value = change.value;
    if (value.metadata?.phone_number_id !== phoneNumberId) return null;
    const only = (items, field) => Array.isArray(items) ? items.filter(item => item?.[field] === recipient) : [];
    const base = { messaging_product: 'whatsapp', metadata: { phone_number_id: phoneNumberId } };
    // Some messages carry the business-scoped ID only in contacts. Preserve
    // a single unambiguous identity for matching later receipts, never names
    // or addresses. A contact alone cannot admit a message or a receipt.
    const contacts = Array.isArray(value.contacts) ? value.contacts : [];
    const identities = new Set(only(contacts, 'wa_id').map(c => c.user_id).filter(validBusinessUser));
    if (identities.size === 1) {
      const [user_id] = identities;
      if (!contacts.some(c => c?.user_id === user_id && c.wa_id !== recipient)) {
        base.contacts = [{ wa_id: recipient, user_id }];
      }
    }
    if (change.field === 'messages') {
      const messages = only(value.messages, 'from'), statuses = only(value.statuses, 'recipient_id');
      if (messages.length || statuses.length) return { field: change.field, value: { ...base, messages, statuses } };
    } else if (change.field === 'smb_message_echoes' && binding.mode === 'coexistence') {
      const message_echoes = only(value.message_echoes, 'to');
      if (message_echoes.length) return { field: change.field, value: { ...base, message_echoes } };
    }
    return null;
  }

  function destination(to) {
    configured();
    if (to !== recipient && to !== '+' + recipient) deny();
  }

  // Bind the final wire request too. An unexpected number in a provider
  // response must never cause a request to another Graph asset.
  function request(href, init, mediaId) {
    configured();
    const pair = pairFor(env);
    const features = !dashboard && env.STUDIO_META_TEST_RUN !== 'true' && env.STUDIO_META_GRAPH_ENABLED === 'true';
    const media = features && env.STUDIO_META_MEDIA_ENABLED === 'true';
    const templates = features && env.STUDIO_META_TEMPLATES_ENABLED === 'true';
    if (media && init?.method === 'GET' && init.redirect === 'error' && init.body === undefined &&
        validMediaURL(href, mediaId)) return;
    let url;
    try { url = new URL(href); } catch { deny(); }
    const prefix = '/' + (dashboard ? DASHBOARD_GRAPH_VERSION : GRAPH_VERSION) + '/';
    if (url.origin !== 'https://graph.facebook.com' || url.username || url.password || url.hash ||
        !url.pathname.startsWith(prefix) || init?.redirect !== 'error') deny();
    const path = url.pathname.slice(prefix.length);
    if (init.method === 'GET') {
      if (init.body !== undefined || (dashboard && path === 'oauth/access_token')) deny();
      if (mediaId !== undefined) {
        if (!media || !matches(mediaId, assetPattern) || path !== mediaId ||
            url.search !== '?phone_number_id=' + phoneNumberId) deny();
        return;
      }
      if (path === businessAccountId + '/message_templates') {
        if (pair) {
          if (url.search !== '?' + new URLSearchParams(sampleQuery).toString()) deny();
          return;
        }
        if (!templates || !validTemplateQuery(url.searchParams)) deny();
        return;
      }
      if (path === businessAccountId + '/subscribed_apps') {
        if (env.STUDIO_META_TEST_RUN !== 'true' || env.STUDIO_META_SIGNUP_ENABLED === 'true' ||
            url.search || init.body !== undefined) deny();
        return;
      }
      if (!['oauth/access_token', 'debug_token', businessAccountId, businessAccountId + '/phone_numbers',
        phoneNumberId].includes(path)) deny();
      return;
    }
    if (init.method !== 'POST' || url.search) deny();
    if (path === phoneNumberId + '/media') {
      if (pair && env.STUDIO_META_SEND_ENABLED === 'true') return pair.upload(init.body);
      if (!media || env.STUDIO_META_SEND_ENABLED !== 'true' || !(init.body instanceof FormData) ||
          init.body.get('messaging_product') !== 'whatsapp' || !(init.body.get('file') instanceof Blob) ||
          init.body.get('type') !== init.body.get('file').type || [...init.body.keys()].length !== 3) deny();
      return;
    }
    if (path === phoneNumberId + '/messages') {
      let body;
      try { body = JSON.parse(init.body); } catch { deny(); }
      if (env.STUDIO_META_SEND_ENABLED !== 'true' || body?.recipient_type !== 'individual' ||
          body.messaging_product !== 'whatsapp' || body.recipient !== undefined || body.to !== recipient) deny();
      if (pair) return pair.submit(body);
      if (body.type !== 'text') {
        if (body.type === 'template') {
          if (!templates) deny();
        } else if (!media || !['audio', 'document', 'image', 'video'].includes(body.type) ||
            !matches(body[body.type]?.id, assetPattern) || Object.hasOwn(body[body.type], 'link')) deny();
      }
      if (dashboard && (body.type !== 'text' || body.text?.preview_url !== false ||
          body.text.body !== 'StudioXOS test reply. Your WhatsApp message reached the test inbox.' ||
          Object.keys(body).length !== 5 || Object.keys(body.text).length !== 2)) deny();
      return;
    }
    if (env.STUDIO_META_TEST_RUN === 'true' || env.STUDIO_META_SIGNUP_ENABLED !== 'true' ||
        ![businessAccountId + '/subscribed_apps', phoneNumberId + '/register'].includes(path)) deny();
  }

  return { assets, signup, destination, request, intake };
}

// Only verified subscriber deployments replace test pins with the unique
// account + phone reservation. Existing unpinned offline fixtures stay local.
const requiresTestPins = (env, transport) => !subscriberMode(env) && (
  env.NODE_ENV === 'production' || env.STUDIO_META_ROLLOUT === 'subscribers' ||
  transport == null || transport === globalThis.fetch || env.STUDIO_META_TEST_STUDIOS !== undefined ||
  hasSinglePins(env) || env.STUDIO_META_TEST_RUN === 'true');

module.exports = { createMetaTestGuard, requiresTestPins };
