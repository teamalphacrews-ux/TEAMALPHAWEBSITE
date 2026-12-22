const { PlatformHistory, record, history, dayKey, since } = require('./platformHistory');
const { validId, failure } = require('./access');

const MINUTE = 60_000, DAY = 1440 * MINUTE;
const PAGE_SIZE = 10, EVENT_LIMIT = 20;
const loginPaths = new Set(['/api/auth/login', '/api/saas/login', '/api/saas/email-code/login', '/api/saas/oauth/complete']);
const fullName = { $trim: { input: { $concat: ['$firstName', ' ', { $ifNull: ['$lastName', ''] }] } } };

// Sixty minute buckets, independent of request volume. Milliseconds are exact
// through 1s and then rounded up in logarithmic steps of less than 2.2%.
const bin = ms => ms <= 1024 ? ms : Math.min(2047, 1024 + Math.ceil(32 * Math.log2(ms / 1024)));
const latency = index => index <= 1024 ? index : Math.ceil(1024 * 2 ** ((index - 1024) / 32));

function createPlatformMetrics({ now = Date.now, models = require('./models'), recordHistory = record } = {}) {
  const { Account, Workspace, Membership } = models;
  const started = now(), minutes = new Array(60);
  let inflight = 0, warnedAt = -Infinity;
  // Never block an authenticated request on analytics. Bound outstanding
  // writes if the registry is slow, and report degradation without identities.
  function recordActivity(id, time, flags) {
    const warn = () => {
      if (time - warnedAt >= MINUTE) {
        warnedAt = time;
        console.warn('Platform activity may be incomplete.');
      }
    };
    if (inflight >= 128) return warn();
    inflight++;
    Promise.resolve().then(() => recordHistory(id, time, flags)).catch(warn).finally(() => { inflight--; });
  }

  function observe(req, res, next) {
    const path = req.originalUrl.split('?', 1)[0].toLowerCase().replace(/\/$/, '');
    if (req.method === 'OPTIONS' || path === '/api/health' || /^\/api\/platform(?:\/|$)/.test(path)) return next();
    const start = now();
    let waitingAt;
    // A long poll is ready once access checks and lookups finish. Include
    // the request and any errors, without charging idle time to API latency.
    if (path === '/api/team-chat/updates' || path === '/api/team-chat/calls' || path === '/api/team-chat/group-calls') {
      res.once('teamChatWaiting', () => { waitingAt = now(); });
    }
    res.once('finish', () => {
      const time = now(), minute = Math.floor(time / MINUTE);
      const slot = minute % minutes.length;
      if (minutes[slot]?.minute !== minute) {
        minutes[slot] = { minute, requests: 0, serverErrors: 0, signIns: 0, successfulSignIns: 0, durations: new Uint32Array(2048) };
      }
      const counts = minutes[slot];
      counts.requests++;
      counts.durations[bin(Math.max(0, (waitingAt ?? time) - start))]++;
      if (res.statusCode >= 500) counts.serverErrors++;

      const ok = res.statusCode >= 200 && res.statusCode < 300;
      const login = req.method === 'POST' && loginPaths.has(path);
      const issued = validId(req.platformAccountId);
      // Google can return a workspace prompt or a pending review instead
      // of issuing a session. Neither is a successful or failed sign-in.
      if (login && !req.platformAuthPending && ((ok && issued) || res.statusCode >= 400)) {
        counts.signIns++;
        if (ok && issued) counts.successfulSignIns++;
      }
      if (!ok) return;
      // Ignore background polling. The existing heartbeat is posted on user
      // interaction and requires a verified, non-revoked session.
      const heartbeat = req.method === 'POST' && path === '/api/studio/security/activity' &&
        req.sessionId && req.user?.id && req.user.id === String(req.saas?.membership?.localUserId);
      const id = issued ? req.platformAccountId : heartbeat && String(req.saas?.account?._id);
      if (!validId(id)) return;
      recordActivity(id, time, { login: login && issued, heartbeat: !!heartbeat });
    });
    next();
  }

  function serviceSnapshot(time) {
    const minute = Math.floor(time / MINUTE);
    const from = Math.max(started, (minute - 59) * MINUTE);
    const result = { since: new Date(from), requests: 0, p95Ms: null, serverErrors: 0, signIns: 0, successfulSignIns: 0 };
    const totals = new Float64Array(2048);
    for (const counts of minutes) {
      if (!counts || counts.minute <= minute - 60 || counts.minute > minute) continue;
      for (const key of ['requests', 'serverErrors', 'signIns', 'successfulSignIns']) result[key] += counts[key];
      for (let i = 0; i < totals.length; i++) totals[i] += counts.durations[i];
    }
    let rank = Math.ceil(result.requests * 0.95);
    for (let i = 0; rank > 0 && i < totals.length; i++) {
      rank -= totals[i];
      if (rank <= 0) result.p95Ms = latency(i);
    }
    return result;
  }

  async function recentActivity(registrations, setups, yesterday) {
    const signIns = await PlatformHistory.find({ lastLoginAt: { $gte: yesterday } })
      .sort({ lastLoginAt: -1 }).limit(EVENT_LIMIT).select('accountId loginTimes').lean();
    const recent = [
      ...signIns.flatMap(row => row.loginTimes.filter(at => at >= yesterday)
        .map(at => ({ id: String(row.accountId), event: 'Signed in', at }))),
      ...registrations.map(row => ({ id: String(row._id), event: 'Registered', at: row.createdAt })),
      ...setups.map(row => ({ id: String(row.ownerAccountId), event: 'Finished setup', at: row.setupCompletedAt })),
    ];
    if (!recent.length) return [];
    const accounts = await Account.find({ _id: { $in: [...new Set(recent.map(e => e.id))] }, state: 'active' })
      .select('firstName lastName').lean();
    const names = new Map(accounts.map(a => [String(a._id), [a.firstName, a.lastName].filter(Boolean).join(' ')]));
    return recent.filter(row => names.has(row.id)).sort((a, b) => b.at - a.at).slice(0, EVENT_LIMIT)
      .map(({ id, event, at }) => ({ name: names.get(id), event, at }));
  }

  async function summary() {
    const time = now();
    const start = since(time).getTime();
    const yesterday = new Date(time - DAY);
    const [[people], [studios], [presence]] = await Promise.all([
      Account.aggregate([
        { $project: { state: 1, createdAt: 1 } },
        { $facet: {
          all: [{ $count: 'count' }],
          daily: [
            { $match: { createdAt: { $gte: new Date(start) } } },
            { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'UTC' } }, count: { $sum: 1 } } },
          ],
          recent: [
            { $match: { createdAt: { $gte: yesterday } } }, { $sort: { createdAt: -1 } }, { $limit: EVENT_LIMIT },
          ],
        } },
      ]).option({ maxTimeMS: 5000 }),
      Workspace.aggregate([
        { $match: { state: 'active' } },
        { $project: { createdAt: 1, setupStep: 1, setupCompletedAt: 1, ownerAccountId: 1 } },
        { $facet: {
          setup: [
            { $match: { createdAt: { $gte: new Date(start) }, $or: [{ setupStep: { $ne: null } }, { setupCompletedAt: { $ne: null } }] } },
            { $group: { _id: null, total: { $sum: 1 }, completed: { $sum: { $cond: ['$setupCompletedAt', 1, 0] } } } },
          ],
          recent: [
            { $match: { setupCompletedAt: { $gte: yesterday } } }, { $sort: { setupCompletedAt: -1 } }, { $limit: EVENT_LIMIT },
          ],
        } },
      ]).option({ maxTimeMS: 5000 }),
      PlatformHistory.aggregate([
        { $match: { lastSeenAt: { $gt: new Date(time - 5 * MINUTE) } } },
        { $group: { _id: '$accountId' } },
        { $lookup: {
          from: Account.collection.name, localField: '_id', foreignField: '_id',
          pipeline: [{ $match: { state: 'active' } }, { $project: { _id: 1 } }], as: 'account',
        } },
        { $match: { 'account.0': { $exists: true } } }, { $count: 'count' },
      ]).option({ maxTimeMS: 5000 }),
    ]);
    const counts = new Map(people.daily.map(item => [item._id, item.count]));
    const daily = Array.from({ length: 30 }, (_, i) => {
      const date = dayKey(start + i * DAY);
      return { date, count: counts.get(date) || 0 };
    });
    const { total = 0, completed = 0 } = studios.setup[0] || {};
    return {
      registered: people.all[0]?.count || 0, joinedToday: daily.at(-1).count, activeNow: presence?.count || 0,
      daily, setup: { total, completed }, service: serviceSnapshot(time),
      activity: await recentActivity(people.recent, studios.recent, yesterday),
    };
  }

  // A person may be a member of several studios. Keep one row per account,
  // preferring the studio that matched the search, then the oldest ownership.
  function studioLookup(pattern) {
    return [
      { $lookup: {
        from: Membership.collection.name, localField: '_id', foreignField: 'accountId',
        pipeline: [
          { $match: { state: 'active' } },
          { $project: { workspaceId: 1, role: 1, createdAt: 1 } },
          { $lookup: {
            from: Workspace.collection.name, localField: 'workspaceId', foreignField: '_id',
            pipeline: [{ $match: { state: 'active' } }, { $project: { name: 1 } }], as: 'workspace',
          } },
          { $unwind: '$workspace' },
          { $set: {
            owner: { $eq: ['$role', 'owner'] },
            ...(pattern && { matched: { $regexMatch: { input: '$workspace.name', regex: pattern } } }),
          } },
          { $sort: { ...(pattern && { matched: -1 }), owner: -1, createdAt: 1, _id: 1 } },
          { $limit: 1 },
          { $project: { _id: 0, role: 1, studio: '$workspace.name' } },
        ],
        as: 'memberships',
      } },
      { $set: { membership: { $arrayElemAt: ['$memberships', 0] } } },
    ];
  }

  async function accounts({ q = '', page = 1, active = false } = {}) {
    if (typeof q !== 'string' || q.length > 254 || /[\x00-\x1f]/.test(q) ||
        !['string', 'number'].includes(typeof page) || !/^[1-9]\d{0,6}$/.test(page) ||
        ![false, true, 'false', 'true'].includes(active)) throw failure(400, 'Check the account filters.');
    page = Number(page);
    const pattern = q.trim() ? new RegExp(q.trim().replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'), 'i') : null;
    const time = now(), activeOnly = active === true || active === 'true';
    const presence = [
      { $lookup: {
        from: PlatformHistory.collection.name, localField: '_id', foreignField: 'accountId',
        pipeline: [
          { $match: { date: { $gte: dayKey(since(time)) } } },
          { $sort: { date: -1 } }, { $limit: 1 }, { $project: { _id: 0, lastSeenAt: 1 } },
        ], as: 'presence',
      } },
      { $set: { lastSeenAt: { $arrayElemAt: ['$presence.lastSeenAt', 0] } } },
    ];
    const [result] = await Account.aggregate([
      { $project: { name: fullName, email: 1, createdAt: 1, state: 1, frozen: 1 } },
      ...(activeOnly ? [...presence, { $match: { state: 'active', lastSeenAt: { $gt: new Date(time - 5 * MINUTE) } } }] : []),
      ...(pattern ? [
        ...studioLookup(pattern),
        { $match: { $or: [{ email: pattern }, { name: pattern }, { 'membership.studio': pattern }] } },
      ] : []),
      { $facet: {
        total: [{ $count: 'count' }],
        page: [
          { $sort: { createdAt: -1, _id: -1 } }, { $skip: (page - 1) * PAGE_SIZE }, { $limit: PAGE_SIZE },
          ...(!pattern ? studioLookup(null) : []),
          ...(!activeOnly ? presence : []),
        ],
      } },
    ]).option({ maxTimeMS: 5000 });
    const rows = result.page.map(({ _id, name, email, membership, createdAt, state, frozen, lastSeenAt }) => {
      return {
        id: String(_id), name, email, studio: membership?.studio || null, role: membership?.role || null,
        createdAt, state: state === 'active' && frozen ? 'frozen' : state, lastSeenAt: lastSeenAt || null,
      };
    });
    return { accounts: rows, total: result.total[0]?.count || 0, page, pageSize: PAGE_SIZE };
  }

  return { observe, summary, accounts, history: id => history(id, now()), serviceSnapshot: () => serviceSnapshot(now()) };
}

module.exports = { createPlatformMetrics, ...createPlatformMetrics() };
