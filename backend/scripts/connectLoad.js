'use strict';

// Offline component exercise. The fixture guard runs before loading application
// modules. No server, sockets, network services or production data are involved.
const { safe, createStore } = require('../services/connectStore');
safe();
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { newStudio, message, envelope } = require('./connectDemo');
const events = require('../services/connectEvents');
const { enqueue, schedule, dispatch } = require('../services/connectOutbox');
const { createSimulatedProvider } = require('../services/metaConnect');

const at = Date.parse('2026-12-29T04:00:00Z');
const now = () => performance.now();
const rounded = n => Math.round(n * 100) / 100;
const quantiles = values => {
  const sorted = [...values].sort((a, b) => a - b);
  const q = pct => rounded(sorted[Math.ceil(sorted.length * pct / 100) - 1]);
  return { p50: q(50), p95: q(95), p99: q(99), max: q(100) };
};
const studio = i => (i + 1).toString(16).padStart(24, '0');

async function exercise(size, width) {
  const store = createStore(), graph = createSimulatedProvider();
  const before = now();
  const groups = Array.from({length: 4}, () => []);
  const times = [], waits = [], claims = [];
  const receipts = new Set();
  let peakInflight = 0, active = 0, reminders = 0, rejectedReplays = 0;
  try {
    for (let n = 0; n < size; n++) store.seed(newStudio(studio(n), at, true, { send: true, automation: true }));
    const start = now();
    const apply = (data, change) => events.apply(data, change, at);
    // Serve four interleaved cohorts in fixed-size batches. Rotate first
    // position so no one cohort always gets the first synchronous DB write.
    for (let offset = 0; offset < size; offset += width) {
      if (now() - before > 90000 || process.memoryUsage.rss() > 768 * 1048576) {
        throw new Error('Stopped at the local time or memory limit.');
      }
      const batch = [];
      const count = Math.min(width, size - offset);
      for (let step = 0; step < count; step++) {
        const n = offset + (step + Math.floor(offset / width)) % count;
        const id = studio(n);
        const d = store.read(id);
        const item = { id, n, start: now(), group: n % 4, readyAt: at };
        batch.push(item);
        // Reuse identical provider IDs and participant across studios to
        // catch unscoped deduplication and ambiguous contact routing.
        const inbound = message(d, 'shared', at - 60000, 'Wedding photography in Bengaluru', 'Guest ' + n);
        assert.equal(events.intake(store, inbound), 1);
        item.queued = now();
        assert.equal(events.intake(store, inbound), 0);
        rejectedReplays++;
      }
      assert.equal(store.drain((data, change) => {
        const item = batch.find(row => row.id === data.studioId);
        waits.push(now() - item.queued);
        apply(data, change);
      }, count), count);
      for (const item of batch) {
        store.change(item.id, d => {
          assert.equal(d.threads.length, 1);
          assert.equal(d.weddings.length, 1);
          const thread = d.threads[0];
          assert.equal(thread.name, 'Guest ' + item.n);
          const request = { text: 'Thank you for your enquiry.', version: thread.version, requestId: 'fixture-request' };
          const accepted = enqueue(d, thread, d.agents[0], request, at);
          const repeat = enqueue(d, thread, d.agents[0], request, at);
          assert.ok(repeat.duplicate && repeat.id === accepted.id);
          rejectedReplays++;
        });
        item.enqueued = now();
      }
      async function send(item) {
        const provider = { async send(input) {
          active++;
          peakInflight = Math.max(peakInflight, active);
          claims.push(now() - item.enqueued);
          try { return await graph.send(input); } finally { active--; }
        } };
        assert.equal(await dispatch(store, item.id, provider, () => item.readyAt), true);
        const d = store.read(item.id);
        const job = d.outbox.at(-1);
        assert.equal(job.state, 'accepted');
        const providerId = d.threads[0].messages.at(-1).providerId;
        assert.ok(providerId && !receipts.has(providerId));
        receipts.add(providerId);
        // Replay and reorder delivery notifications. The common events.apply
        // path calls events.status for each individual transition.
        const statuses = ['read','delivered','sent'].map(status => ({
          status, id: providerId, recipient_user_id: d.threads[0].participant,
        }));
        const receipt = envelope(d, {statuses});
        assert.equal(events.intake(store, receipt), 1);
        assert.equal(events.intake(store, receipt), 0);
        rejectedReplays++;
      }
      await Promise.all(batch.map(send));
      assert.equal(store.drain(apply, count), count);
      const follow = [];
      for (const item of batch) {
        const d = store.read(item.id);
        assert.equal(d.threads[0].messages.at(-1).status, 'read');
        const elapsed = now() - item.start;
        times.push(elapsed);
        groups[item.group].push(elapsed);
        if (item.n % 4 === 0) follow.push(item);
      }
      // Simulated next-day reminder for a quarter of studios. No wall-clock
      // wait is included in queue latency or the main conversation percentiles.
      for (const item of follow) {
        store.change(item.id, d => {
          d.threads[0].consent.marketing = true;
          item.readyAt = schedule(d, d.threads[0], d.agents[0], at).reminderAt;
        });
        item.enqueued = now();
      }
      await Promise.all(follow.map(send));
      assert.equal(store.drain(apply, follow.length), follow.length);
      reminders += follow.length;
      for (const item of batch) {
        const d = store.read(item.id);
        assert.equal(d.outbox.length, item.n % 4 === 0 ? 2 : 1);
        assert.equal(d.weddings.length, 1);
        assert.equal(d.threads[0].messages.length, d.outbox.length + 1);
        assert.ok(d.threads[0].messages.slice(1).every(m => m.status === 'read'));
      }
    }
    const finished = now();
    assert.equal(store.count('ready'), 0);
    assert.equal(store.count('quarantined'), 0);
    assert.equal(store.count('done'), size * 2 + reminders);
    assert.equal(receipts.size, size + reminders);
    return { studios: size, activeProviderCallsPeak: peakInflight, seedMs: rounded(start - before),
      workMs: rounded(finished - start), studiosPerSecond: rounded(size * 1000 / (finished - start)),
      peakProcessRssMiB: rounded(process.resourceUsage().maxRSS / 1024),
      inboundToReceiptMs: quantiles(times), intakeQueueMs: quantiles(waits), readyToProviderMs: quantiles(claims),
      cohorts: groups.map(g => ({ completed: g.length, p95Ms: quantiles(g).p95 })),
      simulatedReplies: size, simulatedReminders: reminders, replayAttemptsSuppressed: rejectedReplays,
      unprocessed: 0, errors: 0, duplicateEffects: 0 };
  } finally { store.close(); }
}

(async () => {
  console.log('Synthetic component load only. One Node process, synchronous disposable SQLite, simulated Meta. No HTTP, MongoDB, remote APIs, physical devices or real subscriber concurrency. Stops on first error.');
  for (const [size, width] of [[8,4], [160,16], [3000,16]]) console.log(JSON.stringify(await exercise(size, width)));
})().catch(e => { console.error('Offline load stage failed.', e); process.exitCode = 1; });
