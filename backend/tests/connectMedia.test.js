'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const connectMedia = require('../routes/connectMedia');
const { createStore } = require('../services/connectStore');
const { createSimulatedProvider, simulatedAssets } = require('../services/metaConnect');
const { enqueue, dispatch } = require('../services/connectOutbox');

const local = globalThis[Symbol.for('sx.connect.fixture')] ? test : test.skip;
const alpha = '1'.repeat(24), beta = '2'.repeat(24);
const actor = { id: 'owner-1', owner: true };
const initial = 1800000000000;
function fixture(t) {
  let now = initial;
  const store = createStore();
  t.after(() => store.close());
  for (const studioId of [alpha, beta]) {
    const connection = { ...simulatedAssets(studioId), connected: true, connectedAt: now };
    const threads = ['one', 'two'].map(id => ({
      id, participant: 'IN.123456', sender: connection.phoneNumberId, scope: connection.portfolioId,
      status: 'open', messages: [], version: 1, windowUntil: now + 86400000,
    }));
    store.seed({ studioId, enabled: true, features: { send: true }, connection,
      agents: [actor, { owner: true, id: 'owner-2' }], threads, outbox: [], orphans: [] });
  }
  const clock = () => now;
  const router = connectMedia({ store, clock });
  function post(url, body, as = actor, studioId = alpha, query = {}, mime = 'application/json') {
    return new Promise((resolve, reject) => {
      const req = { method: 'POST', url, studioId, body, query, headers: {}, actor: as, is: m => m === mime };
      const res = { http: 200, set() { return this; }, status(code) { this.http = code; return this; },
        json(value) { resolve({ http: this.http, ...value }); } };
      router.handle(req, res, reject);
    });
  }
  return { store, clock, post, tick(ms) { now += ms; } };
}

local('owners preview only built-in PNG and PDF assets and the simulated provider accepts both payloads', async t => {
  const { post, store, clock } = fixture(t);
  for (const type of ['image', 'document']) {
    const receipt = await post('/grant', { type, threadId: 'one' });
    assert.equal(receipt.http, 200);
    assert.equal(receipt.simulation, true);
    assert.ok(!JSON.stringify(store.read(alpha)).includes(receipt.grantId));
    const preview = await post('/preview', { threadId: 'one', grantId: receipt.grantId });
    assert.equal(preview.http, 200);
    assert.equal(preview.mimeType, type === 'image' ? 'image/png' : 'application/pdf');
    assert.ok(preview.dataUrl.startsWith('data:' + preview.mimeType + ';base64,'));
    const bytes = Buffer.from(preview.dataUrl.split(',')[1], 'base64');
    assert.equal(bytes.length, receipt.size);
    if (type === 'image') assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    else assert.match(bytes.toString('ascii'), /^%PDF-1.4[\s\S]*%%EOF\n$/);
    const data = store.read(alpha);
    const asset = connectMedia.resolve(data, actor, 'one', receipt.grantId, clock());
    assert.equal(asset.type, type);
    assert.equal(asset.filename, type === 'image' ? undefined : 'demo-schedule.pdf');
    assert.ok(/^\d+$/.test(asset.mediaId));
    const result = await createSimulatedProvider().send({ ...asset, phoneNumberId: data.connection.phoneNumberId,
      to: data.threads[0].participant });
    assert.match(result.id, /^wamid\.sim\./);
  }
});

local('deny URL, media ID, arbitrary bytes, uploads, paths, additional properties and untrusted roles', async t => {
  const { post, store } = fixture(t);
  const input = { threadId: 'one', type: 'document' };
  const attempts = [
    { url: 'https://invalid.example/file' }, { file: '../private' }, { bytes: 'data:text/html,foo' },
    { type: 'audio' }, { type: ['image'] }, { type: '__proto__' }, { caption: 'spoof' },
    { mediaId: '12345' }, { type: 'image/png' }, { studioId: beta }, { threadId: '../admin' },
  ];
  for (const delta of attempts) assert.equal((await post('/grant', { ...input, ...delta })).http, 400);
  assert.equal((await post('/grant', input, actor, alpha, { id: 'unexpected' })).http, 400);
  assert.equal((await post('/grant', input, actor, alpha, {}, 'multipart/form-data')).http, 400);
  for (const user of [{ id: 'owner-1', owner: false }, { id: 'stranger', owner: true }, null])
    assert.equal((await post('/grant', input, user)).http, 403);
  assert.equal(store.read(alpha).mediaGrants, undefined);
});

local('grants bind to studio, user, sender epoch, conversation and current permissions', async t => {
  const { post, store, clock, tick } = fixture(t);
  const { grantId } = await post('/grant', { threadId: 'one', type: 'image' });
  const body = { threadId: 'one', grantId };
  const other = { id: 'owner-2', owner: true };
  assert.equal((await post('/preview', body, actor, beta)).http, 403);
  assert.equal((await post('/preview', body, other)).http, 403);
  assert.equal((await post('/preview', { ...body, threadId: 'two' })).http, 403);
  assert.equal((await post('/preview', { ...body, grantId: 'incorrect' })).http, 403);
  for (const change of [d => { d.connection.connected = false; }, d => { d.connection.connectedAt--; },
    d => { d.agents[0].owner = false; }, d => { d.threads[0].participant = 'IN.98765'; },
    d => { d.threads[0].blocked = true; }, d => { d.threads[0].sender = '87654'; },
    d => { d.mediaGrants[0].contentHash = 'changed'; }, d => { d.enabled = false; }]) {
    const data = store.read(alpha);
    change(data);
    assert.throws(() => connectMedia.resolve(data, actor, 'one', grantId, clock()), { code: 'META_MEDIA' });
  }
  tick(299999);
  assert.equal((await post('/preview', body)).http, 200);
  tick(1);
  assert.equal((await post('/preview', body)).http, 403);
});

local('media expires while queued and the dispatcher cancels before contacting any adapter', async t => {
  const { post, store, clock, tick } = fixture(t);
  const grant = await post('/grant', { threadId: 'one', type: 'document' });
  store.change(alpha, data => enqueue(data, data.threads[0], actor, {
    version: 1, requestId: 'demo-media-request-1', mediaGrant: grant.grantId, text: grant.caption,
  }, clock()));
  tick(300000);
  let attempts = 0;
  await dispatch(store, alpha, { async send() { attempts++; } }, clock);
  assert.equal(attempts, 0);
  assert.equal(store.read(alpha).outbox[0].state, 'cancelled');
});
