'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { simulatedAssets } = require('../services/metaConnect');
const { runScenario } = require('./metaReplicaScenario');
const { fixture, a, b, assets, clockStart, start, finish, message, payload, hex } = require('./metaWorkflowHarness');

test('offline replay of the same signup, concurrent delivery, reply, rotation and disconnect journey as the replica suite', async () => {
  const h = fixture();
  const id = await runScenario(h);
  assert.equal(h.stores.platform.Binding.length, 0);
  assert.equal(h.stores[a._id].Credential.length, 0);
  assert.equal(h.stores[a._id].Message.filter(m => m.threadId === id).length, 3);
  assert.equal(h.stores[b._id].Message.length, 0);
});

// Exercise the shipped SDK bridge, API client and inbox presenter together
// against the actual Express routes. The DOM, SDK, Graph and storage are fakes.
test('owner starts Embedded Signup, administrator answers a wedding enquiry, then STOP survives reconnect', async () => {
  const { commercialClient, connectionStatus, commercialInbox, replyBody } =
    await import('../../frontend/src/utils/metaCommercial.js');
  const { prepareSignup } = await import('../../frontend/src/utils/metaSignupBrowser.js');
  const h = fixture();
  const origin = 'https://studio.invalid';
  const popup = {}, listeners = new Set();
  function browserFor(actor) {
    const token = hex(12);
    const browser = {
      location: { protocol: 'https:' }, localStorage: { getItem: key => key === 'token' ? token : null },
      open() { return popup; },
      addEventListener(type, callback) { if (type === 'message') listeners.add(callback); },
      removeEventListener(type, callback) { if (type === 'message') listeners.delete(callback); },
      async fetch(url, init) {
        assert.equal(new URL(url).origin, origin);
        assert.equal(init.headers.Authorization, 'Bearer ' + token);
        const result = await h.call(url.slice((origin + '/api/studio-connect').length), init.body && JSON.parse(init.body), actor);
        return Response.json(result.body, { status: result.status });
      },
    };
    const role = actor === 0 ? 'owner' : 'admin';
    const api = commercialClient({ base: origin, token, role }, browser);
    return { api, browser, user: { id: h.actorId(actor), workspace: { id: a._id, role } } };
  }
  const owner = browserFor(0), admin = browserFor(2);
  let sdkCallback;
  const sdk = {
    init(config) { assert.equal(config.appId, h.env.STUDIO_META_APP_ID); },
    login(cb, options) {
      assert.equal(options.response_type, 'code');
      assert.equal(options.extras.featureType, 'whatsapp_business_app_onboarding');
      owner.browser.open();
      sdkCallback = cb;
    },
  };
  owner.browser.document = {
    createElement(tag) { assert.equal(tag, 'script'); return { remove() {} }; },
    head: { appendChild(script) {
      assert.equal(script.src, 'https://connect.facebook.net/en_US/sdk.js');
      owner.browser.FB = sdk;
      owner.browser.fbAsyncInit();
    } },
  };
  const lease = await owner.api('/connection/begin', start);
  const open = await prepareSignup(lease, owner.browser);
  const controller = new AbortController();
  let result;
  open({ signal: controller.signal, finish: data => { result = owner.api('/connection/finish', data); }, stopped: assert.fail });
  const data = JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
    data: { waba_id: assets.businessAccountId } });
  sdkCallback({ authResponse: { code: 'synthetic-once' } });
  await Promise.resolve();
  for (const listener of listeners) listener({ source: {}, origin: 'https://www.facebook.com', data });
  assert.equal(result, undefined);
  for (const listener of listeners) listener({ source: popup, origin: 'https://www.facebook.com', data });
  assert.equal(connectionStatus(await result).connected, true);
  assert.equal(listeners.size, 0);
  const status = connectionStatus(await admin.api('/connection'));
  assert.equal(status.canManage, false);
  const inquiry = 'Is 12 December available for a wedding in Bengaluru?';
  await h.post(payload([message(inquiry)]));
  const inbox = async () => (await commercialInbox(admin.api, admin.user, 1)).rows;
  const [thread] = await inbox();
  assert.equal(thread.messages[0].text, inquiry);
  const draft = { version: thread.version, text: 'Which venue and events should we check?' };
  const input = replyBody(thread, draft, status.canSend, h.changes.now);
  assert.ok(input);
  const sent = await admin.api('/threads/' + thread.id + '/send', { ...input, requestId: hex(16) });
  assert.equal(sent.status, 'accepted');
  await h.post(payload([message('STOP', 'wamid.stop')]));
  const [after] = await inbox();
  assert.equal(after.blocked, true);
  assert.equal(replyBody(after, { ...draft, version: after.version }, true, h.changes.now), null);
  const { disconnectRevision } = await owner.api('/connection');
  assert.match(disconnectRevision, /^[a-f0-9]{64}$/);
  await owner.api('/connection/disconnect', { revision: disconnectRevision });
  await h.connect();
  await h.post(payload([message('Please check a date', 'wamid.new')]));
  const [replacement] = await inbox();
  assert.notEqual(replacement.id, thread.id);
  assert.equal(replacement.messages.length, 1);
  assert.equal(replacement.blocked, true);
  assert.equal(h.calls.filter(p => p === 'messages').length, 1);
});

