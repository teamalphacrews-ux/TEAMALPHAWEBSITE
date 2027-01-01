'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { subscriberMode, verifySubscriberDatabase } = require('../saas/metaRelease');
const { subscriberEnv } = require('./metaSubscriberFixture');
const { simulatedAssets } = require('../services/metaConnect');
const { fixture, configuration, a, b, hex, message, payload, start, beginPath, finishPath } = require('./metaWorkflowHarness');

test('subscriber rollout is explicit, separate from QA, and refuses mixed configuration', () => {
  const env = subscriberEnv();
  assert.equal(subscriberMode(env), true);
  assert.equal(subscriberMode(configuration()), false);
  for (const changes of [
    { NODE_ENV: 'development' }, { STUDIO_META_ROLLOUT: '' }, { STUDIO_META_ENABLED: 'false' },
    { STUDIO_META_APP_ID: '1863220915002944', STUDIO_META_REVIEWED_APP_ID: '1863220915002944' },
    { STUDIO_META_REVIEWED_APP_ID: '' }, { STUDIO_META_SIGNUP_VERSION: 'v4' }, { STUDIO_META_CONFIG_ID: '' },
    { STUDIO_META_PROVIDER_PORTFOLIO_ID: undefined }, { STUDIO_META_PROVIDER_PORTFOLIO_ID: 90125001 },
    { STUDIO_META_PROVIDER_PORTFOLIO_ID: '0000000' }, { STUDIO_META_PROVIDER_PORTFOLIO_ID: 'wrong' },
    { STUDIO_META_PROVIDER_PORTFOLIO_ID: env.STUDIO_META_APP_ID },
    { STUDIO_META_PROVIDER_PORTFOLIO_ID: env.STUDIO_META_CONFIG_ID },
    { STUDIO_META_VERIFY_TOKEN: env.STUDIO_META_APP_SECRET }, { STUDIO_META_KEYS: 'invalid' },
    { FRONTEND_URL: 'http://studio.invalid' }, { API_PUBLIC_URL: 'https://api.invalid/other' },
    { STUDIO_META_WORKSPACES: a._id }, { STUDIO_META_TEST_STUDIOS: '{}' }, { STUDIO_META_TEST_RUN: 'true' },
    { STUDIO_META_SANDBOX_ID: 'ab'.repeat(16) }, { STUDIO_META_MEDIA_ENABLED: 'true' },
    { STUDIO_META_HISTORY_ENABLED: 'true' }, { STUDIO_META_PLATFORM_DB: 'other' },
    { MONGO_URI: 'mongodb+srv://db.invalid/studio_' + a._id, STUDIO_META_PLATFORM_DB: 'studio_' + a._id },
  ]) assert.equal(subscriberMode({ ...env, ...changes }), false, Object.keys(changes).join(','));
});

test('subscriber storage checks actual database identity, TLS and writable replica before access', async () => {
  const env = subscriberEnv();
  const driver = { options: { tls: true } };
  const hello = { setName: 'replica', isWritablePrimary: true, logicalSessionTimeoutMinutes: 30 };
  const db = { databaseName: env.STUDIO_META_PLATFORM_DB, admin: () => ({ command: async () => hello }) };
  const connection = { readyState: 1, name: db.databaseName, db, getClient: () => driver };
  const check = () => verifySubscriberDatabase(connection, env);
  await check();
  for (const [object, key, value] of [[driver.options, 'tls', false], [driver.options, 'tlsInsecure', true],
    [driver.options, 'tlsAllowInvalidHostnames', true], [driver.options, 'rejectUnauthorized', false],
    [db, 'databaseName', 'other'], [connection, 'readyState', 0], [hello, 'setName', null],
    [hello, 'isWritablePrimary', false], [hello, 'logicalSessionTimeoutMinutes', null]]) {
    const saved = object[key];
    object[key] = value;
    await assert.rejects(check, { code: 'META_CONFIGURATION' });
    object[key] = saved;
  }
});

