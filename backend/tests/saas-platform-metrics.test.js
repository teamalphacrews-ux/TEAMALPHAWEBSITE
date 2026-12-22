const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { startRegistry } = require('./platformRegistry');
const mongoose = require('mongoose');
const { Account, Membership, Workspace } = require('../saas/models');
const { createPlatformMetrics } = require('../saas/platformMetrics');

const { PlatformHistory, record } = require('../saas/platformHistory');
const day = 86400000, minute = 60000;
const start = Math.floor(Date.now() / day) * day + day / 2;
function instance(recordHistory = async () => {}) {
  let time = start;
  const metrics = createPlatformMetrics({ now: () => time, recordHistory });
  const advance = ms => { time += ms; };
  function hit(originalUrl, statusCode = 200, options = {}, ms = 0) {
    const res = Object.assign(new EventEmitter(), { statusCode });
    let calls = 0;
    metrics.observe({ originalUrl, method: 'POST', ...options }, res, () => { calls++; });
    assert.equal(calls, 1);
    advance(ms);
    res.emit('finish');
  }
  return { ...metrics, hit, advance };
}

test('only completed sign-ins are measured and service health ignores its own polling', () => {
  const { serviceSnapshot, hit } = instance();
  const issued = { platformAccountId: new mongoose.Types.ObjectId().toString() };
  hit('/api/platform/summary');
  hit('/api/health/');
  hit('/api/saas/login', 204, { method: 'OPTIONS' });
  hit('/api/saas/oauth/complete', 200); // Workspace prompt
  hit('/api/saas/oauth/complete', 202); // Approval pending
  hit('/api/saas/oauth/complete', 200, issued);
  hit('/api/saas/login', 401);
  hit('/api/saas/email-code/login/', 200, issued);
  hit('/api/auth/login?role=admin', 200, issued);
  hit('/api/saas/workspaces/example/switch', 200, issued);
  hit('/api/saas/signup', 201, issued);
  hit('/api/tasks', 503);
  assert.deepEqual(serviceSnapshot(), {
    requests: 9, serverErrors: 1, signIns: 4, successfulSignIns: 3, p95Ms: 0, since: new Date(start),
  });
});

test('Team Chat waits count requests and errors without including idle time in service latency', () => {
  const { observe, advance, serviceSnapshot } = instance();
  for (const path of ['updates', 'calls', 'group-calls']) {
    const res = Object.assign(new EventEmitter(), { statusCode: path === 'calls' ? 503 : 200 });
    observe({ originalUrl: '/api/team-chat/' + path, method: path === 'updates' ? 'GET' : 'POST' }, res, () => {});
    advance(45);
    res.emit('teamChatWaiting');
    advance(10000);
    res.emit('finish');
  }
  const metrics = serviceSnapshot();
  assert.equal(metrics.requests, 3);
  assert.equal(metrics.serverErrors, 1);
  assert.equal(metrics.p95Ms, 45);
});

test('an activity write failure cannot fail or leak the sign-in', async t => {
  const warnings = [];
  t.mock.method(console, 'warn', msg => warnings.push(msg));
  const id = String(new mongoose.Types.ObjectId());
  let written;
  const { hit, serviceSnapshot } = instance(async (...args) => {
    written = args;
    throw Error('SECRET');
  });
  hit('/api/auth/login', 200, { platformAccountId: id, headers: { authorization: 'SECRET' } });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(written, [id, start, { login: true, heartbeat: false }]);
  assert.equal(serviceSnapshot().successfulSignIns, 1);
  assert.deepEqual(warnings, ['Platform activity may be incomplete.']);
});

