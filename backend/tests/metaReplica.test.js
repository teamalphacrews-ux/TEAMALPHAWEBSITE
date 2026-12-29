'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { optedIn, isolatedRegistry } = require('./metaReplicaFixture');

const hex = bytes => randomBytes(bytes).toString('hex');

function grants(assets, keys, active) {
  const appId = '888888';
  const { portfolioId, businessAccountId, phoneNumberId, displayPhone } = assets;
  const responses = {
    access_token: { access_token: 'fixture-token' },
    debug_token: { data: { app_id: appId, is_valid: true,
      scopes: ['whatsapp_business_management', 'whatsapp_business_messaging'] } },
    [businessAccountId]: { id: businessAccountId, owner_business_info: { id: portfolioId }, account_review_status: 'APPROVED' },
    phone_numbers: { data: [{ id: phoneNumberId }] },
    [phoneNumberId]: { id: phoneNumberId, display_phone_number: displayPhone, is_on_biz_app: true, platform_type: 'CLOUD_API' },
    subscribed_apps: { success: true },
    messages: { messaging_product: 'whatsapp', messages: [{ id: 'wamid.outgoing' }] },
  };
  return require('../services/metaGrant').createMetaGrant({
    env: { STUDIO_META_APP_ID: appId, STUDIO_META_APP_SECRET: 'fixture-secret',
      STUDIO_META_KEYS: JSON.stringify(keys), STUDIO_META_KEY_ID: active },
    transport: async url => Response.json(responses[new URL(url).pathname.split('/').at(-1)]),
  });
}

