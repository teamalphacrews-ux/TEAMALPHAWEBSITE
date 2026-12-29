'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, a, b, message, payload, finish, hex } = require('./metaWorkflowHarness');
const { assetFixture } = require('./metaAssetFixture');
const { simulatedAssets } = require('../services/metaConnect');

async function setup(before) {
  const h = fixture(), f = assetFixture(h);
  await h.connect();
  if (before) before(f);
  await f.incoming();
  const thread = async () => (await h.call('/inbox')).body.threads[0];
  const first = await thread();
  assert.equal(first.messages[0].attachment, true);
  const prefix = '/threads/' + first.id;
  const download = prefix + '/media/' + first.messages[0].id;
  const send = (body, actor) => h.call(prefix + '/send', {
    version: first.version, requestId: hex(16), ...body,
  }, actor);
  const attachment = { mime: 'image/png', filename: 'proof.png', data: f.png.toString('base64'), caption: 'Proof' };
  const template = { name: 'gallery_ready', language: 'en_US', body: f.template.components[0].text,
    consent: true, parameters: ['Summer'],
    evidence: { source: 'booking_form', purpose: 'gallery', obtainedAt: h.changes.now - 60000 } };
  return { h, f, first, thread, download, send, attachment, template };
}

test('signed media is downloadable only by the authorized studio and thread, with no provider reference in JSON', async () => {
  const { h, f, first, download, send, attachment } = await setup();
  assert.doesNotMatch(JSON.stringify(first), /987654|lookaside|mediaId|mediaHash|base64/);
  h.changes.assets = simulatedAssets(b._id);
  const { state } = await h.begin(1);
  assert.ok((await h.call('/connection/finish', finish(state,
    { businessAccountId: h.changes.assets.businessAccountId }), 1)).body.connected);
  assert.equal((await h.call(download, undefined, 1)).status, 404);
  assert.equal((await send({ attachment }, 1)).status, 404);
  assert.equal((await h.call(download.replace(first.id, hex(32)))).status, 404);
  for (const actor of [-1, 3, 4]) {
    for (const path of [download, '/templates']) assert.ok((await h.call(path, undefined, actor)).status >= 400);
    assert.ok((await send({ attachment }, actor)).status >= 400);
  }
  assert.deepEqual(f.lookups, []);
  assert.deepEqual(f.uploads, []);
  const result = await h.call(download, undefined, 2);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { mime: attachment.mime, data: attachment.data,
    filename: 'whatsapp-' + first.messages[0].id.slice(0, 12) + '.png' });
});

test('a mismatched signed checksum prevents releasing even a correctly fetched file', async () => {
  const { h, download } = await setup(f => { f.sha256 = Buffer.alloc(32).toString('base64'); });
  const response = await h.call(download);
  assert.equal(response.status, 400);
  assert.equal(response.body.data, undefined);
});

test('larger upload is sent once and persists only its caption and filename, even on replay', async () => {
  const { h, f, first, thread, send, attachment } = await setup();
  const bytes = Buffer.concat([f.png, Buffer.alloc(140000)]);
  const input = { requestId: hex(16), attachment: { ...attachment, data: bytes.toString('base64') } };
  h.changes.now += 2000;
  const response = await send(input);
  assert.equal(response.body.status, 'accepted', JSON.stringify(response.body));
  assert.equal((await send(input)).body.duplicate, true);
  assert.equal((await send({ ...input, attachment })).status, 409);
  assert.equal(f.uploads.length, 1);
  assert.deepEqual(Buffer.from(await f.uploads[0].arrayBuffer()), bytes);
  assert.equal(f.sent.length, 1);
  assert.deepEqual(f.sent[0].image, { id: '987655', caption: 'Proof' });
  await f.receipt('delivered');
  const updated = await thread();
  assert.equal(updated.id, first.id);
  assert.equal(updated.messages[1].status, 'delivered');
  assert.equal(updated.messages[1].text, '[proof.png]\nProof');
  assert.ok(!JSON.stringify(h.stores[a._id].Message).includes(input.attachment.data));
});

test('rich controls fail closed when disabled and reject caller-picked destinations, files and mixed drafts', async () => {
  const { h, f, send, download, template, attachment } = await setup();
  for (const bad of [{ attachment, text: 'Extra' }, { attachment, template }, { attachment, to: '12025550101' },
    ...[{ mediaId: '987654' }, { url: 'https://example.invalid' }, { data: attachment.data + ' ' },
      { mime: 'application/pdf', filename: 'fake.pdf' }].map(fields => ({ attachment: { ...attachment, ...fields } }))]) {
    assert.equal((await send(bad)).status, 400);
  }
  delete h.env.STUDIO_META_MEDIA_ENABLED;
  delete h.env.STUDIO_META_TEMPLATES_ENABLED;
  for (const path of ['/templates', download]) assert.equal((await h.call(path)).status, 403);
  for (const body of [{ template }, { attachment }]) assert.equal((await send(body)).status, 403);
  assert.deepEqual([f.uploads, f.sent, f.lookups], [[], [], []]);
});

