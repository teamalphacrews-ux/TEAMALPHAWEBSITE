'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createMetaGrant } = require('../services/metaGrant');
const { GRAPH_VERSION } = require('../services/metaConnect');
const { createMetaTestGuard } = require('../services/metaTestGuard');
const { selection, validateFile, MAX_BYTES } = require('../services/metaAssets');
const { a, b, configuration } = require('./metaWorkflowHarness');
const { runInWorkspace } = require('../saas/tenantContext');

const token = 'fake-token-never-disclose';
const to = '12025550100';
const pins = {
  [a._id]: { portfolioId: '210001', businessAccountId: '220001', phoneNumberId: '230001', recipient: to },
  [b._id]: { portfolioId: '210001', businessAccountId: '220002', phoneNumberId: '230002', recipient: to },
};
const png = { filename: 'Proof 1.png', mime: 'image/png', bytes: Buffer.from('89504e470d0a1a0a0000', 'hex') };
const attachment = { to, type: 'image', file: png, caption: 'Preview' };
const message = { to, type: 'template', template: {
  name: 'booking_update', language: 'en_IN', parameters: ['31 December'], body: 'Confirmed for {{1}}.',
} };
const approved = { name: message.template.name, language: message.template.language, status: 'APPROVED',
  category: 'UTILITY', parameter_format: 'POSITIONAL',
  components: [{ type: 'BODY', text: message.template.body, example: { body_text: [['sensitive example']] } }] };
const mediaId = '550011';
const url = 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=' + mediaId + '&ext=23456&hash=temporary';
const hash = format => createHash('sha256').update(png.bytes).digest(format);
const base = 'https://graph.facebook.com/' + GRAPH_VERSION + '/';
const recheck = async () => {};
const denied = { code: 'META_CONFIGURATION' };
const invalid = { code: 'META_INPUT' };
const unavailable = { code: 'META_UNAVAILABLE' };
const envFor = () => ({ ...configuration(), STUDIO_META_MEDIA_ENABLED: 'true', STUDIO_META_TEMPLATES_ENABLED: 'true',
  STUDIO_META_TEST_STUDIOS: JSON.stringify(pins) });
const isolated = (label, body) => test(label, () => runInWorkspace(a, body));

async function setup(studio = a, env = envFor(), { scanMedia = async () => 'clean' } = {}) {
  const { portfolioId, businessAccountId, phoneNumberId } = pins[studio._id];
  const calls = [];
  const responses = {
    access_token: { access_token: token, expires_in: 2000 },
    debug_token: { data: { app_id: env.STUDIO_META_APP_ID, is_valid: true,
      scopes: ['whatsapp_business_management', 'whatsapp_business_messaging'],
      granular_scopes: ['whatsapp_business_management', 'whatsapp_business_messaging'].map(scope =>
        ({ scope, target_ids: [businessAccountId] })) } },
    [businessAccountId]: { id: businessAccountId, owner_business_info: { id: portfolioId }, account_review_status: 'APPROVED' },
    phone_numbers: { data: [{ id: phoneNumberId }] },
    [phoneNumberId]: { id: phoneNumberId, display_phone_number: '+1 202 555 0111',
      is_on_biz_app: true, platform_type: 'CLOUD_API' },
    subscribed_apps: { success: true },
    message_templates: { data: [approved] },
    media: { id: mediaId },
    [mediaId]: { id: mediaId, url, messaging_product: 'whatsapp', sha256: hash('hex'),
      mime_type: png.mime, file_size: png.bytes.length },
    download: () => new Response(png.bytes, { headers: { 'content-type': png.mime } }),
    messages: { messaging_product: 'whatsapp', contacts: [{ input: to }], messages: [{ id: 'wamid.reply' }] },
  };
  let now = 1800000000000;
  const transport = async (href, options) => {
    const parsed = new URL(href);
    const path = href === url ? 'download' : parsed.pathname.split('/').at(-1);
    calls.push({ path, url: parsed, ...options });
    const data = responses[path];
    return typeof data === 'function' ? data(parsed, options) : Response.json(data);
  };
  const grant = createMetaGrant({ env, studioId: studio._id, transport, clock: () => now, scanMedia });
  const identity = { studioId: studio._id, generation: 'c'.repeat(32), mode: 'coexistence' };
  const connect = async values => ({ ...identity, history: false,
    ...await grant.verify({ ...identity, businessAccountId, code: 'fixture-code', ...values }) });
  const connection = await connect();
  await grant.activate(connection);
  calls.length = 0;
  return { grant, connection, connect, calls, env, responses, expire() { now += 2000001; } };
}