test('p95 counts all requests, rolls across minute boundaries, and expires stale samples', () => {
  const { hit, advance, serviceSnapshot } = instance();
  assert.equal(serviceSnapshot().p95Ms, null);
  for (let i = 1; i <= 19; i++) hit('/api/tasks', 200, {}, i);
  advance(minute);
  hit('/api/tasks', 500, {}, 2250);
  assert.equal(serviceSnapshot().p95Ms, 19);
  advance(59 * minute);
  assert.equal(serviceSnapshot().requests, 1);
  assert.ok(serviceSnapshot().p95Ms >= 2250 && serviceSnapshot().p95Ms < 2300);
  advance(minute);
  assert.equal(serviceSnapshot().requests, 0);
  assert.equal(serviceSnapshot().p95Ms, null);
  assert.equal(serviceSnapshot().serverErrors, 0);
});

test('reject invalid filters before consulting the directory', async () => {
  const { accounts } = instance();
  for (const input of [{ q: {} }, { q: '\0' }, { q: 'a'.repeat(255) }, { page: 0 }, { page: [1] }, { page: '-3' }, { active: 'yes' }])
    await assert.rejects(accounts(input), { status: 400 });
});

// Optional end-to-end aggregation checks against a fresh loopback process.
// STUDIO_AUDIT_MONGOD=/absolute/path/to/mongod node --test tests/saas-platform-metrics.test.js
test('global registry metrics are deduplicated, projected and searchable without reading a tenant', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'requires a local mongod executable', timeout: 30000,
}, async t => {
  await startRegistry(t);
  await PlatformHistory.init();
  const writes = [];
  const { hit, summary, accounts, advance, history } = instance((...args) => {
    const write = record(...args);
    writes.push(write);
    return write;
  });
  const flush = async () => {
    await Promise.resolve();
    await Promise.all(writes.splice(0));
  };
  const empty = await summary();
  assert.equal(empty.registered, 0);
  assert.deepEqual(empty.setup, { total: 0, completed: 0 });
  const records = Array.from({ length: 12 }, (_, i) => ({
    _id: new mongoose.Types.ObjectId(), firstName: 'Member', lastName: 'No.' + i,
    email: 'member' + i + '@example.test', state: 'active', passwordHash: 'SECRET', oauthSubject: 'SECRET',
    createdAt: new Date(start - (i === 11 ? 32 : i) * day),
  }));
  const [owner, other] = records;
  await Account.collection.insertMany(records);
  const studios = ['Glass', 'Studio (B)', 'Legacy', 'Removed', 'Pending'].map((name, i) => ({
    _id: new mongoose.Types.ObjectId(), name, slug: 'ws' + i, databaseName: 'SECRET' + i,
    ownerAccountId: owner._id, createdAt: new Date(start - 2 * day), state: i === 4 ? 'provisioning' : 'active',
    ...(i === 0 ? { setupCompletedAt: new Date(start - 500) } : i === 2 ? {} : { setupStep: 1 }),
  }));
  await Workspace.collection.insertMany(studios);
  await Membership.collection.insertMany(studios.map((studio, i) => ({
    accountId: owner._id, workspaceId: studio._id, state: i === 3 ? 'removed' : 'active',
    role: i === 0 ? 'owner' : 'staff', createdAt: new Date(start - 2 * day),
  })));
  const mark = { platformAccountId: String(owner._id) };
  hit('/api/saas/login', 200, mark);
  hit('/api/auth/login', 200, mark);
  const session = {
    saas: { account: other, membership: { localUserId: 'user' } }, sessionId: 'verified', user: { id: 'user' },
  };
  hit('/api/tasks', 200, session);
  hit('/api/studio/security/activity', 401, session);
  hit('/api/studio/security/activity', 200, { saas: session.saas });
  await flush();
  assert.equal((await summary()).activeNow, 1);
  hit('/api/studio/security/activity', 200, session);
  hit('/api/studio/security/activity', 200, { ...session, sessionId: 'other' });
  await flush();
  const data = await summary();
  assert.equal(data.registered, 12);
  assert.equal(data.joinedToday, 1);
  assert.equal(data.activeNow, 2);
  assert.equal(data.daily.length, 30);
  assert.deepEqual(data.daily.at(-1), { date: new Date(start).toISOString().slice(0, 10), count: 1 });
  assert.equal(data.daily.reduce((n, row) => n + row.count, 0), 11);
  assert.deepEqual(data.setup, { total: 3, completed: 1 });
  assert.ok(data.activity.some(event => event.name === 'Member No.0' && event.event === 'Finished setup'));
  assert.ok(data.activity.some(event => event.event === 'Signed in'));
  const first = await accounts();
  assert.equal(first.total, 12);
  assert.equal(first.accounts.length, 10);
  assert.equal(first.accounts[0].studio, 'Glass');
  assert.equal(first.accounts[0].role, 'owner');
  assert.equal(first.accounts[2].lastSeenAt, null);
  assert.equal((await accounts({ active: 'true' })).total, 2);
  assert.equal((await accounts({ page: '2' })).accounts.length, 2);
  assert.equal((await accounts({ q: 'member no.0' })).total, 1);
  assert.equal((await accounts({ q: 'studio (b)' })).accounts[0].role, 'staff');
  assert.equal((await accounts({ q: 'member0@' })).total, 1);
  for (const q of ['.*', 'Removed', 'Pending']) assert.equal((await accounts({ q })).total, 0);
  assert.doesNotMatch(JSON.stringify({ data, first }), /SECRET|passwordHash|oauthSubject|databaseName/);
  const ownerHistory = await history(String(owner._id));
  assert.deepEqual(ownerHistory.daily.at(-1), { date: data.daily.at(-1).date, activeMinutes: 0, signIns: 2 });
  assert.equal(ownerHistory.logins.length, 2);
  assert.equal(ownerHistory.lastLoginAt.getTime(), start);
  const otherId = String(other._id);
  assert.equal((await history(otherId)).daily.at(-1).activeMinutes, 1);
  assert.equal((await history(otherId)).lastLoginAt, null);
  await assert.rejects(history('invalid'), { status: 400 });
  const row = await PlatformHistory.findOne({ accountId: other._id }).lean();
  assert.equal(row.expiresAt.getTime(), start - day / 2 + 30 * day);
  assert.deepEqual(Object.keys(row).sort(), ['_id', 'accountId', 'date', 'expiresAt', 'lastSeenAt', 'minutes']);
  advance(5 * minute);
  assert.equal((await summary()).activeNow, 0);
  assert.equal((await accounts({ active: true })).total, 0);
  await Account.deleteOne({ _id: owner._id });
  assert.ok(!(await summary()).activity.some(row => row.name === 'Member No.0'));
  await assert.rejects(history(String(owner._id)), { status: 404 });
  hit('/api/studio/security/activity', 200, session);
  await flush();
  assert.equal((await history(otherId)).daily.at(-1).activeMinutes, 2);
  // Clock boundaries and process restarts do not duplicate active users.
  advance(day / 2 - 6 * minute);
  hit('/api/studio/security/activity', 200, session);
  advance(2 * minute);
  hit('/api/studio/security/activity', 200, session);
  await flush();
  assert.equal((await summary()).activeNow, 1);
  assert.equal((await history(otherId)).daily.at(-2).activeMinutes, 3);
  assert.equal((await history(otherId)).daily.at(-1).activeMinutes, 1);
  const restarted = createPlatformMetrics({ now: () => start + day / 2 + 2 * minute });
  assert.equal((await restarted.summary()).activeNow, 1);
  assert.equal((await restarted.accounts({ active: true })).total, 1);
  for (let i = 0; i < 54; i++) {
    await record(otherId, start + day / 2 + i * 1000, { login: true });
  }
  const bounded = await history(otherId);
  assert.equal(bounded.logins.length, 50);
  assert.equal(bounded.daily.at(-1).signIns, 54);
  assert.equal(bounded.logins[0].getTime(), start + day / 2 + 53000);
  const deleted = new mongoose.Types.ObjectId().toString();
  await record(deleted, start, { heartbeat: true });
  assert.equal(await PlatformHistory.countDocuments({ accountId: deleted }), 0);
  advance(day * 30);
  assert.equal((await accounts()).accounts[0].lastSeenAt, null);
  assert.equal((await history(otherId)).logins.length, 0);
});