test('two independently connected studios with the same client and provider message ID cannot read or act across studios', async () => {
  const h = fixture();
  await h.connect();
  const other = simulatedAssets(b._id);
  h.changes.assets = other;
  const { state } = await h.begin(1);
  const result = await h.call('/connection/finish', finish(state, { businessAccountId: other.businessAccountId }), 1);
  assert.equal(result.body.connected, true);
  const second = message('Studio B only');
  second.value.metadata.phone_number_id = other.phoneNumberId;
  const batch = payload([message('Studio A only')]);
  batch.entry.push(...payload([second], other.businessAccountId).entry);
  assert.equal((await h.post(batch)).status, 200);
  const lists = await Promise.all([0, 1].map(async actor => (await h.call('/inbox', undefined, actor)).body.threads));
  assert.deepEqual(lists.map(rows => rows.map(r => r.messages[0].text)), [['Studio A only'], ['Studio B only']]);
  const [[first], [otherThread]] = lists;
  assert.notEqual(first.id, otherThread.id);
  assert.equal((await h.call('/threads/' + first.id + '/read', {}, 1)).status, 404);
  assert.equal((await h.call('/threads/' + first.id + '/send', {
    requestId: hex(16), version: first.version, text: 'Must not send',
  }, 1)).status, 404);
  await h.post(payload([message('STOP', 'wamid.stop')]));
  assert.equal((await h.call('/inbox', undefined, 1)).body.threads[0].blocked, false);
  assert.ok(!h.calls.includes('messages'));
});

test('50 synthetic contacts and 150 webhook deliveries produce 50 conversations across three pages with no duplicated unread counts', async () => {
  const h = fixture();
  await h.connect();
  const changes = Array.from({ length: 50 }, (_, i) => {
    const row = message('Synthetic wedding ' + i, 'wamid.' + i);
    row.value.messages[0].from = '120255501' + String(i).padStart(2, '0');
    return row;
  });
  const packets = [changes, [...changes].reverse(), changes];
  const receipts = await Promise.all(packets.map(rows => h.post(payload(rows))));
  assert.deepEqual(receipts.map(r => r.status), [200, 200, 200]);
  const found = new Set(), pages = [];
  let cursor;
  do {
    const response = await h.call('/inbox' + (cursor ? '?cursor=' + cursor : ''));
    assert.equal(response.status, 200);
    const page = response.body;
    pages.push(page.threads.length);
    for (const thread of page.threads) {
      assert.equal(thread.unread, 1);
      assert.equal(thread.messages.length, 1);
      assert.ok(!found.has(thread.id));
      found.add(thread.id);
    }
    cursor = page.nextCursor;
    assert.ok(pages.length <= 3);
  } while (cursor);
  assert.deepEqual(pages, [20, 20, 10]);
  assert.equal(found.size, 50);
  assert.equal(h.stores[a._id].Message.length, 50);
  assert.ok(!h.calls.includes('messages'));
});

test('an in-flight reply is blocked at the exact 24-hour boundary, including when permission was valid at click time', async () => {
  const h = fixture();
  await h.connect();
  await h.post(payload([message()]));
  const [thread] = (await h.call('/inbox')).body.threads;
  h.changes.now = clockStart + 86400000 - 1;
  h.changes.beforeEffect = () => { h.changes.now++; };
  const result = await h.call('/threads/' + thread.id + '/send',
    { requestId: hex(16), version: thread.version, text: 'Must not be sent' });
  assert.equal(result.body.status, 'failed');
  assert.ok(!h.calls.includes('messages'));
});