test('the studio map requires a complete set of unique account and phone IDs and a matching trusted workspace', () => {
  const env = envFor();
  const map = env.STUDIO_META_TEST_STUDIOS;
  assert.throws(() => createMetaTestGuard(env, a._id), denied);
  runInWorkspace(a, () => {
    createMetaTestGuard(env, a._id);
    assert.throws(() => createMetaTestGuard(env, b._id), denied);
    assert.throws(() => createMetaTestGuard(env), denied);
    const changed = fields => JSON.stringify({ ...pins, [b._id]: { ...pins[b._id], ...fields } });
    for (const raw of ['', '{}', '[]', 'invalid', map.replace('{', '{"' + a._id + '":{},'),
      changed({ recipient: '*' }), changed({ url: 'https://invalid.test' }),
      changed({ phoneNumberId: pins[a._id].phoneNumberId }), changed({ businessAccountId: pins[a._id].businessAccountId })]) {
      assert.throws(() => createMetaTestGuard({ ...env, STUDIO_META_TEST_STUDIOS: raw }, a._id), denied);
    }
    for (const change of [{ STUDIO_META_TEST_RUN: 'true' }, { STUDIO_META_DASHBOARD_PROOF: 'confirmed' },
      { STUDIO_META_TEST_PHONE_NUMBER_ID: '991112' }, { STUDIO_META_TEST_RECIPIENT: to },
      { STUDIO_META_WORKSPACES: a._id }, { STUDIO_META_WORKSPACES: a._id + ',' + a._id },
      { NODE_ENV: 'production' }, { STUDIO_META_SANDBOX_ID: undefined }]) {
      assert.throws(() => createMetaTestGuard({ ...env, ...change }, a._id), denied);
    }
  });
});

isolated('two studios share a portfolio and tester while grants and Graph effects remain pinned separately', async () => {
  const env = envFor();
  const one = await setup(a, env);
  const two = await runInWorkspace(b, () => setup(b, env));
  await assert.rejects(one.connect({ businessAccountId: two.connection.businessAccountId }), denied);
  await assert.rejects(one.grant.templates(two.connection), denied);
  await assert.rejects(one.grant.download({ ...one.connection, sealed: two.connection.sealed }, mediaId),
    { code: 'META_CREDENTIALS' });
  await assert.rejects(two.grant.templates(two.connection), denied);
  await assert.rejects(one.grant.send(one.connection, { ...attachment, to: '12025550101' }, recheck), denied);
  assert.equal(one.calls.length + two.calls.length, 0);
  await Promise.all([one.grant.templates(one.connection), runInWorkspace(b, () => two.grant.templates(two.connection))]);
  for (const { connection, calls } of [one, two]) {
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url.href.split('?')[0], base + connection.businessAccountId + '/message_templates');
  }
  env.STUDIO_META_TEST_STUDIOS = JSON.stringify({ ...pins, [a._id]: { ...pins[a._id], recipient: '12025550101' } });
  assert.throws(() => one.grant.check(one.connection), denied);
});