test('two independent subscribers use Embedded Signup without a preconfigured sender list and receive only their own chats', async () => {
  assert.ok(globalThis[Symbol.for('sx.connect.fixture')]);
  const h = fixture(subscriberEnv({ STUDIO_META_SEND_ENABLED: 'true' }));
  const { commercialClient } = await import('../../frontend/src/utils/metaCommercial.js');
  const makeApi = (workspace, actor) => commercialClient({
    base: h.env.API_PUBLIC_URL, role: 'owner', token: 'fixture', subscriber: true, studioId: workspace._id,
  }, {
    localStorage: { getItem: () => 'fixture' },
    fetch: async (url, init) => {
      const path = url.slice((h.env.API_PUBLIC_URL + '/api/studio-connect').length);
      const reply = await h.call(path, init.body && JSON.parse(init.body), actor);
      return Response.json(reply.body, { status: reply.status });
    },
  });
  const first = makeApi(a, 0), second = makeApi(b, 1);
  assert.equal((await first('/connection')).canConnect, true);
  assert.equal((await second('/connection')).canConnect, true);
  assert.equal((await h.call(beginPath, start, 2)).status, 403);
  assert.equal((await h.call(beginPath, { ...start, studioId: b._id })).status, 400);
  const connect = async (api, workspace) => {
    const { state } = await api(beginPath, start);
    const { portfolioId, businessAccountId, phoneNumberId } = h.changes.assets = simulatedAssets(workspace._id);
    return api(finishPath, { state, mode: 'coexistence', code: 'synthetic-once', portfolioId, businessAccountId, phoneNumberId });
  };
  assert.equal((await connect(first, a)).connected, true);
  await assert.rejects(connect(second, a), /assigned/);
  assert.equal(h.calls.filter(path => path === 'subscribed_apps').length, 1);
  assert.equal((await connect(second, b)).connected, true);
  for (const workspace of [a, b]) {
    const assets = simulatedAssets(workspace._id);
    const inbound = message('Wedding for ' + workspace.name, 'wamid.shared');
    inbound.value.metadata.phone_number_id = assets.phoneNumberId;
    assert.equal((await h.post(payload([inbound], assets.businessAccountId))).status, 200);
    assert.equal(h.stores[workspace._id].Credential.length, 1);
  }
  assert.notEqual((await first('/connection')).connectionRevision, (await second('/connection')).connectionRevision);
  const sentBy = [];
  h.changes.assetsResponse = async (url, init) => {
    if (url.pathname.endsWith('/messages')) {
      const { text } = JSON.parse(init.body);
      sentBy.push([url.pathname.split('/').at(-2), text.body]);
    }
  };
  for (const [api, workspace, actor] of [[first, a, 0], [second, b, 1]]) {
    const page = await api('/inbox');
    assert.equal(page.studio.id, workspace._id);
    assert.equal(page.threads.length, 1);
    assert.equal(page.connectionRevision, (await api('/connection')).connectionRevision);
    assert.equal(page.threads[0].messages[0].text, 'Wedding for ' + workspace.name);
    const thread = page.threads[0], path = '/threads/' + thread.id + '/send';
    const reply = { text: 'Reply from ' + workspace.name, requestId: hex(16), version: thread.version };
    const selected = h.changes.assets = simulatedAssets(workspace._id);
    assert.equal((await h.call(path, reply, 1 - actor)).status, 404);
    assert.equal((await api(path, reply)).status, 'accepted');
    assert.equal((await api(path, reply)).duplicate, true);
    const echo = message('Phone reply from ' + workspace.name, 'wamid.echo');
    echo.field = 'smb_message_echoes';
    echo.value.metadata.phone_number_id = selected.phoneNumberId;
    echo.value.message_echoes = [{ ...echo.value.messages[0], to: '12025550100' }];
    delete echo.value.messages;
    assert.equal((await h.post(payload([echo], selected.businessAccountId))).status, 200);
    const synced = (await api('/inbox')).threads[0].messages.map(m => m.text);
    assert.deepEqual(synced.sort(), ['Wedding for ' + workspace.name, reply.text, 'Phone reply from ' + workspace.name].sort());
  }
  assert.deepEqual(sentBy, [a, b].map(w => [simulatedAssets(w._id).phoneNumberId, 'Reply from ' + w.name]));
  const revision = (await first('/connection')).disconnectRevision;
  await assert.rejects(second('/connection/disconnect', { revision }), /changed/);
  assert.equal((await first('/connection/disconnect', { revision })).connected, false);
  assert.equal((await second('/connection')).connected, true);
  assert.equal(h.stores[a._id].Credential.length, 0);
  assert.equal(h.stores[b._id].Credential.length, 1);
  assert.equal(h.calls.filter(path => path === 'subscribed_apps').length, 2);
  assert.equal(h.calls.some(path => ['register', 'smb_app_data'].includes(path)), false);
});
