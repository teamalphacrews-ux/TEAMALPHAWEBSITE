// Fixed support operations. Neither a model nor the client supplies a query, path or action.
const { currentWorkspace } = require('./tenantContext');
const { readToken, resolveSession, validId, requestAllowed } = require('./access');
const { enabled, SupportAudit, accessStamp } = require('./supportCore');
const { accessStatus, planLimits } = require('./plans');
const { requiresSetup } = require('./setupAccess');
const { Membership, Invitation, Workspace } = require('./models');
const modules = require('../utils/moduleAccess');
const { createSessionVerifier } = require('../services/studioSecurity');
const { linkIsActive } = require('../utils/documentDefaults');
const { tokenHash, expired } = require('../utils/quoteLifecycle');
const { isShareToken, parseShareWorkspaceId } = require('./publicTokens');

const verifySession = createSessionVerifier();
const unresolved = answer => ({ state: 'unresolved', answer });
const checked = answer => ({ state: 'checked', answer });
const unavailable = () => unresolved('I couldn’t confirm this record in your studio. Check the number in your workspace or ask support to review it.');
const blocked = () => unresolved('I couldn’t confirm access for this check. Reopen Help from the right studio or ask your studio owner.');
const failed = () => unresolved('I couldn’t verify the result. Ask support to review it before trying again.');
const reference = input => {
  if (typeof input !== 'string') return '';
  const value = input.trim().replace(/^#/, '');
  return /^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/.test(value) ? value : '';
};
const aliases = new Map(Object.entries({
  invoice: 'invoices', quote: 'quotations', quotes: 'quotations', quotation: 'quotations',
  project: 'projects', gallery: 'galleries', 'team-chat': 'teamChat', tasks: 'production', workspace: 'team', leads: 'enquiries',
}));
const normalize = name => aliases.get(name) || (modules.MODULE_IDS.includes(name) ? name : '');
const allowed = (ctx, method, path) =>
  requestAllowed(ctx.saas.membership.role, method, path) &&
  modules.requestAllowed(ctx.user, { saas: ctx.saas, method, originalUrl: path });
const owner = ctx => ctx.saas.membership.role === 'owner' && ctx.user.studioOwner === true &&
  String(ctx.saas.workspace.ownerAccountId) === String(ctx.saas.account._id);

// Do not trust a saved conversation, an old role in a JWT or the active page alone.
async function context(req) {
  const scope = req.helpScope, workspace = currentWorkspace();
  if (!enabled() || !workspace || !scope || !req.user || !req.saas || !req.sessionId ||
      String(scope.workspaceId) !== workspace._id) return null;
  const token = readToken(req);
  const saas = await resolveSession(token);
  if (!saas || String(saas.account._id) !== String(scope.accountId) ||
      String(saas.workspace._id) !== workspace._id || saas.workspace.databaseName !== workspace.databaseName ||
      saas.workspace.resetCleanupPending || String(saas.membership.localUserId) !== req.user.id) return null;
  const user = await require('../models/User').findById(req.user.id)
    .select('role accountDisabled studioOwner moduleAccess +sessionVersion');
  if (user?.role !== 'admin' || user.accountDisabled) return null;
  const session = await verifySession({ token, decoded: saas.decoded, user, touch: false });
  if (!session || String(session._id) !== req.sessionId) return null;
  const ctx = { saas, user: { id: String(user._id), role: user.role, ...modules.accessPayload(user) } };
  return accessStamp(ctx) === accessStamp(req) ? ctx : null;
}

async function uniqueDocument(Model, ref, fields) {
  const filter = validId(ref) ? { _id: ref } : { documentNumber: ref };
  const rows = await Model.find(filter).select(fields).limit(2).lean();
  return rows.length === 1 ? rows[0] : null;
}

async function payment({ ref, audit }) {
  const invoice = await uniqueDocument(require('../models/Invoice'), ref,
    'documentStatus status total advancePaid editVersion +testCheckout');
  if (!invoice) return unavailable();
  await audit('invoice.sync', invoice._id, 'checked');
  const caution = ' Don’t ask your client to pay again.';
  if (invoice.documentStatus !== 'Sent' || invoice.status === 'Cancelled')
    return unresolved('This invoice is not open for collection. Ask support to trace the reported payment.' + caution);
  if (invoice.status === 'Paid' && invoice.advancePaid >= invoice.total && invoice.total > 0)
    return checked('The saved invoice already shows paid. After saving any edits, reopen it to check the display.' + caution);

  // Only local test checkout records exist. A reservation or order alone never proves capture.
  const checkout = invoice.testCheckout;
  const orders = [checkout?.installment, checkout?.balance].filter(Boolean);
  const receipts = checkout?.receipts || [];
  const hasReceipt = receipts.some(r => r.paymentId && r.orderId && r.keyId && r.receivedAt && r.amountPaise > 0);
  if (orders.some(order => order.orderId && (order.editVersion !== invoice.editVersion ||
      receipts.some(r => r.orderId === order.orderId && r.keyId === order.keyId))))
    return unresolved('The stored test checkout reference and current invoice are out of sync. Ask support to review them.' + caution);
  if (orders.some(order => order.orderId))
    return unresolved('A test checkout order exists without a matching receipt. I can’t confirm a bank payment from it. Ask support to check the discrepancy.' + caution);
  if (orders.some(order => order.reservation && Date.now() - order.startedAt < 30000))
    return { state: 'waiting', answer: 'Test checkout is starting. No receipt is confirmed yet. Check the invoice again in a moment.' + caution };
  if (hasReceipt)
    return unresolved('The invoice has a test receipt and still shows pending. A test receipt does not confirm a real transfer. Ask support to compare the records.' + caution);
  if (invoice.advancePaid > 0)
    return unresolved('A payment is recorded, but the invoice still shows a balance. Ask support to compare the payment and invoice records.' + caution);
  return unresolved('The invoice still shows pending. I found no matching checkout receipt here. A direct bank or UPI transfer needs separate verification.' + caution);
}

const linkFields = 'status documentStatus linkRevokedAt linkExpiresAt validUntil expiryEnabled clientLinkOptions.showPayments +shareToken +shareTokenHash';
async function link({ ctx, ref, module, audit }) {
  const invoice = module === 'invoices';
  let document;
  if (module === 'projects' && validId(ref)) {
    if (!await require('../models/StudioProject').exists({ _id: ref })) return unavailable();
    const rows = await require('../models/Quotation').find({ studioProjectId: ref, status: 'Accepted' })
      .select(linkFields).limit(2).lean();
    if (rows.length !== 1) return unavailable();
    document = rows[0];
  } else {
    document = await uniqueDocument(invoice ? require('../models/Invoice') : require('../models/Quotation'), ref, linkFields);
  }
  if (!document) return unavailable();
  await audit(invoice ? 'invoice.link' : 'quotation.link', document._id, 'checked');
  if (!linkIsActive(document))
    return unresolved(document.linkRevokedAt
      ? 'This document’s client link was revoked. Review its sharing settings before creating another link.'
      : 'This document’s client link has expired. Review its expiry in the document’s sharing settings.');
  if (invoice ? document.documentStatus !== 'Sent' || document.status === 'Cancelled' ||
      document.clientLinkOptions?.showPayments === false : !['Sent', 'Accepted'].includes(document.status))
    return unresolved('This document’s current status or sharing settings prevent client access. Review the document before sharing.');
  const token = document.shareToken;
  if (!isShareToken(token) || parseShareWorkspaceId(token) !== String(ctx.saas.workspace._id) ||
      tokenHash(token) !== document.shareTokenHash)
    return unresolved('I couldn’t confirm an active link for this document. Open Share to review the current link. No link was changed or sent.');
  if (!invoice && document.status === 'Sent' && expired(document))
    return unresolved('The quote is viewable, but its acceptance deadline has passed. Review the deadline in Quote settings.');
  return checked('The current link is active in this studio. Check that the client has the latest link from Share. I can’t see the link they opened.');
}

async function upload({ ctx, module, ref, audit }) {
  if (module === 'data' && validId(ref)) {
    const asset = await require('../models/AssetRecord').findOne({ _id: ref, archived: false }).select('backupStatus').lean();
    if (!asset) return unavailable();
    await audit('asset.backup', asset._id, 'checked');
    const status = { 'Needs attention': 'needs attention', Verified: 'is marked verified', Pending: 'is pending' };
    const label = Object.hasOwn(status, asset.backupStatus) ? status[asset.backupStatus] : 'is unknown';
    return unresolved('The backup record ' + label + '. It does not confirm an upload or preview job. Keep the original file and ask support to check it.');
  }
  if (module === 'settings' && validId(ref)) {
    const image = await require('../models/StudioProfileImage').exists({ _id: ref, uploadedBy: ctx.user.id });
    if (!image) return unavailable();
    await audit('profile.image', image._id, 'checked');
    return checked('Your studio profile image record exists. Check the image in Settings. I can’t verify the display on your device.');
  }
  if (module === 'settings') return unresolved('Studio profile images have a 2 MB limit. Keep the original and check the file size. I couldn’t verify this upload.');
  if (module === 'quotations' || module === 'invoices') {
    if (!allowed(ctx, 'POST', '/api/studio/document-covers') || accessStatus(ctx.saas.workspace) === 'read_only')
      return unresolved('Your current workspace access restricts cover uploads. Keep the original and ask your studio owner to review access.');
    if (!require('../routes/documentCoverRoutes').cloudinaryReady())
      return unresolved('Document cover storage is not configured. Keep the original and ask support to review the upload setup.');
    return unresolved('Document covers must be JPEG, PNG or WebP up to 8 MB. Keep the original. I couldn’t verify this upload.');
  }
  if (module !== 'galleries')
    return unresolved('I can’t verify an upload or preview job from this page. Keep the original and ask support to review the stalled upload.');
  return unresolved('Gallery processing is unavailable for independent studios. I can’t check a storage quota, upload or preview job here. Keep your originals and ask support to review the stalled upload.');
}

const createPaths = new Map(Object.entries({
  invoices: '/api/invoices', quotations: '/api/studio/quotations', projects: '/api/studio-projects',
  contacts: '/api/contacts', enquiries: '/api/leads', finance: '/api/finance',
  production: '/api/tasks', calendar: '/api/calendar', crew: '/api/photographers',
  settings: '/api/studio/settings', data: '/api/studio/assets', team: '/api/saas/invitations',
}));
async function permission({ ctx, module }) {
  const { workspace, membership } = ctx.saas;
  if (requiresSetup(workspace)) return checked('This studio still needs setup. The studio owner can finish setup to unlock workspace features.');
  if (module === 'team' && !owner(ctx)) return checked('Only the studio owner can send team invitations. Ask the owner to open Workspace & plan.');
  if (module && !modules.hasModule(ctx.user, module))
    return checked('Your studio role does not include this module. Ask your studio owner to review Team & access.');
  if (module === 'galleries') return checked('Gallery processing is unavailable for independent studios. Changing your role won’t enable it.');
  if (accessStatus(workspace) === 'read_only')
    return checked('This studio is read-only. The owner can review the subscription in Workspace & plan. Creating and editing records are unavailable.');
  if (createPaths.has(module) && !allowed(ctx, 'POST', createPaths.get(module)))
    return checked('Your current role restricts changes in this module. Ask your studio owner to review your access.');
  if (module === 'team' && workspace.seatsReserved >= planLimits(workspace).seatLimit)
    return checked('All team seats are reserved. Review pending invitations in Workspace & plan.');
  if (module === 'teamChat') {
    if (!modules.hasModule(ctx.user, 'projects'))
      return checked('You have Team chat access. Project discussions also require Projects & orders. Ask the owner to review your permissions.');
    return checked('You have Team chat and Projects access. Only owners and administrators can assign teammates. Direct messages are limited to their two participants.');
  }
  if (membership.role === 'staff') return checked('Staff access limits some actions. Ask the studio owner to check whether this action is available for your role.');
  return checked('I found no general role or plan block for this page. Some actions depend on the selected record or its status.');
}

async function seatSnapshot(workspaceId, now) {
  const [workspace, members, pending, accepting, stale] = await Promise.all([
    Workspace.findOne({ _id: workspaceId, state: 'active', resetCleanupPending: { $ne: true } })
      .select('seatsReserved seatLimit planId planEdition state subscriptionStatus trialEndsAt bonusUntil setupStep').lean(),
    Membership.countDocuments({ workspaceId, state: 'active' }),
    Invitation.countDocuments({ workspaceId, state: 'pending' }),
    Invitation.exists({ workspaceId, state: 'accepting' }),
    Invitation.find({ workspaceId, state: 'pending', expiresAt: { $lte: now } }).select('_id').limit(2).lean(),
  ]);
  if (!workspace || requiresSetup(workspace) || accessStatus(workspace) === 'read_only' ||
      accepting || members < 1 || members + pending !== workspace.seatsReserved) return null;
  return { used: workspace.seatsReserved, limit: planLimits(workspace).seatLimit, members, pending, stale };
}

async function refresh({ req, audit, repair, markAttempt }) {
  return require('../services/studioArchiveGate').withShared(async () => {
    const ctx = await context(req);
    if (!ctx || !canRefresh(ctx)) return blocked();
    const workspaceId = ctx.saas.workspace._id;
    const now = new Date();
    const before = await seatSnapshot(workspaceId, now);
    if (!before) return unresolved('I couldn’t confirm a stable seat count. Ask support to review the pending invitations.');
    if (before.used < before.limit) return checked('A seat is already available. Reopen Workspace & plan to check the count.');
    if (!repair || before.used !== before.limit || before.stale.length !== 1)
      return unresolved('I couldn’t safely free a seat. Review your team and pending invitations in Workspace & plan.');
    const id = before.stale[0]._id;
    await audit('invitation.expire', id, 'started');
    const fresh = await context(req);
    if (!fresh || !canRefresh(fresh)) {
      await audit('invitation.expire', id, 'denied');
      return blocked();
    }
    // The service atomically gates both updates on this exact pending, already unusable invitation.
    // Never expire an accepting invitation or retry an ambiguous write.
    let changed;
    markAttempt();
    try {
      changed = await require('./service').releaseInvitation({
        _id: id, workspaceId, state: 'pending', expiresAt: { $lte: now },
      }, 'expired');
    } catch { changed = null; }
    const [expiredInvite, after] = await Promise.all([
      Invitation.exists({ _id: id, workspaceId, state: 'expired' }),
      seatSnapshot(workspaceId, now),
    ]);
    const restored = expiredInvite && after && after.members === before.members && after.pending === before.pending - 1 &&
      after.used === before.used - 1 && after.limit === before.limit && after.used < after.limit;
    await audit('invitation.expire', id, !restored ? 'unresolved' : changed === 1 ? 'verified' : 'available');
    if (!restored) return failed();
    if (changed !== 1) return checked('A seat is now available. Check Workspace & plan for the current count.');
    return {
      state: 'verified', action: 'Released the seat held by an expired invitation.',
      answer: 'I checked the invitation and seat count. One team seat is now available in Workspace & plan. No member access changed.',
    };
  });
}
function canRefresh(ctx) {
  return owner(ctx) && allowed(ctx, 'POST', '/api/saas/invitations') &&
    !requiresSetup(ctx.saas.workspace) && accessStatus(ctx.saas.workspace) !== 'read_only';
}

const registry = new Map([
  ['payment', {
    run: payment, record: true, permit: ctx => allowed(ctx, 'GET', '/api/invoices'),
  }],
  ['link', {
    run: link, record: true,
    permit: (ctx, module) => ['owner', 'admin'].includes(ctx.saas.membership.role) &&
      (module === 'invoices' ? allowed(ctx, 'POST', '/api/invoices/document/share') :
        ['projects', 'quotations'].includes(module) && allowed(ctx, 'GET', '/api/studio/quotations/document/client-link') &&
        (module !== 'projects' || allowed(ctx, 'GET', '/api/studio-projects'))),
  }],
  ['upload', {
    run: upload, permit: (ctx, module) => {
      if (module === 'data') return allowed(ctx, 'GET', '/api/studio/assets');
      if (module === 'settings') return allowed(ctx, 'GET', '/api/studio/profile-images');
      if (module === 'quotations' || module === 'invoices') return modules.hasModule(ctx.user, module);
      return modules.hasModule(ctx.user, 'galleries') || modules.hasModule(ctx.user, 'data');
    },
  }],
  ['permission', { run: permission, permit: () => true }],
  ['refresh', { run: refresh, permit: (ctx, module) => module === 'team' && canRefresh(ctx) }],
]);

async function check(req, kind, module) {
  const spec = registry.get(kind);
  if (!spec) return null;
  const ctx = await context(req);
  if (!ctx || (kind !== 'permission' && requiresSetup(ctx.saas.workspace)) || !spec.permit(ctx, module)) return null;
  return ctx;
}
async function authorizeTool(req, { kind, module }) {
  try { return Boolean(await check(req, kind, normalize(module))); }
  catch { return false; }
}

async function runTool(req, { kind, module: input, issueId, recordId, canRepair } = {}) {
  const spec = registry.get(kind);
  const tool = spec ? kind : 'unknown';
  const module = normalize(input);
  const accountId = String(req.helpScope?.accountId), workspaceId = String(req.helpScope?.workspaceId);
  if (!enabled() || !validId(accountId) || !validId(workspaceId)) return { tool, ...blocked() };
  const target = validId(issueId) ? issueId : 'support';
  const audit = (action, id, outcome) => SupportAudit.create({
    actor: accountId, workspaceId, accountId, action: 'support.' + action, target: String(id), outcome,
  });
  let attempted = false;
  const markAttempt = () => { attempted = true; };
  const finish = result => attempted && result.state === 'unresolved'
    ? { tool, ...result, action: 'Attempted to release an expired invitation’s seat.' } : { tool, ...result };
  try {
    const ctx = await check(req, kind, module);
    if (!ctx) {
      await audit(tool, target, 'denied');
      return { tool, ...blocked() };
    }
    await audit(tool, target, 'checking');
    const ref = reference(recordId);
    let result;
    if (spec.record && (recordId == null || recordId === '')) {
      const invoice = kind === 'payment' || module === 'invoices';
      result = {
        state: 'question', needsRecord: true,
        answer: invoice ? 'I can check the saved invoice without making a payment.' : 'I can check the sharing status without opening a private link.',
        question: invoice ? 'What invoice number is shown in Invoices?' : 'What quote number is shown in Quotations?',
      };
    } else if (spec.record && !ref) result = unavailable();
    else result = await spec.run({ req, ctx, module, ref, audit, markAttempt, repair: validId(issueId) && canRepair === true });
    await audit(tool, target, result.state);
    return finish(result);
  } catch {
    try { await audit(tool, target, 'unresolved'); } catch { /* Fail closed when auditing is unavailable. */ }
    return finish(failed());
  }
}

module.exports = { authorizeTool, runTool };