isolated('catalog exposes only approved positional utility bodies and never follows a provider pagination URL', async () => {
  const { grant, connection, calls, responses } = await setup();
  const rows = [{ status: 'PAUSED' }, { category: 'MARKETING' }, { parameter_format: 'NAMED' },
    { components: [...approved.components, { type: 'BUTTONS' }] },
    { components: [{ type: 'HEADER', text: 'Unsupported header' }] },
    { components: [{ type: 'BODY', text: 'External', url: 'https://invalid.test/' }] },
    { components: [{ type: 'BODY', text: '{{2}}' }] }, { components: [{ type: 'BODY', text: '{{name}}' }] },
  ].map((patch, index) => ({ ...approved, name: 'invalid_' + index, ...patch }));
  responses.message_templates = parsed => Response.json(parsed.searchParams.has('after') ?
    { data: [{ ...approved, language: 'en_US', components: [{ type: 'BODY', text: 'Ready.' }] }] } :
    { data: [approved, ...rows], paging: { next: 'https://invalid.test/?access_token=private', cursors: { after: 'cursor' } } });
  const listing = await grant.templates(connection);
  assert.deepEqual(listing, [{ ...message.template, parameters: 1 },
    { name: approved.name, language: 'en_US', parameters: 0, body: 'Ready.' }]);
  assert.deepEqual(calls.map(c => c.url.origin), ['https://graph.facebook.com', 'https://graph.facebook.com']);
  assert.equal(calls[1].url.searchParams.get('after'), 'cursor');
  assert.equal(calls[1].url.searchParams.get('status'), '["APPROVED"]');
  assert.equal(calls[1].url.searchParams.get('category'), '["UTILITY"]');
  assert.doesNotMatch(JSON.stringify(listing), /sensitive|private|example/);
  responses.message_templates = { data: [approved], paging: { next: '/ignored', cursors: { after: 'cycle' } } };
  await assert.rejects(grant.templates(connection), unavailable);
});

isolated('dispatch compares template status, language, category, body and arguments immediately before sending', async () => {
  const { grant, connection, calls, responses } = await setup();
  let checks = 0;
  await grant.send(connection, message, async () => { checks++; });
  assert.equal(checks, 2);
  assert.deepEqual(calls.map(c => c.path), ['message_templates', 'messages']);
  assert.equal(calls[0].url.searchParams.get('name'), approved.name);
  assert.deepEqual(JSON.parse(calls[1].body).template, {
    name: approved.name, language: { code: approved.language },
    components: [{ type: 'body', parameters: [{ type: 'text', text: '31 December' }] }],
  });
  calls.length = 0;
  for (const patch of [{ status: 'PAUSED' }, { language: 'en_US' }, { category: 'MARKETING' },
    { components: [{ type: 'BODY', text: 'New {{1}}' }] }, { components: [{ type: 'BODY', text: 'New' }] }]) {
    responses.message_templates = { data: [{ ...approved, ...patch }] };
    await assert.rejects(grant.send(connection, message, recheck), invalid);
  }
  responses.message_templates = { data: [approved, approved] };
  await assert.rejects(grant.send(connection, message, recheck), invalid);
  assert.ok(calls.every(c => c.method === 'GET'));
  for (const parameters of [[], [null], [''], ['\n'], ['{{1}}'], ['a    b'], ['x'.repeat(257)], ['a', 'b']]) {
    assert.throws(() => selection({ ...message.template, parameters }), invalid);
  }
});

isolated('upload uses multipart and a fresh provider ID for images, audio, video and named documents', async () => {
  const { grant, connection, calls } = await setup();
  for (const [type, file] of [
    ['image', png],
    ['image', { filename: 'proof.jpg', mime: 'image/jpeg', bytes: Buffer.from('ffd8ffdb', 'hex') }],
    ['video', { filename: 'preview.mp4', mime: 'video/mp4', bytes: Buffer.from('\0\0\0\x18ftypisom') }],
    ['audio', { filename: 'intro.mp3', mime: 'audio/mpeg', bytes: Buffer.from('ID3') }],
    ['document', { filename: 'quote.pdf', mime: 'application/pdf', bytes: Buffer.from('%PDF-1.4') }],
  ]) {
    calls.length = 0;
    const caption = type === 'audio' ? undefined : 'Review';
    const result = await grant.send(connection, { to, type, file, caption }, recheck);
    assert.deepEqual(result, { id: 'wamid.reply' });
    assert.deepEqual(calls.map(c => c.path), ['media', 'messages']);
    assert.equal(calls[0].url.href, base + connection.phoneNumberId + '/media');
    assert.equal(calls[0].body.get('type'), file.mime);
    assert.equal(calls[0].body.get('messaging_product'), 'whatsapp');
    const uploaded = calls[0].body.get('file');
    assert.equal(uploaded.type, file.mime);
    assert.equal(uploaded.name, file.filename);
    assert.deepEqual(Buffer.from(await uploaded.arrayBuffer()), file.bytes);
    assert.equal(calls[0].headers['Content-Type'], undefined);
    assert.deepEqual(JSON.parse(calls[1].body)[type], { id: mediaId,
      ...(caption && { caption }), ...(type === 'document' && { filename: file.filename }) });
  }
});