test('disposable replica enforces tenant reservations, encrypted credentials and independent inboxes', {
  skip: !optedIn && 'Requires explicit opt-in and a disposable local replica executable', timeout: 60000,
}, async t => {
  const { mongoose, registry } = await isolatedRegistry(t);
  const { runInWorkspace, workspaceDatabase } = require('../saas/tenantContext');
  const { simulatedAssets } = require('../services/metaConnect');
  const { createMetaInbox } = require('../services/metaInbox');
  const { Credential } = require('../saas/metaRegistry').registryModels(mongoose);
  const studio = (_id = hex(12)) => ({ _id, databaseName: workspaceDatabase(_id), ownerAccountId: hex(12), resetRevision: 0 });
  const a = studio(), b = studio();
  const assets = simulatedAssets(a._id);
  const now = Date.now();
  const inbox = createMetaInbox({ clock: () => now + 5000 });
  const keys = { first: randomBytes(32).toString('base64'), second: randomBytes(32).toString('base64') };

  async function prepare(id, selected) {
    const generation = hex(16);
    const proof = { sessionHash: hex(32), stateHash: hex(32) };
    const mode = 'coexistence';
    const lease = { ...proof, mode, generation, state: 'pending', expiresAt: new Date(now + 300000),
      history: false, acknowledgedAt: now };
    await registry.begin(id, lease, now);
    await assert.rejects(registry.claim(id, { ...proof, sessionHash: hex(32) }, now), { code: 'META_CONFLICT' });
    assert.equal((await registry.claim(id, proof, now)).state, 'verifying');
    await assert.rejects(registry.claim(id, proof, now), { code: 'META_CONFLICT' });
    const provider = grants(selected, keys, 'first');
    const verified = await provider.verify({ studioId: id, mode, generation, code: 'fixture-code', ...selected });
    const { sealed, ...verifiedAssets } = verified;
    assert.deepEqual(verifiedAssets, selected);
    return { generation, provider, sealed, reserve: () => registry.reserve(id, generation, verifiedAssets, sealed, now) };
  }

  const directory = mongoose.connection.db.collection('saas_meta_bindings');
  const batch = work => Credential.db.transaction(work, {
    readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' },
  });
  // Hold an old snapshot while a second session retires the binding. A
  // read-only precondition would keep matching that old snapshot. The real
  // write forces a conflict, and the driver's retry must observe retirement.
  async function retireBeforeFence(binding, retire) {
    let retired = false;
    const result = await batch(async session => {
      if (!retired) {
        const stale = await directory.findOne({ _id: binding.studioId }, { session });
        assert.equal(stale.state, 'active');
        assert.equal(stale.generation, binding.generation);
        await retire();
        retired = true;
      }
      return registry.fenceIntake(binding, session);
    });
    assert.equal(retired, true);
    assert.equal(result, false);
  }

  const binding = await runInWorkspace(a, async () => {
    await inbox.ready();
    const { generation, provider, sealed, reserve } = await prepare(a._id, assets);
    const row = await reserve();
    assert.equal(row.state, 'activating');
    assert.equal(row.expiresAt, undefined);
    assert.equal((await registry.lookup(assets.businessAccountId, assets.phoneNumberId))._id, a._id);
    assert.equal(await registry.credential(a._id, generation), sealed);
    const raw = await Credential.collection.findOne({ _id: generation });
    assert.deepEqual(Object.keys(raw).sort(), ['_id', 'sealed']);
    assert.equal(raw.sealed, sealed);
    assert.equal((await Credential.findById(generation).lean()).sealed, undefined);
    const route = await mongoose.connection.db.collection('saas_meta_bindings').findOne({ _id: a._id });
    assert.doesNotMatch(JSON.stringify(route), /sealed|stateHash|sessionHash/);
    assert.doesNotMatch(JSON.stringify({ raw, route }), /fixture-(token|secret|code)/);
    const active = { ...row, studioId: a._id };
    await assert.rejects(registry.fenceIntake(active), { code: 'META_SANDBOX' });
    assert.equal(await batch(session => registry.fenceIntake(active, session)), true);
    assert.equal((await directory.findOne({ _id: a._id })).intakeRevision, 1);
    await provider.activate({ ...active, sealed });
    await registry.activate(a._id, generation);
    assert.equal((await registry.get(a._id)).intakeRevision, undefined);
    await assert.rejects(batch(async session => {
      assert.equal(await registry.fenceIntake(active, session), true);
      throw new Error('Abort this batch');
    }), /Abort this batch/);
    for (const mismatch of [{ generation: hex(16) }, { phoneNumberId: '11111' }, { mode: 'new' }]) {
      assert.equal(await batch(session => registry.fenceIntake({ ...active, ...mismatch }, session)), false);
    }
    assert.equal((await directory.findOne({ _id: a._id })).intakeRevision, 1);
    const rotating = grants(assets, keys, 'second');
    const next = rotating.rotate({ ...active, sealed });
    await registry.rewrap(a._id, generation, sealed, next);
    await assert.rejects(registry.rewrap(a._id, generation, sealed, next), { code: 'META_CONFLICT' });
    const restarted = grants(assets, { second: keys.second }, 'second');
    assert.equal(restarted.check({ ...active, sealed: await registry.credential(a._id, generation) }), true);
    const change = { field: 'messages', value: { messaging_product: 'whatsapp',
      metadata: { phone_number_id: assets.phoneNumberId },
      messages: [{ from: '12025550123', id: 'wamid.incoming', type: 'text', text: { body: 'Synthetic enquiry' },
        timestamp: String(Math.floor(now / 1000) + 1) }] } };
    await inbox.receive(active, change);
    await inbox.receive(active, change);
    const { threads } = await inbox.list(active);
    assert.equal(threads.length, 1);
    assert.equal(threads[0].messages.length, 1);
    assert.equal(threads[0].unread, 1);
    const reply = { requestId: hex(16), actorId: a.ownerAccountId, text: 'Synthetic reply', version: threads[0].version };
    let sends = 0;
    const respond = () => inbox.send(active, threads[0].id, reply, async input => {
      sends++;
      return restarted.send({ ...active, sealed: await registry.credential(a._id, generation) }, input);
    });
    assert.equal((await respond()).status, 'accepted');
    assert.equal((await respond()).duplicate, true);
    assert.equal(sends, 1);
    return active;
  });

  await runInWorkspace(b, async () => {
    await inbox.ready();
    await assert.rejects(inbox.list(binding), { code: 'META_INBOX_SCOPE' });
    await assert.rejects(batch(session => registry.fenceIntake(binding, session)), { code: 'META_SANDBOX' });
    await assert.rejects(registry.credential(a._id, binding.generation), { code: 'META_SANDBOX' });
    await assert.rejects(registry.credential(b._id, binding.generation), { code: 'META_CONFLICT' });
    const other = simulatedAssets(b._id);
    for (const field of ['businessAccountId', 'phoneNumberId']) {
      const pending = await prepare(b._id, { ...other, [field]: assets[field] });
      await assert.rejects(pending.reserve(), { code: 11000 });
      assert.equal((await registry.get(b._id)).state, 'verifying');
      assert.equal(await Credential.countDocuments(), 0);
      await registry.abandon(b._id, pending.generation);
    }
    const distinct = await prepare(b._id, other);
    const row = await distinct.reserve();
    await distinct.provider.activate({ ...row, studioId: b._id, sealed: distinct.sealed });
    await registry.activate(b._id, row.generation);
    const active = { ...row, studioId: b._id };
    assert.deepEqual((await inbox.list(active)).threads, []);
    await retireBeforeFence(active, () => registry.attention(b._id, row.generation));
    assert.equal((await registry.get(b._id)).state, 'attention');
    await registry.disconnect(b._id, row.generation);
  });

  await runInWorkspace(a, async () => {
    assert.equal((await registry.get(a._id)).state, 'active');
    await assert.rejects(registry.disconnect(a._id, hex(16)), { code: 'META_CONFLICT' });
    await retireBeforeFence(binding, () => registry.disconnect(a._id, binding.generation));
    assert.equal(await registry.get(a._id), null);
    assert.equal(await registry.lookup(assets.businessAccountId, assets.phoneNumberId), null);
    assert.equal(await Credential.countDocuments(), 0);
  });
});
