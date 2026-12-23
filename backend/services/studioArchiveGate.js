const crypto = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
const { currentWorkspace } = require('../saas/tenantContext');

const READER_LEASE_MS = 60_000;
const HEARTBEAT_MS = 15_000;
const EXCLUSIVE_LEASE_MS = 10 * 60_000;
const MAX_READERS = 256;
const READER_WAITS_MS = [100, 200, 400, 800, 1500];
const RELEASE_RETRIES_MS = [75, 200];
const CLEANUP_INTERVAL_MS = 5000;
const SUPPORT_AFTER_MS = 60_000;
const ALERT_INTERVAL_MS = 5 * 60_000;
const maintenanceActions = {
  release_stalled: 'Check database connectivity and pending releases before restarting.',
  upload_cleanup_pending: 'Check managed upload storage, then have the owner resume cleanup from reset status.',
};
const fail = (message, status = 409, code = 'WORKSPACE_BUSY') =>
  Object.assign(new Error(message), { status, code });
const unavailable = () => fail('Workspace safety checks are unavailable. Please try again.', 503, 'WORKSPACE_GATE_UNAVAILABLE');
const shuttingDown = () => fail('The studio service is restarting. Please retry shortly.', 503, 'WORKSPACE_DRAINING');
const excluded = name => !name || /^SaaS/.test(name) ||
  ['StudioArchiveState', 'StudioArchive', 'StudioArchiveChunk', 'StudioPushDevice'].includes(name);
const recordDeletePath = /^\/api\/(?:contacts|leads|studio-projects|photographers|studio\/quotations)\/[^/]+$/;
const resetNavigationPaths = new Set(['/api/auth/me', '/api/saas/setup', '/api/saas/workspace', '/api/studio/settings']);
// Positive list only. Some GETs (provider callbacks, calendar sync, client
// links) have effects outside the write hooks. The invitation check on
// /saas/workspace explicitly promotes before updating registry records.
const passiveReads = new Set([
  'auth/me', 'saas/setup', 'saas/help/bulletins', 'saas/help/tickets', 'saas/workspace', 'saas/workspaces', 'saas/workspace/records', 'saas/workspace/reset/backup', 'studio/preferences',
  'studio/settings', 'studio/finance', 'studio/quotations', 'studio/clients',
  'studio/assets', 'studio/quote-templates', 'studio/search', 'studio/devices/status',
  'studio/email/status', 'studio/security/access', 'studio/security/sessions',
  'dashboard/studio-overview', 'dashboard/stats', 'dashboard/recent-activity',
  'dashboard/upcoming-events', 'contacts', 'studio-projects', 'invoices',
  'invoices/register', 'invoices/delivery-status', 'calendar', 'calendar/sync-status',
  'tasks', 'leads', 'notifications', 'team-chat', 'team-chat/projects', 'team-chat/updates',
].map(path => '/api/' + path));
const passiveDetail = /^\/api\/(?:(?:contacts|studio-projects|invoices|team-chat\/projects)\/[a-f0-9]{24}|studio\/quotations\/[a-f0-9]{24}\/(?:client-link|preview|email-history)|studio\/ledger\/[a-f0-9]{24}\/receipt)$/;
const installations = new WeakSet();