isolated('blocked, unavailable and ambiguous media verdicts prevent upload and inbound release', async () => {
  for (const verdict of ['blocked', undefined, true, 'CLEAN', 'error', new Error('sensitive scanner trace')]) {
    const code = verdict === 'blocked' ? 'META_MEDIA_BLOCKED' : 'META_MEDIA_UNAVAILABLE';
    let scans = 0;
    const scanMedia = async bytes => {
      assert.deepEqual(bytes, png.bytes);
      scans++;
      if (verdict instanceof Error) throw verdict;
      return verdict;
    };
    const { grant, connection, calls } = await setup(a, envFor(), { scanMedia });
    const withheld = error => error.code === code && error.ambiguous === false &&
      !/sensitive|lookaside|fake-token/.test(error.stack);
    await assert.rejects(grant.send(connection, attachment, recheck), withheld);
    assert.equal(calls.length, 0);
    await assert.rejects(grant.download(connection, mediaId, recheck), withheld);
    assert.equal(scans, 2);
    assert.deepEqual(calls.map(c => c.path), [mediaId, 'download']);
  }
});

isolated('no configured scanner stops media before Graph but leaves template operations independent', async () => {
  const { grant, connection, calls } = await setup(a, envFor(), { scanMedia: null });
  await assert.rejects(grant.send(connection, attachment, recheck), denied);
  await assert.rejects(grant.download(connection, mediaId, recheck), denied);
  assert.deepEqual(calls, []);
  await grant.send(connection, message, recheck);
  assert.deepEqual(calls.map(c => c.path), ['message_templates', 'messages']);
});

isolated('outbound upload uses an immutable snapshot and rechecks authority after inspection', async () => {
  const file = { ...png, bytes: Buffer.from(png.bytes) };
  const scanMedia = async bytes => {
    assert.deepEqual(bytes, png.bytes);
    file.bytes.fill(0);
    file.filename = 'replacement.png';
    file.mime = 'application/pdf';
    return 'clean';
  };
  const { grant, connection, calls } = await setup(a, envFor(), { scanMedia });
  await grant.send(connection, { ...attachment, file }, recheck);
  const uploaded = calls[0].body.get('file');
  assert.equal(uploaded.name, png.filename);
  assert.equal(uploaded.type, png.mime);
  assert.deepEqual(Buffer.from(await uploaded.arrayBuffer()), png.bytes);
  for (const inbound of [false, true]) {
    const env = envFor();
    const h = await setup(a, env, { scanMedia: async () => {
      env.STUDIO_META_MEDIA_ENABLED = 'false';
      return 'clean';
    } });
    await assert.rejects(inbound ? h.grant.download(h.connection, mediaId, recheck) :
      h.grant.send(h.connection, attachment, recheck), denied);
    assert.deepEqual(h.calls.map(c => c.path), inbound ? [mediaId, 'download'] : []);
  }
});

isolated('media rejects unsafe names, type confusion, oversized bytes, direct links and supplied IDs before upload', async () => {
  const { grant, connection, calls } = await setup();
  for (const filename of ['.png', 'a.png\n', 'a\u202e.png', '../a.png', 'a\\b.png', 'a.pdf', 'a'.repeat(117) + '.png']) {
    assert.throws(() => validateFile({ ...png, filename }, 'image'), invalid);
  }
  for (const patch of [{ mime: 'application/pdf' }, { bytes: Buffer.from('not an image') },
    { bytes: Buffer.alloc(MAX_BYTES + 1) }, { bytes: '' }]) {
    assert.throws(() => validateFile({ ...png, ...patch }, 'image'), invalid);
  }
  for (const patch of [{ mediaId }, { link: url }, { type: 'video' }, { type: 'audio' }, { caption: 'x'.repeat(1025) }]) {
    await assert.rejects(grant.send(connection, { ...attachment, ...patch }, recheck), invalid);
  }
  assert.equal(calls.length, 0);
});

