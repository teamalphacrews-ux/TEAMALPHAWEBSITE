'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMetaTestGuard } = require('../services/metaTestGuard');
const { GRAPH_VERSION, createGraphAdapter } = require('../services/metaConnect');

const ids = {
  studioId: 'a'.repeat(24), portfolioId: '710001', businessAccountId: '720001', phoneNumberId: '730001',
};
const recipient = '12025550123';
const base = 'https://graph.facebook.com/' + GRAPH_VERSION + '/';
const settings = () => ({
  STUDIO_META_WORKSPACES: ids.studioId, STUDIO_META_TEST_STUDIO_ID: ids.studioId,
  STUDIO_META_TEST_PORTFOLIO_ID: ids.portfolioId, STUDIO_META_TEST_WABA_ID: ids.businessAccountId,
  STUDIO_META_TEST_PHONE_NUMBER_ID: ids.phoneNumberId, STUDIO_META_TEST_RECIPIENT: recipient,
  STUDIO_META_SIGNUP_ENABLED: 'true', STUDIO_META_COEXISTENCE_ENABLED: 'true',
  STUDIO_META_HISTORY_ENABLED: 'true', STUDIO_META_SEND_ENABLED: 'true',
});
const rejected = { code: 'META_CONFIGURATION', ambiguous: false };
const get = { method: 'GET', redirect: 'error' };
const post = (body = {}) => ({ method: 'POST', redirect: 'error', body: JSON.stringify(body) });
const message = { messaging_product: 'whatsapp', recipient_type: 'individual', type: 'text', to: recipient };

test('direct test configuration excludes incomplete, ambiguous or noncanonical identifiers', () => {
  for (const [name, value] of Object.entries(settings())) {
    if (!name.startsWith('STUDIO_META_TEST_') && name !== 'STUDIO_META_WORKSPACES') continue;
    for (const invalid of [null, undefined, '', 123456, '*', value + ' ', value + ',' + value]) {
      assert.throws(() => createMetaTestGuard({ ...settings(), [name]: invalid }), rejected);
    }
  }
  for (const invalid of ['+' + recipient, '0' + recipient, 'IN.ENT.demo', '123', '1'.repeat(16)]) {
    assert.throws(() => createMetaTestGuard({ ...settings(), STUDIO_META_TEST_RECIPIENT: invalid }), rejected);
  }
  assert.throws(() => createMetaTestGuard({ ...settings(), STUDIO_META_WORKSPACES: 'b'.repeat(24) }), rejected);
});

test('signup and grant check the exact studio and assets, including abbreviated coexistence completion', () => {
  const env = settings();
  const guard = createMetaTestGuard(env);
  guard.signup({ ...ids, mode: 'new' });
  guard.assets(ids);
  const abbreviated = { mode: 'coexistence', studioId: ids.studioId, businessAccountId: ids.businessAccountId };
  assert.equal(guard.signup(abbreviated), ids.portfolioId);
  assert.throws(() => guard.assets(abbreviated), rejected);
  assert.throws(() => guard.signup({ ...abbreviated, mode: 'new' }), rejected);
  for (const key of Object.keys(ids)) {
    const wrong = { ...ids, [key]: key === 'studioId' ? 'b'.repeat(24) : '777777' };
    for (const mode of ['new', 'coexistence']) assert.throws(() => guard.signup({ ...wrong, mode }), rejected);
    assert.throws(() => guard.assets(wrong), rejected);
  }
  for (const key of ['phoneNumberId', 'portfolioId']) {
    assert.throws(() => guard.signup({ ...abbreviated, [key]: null }), rejected);
  }
  env.STUDIO_META_COEXISTENCE_ENABLED = 'false';
  assert.throws(() => guard.signup(abbreviated), rejected);
  env.STUDIO_META_TEST_STUDIO_ID = 'b'.repeat(24);
  assert.throws(() => guard.assets(ids), rejected);
});

test('Graph paths are limited to the pinned sender and WABA, with opt-ins rechecked at dispatch', () => {
  const env = settings();
  const guard = createMetaTestGuard(env);
  for (const path of ['oauth/access_token', 'debug_token', '720001', '720001/phone_numbers', '730001']) {
    guard.request(base + path, get);
  }
  assert.throws(() => guard.request(base + '730001/smb_app_data', post()), rejected);
  for (const path of ['720001/subscribed_apps', '730001/register']) {
    guard.request(base + path, post());
  }
  for (const [url, init] of [
    ['bad-url', get], [base.replace('facebook.com', 'facebook.com.example.invalid') + '730001', get],
    [base + '999999', get], [base + '999999/phone_numbers', get], [base + '999999/register', post()],
    [base + '730001/subscribed_apps', post()], [base + '720001/register', post()],
    [base + '730001/messages?other=1', post(message)], [base + '730001/messages', get],
    [base + '730001', { method: 'GET', redirect: 'follow' }],
  ]) assert.throws(() => guard.request(url, init), rejected);
  env.STUDIO_META_HISTORY_ENABLED = 'false';
  assert.throws(() => guard.request(base + '730001/smb_app_data', post()), rejected);
  env.STUDIO_META_SIGNUP_ENABLED = 'false';
  assert.throws(() => guard.request(base + '730001/register', post()), rejected);
  assert.throws(() => guard.signup({ ...ids, mode: 'new' }), rejected);
});