test('approved utility template and explicit opt-in allow a reply outside the service window, STOP overrides consent', async () => {
  const { h, f, thread, send, template, attachment } = await setup();
  h.changes.now += 86400000;
  assert.ok((await send({ attachment })).status >= 400);
  assert.equal((await send({ template: { ...template, consent: false } })).status, 400);
  const catalog = await h.call('/templates');
  assert.deepEqual(catalog.body.templates, [{ language: 'en_US', name: template.name, body: template.body, parameters: 1 }]);
  assert.equal((await send({ template })).body.status, 'accepted');
  assert.equal(f.lookups.length, 2);
  assert.deepEqual(f.sent[0].template.components[0].parameters, [{ type: 'text', text: 'Summer' }]);
  const stop = message('STOP', 'wamid.stop');
  stop.value.messages[0].timestamp = String(h.changes.now / 1000);
  await h.post(payload([stop]));
  const { blocked, version } = await thread();
  assert.equal(blocked, true);
  assert.ok((await send({ template, version })).status >= 400);
  assert.equal(f.sent.length, 1);
});

test('structured opt-in is required before a claim and is private to the original tenant and request', async () => {
  const { h, f, first, thread, send, template } = await setup();
  const { evidence } = template;
  const requestId = hex(16);
  const attempt = entry => send({ requestId, template: { ...template, evidence: entry } }, 2);
  for (const record of [undefined, null, true, [], {}, { ...evidence, source: 'unknown' },
    { ...evidence, source: ['booking_form'] }, { ...evidence, source: 'whatsapp' },
    { ...evidence, purpose: 'marketing' }, { ...evidence, purpose: { $ne: null } },
    { ...evidence, obtainedAt: h.changes.now + 1 }, { ...evidence, obtainedAt: h.changes.now / 1000 },
    { ...evidence, obtainedAt: String(h.changes.now) }, { ...evidence, obtainedAt: 0 },
    { ...evidence, obtainedAt: evidence.obtainedAt + 0.1 }, { ...evidence, messageId: first.messages[0].id },
    { ...evidence, source: 'whatsapp', obtainedAt: first.messages[0].at, messageId: first.messages[0].id },
    { ...evidence, notes: 'private details' }, { ...evidence, actorId: h.actorId(0) }]) {
    assert.equal((await attempt(record)).status, 400);
  }
  assert.deepEqual(f.lookups, []);
  assert.equal(h.stores[a._id].Message.length, 1);
  assert.equal((await thread()).version, first.version);
  h.changes.now += 2000;
  const submitted = await attempt(evidence);
  assert.equal(submitted.body.status, 'accepted');
  assert.equal((await attempt({ obtainedAt: evidence.obtainedAt, purpose: 'gallery', source: 'booking_form' })).body.duplicate, true);
  for (const change of [{ source: 'signed_agreement' }, { purpose: 'delivery' }, { obtainedAt: evidence.obtainedAt - 1 }])
    assert.equal((await attempt({ ...evidence, ...change })).status, 409);
  assert.equal(f.sent.length, 1);
  await f.receipt('delivered');
  const record = h.stores[a._id].Message.find(m => m._id === submitted.body.id);
  assert.equal(record.status, 'delivered');
  assert.equal(record.actorId, h.actorId(2));
  assert.equal(record.consentAttestedAt, h.changes.now);
  assert.equal(record.consentSource, evidence.source);
  assert.equal(record.consentObtainedAt, evidence.obtainedAt);
  assert.equal(record.consentPurpose, evidence.purpose);
  assert.equal(record.consentMessageId, undefined);
  assert.equal(record.templateName, template.name);
  assert.equal(record.templateLanguage, template.language);
  assert.equal(h.stores[b._id].Message.length, 0);
  assert.doesNotMatch(JSON.stringify([f.sent, submitted.body, await thread()]), /consent|evidence|booking_form|actorId|obtainedAt/i);
  assert.doesNotMatch(JSON.stringify(record), /private details/);
});

test('a stale template preview or withdrawn provider approval blocks dispatch', async () => {
  for (const change of [t => { t.status = 'PAUSED'; }, t => { t.components[0].text = 'Changed {{1}}'; }]) {
    const { h, f, send, template } = await setup();
    assert.equal((await h.call('/templates')).body.templates.length, 1);
    change(f.template);
    assert.equal((await send({ template })).body.status, 'failed');
    assert.equal(f.sent.length, 0);
  }
});

test('STOP, access withdrawal or a disabled media flag during upload prevents sending the message', async () => {
  for (const interrupt of [h => h.post(payload([message('STOP', 'wamid.stop')])),
    h => { h.changes.beforeEffect = () => { throw new Error('Permission revoked'); }; },
    h => { h.env.STUDIO_META_MEDIA_ENABLED = 'false'; }]) {
    const { h, f, send, attachment } = await setup();
    f.afterUpload = () => interrupt(h);
    assert.equal((await send({ attachment })).body.status, 'failed');
    assert.equal(f.uploads.length, 1);
    assert.equal(f.sent.length, 0);
  }
});
