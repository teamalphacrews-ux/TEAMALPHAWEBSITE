'use strict';

const { GRAPH_VERSION, DASHBOARD_GRAPH_VERSION } = require('./metaConnect');

const matches = (value, pattern) => typeof value === 'string' && pattern.test(value);
function deny() {
  throw Object.assign(new Error('Check the dedicated WhatsApp test configuration.'), {
    code: 'META_CONFIGURATION', status: 503, ambiguous: false,
  });
}

// A pilot operator must verify these particular assets and recipient in Meta
// first. No client-selected ID or incoming contact can expand the allowlist.
function createMetaTestGuard(env) {
  const studioId = env.STUDIO_META_TEST_STUDIO_ID;
  const portfolioId = env.STUDIO_META_TEST_PORTFOLIO_ID;
  const businessAccountId = env.STUDIO_META_TEST_WABA_ID;
  const phoneNumberId = env.STUDIO_META_TEST_PHONE_NUMBER_ID;
  const recipient = env.STUDIO_META_TEST_RECIPIENT;
  const proof = env.STUDIO_META_DASHBOARD_PROOF;
  const dashboard = proof === 'confirmed';
  if (!matches(studioId, /^[a-f0-9]{24}$/) ||
      ![portfolioId, businessAccountId, phoneNumberId].every(value => matches(value, /^[0-9]{5,30}$/)) ||
      !matches(recipient, /^[1-9][0-9]{6,14}$/)) deny();

  function configured() {
    if (env.STUDIO_META_DASHBOARD_PROOF !== proof || (proof !== undefined && (!dashboard ||
        env.STUDIO_META_TEST_RUN !== 'true' || env.STUDIO_META_SIGNUP_ENABLED !== 'false' ||
        env.STUDIO_META_COEXISTENCE_ENABLED !== 'false' || env.STUDIO_META_HISTORY_ENABLED !== 'false'))) deny();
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

  function destination(to) {
    configured();
    if (to !== recipient && to !== '+' + recipient) deny();
  }

  // Bind the final wire request too. An unexpected number in a provider
  // response must never cause a request to another Graph asset.
  function request(href, init) {
    configured();
    let url;
    try { url = new URL(href); } catch { deny(); }
    const prefix = '/' + (dashboard ? DASHBOARD_GRAPH_VERSION : GRAPH_VERSION) + '/';
    if (url.origin !== 'https://graph.facebook.com' || url.username || url.password || url.hash ||
        !url.pathname.startsWith(prefix) || init?.redirect !== 'error') deny();
    const path = url.pathname.slice(prefix.length);
    if (init.method === 'GET') {
      if (dashboard && (path === 'oauth/access_token' || init.body !== undefined)) deny();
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
    if (path === phoneNumberId + '/messages') {
      let body;
      try { body = JSON.parse(init.body); } catch { deny(); }
      if (env.STUDIO_META_SEND_ENABLED !== 'true' || body?.recipient_type !== 'individual' ||
          body.messaging_product !== 'whatsapp' || body.recipient !== undefined || body.to !== recipient) deny();
      if (dashboard && (body.type !== 'text' || body.text?.preview_url !== false ||
          body.text.body !== 'StudioXOS test reply. Your WhatsApp message reached the test inbox.' ||
          Object.keys(body).length !== 5 || Object.keys(body.text).length !== 2)) deny();
      return;
    }
    if (env.STUDIO_META_TEST_RUN === 'true' || env.STUDIO_META_SIGNUP_ENABLED !== 'true' ||
        ![businessAccountId + '/subscribed_apps', phoneNumberId + '/register',
          phoneNumberId + '/smb_app_data'].includes(path)) deny();
    if (path === phoneNumberId + '/smb_app_data' && (env.STUDIO_META_HISTORY_ENABLED !== 'true' ||
        env.STUDIO_META_COEXISTENCE_ENABLED !== 'true')) deny();
  }

  return { assets, signup, destination, request };
}

module.exports = { createMetaTestGuard };
