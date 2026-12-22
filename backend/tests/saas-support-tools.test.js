const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Types: { ObjectId } } = require('mongoose');

test('Support tools inspect authorized records and recover only an already expired seat', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'requires a disposable loopback replica set',
}, async t => {
  await require('./platformRegistry').startRegistry(t);
  process.env.SAAS_ENABLED = process.env.STUDIO_AI_SUPPORT_ENABLED = 'true';
  process.env.JWT_SECRET = randomUUID();
  require('../saas/tenantModels').installTenantModels();
  const { Account, Workspace, Membership, Invitation } = require('../saas/models');
  const { workspaceDatabase, runInWorkspace } = require('../saas/tenantContext');
  const { resolveSession } = require('../saas/access');
  const { SupportAudit } = require('../saas/supportCore');
  const { createShareToken } = require('../saas/publicTokens');
  const { tokenHash } = require('../utils/quoteLifecycle');
  const service = require('../saas/service');
  const { runTool, authorizeTool } = require('../saas/supportTools');
  const Invoice = require('../models/Invoice');
  const Quote = require('../models/Quotation');
  const Project = require('../models/StudioProject');
  const User = require('../models/User');
  const Image = require('../models/StudioProfileImage');
  const Asset = require('../models/AssetRecord');
  const Session = require('../models/AdminSession');

  const future = new Date(Date.now() + 86400000), past = new Date(Date.now() - 600000);
  async function studio() {
    const id = new ObjectId();
    return Workspace.create({ _id: id, state: 'active', databaseName: workspaceDatabase(id),
      name: 'QA', slug: 'qa-' + id, ownerAccountId: new ObjectId(), trialEndsAt: future, planId: 'studio', seatLimit: 2, seatsReserved: 2 });
  }
  async function member(workspace, role = 'owner', moduleAccess = null) {
    const id = role === 'owner' ? workspace.ownerAccountId : new ObjectId();
    const email = id + '@example.test', firstName = 'QA';
    const account = await Account.create({ _id: id, email, firstName, passwordHash: randomUUID() });
    const local = await User.create({ firstName, email, role: 'admin', password: randomUUID(), studioOwner: role === 'owner', moduleAccess });
    const membership = await Membership.create({ accountId: id, workspaceId: workspace._id, localUserId: local._id, role });
    const { token, user } = await service.issueSession(account, workspace, membership, {});
    const saas = await resolveSession(token);
    return { user, saas, sessionId: saas.decoded.sid, helpScope: { workspaceId: workspace._id, accountId: id },
      headers: { authorization: 'Bearer ' + token } };
  }
  const invitation = (workspace, expiresAt = past) => Invitation.create({
    workspaceId: workspace._id, state: 'pending', email: randomUUID() + '@example.test',
    role: 'staff', expiresAt, tokenHash: randomUUID(),
  });
  const [first, other] = await Promise.all([studio(), studio()]);
  const foreign = await runInWorkspace(other, async () => {
    await member(other);
    const stale = await invitation(other);
    const invoice = await Invoice.create({ invoiceDate: past, documentNumber: 'INV-OTHER-1', clientName: 'private', status: 'Paid', documentStatus: 'Sent', advancePaid: 10, total: 10 });
    return { invoice, stale, token: createShareToken() };
  });
  await runInWorkspace(first, async () => {
    const req = await member(first), stale = await invitation(first);
    const opts = { kind: 'refresh', module: 'team', issueId: String(new ObjectId()), canRepair: true };
    const run = (kind, module, recordId, actor = req) => runTool(actor, { kind, module, recordId, issueId: opts.issueId });
    await t.test('fails closed outside the active studio, when disabled, or when auditing is down', async () => {
      assert.equal(await authorizeTool(req, opts), true);
      assert.equal((await runInWorkspace(other, () => runTool(req, opts))).state, 'unresolved');
      assert.equal((await runInWorkspace(null, () => runTool(req, opts))).state, 'unresolved');
      assert.equal((await runTool(req, { ...opts, canRepair: false })).state, 'unresolved');
      assert.equal((await runTool(req, { ...opts, kind: 'delete' })).state, 'unresolved');
      process.env.STUDIO_AI_SUPPORT_ENABLED = 'false';
      assert.equal((await runTool(req, opts)).state, 'unresolved');
      process.env.STUDIO_AI_SUPPORT_ENABLED = 'true';
      const spy = t.mock.method(SupportAudit, 'create', async () => { throw new Error('offline'); });
      assert.equal((await runTool(req, opts)).state, 'unresolved');
      spy.mock.restore();
      assert.equal((await Invitation.findById(stale._id)).state, 'pending');
    });
    await t.test('concurrent recoveries release exactly one reservation, verify state and leave other studios alone', async () => {
      const results = await Promise.all([runTool(req, opts), runTool(req, opts)]);
      assert.equal(results.filter(r => r.state === 'verified' && r.action).length, 1, JSON.stringify(results));
      assert.equal((await runTool(req, opts)).state, 'checked');
      assert.equal((await Invitation.findById(stale._id)).state, 'expired');
      assert.equal((await Workspace.findById(first._id)).seatsReserved, 1);
      assert.equal((await Membership.findById(req.saas.membership._id)).state, 'active');
      assert.equal((await Invitation.findById(foreign.stale._id)).state, 'pending');
      assert.equal((await Workspace.findById(other._id)).seatsReserved, 2);
      assert.equal(await SupportAudit.countDocuments({ accountId: first.ownerAccountId, workspaceId: first._id,
        target: String(stale._id), action: 'support.invitation.expire', outcome: 'verified' }), 1);
    });
    await t.test('valid or accepting invitations and uncertain results cannot be reported as fixed', async () => {
      const valid = await invitation(first, future);
      await Workspace.updateOne({ _id: first._id }, { seatsReserved: 2 });
      assert.equal((await runTool(req, opts)).state, 'unresolved');
      await Invitation.updateOne({ _id: valid._id }, { state: 'accepting', expiresAt: past });
      assert.equal((await runTool(req, opts)).state, 'unresolved');
      await Invitation.updateOne({ _id: valid._id }, { state: 'pending' });
      const spy = t.mock.method(service, 'releaseInvitation', async () => 1);
      assert.equal((await runTool(req, opts)).state, 'unresolved');
      assert.equal(spy.mock.callCount(), 1);
      spy.mock.restore();
      const timeout = t.mock.method(service, 'releaseInvitation', async () => { throw new Error('unknown commit'); });
      const failed = await runTool(req, opts);
      assert.equal(failed.state, 'unresolved');
      assert.match(failed.action, /Attempted/);
      assert.equal(timeout.mock.callCount(), 1);
      timeout.mock.restore();
      const submit = SupportAudit.create.bind(SupportAudit);
      const revoke = t.mock.method(SupportAudit, 'create', async entry => {
        if (entry.action === 'support.invitation.expire' && entry.outcome === 'started')
          await Membership.updateOne({ _id: req.saas.membership._id }, { role: 'admin' });
        return submit(entry);
      });
      assert.equal((await runTool(req, opts)).state, 'unresolved');
      assert.equal((await Invitation.findById(valid._id)).state, 'pending');
      revoke.mock.restore();
      await Membership.updateOne({ _id: req.saas.membership._id }, { role: 'owner' });
      assert.equal((await Workspace.findById(first._id)).seatsReserved, 2);
    });
    const shareToken = createShareToken(), shareTokenHash = tokenHash(shareToken);
    const invoice = await Invoice.create({ invoiceDate: past, clientName: 'private', documentNumber: 'INV-001', documentStatus: 'Sent', total: 1234,
      shareToken, shareTokenHash, testCheckout: { balance: { orderId: 'order_private', keyId: 'key_private', editVersion: 0 } } });
    await t.test('scoped invoice lookup by number or id, no duplicate, arbitrary or cross-tenant lookup, no payment mutation', async () => {
      const get = id => run('payment', 'invoices', id);
      assert.equal((await get()).needsRecord, true);
      const before = await Invoice.findById(invoice._id).select('+testCheckout').lean();
      const result = await get('#INV-001');
      assert.match(result.answer, /without a matching receipt/);
      assert.doesNotMatch(JSON.stringify(result), /order_private|key_private|1234|INV-001/);
      assert.deepEqual(await get(String(invoice._id)), result);
      assert.deepEqual(await Invoice.findById(invoice._id).select('+testCheckout').lean(), before);
      const missing = await get('INV-404');
      for (const id of ['INV-OTHER-1', String(foreign.invoice._id), { $ne: null }, 'https://invalid.test/', shareToken])
        assert.deepEqual(await get(id), missing);
      await Invoice.create({ invoiceDate: past, clientName: 'other', documentNumber: 'INV-001' });
      assert.deepEqual(await get('INV-001'), missing);
      await Invoice.updateOne({ _id: invoice._id }, { testCheckout: { installment: { reservation: 'reserved', startedAt: new Date() } } });
      assert.equal((await get(String(invoice._id))).state, 'waiting');
      await Invoice.updateOne({ _id: invoice._id }, { status: 'Paid', advancePaid: 1234 });
      assert.equal((await get(String(invoice._id))).state, 'checked');
    });
    await t.test('invoice, project and quote checks apply visibility, token binding, expiry and acceptance separately', async () => {
      const check = (id, module = 'quotes') => run('link', module, id);
      assert.equal((await check(String(invoice._id), 'invoices')).state, 'checked');
      await Invoice.updateOne({ _id: invoice._id }, { 'clientLinkOptions.showPayments': false });
      assert.equal((await check(String(invoice._id), 'invoices')).state, 'unresolved');
      const project = await Project.create({ name: 'Project', contactId: new ObjectId() });
      const id = String(new ObjectId());
      await Quote.collection.insertOne({ _id: new ObjectId(id), documentNumber: 'Q-1', status: 'Accepted',
        studioProjectId: project._id, shareToken, shareTokenHash });
      assert.equal((await check(String(project._id), 'projects')).state, 'checked');
      assert.equal((await check('Q-1')).state, 'checked');
      await Quote.updateOne({ _id: id }, { status: 'Sent', validUntil: new Date(0) });
      assert.match((await check(id)).answer, /deadline/);
      await Quote.updateOne({ _id: id }, { linkExpiresAt: past });
      assert.match((await check(id)).answer, /expired/);
      await Quote.updateOne({ _id: id }, { linkRevokedAt: past });
      assert.match((await check(id)).answer, /revoked/);
      await Quote.updateOne({ _id: id }, { linkRevokedAt: null, linkExpiresAt: future,
        shareToken: foreign.token, shareTokenHash: tokenHash(foreign.token) });
      assert.match((await check(id)).answer, /couldn’t confirm an active link/);
      assert.equal((await Quote.findById(id).select('+shareToken')).shareToken, foreign.token);
      const audits = JSON.stringify(await SupportAudit.find().lean());
      for (const secret of [shareToken, shareTokenHash, foreign.token, 'order_private', 'key_private', '@example.test'])
        assert.equal(audits.includes(secret), false);
    });
    await t.test('upload checks distinguish local metadata from unsupported gallery and job data', async () => {
      const image = await Image.create({ mimeType: 'image/jpeg', data: Buffer.from('local'), uploadedBy: req.user.id });
      const asset = await Asset.create({ label: 'Asset', storageLocation: 'local', backupStatus: 'Needs attention' });
      assert.equal((await run('upload', 'settings', String(image._id))).state, 'checked');
      assert.match((await run('upload', 'data', String(asset._id))).answer, /needs attention/);
      assert.match((await run('upload', 'galleries')).answer, /can’t check a storage quota/);
      const storage = t.mock.method(require('../routes/documentCoverRoutes'), 'cloudinaryReady', () => false);
      assert.match((await run('upload', 'quotes')).answer, /storage is not configured/);
      storage.mock.restore();
    });
    await t.test('team chat guidance checks both chat and project grants without opening messages', async () => {
      const teammate = await member(first, 'staff', ['teamChat']);
      const contributor = await member(first, 'staff', ['teamChat', 'projects']);
      assert.match((await run('permission', 'team-chat', null, teammate)).answer, /require Projects/);
      assert.match((await run('permission', 'team-chat', null, contributor)).answer, /Only owners and administrators/);
    });
    await t.test('access checked again for restricted modules, plan, membership and session revocation', async () => {
      const staff = await member(first, 'staff', ['production']);
      assert.equal(await authorizeTool(staff, opts), false);
      assert.match((await run('permission', 'invoices', null, staff)).answer, /does not include/);
      assert.match((await run('permission', 'team-chat', null, staff)).answer, /does not include/);
      assert.equal((await run('payment', 'invoices', String(invoice._id), staff)).state, 'unresolved');
      assert.equal(await authorizeTool(staff, { kind: 'link', module: 'quotes' }), false);
      const admin = await member(first, 'admin');
      assert.equal(await authorizeTool(admin, opts), false);
      assert.equal(await authorizeTool(admin, { kind: 'payment', module: 'invoices' }), true);
      await User.updateOne({ _id: admin.user.id }, { moduleAccess: ['production'] });
      assert.equal(await authorizeTool(admin, { kind: 'payment', module: 'invoices' }), false);
      await Membership.updateOne({ _id: staff.saas.membership._id }, { state: 'removed' });
      assert.equal(await authorizeTool(staff, { kind: 'permission' }), false);
      await Workspace.updateOne({ _id: first._id }, { trialEndsAt: past });
      const updated = { ...req, saas: await resolveSession(req.headers.authorization.slice(7)) };
      assert.equal(await authorizeTool(updated, opts), false);
      assert.match((await run('permission', 'invoices', null, updated)).answer, /read-only/);
      await Session.updateOne({ _id: req.sessionId }, { revokedAt: new Date() });
      assert.equal(await authorizeTool(updated, { kind: 'payment', module: 'invoices' }), false);
    });
  });
});