test('a subscription inspection is a read-only request for the pinned test account only', () => {
  const env = { ...settings(), STUDIO_META_SIGNUP_ENABLED: 'false' };
  const guard = createMetaTestGuard(env);
  const url = base + ids.businessAccountId + '/subscribed_apps';
  assert.throws(() => guard.request(url, get), rejected);
  env.STUDIO_META_TEST_RUN = 'true';
  guard.request(url, get);
  for (const [path, init] of [
    [url, post()], [url, { method: 'DELETE', redirect: 'error' }], [url, { ...get, body: '{}' }],
    [url + '?after=abc', get], [url + '?limit=1', get], [url, { ...get, redirect: 'follow' }],
    [base + '999999/subscribed_apps', get], [base + ids.phoneNumberId + '/subscribed_apps', get],
  ]) assert.throws(() => guard.request(path, init), rejected);
  env.STUDIO_META_SIGNUP_ENABLED = 'true';
  assert.throws(() => guard.request(url, post()), rejected);
  assert.throws(() => guard.request(url, get), rejected);
});

test('only a confirmed dashboard test can use v27 and its sole test reply', () => {
  const env = { ...settings(), STUDIO_META_TEST_RUN: 'true', STUDIO_META_DASHBOARD_PROOF: 'confirmed',
    STUDIO_META_SIGNUP_ENABLED: 'false', STUDIO_META_HISTORY_ENABLED: 'false', STUDIO_META_COEXISTENCE_ENABLED: 'false' };
  const guard = createMetaTestGuard(env);
  const v27 = 'https://graph.facebook.com/v27.0/';
  const path = ids.phoneNumberId + '/messages';
  const body = { ...message, text: { preview_url: false,
    body: 'StudioXOS test reply. Your WhatsApp message reached the test inbox.' } };
  guard.request(v27 + path, post(body));
  assert.throws(() => guard.request(base + path, post(body)), rejected);
  assert.throws(() => createMetaTestGuard(settings()).request(v27 + path, post(body)), rejected);
  assert.throws(() => guard.request(v27 + 'oauth/access_token', get), rejected);
  assert.throws(() => guard.request(v27 + ids.businessAccountId + '/subscribed_apps', post()), rejected);
  for (const fields of [{ text: { preview_url: false, body: 'Another message' } }, { type: 'template' },
    { to: '12025550101' }, { context: {} }]) {
    assert.throws(() => guard.request(v27 + path, post({ ...body, ...fields })), rejected);
  }
  delete env.STUDIO_META_DASHBOARD_PROOF;
  assert.throws(() => guard.request(v27 + path, post(body)), rejected);
});

test('only the operator-approved test recipient survives both input and serialized wire validation', () => {
  const env = settings();
  const guard = createMetaTestGuard(env);
  const path = base + ids.phoneNumberId + '/messages';
  guard.destination(recipient);
  guard.destination('+' + recipient);
  guard.request(path, post(message));
  for (const to of [undefined, null, '12025550124', recipient + ' ', 'US.ENT.id', [recipient]]) {
    assert.throws(() => guard.destination(to), rejected);
    assert.throws(() => guard.request(path, post({ ...message, to })), rejected);
  }
  for (const changes of [{ recipient: 'US.id' }, { recipient_type: 'group' }, { messaging_product: 'other' }]) {
    assert.throws(() => guard.request(path, post({ ...message, ...changes })), rejected);
  }
  assert.throws(() => guard.request(path, { ...post(message), body: '{' }), rejected);
  env.STUDIO_META_SEND_ENABLED = 'false';
  assert.throws(() => guard.request(path, post(message)), rejected);
  env.STUDIO_META_TEST_RECIPIENT = '12025550124';
  assert.throws(() => guard.destination(recipient), rejected);
});

test('a different number discovered during WABA-only signup never reaches the test transport', async () => {
  const guard = createMetaTestGuard(settings());
  const calls = [];
  const responses = {
    access_token: { access_token: 'fixture' },
    debug_token: { data: { is_valid: true, app_id: '123456', scopes: [
      'whatsapp_business_management', 'whatsapp_business_messaging',
    ] } },
    [ids.businessAccountId]: { id: ids.businessAccountId, owner_business_info: { id: ids.portfolioId },
      account_review_status: 'APPROVED' },
    phone_numbers: { data: [{ id: '999999' }] },
  };
  const graph = createGraphAdapter({ appId: '123456', appSecret: 'synthetic', transport: async (href, init) => {
    guard.request(href, init);
    const path = new URL(href).pathname.split('/').at(-1);
    calls.push(path);
    return Response.json(responses[path]);
  } });
  await assert.rejects(graph.exchange({
    mode: 'coexistence', code: 'synthetic', businessAccountId: ids.businessAccountId,
  }, assert.fail), { code: 'META_UNAVAILABLE' });
  assert.deepEqual(calls, ['access_token', 'debug_token', ids.businessAccountId, 'phone_numbers']);
});