isolated('download is phone-scoped, follows only the matching Meta attachment and verifies the exact content hash', async () => {
  const { grant, connection, calls, responses } = await setup();
  for (const format of ['hex', 'base64']) {
    calls.length = 0;
    responses[mediaId].sha256 = hash(format);
    assert.deepEqual(await grant.download(connection, mediaId), { bytes: png.bytes, mime: png.mime });
    assert.deepEqual(calls.map(c => c.url.href), [base + mediaId + '?phone_number_id=' + connection.phoneNumberId, url]);
    for (const call of calls) {
      assert.equal(call.method, 'GET');
      assert.equal(call.redirect, 'error');
      assert.equal(call.headers.Authorization, 'Bearer ' + token);
      assert.equal(call.cache, 'no-store');
    }
  }
});

isolated('reject mismatched metadata, ambiguous media URLs, redirects and malformed media without leaking provider data', async () => {
  const { grant, connection, calls, responses } = await setup();
  const info = responses[mediaId];
  for (const patch of [{ url: url.replace('.com/', '.com.invalid/') }, { url: url.replace('https:', 'http:') },
    { url: url.replace('lookaside', 'u:p@lookaside') }, { url: url.replace(mediaId, '998877') },
    { url: url + '&mid=888881' }, { id: '000000' }, { file_size: MAX_BYTES + 1 }, { mime_type: 'text/html' }]) {
    responses[mediaId] = { ...info, ...patch };
    await assert.rejects(grant.download(connection, mediaId), unavailable);
  }
  assert.ok(calls.every(c => c.path === mediaId));
  responses[mediaId] = { ...info, sha256: 'a'.repeat(64) };
  await assert.rejects(grant.download(connection, mediaId), unavailable);
  responses[mediaId] = info;
  for (const fetch of [
    () => Response.redirect('https://invalid.test'),
    () => new Response(Buffer.alloc(png.bytes.length + 1), { headers: { 'content-type': png.mime } }),
    () => new Response(png.bytes, { headers: { 'content-type': 'text/html' } }),
    () => { throw new Error(token + ' ' + url); },
  ]) {
    responses.download = fetch;
    await assert.rejects(grant.download(connection, mediaId), error =>
      error.code === 'META_UNAVAILABLE' && !/fake-token|lookaside/.test(error.stack));
  }
});

isolated('opt-out, revoked grant, changed permissions and feature flags stop the second provider operation', async () => {
  for (const input of [attachment, message]) {
    const { grant, connection, calls } = await setup();
    let checks = 0;
    await assert.rejects(grant.send(connection, input, async () => {
      if (++checks === 2) throw Object.assign(new Error('stopped'), { ambiguous: false });
    }), /stopped/);
    assert.deepEqual(calls.map(c => c.path), [input === attachment ? 'media' : 'message_templates']);
  }
  const { grant, connection, calls, responses, env, expire } = await setup();
  const before = responses[mediaId];
  responses[mediaId] = () => { env.STUDIO_META_MEDIA_ENABLED = 'false'; return Response.json(before); };
  await assert.rejects(grant.download(connection, mediaId, recheck), denied);
  assert.deepEqual(calls.map(c => c.path), [mediaId]);
  env.STUDIO_META_MEDIA_ENABLED = 'true';
  responses.media = () => { expire(); return Response.json({ id: mediaId }); };
  await assert.rejects(grant.send(connection, attachment, recheck), { code: 'META_REVOKED' });
  assert.deepEqual(calls.map(c => c.path), [mediaId, 'media']);
});

isolated('new capabilities default off, require the send policy callback and never work in the one-shot test run', async () => {
  const { grant, connection, env, calls } = await setup();
  await assert.rejects(grant.send(connection, message), denied);
  await assert.rejects(grant.send(connection, attachment), denied);
  const block = async () => {
    await assert.rejects(grant.templates(connection), denied);
    await assert.rejects(grant.download(connection, mediaId), denied);
    for (const input of [message, attachment]) await assert.rejects(grant.send(connection, input, recheck), denied);
  };
  delete env.STUDIO_META_MEDIA_ENABLED;
  delete env.STUDIO_META_TEMPLATES_ENABLED;
  await block();
  env.STUDIO_META_MEDIA_ENABLED = env.STUDIO_META_TEMPLATES_ENABLED = 'true';
  env.STUDIO_META_TEST_RUN = 'true';
  await block();
  assert.equal(calls.length, 0);
});
