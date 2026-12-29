'use strict';

const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');

// Identical user journey for the offline Mongoose double and the disposable
// MongoDB replica. Provider calls always terminate in the injected transport.
async function runScenario(h, { beforeDisconnect } = {}) {
  const { start, finish, message, payload, a, assets } = require('./metaWorkflowHarness');
  const { call, post, begin, changes, calls, env } = h;
  assert.equal((await call('/connection', undefined, -1)).status, 404);
  assert.equal((await call('/connection/begin', start, 2)).status, 403);
  assert.equal((await call('/connection', undefined, 3)).status, 403);

  const { state } = await begin(0, { ...start, history: true });
  const callbacks = await Promise.all([0, 1].map(() => call('/connection/finish', finish(state))));
  assert.deepEqual(callbacks.map(r => r.status).sort(), [200, 409]);
  assert.equal(callbacks.find(r => r.status === 200).body.state, 'active');
  assert.equal(calls.filter(p => p === 'access_token').length, 1);
  assert.equal(calls.filter(p => p === 'smb_app_data').length, 2);
  assert.ok(!calls.includes('register'));
  const other = await begin(1);
  assert.equal((await call('/connection/finish', finish(other.state), 1)).status, 409);
  assert.equal(calls.filter(p => p === 'subscribed_apps').length, 1);
  assert.equal((await call('/inbox', undefined, 1)).status, 409);

  const event = payload([message('Synthetic studio enquiry')]);
  assert.equal((await post(event, 'sha256=' + '0'.repeat(64))).status, 401);
  const wrongNumber = message('Unmapped');
  wrongNumber.value.metadata.phone_number_id = '123456';
  assert.equal((await post(payload([wrongNumber]))).status, 200);
  assert.deepEqual((await call('/inbox')).body.threads, []);
  const received = await Promise.all([post(event), post(event)]);
  assert.deepEqual(received.map(r => r.status), [200, 200]);
  const inbox = async () => {
    const result = await call('/inbox', undefined, 2);
    assert.equal(result.status, 200);
    assert.equal(result.body.studio.id, a._id);
    assert.equal(result.body.threads.length, 1);
    return result.body.threads[0];
  };
  const thread = await inbox();
  assert.equal(thread.messages.length, 1);
  assert.equal(thread.messages[0].text, 'Synthetic studio enquiry');
  assert.equal(thread.unread, 1);
  const path = '/threads/' + thread.id;
  assert.equal((await call(path + '/read', {}, 2)).status, 200);
  assert.equal((await inbox()).unread, 0);

  // Race two independently signed callbacks for one ID while Graph is
  // unresolved. The winner must not suppress a higher status from its peer.
  const receipt = status => payload([{ field: 'messages', value: {
    messaging_product: 'whatsapp', metadata: { phone_number_id: assets.phoneNumberId },
    statuses: [{ id: 'wamid.sent', status, recipient_id: thread.phone, timestamp: String(Math.floor(changes.now / 1000)) }],
  } }]);
  let early = [];
  changes.onCall = async action => {
    if (action === 'messages') early = await Promise.all([post(receipt('sent')), post(receipt('delivered'))]);
  };
  changes.now += 1000;
  const reply = { text: 'Synthetic reply', version: thread.version, requestId: randomBytes(16).toString('hex') };
  const send = () => call(path + '/send', reply, 2);
  const sends = await Promise.all([send(), send()]);
  assert.deepEqual(early.map(r => r.status), [200, 200]);
  assert.equal(calls.filter(action => action === 'messages').length, 1);
  assert.deepEqual(sends.map(r => r.status), [200, 200]);
  assert.equal(sends.filter(r => r.body.duplicate === true).length, 1);
  assert.equal(sends.find(r => !r.body.duplicate).body.status, 'delivered');
  for (const value of ['read', 'delivered', 'read']) assert.equal((await post(receipt(value))).status, 200);
  assert.equal((await send()).body.status, 'read');
  const replied = await inbox();
  assert.equal(replied.messages.length, 2);
  assert.equal(replied.messages.find(m => m.direction === 'out').status, 'read');

  const next = randomBytes(32).toString('base64');
  env.STUDIO_META_KEYS = JSON.stringify({ ...JSON.parse(env.STUDIO_META_KEYS), next });
  env.STUDIO_META_KEY_ID = 'next';
  assert.equal((await call('/connection/rotate', {})).status, 200);
  env.STUDIO_META_KEYS = JSON.stringify({ next });
  assert.equal((await call('/connection')).body.connected, true);

  assert.equal((await post(payload([message('STOP', 'wamid.stop')]))).status, 200);
  const stopped = await inbox();
  assert.equal(stopped.blocked, true);
  const blocked = await call(path + '/send', { ...reply, version: stopped.version, requestId: randomBytes(16).toString('hex') });
  assert.equal(blocked.status, 409);
  assert.equal(calls.filter(action => action === 'messages').length, 1);

  await beforeDisconnect?.(thread.id);
  h.workspaces[0].subscriptionStatus = 'expired';
  const { disconnectRevision: revision, canDisconnect } = (await call('/connection')).body;
  assert.equal(canDisconnect, true);
  assert.match(revision, /^[a-f0-9]{64}$/);
  assert.equal((await call('/connection/disconnect', { revision })).body.state, 'disconnected');
  assert.equal((await post(payload([message('Late callback', 'wamid.late')]))).status, 200);
  assert.equal((await call('/inbox')).status, 409);
  return thread.id;
}

module.exports = { runScenario };