function createArchiveGate({
  State, now = Date.now, randomId = () => crypto.randomUUID(),
  workspace = currentWorkspace, enableTenants = () => false, setTimer = setInterval, clearTimer = clearInterval,
  wait = require('node:timers/promises').setTimeout,
  warn = event => console.warn(JSON.stringify(event)),
} = {}) {
  const storage = new AsyncLocalStorage();
  const pins = new WeakMap();
  const sessions = new WeakMap();
  const bulkModels = new WeakSet();
  const model = () => State || require('../models/StudioArchiveState');
  const scopeKey = () => workspace()?.databaseName || 'legacy';
  const protectedScope = () => !workspace() || enableTenants();
  const currentLease = () => {
    const context = storage.getStore();
    return context?.key === scopeKey() ? context : null;
  };
  // Count a root before its first DB call. A response can finish before its
  // retained work, so only the final release can retire an acquired lease.
  let draining = false, roots = 0, resolveDrain;
  const drained = new Promise(resolve => { resolveDrain = resolve; });
  function startDrain() {
    draining = true;
    if (!roots) resolveDrain();
    return drained;
  }
  function finishRoot() {
    roots--;
    if (draining && !roots) resolveDrain();
  }
  async function admit(acquire) {
    if (draining) throw shuttingDown();
    roots++;
    try { return await acquire(); }
    catch (error) { finishRoot(); throw error; }
  }
  function assertScopeGeneration(context) {
    if (workspace() && (workspace().resetRevision || 0) !== context.dataVersion) {
      throw fail('Your studio data changed. Reload the workspace before trying again.', 409, 'WORKSPACE_GENERATION_CHANGED');
    }
  }
  const stamp = () => new Date(now());
  const noMaintenance = at => ({ $or: [
    { maintenanceUntil: { $lte: at } },
    { maintenanceUntil: { $exists: false } },
    { maintenanceUntil: null },
  ] });
  const query = (value, session) => {
    if (session && typeof value.session === 'function') value = value.session(session);
    return typeof value.lean === 'function' ? value.lean() : value;
  };
  async function database(work) {
    try { return await work(); }
    catch (error) { if (error?.status) throw error; throw unavailable(); }
  }
  async function getState(key = scopeKey()) {
    return database(async () => {
      let row = key === 'legacy' ? null : await query(model().findById(key));
      try {
        row ||= await query(model().findOneAndUpdate(
          { _id: key },
          { $setOnInsert: { dataVersion: 0, integrationsPaused: false, uncertainReaders: false, readers: [] } },
          { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true },
        ));
      } catch (error) {
        if (error.code !== 11000) throw error;
        row = await query(model().findById(key));
      }
      if (!row || !Number.isSafeInteger(row.dataVersion) || row.dataVersion < 0 ||
          !Array.isArray(row.readers)) throw unavailable();
      return row;
    });
  }
  // A reference is safe to correlate with the owner review. Never log the
  // lease token, reader IDs, request body, provider error or connection data.
  const alerted = new Map();
  function reportBlock(key, revision, reason) {
    if (!/^studio_[a-f0-9]{24}$/.test(key) || !Number.isSafeInteger(revision) || revision < 0) return;
    const supportReference = key.slice(7) + '/' + revision;
    const fingerprint = supportReference + '/' + reason;
    if (alerted.get(fingerprint) > now()) return;
    alerted.delete(fingerprint);
    if (alerted.size >= 512) alerted.delete(alerted.keys().next().value);
    alerted.set(fingerprint, now() + ALERT_INTERVAL_MS);
    try {
      warn({ event: 'workspace_maintenance_blocked', supportReference, reason,
        action: maintenanceActions[reason] || 'Inspect this studio using the read-only procedure in WORKSPACE-MAINTENANCE.md.' });
    } catch { /* Diagnostics cannot affect admission or cleanup. */ }
  }

  const pending = new Set();
  function review(state, key, at) {
    const revision = state?.dataVersion;
    const expired = (state?.readers || []).filter(reader => reader.expiresAt <= at &&
      (key === 'legacy' || reader.phase !== 'passive' || reader.dataVersion !== revision));
    const uncertain = state?.uncertainReaders || expired.length > 0;
    const finished = new Map();
    let releasingMaintenance;
    for (const lease of pending) {
      if (lease.key !== key) continue;
      if (lease.mode === 'exclusive') {
        if (lease.id === state?.maintenanceToken && state.maintenanceUntil > at) releasingMaintenance = lease;
      } else if (lease.dataVersion === revision) finished.set(lease.id, lease);
    }
    const recovering = (state?.readers || []).filter(reader => reader.dataVersion === revision &&
      finished.has(reader.id) && (reader.phase === 'active' || reader.expiresAt > at));
    const unknown = expired.filter(reader => reader.phase !== 'active' || reader.dataVersion !== revision || !finished.has(reader.id));
    const stalled = (releasingMaintenance && at - releasingMaintenance.since >= SUPPORT_AFTER_MS) ||
      recovering.some(reader => at - finished.get(reader.id).since >= SUPPORT_AFTER_MS);
    const needsSupport = stalled || state?.uncertainReaders || unknown.some(reader =>
      reader.phase !== 'active' || reader.dataVersion !== revision || at - reader.expiresAt >= SUPPORT_AFTER_MS);
    if (needsSupport) reportBlock(key, revision, state?.uncertainReaders ? 'historical_block'
      : stalled ? 'release_stalled' : 'unconfirmed_operation');
    const result = needsSupport ? 'support_required' : unknown.length ? 'unconfirmed'
      : recovering.length || releasingMaintenance ? 'recovering' : state?.maintenanceUntil > at ? 'busy' : 'ready';
    return { state: result, unconfirmedOperations: unknown.length,
      ...(result !== 'ready' && { code: uncertain ? 'WORKSPACE_UNCERTAIN_READERS' : 'WORKSPACE_BUSY' }),
      ...(result !== 'ready' && !needsSupport && { retryAfterSeconds: CLEANUP_INTERVAL_MS / 1000 }) };
  }
  // The owner review must not create a state document or prune a reader.
  async function maintenanceReview() {
    const key = scopeKey();
    const state = await database(() => query(model().findOne({ _id: key },
      { uncertainReaders: 1, dataVersion: 1, 'readers.id': 1, 'readers.expiresAt': 1, 'readers.phase': 1,
        'readers.dataVersion': 1, maintenanceToken: 1, maintenanceUntil: 1 })));
    if (state && !Array.isArray(state.readers)) throw unavailable();
    if (state) assertScopeGeneration(state);
    else if (workspace()?.resetRevision) throw unavailable();
    return review(state, key, stamp());
  }
  async function maintenanceBlock() {
    return (await maintenanceReview()).code || null;
  }
  async function prune(key, state) {
    const at = stamp();
    const expired = state.readers.filter(reader => reader.expiresAt <= at);
    // Surface stale operations on ordinary traffic even if no owner has yet
    // opened the reset review. The alert never grants permission to prune.
    if (key !== 'legacy' && (state.uncertainReaders || expired.length)) review(state, key, at);
    if (!expired.length) return;
    const retire = (match, latch) => database(() => model().updateOne(
      { _id: key, dataVersion: state.dataVersion, readers: { $elemMatch: match } },
      { ...(latch && { $set: { uncertainReaders: true } }), $pull: { readers: match } },
    ));
    const expiry = { expiresAt: { $lte: at } };
    if (key === 'legacy') return retire(expiry, true);
    // Retain active IDs, even after expiry. Only an exact final release or
    // verified offline repair can remove them. Never erase a historical block.
    if (expired.some(reader => reader.phase === undefined))
      await retire({ ...expiry, phase: { $exists: false } }, true);
    if (expired.some(reader => reader.phase === 'passive'))
      await retire({ ...expiry, phase: 'passive', dataVersion: state.dataVersion }, false);
  }
  function retain(context) {
    if (!context || context.closed || context.invalid ||
        (context.mode === 'exclusive' && now() >= context.until)) {
      throw fail('Workspace data changed. Reload before trying again.', 409, 'WORKSPACE_GENERATION_CHANGED');
    }
    context.refs++;
  }
  // A disconnected response can end between the last write and commit.
  // Hold the reader for the full driver session, including commit retries.
  function retainTransaction(context, session) {
    if (context.key === 'legacy' || context.mode !== 'shared' || !session?.inTransaction?.()) return;
    if (sessions.get(session) === context) return;
    if (sessions.has(session)) throw fail('A transaction cannot span studio operations.');
    retain(context);
    sessions.set(session, context);
    session.once('ended', () => {
      sessions.delete(session);
      void release(context);
    });
  }
  async function releaseLease({ mode, key, dataVersion, id }) {
    // A reset can advance the revision before relinquishing its own token.
    const result = mode === 'exclusive' ? await model().updateOne(
      { _id: key, maintenanceToken: id },
      { $unset: { maintenanceToken: 1, maintenanceUntil: 1 } },
    ) : await model().updateOne(
      { _id: key, dataVersion, 'readers.id': id },
      { $pull: { readers: { id, dataVersion } } },
    );
    if (result.acknowledged === false) throw unavailable();
  }
  async function retireReader({ key, dataVersion, id }) {
    // Only after the last reference (including transaction pins) is gone.
    // If the normal pull failed, persist that this exact reader can no longer
    // act. Any instance can reclaim the expired passive reservation on its
    // next admission, even if this process exits before the next retry.
    const result = await model().updateOne(
      { _id: key, dataVersion, readers: { $elemMatch: { id, dataVersion, phase: 'active' } } },
      { $set: { 'readers.$.phase': 'passive', 'readers.$.expiresAt': new Date(0) } },
      { writeConcern: { w: 'majority' } },
    );
    return result.acknowledged !== false && result.matchedCount === 1;
  }
  // Retain only the identity of a finished operation during an outage.
  // Keep one cleanup loop per gate and include it in graceful shutdown.
  let cleanupTimer;
  async function flushReleases(key) {
    for (const lease of [...pending]) {
      if ((key && key !== lease.key) || !pending.has(lease)) continue;
      if (now() - lease.since >= SUPPORT_AFTER_MS) reportBlock(lease.key, lease.dataVersion, 'release_stalled');
      if (lease.cleaning) continue;
      lease.cleaning = true;
      try {
        await releaseLease(lease);
        pending.delete(lease);
      } catch { /* This lease stays queued for the next retry. */ }
      finally { lease.cleaning = false; }
    }
    if (!pending.size && cleanupTimer) {
      clearTimer(cleanupTimer);
      cleanupTimer = null;
      finishRoot();
    }
  }
  function retryRelease({ key, dataVersion, committedRevision, id, mode }) {
    const revision = mode === 'exclusive' ? committedRevision ?? dataVersion : dataVersion;
    pending.add({ key, dataVersion: revision, id, mode, since: now() });
    if (cleanupTimer) return;
    roots++;
    cleanupTimer = setTimer(() => flushReleases(), CLEANUP_INTERVAL_MS);
    cleanupTimer?.unref?.();
  }
  async function release(context) {
    context.refs--;
    if (context.refs > 0 || context.closed) return;
    context.closed = true;
    if (context.timer) clearTimer(context.timer);
    // A transient release failure can otherwise strand a completed reader
    // until it expires. Only retry our own idempotent release, never the work.
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          await releaseLease(context);
          return;
        } catch (error) {
          if (attempt >= RELEASE_RETRIES_MS.length) throw error;
          await wait(RELEASE_RETRIES_MS[attempt]);
        }
      }
    } catch {
      if (context.key === 'legacy') return;
      if (context.mode === 'shared' && context.phase === 'active') {
        try { if (await retireReader(context)) return; }
        catch { /* The database may still be down. Keep the exact release queued. */ }
      }
      retryRelease(context);
    }
    finally { finishRoot(); }
  }
  async function assertCurrent(context, session, effect = false) {
    if (context.closed || context.invalid) throw fail('Workspace data changed. Reload before trying again.', 409, 'WORKSPACE_GENERATION_CHANGED');
    const at = stamp();
    const filter = { _id: context.key, dataVersion: context.dataVersion, ...noMaintenance(at),
      readers: { $elemMatch: { id: context.id, dataVersion: context.dataVersion, expiresAt: { $gt: at } } } };
    // Serialize activation against pruning on the same array element. This
    // must see the live lease even if the caller has an older transaction
    // snapshot. Concurrent first writes can safely promote the same ID.
    const commercial = context.key !== 'legacy';
    const promote = commercial && effect && context.phase === 'passive';
    if (commercial && effect && !promote) filter.readers.$elemMatch.phase = 'active';
    let valid;
    if (commercial && session && !promote) {
      valid = Boolean(await database(() => query(model().findOne(filter))));
    } else {
      const options = promote ? { writeConcern: { w: 'majority' } } : {};
      if (!commercial && session) options.session = session;
      const result = await database(() => model().updateOne(filter, { $set: {
        'readers.$.expiresAt': new Date(now() + READER_LEASE_MS),
        ...(promote && { 'readers.$.phase': 'active' }),
      } }, options));
      valid = result.matchedCount === 1;
    }
    if (context.closed || context.invalid || !valid) {
      context.invalid = true;
      throw fail('Workspace data changed. Reload before trying again.', 409, 'WORKSPACE_GENERATION_CHANGED');
    }
    if (promote) context.phase = 'active';
    if (effect) retainTransaction(context, session);
  }
  function heartbeat(context) {
    let busy = false;
    context.timer = setTimer(async () => {
      if (busy || context.closed || context.invalid) return;
      busy = true;
      try { await assertCurrent(context); } catch { context.invalid = true; }
      finally { busy = false; }
    }, HEARTBEAT_MS);
    context.timer?.unref?.();
  }
  async function acquireShared(signIn) {
    const key = scopeKey(), state = await getState(key);
    assertScopeGeneration(state);
    await prune(key, state);
    const id = randomId(), at = stamp();
    // A lost admission acknowledgement must not strand an active lease.
    // No callback with effects can run before an acknowledged promotion.
    const phase = key === 'legacy' ? undefined : 'passive';
    const row = await database(() => query(model().findOneAndUpdate(
      { _id: key, dataVersion: state.dataVersion, ...noMaintenance(at),
        ...(!signIn && { resetCleanupPending: { $ne: true } }),
        ['readers.' + (MAX_READERS - 1)]: { $exists: false } },
      { $push: { readers: { id, ...(phase && { phase }), dataVersion: state.dataVersion, expiresAt: new Date(now() + READER_LEASE_MS) } } },
      { returnDocument: 'after' },
    )));
    if (!row) throw fail('Workspace maintenance is in progress. Please try again shortly.');
    const context = { mode: 'shared', key, id, phase, dataVersion: row.dataVersion,
      integrationsPaused: row.integrationsPaused === true, sessionOnly: row.resetCleanupPending === true,
      refs: 1, closed: false, invalid: false };
    heartbeat(context);
    return context;
  }
  async function withShared(work, { integrations = false, rejectPaused = false, signIn = false, deferEffects = false } = {}) {
    if (typeof work !== 'function') throw new TypeError('Workspace work must be a function.');
    if (!protectedScope()) {
      if (draining) throw shuttingDown();
      return work();
    }
    const existing = currentLease();
    if (existing) assertScopeGeneration(existing);
    if (existing?.mode === 'exclusive') {
      if (integrations) {
        if (rejectPaused) throw fail('Studio integrations are paused during workspace maintenance.', 409, 'WORKSPACE_INTEGRATIONS_PAUSED');
        return { skipped: true, paused: true };
      }
      retain(existing); try { return await work(existing); } finally { await release(existing); }
    }
    if (existing) {
      if (existing.sessionOnly && !signIn) throw fail('Studio upload cleanup is still in progress.');
      // Retain synchronously: a fire-and-forget provider callback must keep its
      // reader alive even if the originating HTTP response finishes meanwhile.
      retain(existing);
      try {
        if (integrations && existing.integrationsPaused) {
          if (rejectPaused) throw fail('Studio integrations are paused. The owner can resume them from recovery settings.', 409, 'WORKSPACE_INTEGRATIONS_PAUSED');
          return { skipped: true, paused: true };
        }
        await assertCurrent(existing, undefined, !deferEffects);
        return await work(existing);
      } finally { await release(existing); }
    }
    const context = await admit(() => acquireShared(signIn));
    return storage.run(context, async () => {
      try {
        if (integrations && context.integrationsPaused) {
          if (rejectPaused) throw fail('Studio integrations are paused. The owner can resume them from recovery settings.', 409, 'WORKSPACE_INTEGRATIONS_PAUSED');
          return { skipped: true, paused: true };
        }
        if (!deferEffects && context.phase === 'passive') await assertCurrent(context, undefined, true);
        return await work(context);
      } finally { await release(context); }
    });
  }
  async function acquireExclusive({ allowResetCleanup = false, waitForReaders = false }) {
    const key = scopeKey(), scopedState = await getState(key);
    assertScopeGeneration(scopedState);
    await prune(key, scopedState);
    // Reconnect just before a deletion or reset: finish only this instance's
    // already-closed releases for this studio, never replay their callbacks.
    if (pending.size) await flushReleases(key);
    // A background refresh or the optional backup may still be releasing a
    // reader. Retry only the atomic admission, never the deletion or reset.
    const id = randomId(), deadline = now() + 3000;
    for (let attempt = 0; ; attempt++) {
      if (draining) throw shuttingDown();
      const at = stamp(), until = now() + EXCLUSIVE_LEASE_MS;
      const row = await database(() => query(model().findOneAndUpdate(
        { _id: key, dataVersion: scopedState.dataVersion, ...noMaintenance(at), uncertainReaders: { $ne: true }, 'readers.0': { $exists: false },
          ...(!allowResetCleanup && { resetCleanupPending: { $ne: true } }) },
        { $set: { maintenanceToken: id, maintenanceUntil: new Date(until) } },
        { returnDocument: 'after' },
      )));
      if (row) return { mode: 'exclusive', key, id, token: id, until,
        dataVersion: row.dataVersion, refs: 1, closed: false, invalid: false };
      const state = await getState(key);
      assertScopeGeneration(state);
      const checkedAt = stamp();
      if (review(state, key, checkedAt).code === 'WORKSPACE_UNCERTAIN_READERS') throw fail(
        'An earlier studio operation is unconfirmed. Try again shortly. If the block remains, contact Studio X OS support.',
        409, 'WORKSPACE_UNCERTAIN_READERS',
      );
      const delay = Math.min(READER_WAITS_MS[attempt] || 0, deadline - now());
      // A reader may have released between the failed admission and this read.
      if (waitForReaders && workspace() && delay > 0 &&
          !(state.maintenanceUntil > checkedAt) && (allowResetCleanup || !state.resetCleanupPending)) {
        if (state.readers.some(reader => reader.expiresAt <= checkedAt)) await prune(key, state);
        else if (state.readers.length) await wait(delay);
        continue;
      }
      throw fail('Studio work is still running. Wait for it to finish, then retry maintenance.');
    }
  }
  async function withExclusive(work, options = {}) {
    if (typeof work !== 'function') throw new TypeError('Workspace work must be a function.');
    if (!protectedScope()) throw fail('Workspace maintenance is unavailable.', 403, 'WORKSPACE_SCOPE_UNSUPPORTED');
    const existing = currentLease();
    if (existing) assertScopeGeneration(existing);
    if (existing) {
      if (existing.mode !== 'exclusive') throw fail('Finish current studio work before starting maintenance.');
      retain(existing); try { return await work(existing); } finally { await release(existing); }
    }
    const context = await admit(() => acquireExclusive(options));
    // A fixed bounded lease avoids heartbeat writes to the same State document
    // while the reset transaction updates dataVersion (which would conflict).
    return storage.run(context, async () => {
      try { return await work(context); } finally { await release(context); }
    });
  }
  async function assertExclusive(session) {
    const context = currentLease();
    if (!context || context.mode !== 'exclusive' || context.closed || context.invalid || now() >= context.until) {
      throw fail('The workspace maintenance lease has ended. Nothing was committed.');
    }
    const row = await database(() => query(model().findOne(
      { _id: context.key, maintenanceToken: context.id, maintenanceUntil: { $gt: stamp() } },
    ), session));
    if (!row) { context.invalid = true; throw fail('The workspace maintenance lease has ended. Nothing was committed.'); }
    return context;
  }
  function withRecordDeletion(work) {
    // Related-record checks and deletion must start after competing requests
    // leave, so MongoDB snapshot reads cannot miss a concurrent new reference.
    return workspace() && protectedScope() ? withExclusive(work, { waitForReaders: true }) : work();
  }
  function middleware() {
    return (req, res, next) => {
      const path = String(req.originalUrl || req.url || '').split('?')[0].replace(/\/+$/, '').toLowerCase();
      const reset = ['GET', 'POST'].includes(req.method) && path === '/api/saas/workspace/reset';
      const resetNavigation = workspace()?.resetCleanupPending === true && req.method === 'GET' && resetNavigationPaths.has(path);
      // These authenticated handlers acquire their own exclusive lease.
      const accountDelete = workspace() && req.method === 'POST' && path === '/api/saas/account/delete';
      const recordDelete = workspace() && req.method === 'DELETE' && recordDeletePath.test(path);
      const personalBypass = !workspace() && (/^\/api\/saas(?:\/|$)/.test(path) || /^\/api\/studio\/security\/workspace-[a-z-]+(?:\/|$)/.test(path));
      if (!protectedScope() || reset || resetNavigation || accountDelete || recordDelete || personalBypass) return next();
      withShared(context => new Promise((resolve, reject) => {
        // Admission takes several DB calls. If the client left during that time
        // the close event has already fired and cannot release this lease.
        if (res.destroyed || res.closed || res.writableEnded || req.aborted) return resolve();
        if (context.integrationsPaused &&
            ['/api/auth/google/webhook', '/api/integrations/whatsapp/webhook', '/api/webhooks/enquiries'].includes(path)) {
          res.status(503).json({ error: 'Studio integrations are paused. The owner can resume them from recovery settings.', code: 'WORKSPACE_INTEGRATIONS_PAUSED' });
          resolve(); return;
        }
        req.studioDataVersion = context.dataVersion;
        res.set?.('X-Studio-Data-Version', String(context.dataVersion));
        const done = () => {
          res.removeListener?.('finish', done);
          res.removeListener?.('close', done);
          res.removeListener?.('teamChatWaiting', done);
          resolve();
        };
        res.once('finish', done); res.once('close', done);
        // Only these handlers signal when authorized data access is complete
        // and the response can contain only a boolean wake hint. Don't hold
        // up exclusive maintenance while a browser waits for that hint.
        if ((req.method === 'GET' && path === '/api/team-chat/updates') ||
            (req.method === 'POST' && ['/api/team-chat/calls', '/api/team-chat/group-calls'].includes(path))) {
          res.once('teamChatWaiting', done);
        }
        try { next(); } catch (error) { done(); reject(error); }
      }), { deferEffects: req.method === 'GET' && (passiveReads.has(path) || passiveDetail.test(path)) }).catch(error => {
        if (!res.headersSent) res.status(error.status || 503).json({ error: error.message || 'Workspace checks are unavailable.', code: error.code || 'WORKSPACE_GATE_UNAVAILABLE' });
        else res.destroy?.();
      });
    };
  }
  const modelName = target => target?.modelName || target?.model?.modelName || target?.constructor?.modelName || target?._model?.modelName;
  const sessionFor = target => target?.getOptions?.().session || target?.$session?.() || target?.options?.session;
  async function pinWrite(target) {
    if (!protectedScope() || excluded(modelName(target))) return;
    const context = currentLease();
    if (!context) throw fail('This write has no active workspace safety lease.', 503, 'WORKSPACE_WRITE_UNFENCED');
    if (context.sessionOnly && modelName(target) !== 'AdminSession') throw fail('Studio upload cleanup is still in progress.');
    retain(context);
    try {
      if (context.mode !== 'exclusive') await assertCurrent(context, sessionFor(target), true);
      const stack = pins.get(target) || []; stack.push(context); pins.set(target, stack);
    } catch (error) { await release(context); throw error; }
  }
  async function unpinWrite(target) {
    const stack = pins.get(target); if (!stack?.length) return;
    const context = stack.pop(); if (!stack.length) pins.delete(target);
    await release(context);
  }
  async function assertWrite(target) {
    if (!protectedScope() || excluded(modelName(target))) return;
    const context = currentLease();
    if (!context) throw fail('This write has no active workspace safety lease.', 503, 'WORKSPACE_WRITE_UNFENCED');
    if (context.sessionOnly && modelName(target) !== 'AdminSession') throw fail('Studio upload cleanup is still in progress.');
    retain(context);
    try { if (context.mode !== 'exclusive') await assertCurrent(context, sessionFor(target), true); }
    finally { await release(context); }
  }
  function installWriteFence(mongoose) {
    if (installations.has(mongoose)) return;
    installations.add(mongoose);
    mongoose.plugin(schema => {
      const methods = ['updateOne', 'updateMany', 'deleteOne', 'deleteMany', 'replaceOne', 'findOneAndUpdate', 'findOneAndDelete', 'findOneAndReplace'];
      schema.pre(methods, { query: true, document: false }, async function () { await pinWrite(this); });
      schema.post(methods, function (_result, next) { unpinWrite(this).then(() => next(), next); });
      schema.post(methods, function (error, _result, next) { unpinWrite(this).then(() => next(error), () => next(error)); });
      schema.pre(['save', 'deleteOne'], { document: true, query: false }, async function () { await pinWrite(this); });
      schema.post(['save', 'deleteOne'], { document: true, query: false }, function (_doc, next) { unpinWrite(this).then(() => next(), next); });
      schema.post(['save', 'deleteOne'], { document: true, query: false }, function (error, _doc, next) { unpinWrite(this).then(() => next(error), () => next(error)); });
      // Mongoose model middleware shares `this` across concurrent calls.
      // Wrap the actual returned promise instead of storing a model-wide pin:
      // validation errors, early bulk returns and reverse completion order all
      // retain their own reader until the complete operation settles.
      schema.on('init', Model => {
        if (bulkModels.has(Model)) return;
        bulkModels.add(Model);
        for (const method of ['insertMany', 'bulkWrite']) {
          const original = Model[method];
          Model[method] = async function (...args) {
            if (!protectedScope() || excluded(this.modelName)) return original.apply(this, args);
            if (!currentLease()) throw fail('This write has no active workspace safety lease.', 503, 'WORKSPACE_WRITE_UNFENCED');
            return withShared(context => {
              retainTransaction(context, args[1]?.session);
              return original.apply(this, args);
            });
          };
        }
      });
      schema.pre(['insertMany', 'bulkWrite'], async function () { await assertWrite(this); });
      schema.pre('aggregate', async function () {
        if (this.pipeline().some(stage => Object.hasOwn(stage, '$out') || Object.hasOwn(stage, '$merge'))) await pinWrite(this);
      });
      schema.post('aggregate', function (_result, next) { unpinWrite(this).then(() => next(), next); });
      schema.post('aggregate', function (error, _result, next) { unpinWrite(this).then(() => next(error), () => next(error)); });
    });
  }
  return { getState, maintenanceBlock, maintenanceReview, startDrain, withShared, withExclusive, withRecordDeletion, middleware, installWriteFence, assertExclusive,
    reportUploadCleanup: revision => reportBlock(scopeKey(), revision, 'upload_cleanup_pending'),
    // Exposed for focused safety tests and adapters, not a public HTTP capability.
    assertWrite };
}
const gate = createArchiveGate({ enableTenants: () => process.env.SAAS_ENABLED === 'true' });
module.exports = { ...gate, createArchiveGate, READER_LEASE_MS, HEARTBEAT_MS, EXCLUSIVE_LEASE_MS, MAX_READERS };
