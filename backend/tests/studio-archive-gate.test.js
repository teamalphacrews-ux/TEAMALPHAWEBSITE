const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { AsyncResource } = require('node:async_hooks');
const { createArchiveGate, EXCLUSIVE_LEASE_MS } = require('../services/studioArchiveGate');
const { currentWorkspace, runInWorkspace } = require('../saas/tenantContext');

function fixture({ paused = false, workspace = () => null, enableTenants = () => false, wait } = {}) {
  let time = 1_000_000, sequence = 0;
  const states = new Map();
  const timers = [], calls = [], alerts = [];
  const clone = value => value == null ? value : structuredClone(value);
  const matches = (filter, row) => {
    if (!row) return false;
    for (const [key, expected] of Object.entries(filter)) {
      if (key === '$or') { if (!expected.some(part => matches(part, row))) return false; continue; }
      if (key === 'readers') {
        if (!row.readers.some(reader => matches(expected.$elemMatch, reader))) return false;
        continue;
      }
      let actual;
      if (key === 'readers.id') { if (!row.readers.some(reader => reader.id === expected)) return false; continue; }
      if (key === 'readers.expiresAt') { if (!row.readers.some(reader => Number(reader.expiresAt) <= Number(expected.$lte))) return false; continue; }
      if (/^readers\.\d+$/.test(key)) actual = row.readers[Number(key.split('.')[1])];
      else actual = row[key];
      if (expected && typeof expected === 'object' && !(expected instanceof Date)) {
        if ('$ne' in expected && actual === expected.$ne) return false;
        if ('$exists' in expected && (actual !== undefined) !== expected.$exists) return false;
        if ('$lte' in expected && !(actual != null && Number(actual) <= Number(expected.$lte))) return false;
        if ('$gt' in expected && !(actual != null && Number(actual) > Number(expected.$gt))) return false;
      } else if (expected === null) { if (actual != null) return false; }
      else if (actual !== expected) return false;
    }
    return true;
  };
  function apply(state, update, filter) {
    if (update.$push?.readers) state.readers.push(clone(update.$push.readers));
    if (update.$pull?.readers) state.readers = state.readers.filter(reader => !matches(update.$pull.readers, reader));
    for (const [key, value] of Object.entries(update.$set || {})) {
      if (key === 'readers.$.expiresAt' || key === 'readers.$.phase') {
        const reader = state.readers.find(item => item.id === filter.readers.$elemMatch.id);
        reader[key.slice('readers.$.'.length)] = clone(value);
      } else state[key] = clone(value);
    }
    for (const key of Object.keys(update.$unset || {})) delete state[key];
    for (const [key, value] of Object.entries(update.$inc || {})) state[key] += value;
  }
  const q = work => ({ lean: async () => work(), session() { return this; } });
  const State = {
    findOneAndUpdate(filter, update, options = {}) {
      return q(() => {
        calls.push(['findOneAndUpdate', filter, update]);
        if (!states.has(filter._id) && options.upsert) states.set(filter._id, { _id: filter._id, ...clone(update.$setOnInsert), integrationsPaused: paused });
        const state = states.get(filter._id);
        if (!matches(filter, state)) return null;
        apply(state, update, filter); return clone(state);
      });
    },
    findById(id) { return q(() => clone(states.get(id))); },
    findOne(filter) {
      return q(() => {
        const state = states.get(filter._id);
        return matches(filter, state) ? clone(state) : null;
      });
    },
    async updateOne(filter, update) {
      calls.push(['updateOne', filter, update]);
      const state = states.get(filter._id);
      if (!matches(filter, state)) return { matchedCount: 0, modifiedCount: 0 };
      apply(state, update, filter); return { matchedCount: 1, modifiedCount: 1 };
    },
  };
  const restart = () => createArchiveGate({ State, now: () => time, randomId: () => 'lease-' + (++sequence),
    workspace, enableTenants, wait, warn: event => alerts.push(event),
    setTimer: callback => { timers.push(callback); return { unref() {} }; }, clearTimer() {} });
  return { gate: restart(), State, calls, timers, alerts, restart,
    get state() { return states.get('legacy'); }, advance(ms) { time += ms; } };
}
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

const commercial = () => fixture({ workspace: currentWorkspace, enableTenants: () => true, wait: async () => {} });
const tenant = { _id: 'a'.repeat(24), databaseName: 'studio_' + 'a'.repeat(24) };
const releaseWrite = patch => patch.$pull?.readers?.id || patch.$set?.['readers.$.phase'] === 'passive';

test('only audited reads start passive, including backup, and effectful GETs and unknown routes stay protected', async () => {
  const f = commercial();
  await runInWorkspace(tenant, async () => {
    for (const [method, originalUrl, phase] of [
      ['GET', '/api/invoices?filter=drafts', 'passive'],
      ['GET', '/api/studio/quotations', 'passive'],
      ['GET', '/api/studio/assets', 'passive'],
      ['GET', '/api/studio/quote-templates', 'passive'],
      ['GET', '/api/studio/search?q=sample', 'passive'],
      ['GET', '/api/studio/devices/status', 'passive'],
      ['GET', '/api/studio/email/status', 'passive'],
      ['GET', '/api/studio/security/access', 'passive'],
      ['GET', '/api/studio/security/sessions', 'passive'],
      ['GET', '/api/studio/ledger/' + 'b'.repeat(24) + '/receipt', 'passive'],
      ['POST', '/api/studio/ledger/' + 'b'.repeat(24) + '/receipt', 'active'],
      ['POST', '/api/studio/email/test', 'active'],
      ['POST', '/api/studio/quote-templates', 'active'],
      ['GET', '/api/studio/search/export', 'active'],
      ['GET', '/api/studio-projects/' + 'b'.repeat(24), 'passive'],
      ['GET', '/api/saas/workspace/reset/backup', 'passive'],
      ['GET', '/api/team-chat?room=general', 'passive'],
      ['GET', '/api/team-chat/projects', 'passive'],
      ['GET', '/api/team-chat/updates', 'passive'],
      ['GET', '/api/team-chat/projects/' + 'c'.repeat(24), 'passive'],
      ['POST', '/api/team-chat/messages', 'active'],
      ['PATCH', '/api/team-chat/projects/' + 'c'.repeat(24), 'active'],
      ['GET', '/api/team-chat/unknown', 'active'],
      ['GET', '/api/calendar/sync-now', 'active'],
      ['GET', '/api/quotes/test', 'active'],
      ['GET', '/api/future-feature', 'active'],
      ['POST', '/api/invoices', 'active'],
    ]) {
      const response = new EventEmitter(), entered = deferred();
      f.gate.middleware()({ method, originalUrl }, response, entered.resolve);
      await entered.promise;
      assert.deepEqual((await f.gate.getState()).readers.map(reader => reader.phase), [phase], originalUrl);
      response.emit('finish');
      await new Promise(resolve => setImmediate(resolve));
    }
    await f.gate.startDrain();
  });
});

test('only a server-confirmed Team Chat wait releases its reader before the response finishes', async () => {
  const f = commercial();
  await runInWorkspace(tenant, async () => {
    for (const [method, path, wait] of [
      ['GET', 'updates', true], ['POST', 'calls', true], ['POST', 'group-calls', true],
      ['GET', 'calls', false], ['POST', 'updates', false], ['POST', 'messages', false],
    ]) {
      const response = new EventEmitter(), entered = deferred();
      f.gate.middleware()({ method, originalUrl: '/api/team-chat/' + path }, response, entered.resolve);
      await entered.promise;
      const readers = async () => (await f.gate.getState()).readers.map(r => r.phase);
      assert.deepEqual(await readers(), [method === 'GET' && path === 'updates' ? 'passive' : 'active']);
      response.emit('teamChatWaiting');
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(await readers(), wait ? [] : ['active']);
      if (wait) await f.gate.withRecordDeletion(() => f.gate.assertExclusive());
      response.emit('finish');
      response.emit('close');
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(await readers(), []);
      assert.equal(response.listenerCount('teamChatWaiting'), 0);
    }
    await f.gate.startDrain();
  });
});

test('lost admission reply leaves only a reclaimable reservation, with no work started', async () => {
  const f = commercial(), insert = f.State.findOneAndUpdate;
  await runInWorkspace(tenant, async () => {
    f.State.findOneAndUpdate = (filter, update, options) => {
      const op = insert(filter, update, options);
      if (!update.$push) return op;
      return { async lean() { await op.lean(); throw Error('ack lost'); } };
    };
    await assert.rejects(f.gate.withShared(() => assert.fail('not admitted')), { code: 'WORKSPACE_GATE_UNAVAILABLE' });
    f.State.findOneAndUpdate = insert;
    assert.equal((await f.gate.getState()).readers[0].phase, 'passive');
    f.advance(60_001);
    assert.equal(await f.gate.maintenanceBlock(), null);
    await f.gate.withRecordDeletion(() => f.gate.assertExclusive());
    assert.deepEqual((await f.gate.getState()).readers, []);
  });
});

test('a reclaimed scan cannot acquire write permission from an old transaction or start an integration', async () => {
  for (const effect of ['write', 'provider']) {
    const f = commercial(), entered = deferred(), resumed = deferred();
    await runInWorkspace(tenant, async () => {
      const scan = f.gate.withShared(async () => {
        entered.resolve();
        await resumed.promise;
        if (effect === 'write') {
          await f.gate.assertWrite({ modelName: 'Invoice', getOptions: () => ({ session: {} }) });
        } else {
          await f.gate.withShared(() => assert.fail('no message may be sent'), { integrations: true });
        }
      }, { deferEffects: true });
      await entered.promise;
      f.advance(60_001);
      // A normal deletion does not change the data generation.
      await f.gate.withRecordDeletion(() => f.gate.assertExclusive());
      resumed.resolve();
      await assert.rejects(scan, { code: 'WORKSPACE_GENERATION_CHANGED' });
      assert.equal((await f.gate.getState()).uncertainReaders, false);
    });
  }
});

test('a side effect already admitted remains protected through expiry, until its own final release', async () => {
  const f = commercial(), entered = deferred(), finish = deferred();
  await runInWorkspace(tenant, async () => {
    let send;
    await f.gate.withShared(() => {
      send = f.gate.withShared(async () => {
        assert.equal((await f.gate.getState()).readers[0].phase, 'active');
        entered.resolve();
        await finish.promise;
      }, { integrations: true });
    }, { deferEffects: true, integrations: true });
    await entered.promise;
    f.advance(60_001);
    await assert.rejects(f.gate.withExclusive(() => assert.fail()), { code: 'WORKSPACE_UNCERTAIN_READERS' });
    assert.equal((await f.gate.getState()).uncertainReaders, false);
    finish.resolve();
    await send;
    await f.gate.withExclusive(() => f.gate.assertExclusive());
  });
});

test('a completed transaction must end before its reader can be released after a client disconnect', async () => {
  const f = commercial(), session = Object.assign(new EventEmitter(), { inTransaction: () => true });
  await runInWorkspace(tenant, async () => {
    const write = () => f.gate.assertWrite({ modelName: 'Invoice', getOptions: () => ({ session }) });
    await f.gate.withShared(async () => { await write(); await write(); }, { deferEffects: true });
    assert.equal(session.listenerCount('ended'), 1);
    assert.equal((await f.gate.getState()).readers[0].phase, 'active');
    await assert.rejects(f.gate.withExclusive(() => assert.fail()), { code: 'WORKSPACE_BUSY' });
    session.emit('ended');
    await f.gate.startDrain();
    assert.equal((await f.gate.getState()).readers.length, 0);
  });
});

test('a bulk insert keeps its transaction lease until the session ends', async () => {
  const f = commercial(), mongoose = new (require('mongoose').Mongoose)();
  f.gate.installWriteFence(mongoose);
  const Model = mongoose.model('BulkInvoice', new mongoose.Schema({ name: String }));
  const session = Object.assign(new EventEmitter(), { inTransaction: () => true });
  Model.collection.insertMany = async () => ({ acknowledged: true });
  await runInWorkspace(tenant, async () => {
    await f.gate.withShared(() => Model.insertMany([{ name: 'draft' }], { session }), { deferEffects: true });
    assert.equal(session.listenerCount('ended'), 1);
    assert.equal((await f.gate.getState()).readers[0].phase, 'active');
    await assert.rejects(f.gate.withExclusive(() => assert.fail()), { code: 'WORKSPACE_BUSY' });
    session.emit('ended');
    await f.gate.startDrain();
    assert.equal((await f.gate.getState()).readers.length, 0);
  });
});

test('loss of connectivity past the quick retries releases only completed work after reconnect', async () => {
  const f = commercial(), update = f.State.updateOne;
  await runInWorkspace(tenant, async () => {
    let runs = 0, online = false;
    f.State.updateOne = async (filter, patch) => {
      if (releaseWrite(patch) && !online) throw Error('offline');
      return update(filter, patch);
    };
    await f.gate.withShared(() => ++runs);
    const cleanup = f.timers.at(-1);
    await cleanup();
    f.advance(60_001);
    assert.equal(await f.gate.maintenanceBlock(), 'WORKSPACE_UNCERTAIN_READERS');
    await f.gate.withShared(async active => {
      online = true;
      await cleanup();
      assert.deepEqual((await f.gate.getState()).readers.map(row => row.id), [active.id]);
    });
    assert.equal(runs, 1);
    assert.equal(await f.gate.maintenanceBlock(), null);
    await f.gate.withExclusive(() => f.gate.assertExclusive());
    await f.gate.startDrain();
  });
});

test('one studio failing cleanup cannot delay release for another studio', async () => {
  const f = commercial(), update = f.State.updateOne;
  const other = { _id: 'b'.repeat(24), databaseName: 'studio_' + 'b'.repeat(24) };
  const offline = new Set([tenant.databaseName, other.databaseName]);
  f.State.updateOne = async (filter, patch) => {
    if (releaseWrite(patch) && offline.has(filter._id)) throw Error('offline');
    return update(filter, patch);
  };
  await runInWorkspace(tenant, () => f.gate.withShared(() => {}));
  const cleanup = f.timers.at(-1);
  await runInWorkspace(other, () => f.gate.withShared(() => {}));
  offline.delete(other.databaseName);
  await cleanup();
  assert.equal((await f.gate.getState(tenant.databaseName)).readers.length, 1);
  assert.equal((await f.gate.getState(other.databaseName)).readers.length, 0);
  offline.clear();
  await cleanup();
  await f.gate.startDrain();
  assert.equal((await f.gate.getState(tenant.databaseName)).readers.length, 0);
});

test('failed removal retires only a finished active lease and a restarted instance can reclaim it', async () => {
  const f = commercial(), update = f.State.updateOne;
  const session = Object.assign(new EventEmitter(), { inTransaction: () => true });
  await runInWorkspace(tenant, async () => {
    let attempts = 0, retirement, runs = 0;
    f.State.updateOne = async (filter, patch, options) => {
      if (patch.$pull?.readers?.id) { attempts++; throw Error('release failed'); }
      if (patch.$set?.['readers.$.phase'] === 'passive') retirement = { filter, options };
      return update(filter, patch);
    };
    await f.gate.withShared(async () => {
      runs++;
      await f.gate.assertWrite({ modelName: 'Invoice', getOptions: () => ({ session }) });
    });
    f.advance(60_001);
    assert.equal(attempts, 0, 'a transaction still owns the operation');
    await assert.rejects(f.gate.withRecordDeletion(() => assert.fail()), { code: 'WORKSPACE_UNCERTAIN_READERS' });
    session.emit('ended');
    await f.gate.startDrain();
    assert.equal(attempts, 3);
    assert.deepEqual(retirement, {
      filter: { _id: tenant.databaseName, dataVersion: 0,
        readers: { $elemMatch: { id: 'lease-1', dataVersion: 0, phase: 'active' } } },
      options: { writeConcern: { w: 'majority' } },
    });
    const next = f.restart();
    const before = await next.getState();
    assert.deepEqual(before.readers, [{ id: 'lease-1', dataVersion: 0, phase: 'passive', expiresAt: new Date(0) }]);
    assert.deepEqual(await next.maintenanceReview(), { state: 'ready', unconfirmedOperations: 0 });
    assert.deepEqual(await next.getState(), before, 'review cannot prune the reservation');
    await next.withRecordDeletion(() => next.assertExclusive());
    assert.deepEqual((await next.getState()).readers, []);
    assert.equal(runs, 1);
  });
});

test('reconnect before a deletion flushes only completed releases and reports stalled cleanup without exposing IDs', async () => {
  const f = commercial(), update = f.State.updateOne;
  const other = { _id: 'b'.repeat(24), databaseName: 'studio_' + 'b'.repeat(24) };
  f.State.updateOne = async (filter, patch) => {
    if (releaseWrite(patch)) throw Error('private connection details');
    return update(filter, patch);
  };
  let runs = 0;
  for (const studio of [tenant, other]) await runInWorkspace(studio, () => f.gate.withShared(() => ++runs));
  await runInWorkspace(tenant, async () => {
    assert.deepEqual(await f.gate.maintenanceReview(), {
      state: 'recovering', unconfirmedOperations: 0, code: 'WORKSPACE_BUSY', retryAfterSeconds: 5,
    });
    f.advance(60_001);
    const before = await f.gate.getState();
    for (let i = 0; i < 2; i++) assert.deepEqual(await f.gate.maintenanceReview(), {
      state: 'support_required', code: 'WORKSPACE_UNCERTAIN_READERS', unconfirmedOperations: 0,
    });
    assert.deepEqual(await f.gate.getState(), before);
    assert.equal(f.alerts.length, 1);
    assert.equal(f.alerts[0].reason, 'release_stalled');
    assert.equal(f.alerts[0].supportReference, tenant._id + '/0');
    assert.doesNotMatch(JSON.stringify(f.alerts), /private|lease-|studio_|bbbbbbbb/);
    f.State.updateOne = update;
    await f.gate.withRecordDeletion(() => f.gate.assertExclusive());
    assert.equal((await f.gate.getState(other.databaseName)).readers.length, 1);
    assert.equal((await f.gate.getState()).readers.length, 0);
  });
  await runInWorkspace(other, () => f.gate.withExclusive(() => f.gate.assertExclusive()));
  await f.gate.startDrain();
  assert.equal(runs, 2);
});

test('a queued exclusive release after reset cannot clear a newer token or replay the reset', async () => {
  for (const replaced of [true, false]) {
    const f = commercial(), update = f.State.updateOne;
    let runs = 0;
    await runInWorkspace(tenant, async () => {
      f.State.updateOne = async (filter, patch) => {
        if (patch.$unset?.maintenanceToken) throw Error('offline');
        return update(filter, patch);
      };
      await f.gate.withExclusive(async lease => {
        runs++;
        await update({ _id: lease.key, maintenanceToken: lease.id }, { $inc: { dataVersion: 1 } });
        lease.committedRevision = 1;
      });
      await assert.rejects(f.gate.maintenanceReview(), { code: 'WORKSPACE_GENERATION_CHANGED' });
    });
    await runInWorkspace({ ...tenant, resetRevision: 1 }, async () => {
      assert.equal((await f.gate.maintenanceReview()).state, 'recovering');
      f.advance(60_001);
      await f.timers.at(-1)();
      assert.equal(f.alerts[0].supportReference, tenant._id + '/1');
      assert.equal((await f.gate.maintenanceReview()).state, 'support_required');
      assert.equal(f.alerts.length, 1);
      if (replaced) await update({ _id: tenant.databaseName }, { $set: { maintenanceToken: 'replacement' } });
      f.State.updateOne = update;
      await f.timers.at(-1)();
      assert.equal((await f.gate.maintenanceReview()).state, replaced ? 'busy' : 'ready');
      assert.equal((await f.gate.getState()).maintenanceToken, replaced ? 'replacement' : undefined);
      assert.equal((await f.gate.getState()).dataVersion, 1);
      await f.gate.startDrain();
    });
    assert.equal(runs, 1);
  }
});

test('managed upload cleanup alerts identify only the committed workspace revision and do not change admission', async () => {
  const f = commercial();
  f.gate.reportUploadCleanup(1);
  assert.deepEqual(f.alerts, [], 'no studio alert outside a tenant');
  await runInWorkspace(tenant, async () => {
    f.gate.reportUploadCleanup(1);
    f.gate.reportUploadCleanup(1);
    assert.equal(f.alerts.length, 1);
    assert.equal(f.alerts[0].reason, 'upload_cleanup_pending');
    assert.equal(f.alerts[0].supportReference, tenant._id + '/1');
    assert.equal(f.calls.length, 0);
    assert.equal((await f.gate.maintenanceReview()).state, 'ready');
  });
});

test('a restarted instance leaves unconfirmed operations blocked regardless of age and throttles support alerts', async () => {
  const f = commercial(), next = f.restart();
  await runInWorkspace(tenant, async () => {
    await f.gate.withShared(async () => {
      f.advance(60_001);
      const before = await next.getState();
      assert.deepEqual(await next.maintenanceReview(), {
        state: 'unconfirmed', unconfirmedOperations: 1, code: 'WORKSPACE_UNCERTAIN_READERS', retryAfterSeconds: 5,
      });
      f.advance(60_000);
      assert.deepEqual(await next.maintenanceReview(), {
        state: 'support_required', unconfirmedOperations: 1, code: 'WORKSPACE_UNCERTAIN_READERS',
      });
      await assert.rejects(next.withRecordDeletion(() => assert.fail()), { code: 'WORKSPACE_UNCERTAIN_READERS' });
      assert.equal(f.alerts.length, 1);
      assert.equal(f.alerts[0].reason, 'unconfirmed_operation');
      f.advance(5 * 60_000);
      assert.equal((await next.maintenanceReview()).state, 'support_required');
      assert.equal(f.alerts.length, 2);
      assert.deepEqual(await next.getState(), before);
    });
    assert.equal((await next.maintenanceReview()).state, 'ready');
  });
});

test('owner review reports expired or uncertain readers in this studio without creating or modifying leases', async () => {
  const f = fixture({ workspace: currentWorkspace, enableTenants: () => true });
  const studio = { _id: 'a'.repeat(24), databaseName: 'studio_' + 'a'.repeat(24) };
  const other = { _id: 'b'.repeat(24), databaseName: 'studio_' + 'b'.repeat(24) };
  await runInWorkspace(studio, async () => {
    assert.equal(await f.gate.maintenanceBlock(), null);
    assert.equal(f.calls.length, 0);
    await f.gate.withExclusive(async () => {
      assert.equal(await f.gate.maintenanceBlock(), 'WORKSPACE_BUSY');
      await runInWorkspace(other, async () => assert.equal(await f.gate.maintenanceBlock(), null));
    });
    await f.gate.withShared(async () => {
      assert.equal(await f.gate.maintenanceBlock(), null);
      f.advance(60_001);
      const before = await f.gate.getState();
      assert.equal(await f.gate.maintenanceBlock(), 'WORKSPACE_UNCERTAIN_READERS');
      assert.deepEqual(await f.gate.getState(), before);
      await runInWorkspace(other, async () => assert.equal(await f.gate.maintenanceBlock(), null));
    });
    await f.State.updateOne({ _id: studio.databaseName }, { $set: { uncertainReaders: true } });
    assert.equal(await f.gate.maintenanceBlock(), 'WORKSPACE_UNCERTAIN_READERS');
    assert.equal((await f.gate.getState()).uncertainReaders, true);
  });
});

test('a transient release error retries only cleanup, never the completed work', async () => {
  const f = fixture({ wait: async delay => f.advance(delay) });
  const update = f.State.updateOne;
  let shared = 0, exclusive = 0, runs = 0;
  f.State.updateOne = async (filter, patch) => {
    if (patch.$pull?.readers?.id && ++shared === 1) throw new Error('transient');
    if (patch.$unset?.maintenanceToken && ++exclusive === 1) {
      await update(filter, patch);
      throw new Error('lost acknowledgement');
    }
    return update(filter, patch);
  };
  await f.gate.withShared(() => runs++);
  f.advance(60_001);
  await f.gate.withExclusive(() => runs++);
  assert.deepEqual([runs, shared, exclusive], [2, 2, 2]);
  assert.equal(await f.gate.maintenanceBlock(), null);
  assert.equal(f.state.readers.length, 0);
  assert.equal(f.state.maintenanceToken, undefined);
});

test('persistent release failure remains bounded and the expired lease still blocks reset', async () => {
  const f = fixture({ wait: async delay => f.advance(delay) });
  const update = f.State.updateOne;
  let releases = 0;
  f.State.updateOne = async (filter, patch) => {
    if (patch.$pull?.readers?.id) { releases++; throw new Error('offline'); }
    return update(filter, patch);
  };
  assert.equal(await f.gate.withShared(() => 'done'), 'done');
  assert.equal(releases, 3);
  f.advance(60_001);
  await assert.rejects(f.gate.withExclusive(() => assert.fail('unsafe reset')), { code: 'WORKSPACE_UNCERTAIN_READERS' });
  assert.equal(f.state.uncertainReaders, true);
});

test('record deletion waits for a background request, then runs once', async () => {
  const entered = deferred(), finish = deferred();
  let reader, runs = 0;
  const f = fixture({ workspace: currentWorkspace, enableTenants: () => true,
    wait: async () => { finish.resolve(); await reader; } });
  await runInWorkspace({ _id: 'a'.repeat(24), databaseName: 'studio_' + 'a'.repeat(24) }, async () => {
    reader = f.gate.withShared(async () => { entered.resolve(); await finish.promise; });
    await entered.promise;
    await f.gate.withRecordDeletion(async () => { await f.gate.assertExclusive(); runs++; });
    assert.equal(runs, 1);
    assert.equal(await f.gate.maintenanceBlock(), null);
  });
});

test('commercial reset waits only for active readers and never retries started work', async () => {
  const entered = deferred(), finish = deferred();
  let reader, waits = 0, runs = 0;
  const f = fixture({ workspace: currentWorkspace, enableTenants: () => true,
    wait: async () => { waits++; finish.resolve(); await reader; } });
  const studio = { _id: 'a'.repeat(24), databaseName: 'studio_' + 'a'.repeat(24) };
  await runInWorkspace(studio, async () => {
    reader = f.gate.withShared(async () => { entered.resolve(); await finish.promise; });
    await entered.promise;
    await assert.rejects(f.gate.withExclusive(() => assert.fail('must wait')), { code: 'WORKSPACE_BUSY' });
    assert.equal(waits, 0);
    await assert.rejects(f.gate.withExclusive(async () => {
      runs++;
      await f.gate.assertExclusive();
      throw Object.assign(new Error('synthetic error after admission'), { code: 'WORKSPACE_BUSY' });
    }, { waitForReaders: true }), /synthetic error after admission/);
    assert.equal(waits, 1);
    assert.equal(runs, 1);
    assert.equal((await f.gate.getState()).maintenanceToken, undefined);
  });
});

test('commercial reset bounds contention and never waits around a safety block or active maintenance', async () => {
  let elapsed = 0;
  const f = fixture({ workspace: currentWorkspace, enableTenants: () => true,
    wait: async delay => { elapsed += delay; f.advance(delay); } });
  const studio = { _id: 'a'.repeat(24), databaseName: 'studio_' + 'a'.repeat(24) };
  await runInWorkspace(studio, async () => {
    const entered = deferred(), finish = deferred();
    const reader = f.gate.withShared(async () => { entered.resolve(); await finish.promise; });
    await entered.promise;
    const reset = () => f.gate.withExclusive(() => assert.fail('reset should be blocked'), { waitForReaders: true });
    await assert.rejects(reset(), { code: 'WORKSPACE_BUSY' });
    assert.equal(elapsed, 3000);
    const set = values => f.State.updateOne({ _id: studio.databaseName }, { $set: values });
    await set({ maintenanceUntil: new Date(2_000_000) });
    await assert.rejects(reset(), { code: 'WORKSPACE_BUSY' });
    await set({ maintenanceUntil: null, resetCleanupPending: true });
    await assert.rejects(reset(), { code: 'WORKSPACE_BUSY' });
    await set({ resetCleanupPending: false, uncertainReaders: true });
    await assert.rejects(reset(), { code: 'WORKSPACE_UNCERTAIN_READERS' });
    assert.equal(elapsed, 3000);
    finish.resolve(); await reader;
  });
});

test('drain blocks new roots, permits retained work and awaits the final database release', async () => {
  const f = fixture(), entered = deferred(), startNested = deferred(), nestedReady = deferred();
  const finishNested = deferred(), releasing = deferred(), releaseAllowed = deferred();
  const update = f.State.updateOne;
  f.State.updateOne = async (...args) => {
    if (args[1].$pull?.readers?.id) { releasing.resolve(); await releaseAllowed.promise; }
    return update(...args);
  };
  let nested, drained = false;
  const root = f.gate.withShared(async () => {
    entered.resolve();
    await startNested.promise;
    nested = f.gate.withShared(async () => { nestedReady.resolve(); await finishNested.promise; });
    await nestedReady.promise;
  });
  await entered.promise;
  const pending = f.gate.startDrain();
  pending.then(() => { drained = true; });
  assert.equal(f.gate.startDrain(), pending);
  await assert.rejects(f.gate.withShared(() => {}), { code: 'WORKSPACE_DRAINING' });
  await assert.rejects(f.gate.withExclusive(() => {}), { code: 'WORKSPACE_DRAINING' });
  startNested.resolve(); await root;
  assert.equal(drained, false);
  finishNested.resolve(); await releasing.promise;
  assert.equal(drained, false);
  releaseAllowed.resolve(); await nested; await pending;
  assert.equal(drained, true);
  assert.equal(f.state.readers.length, 0);
  await assert.rejects(f.gate.withShared(() => {}), { code: 'WORKSPACE_DRAINING' });
});

test('drain includes unfinished admissions, failed acquisitions and throwing exclusive work', async () => {
  const f = fixture(), waiting = deferred(), release = deferred();
  let drained = false;
  f.State.findOneAndUpdate = async () => {
    waiting.resolve(); await release.promise;
    throw Error('synthetic acquisition failure');
  };
  const admission = f.gate.withShared(() => assert.fail('not admitted'));
  await waiting.promise;
  const pending = f.gate.startDrain().then(() => { drained = true; });
  await Promise.resolve();
  assert.equal(drained, false);
  release.resolve();
  await assert.rejects(admission, { code: 'WORKSPACE_GATE_UNAVAILABLE' });
  await pending;
  assert.equal(drained, true);
  const other = fixture();
  await assert.rejects(other.gate.withExclusive(async () => {
    other.gate.startDrain();
    await other.gate.withShared(() => other.gate.assertExclusive());
    throw new Error('synthetic error');
  }), /synthetic error/);
  await other.gate.startDrain();
  assert.equal(other.state.maintenanceToken, undefined);
});

test('an active request blocks exclusive maintenance and releases cleanly', async () => {
  const f = fixture(), entered = deferred(), finish = deferred();
  const shared = f.gate.withShared(async () => { entered.resolve(); await finish.promise; });
  await entered.promise;
  assert.equal(f.state.readers.length, 1);
  await assert.rejects(f.gate.withExclusive(async () => assert.fail('exclusive must not run')), error => error.status === 409);
  finish.resolve(); await shared;
  assert.equal(f.state.readers.length, 0);
  await f.gate.withExclusive(async context => {
    assert.equal(context.mode, 'exclusive'); assert.ok(f.state.maintenanceToken);
    await f.gate.assertExclusive();
  });
  assert.equal(f.state.maintenanceToken, undefined);
});

test('a pending studio reset admits only reset cleanup after its lease is released', async () => {
  const f = fixture({ workspace: currentWorkspace, enableTenants: () => true });
  const workspace = { _id: '650000000000000000000001', databaseName: 'studio_650000000000000000000001' };
  await runInWorkspace(workspace, async () => {
    await f.gate.getState();
    await f.State.updateOne({ _id: workspace.databaseName }, { $set: { resetCleanupPending: true } });
    await assert.rejects(f.gate.withShared(() => assert.fail('ordinary studio work was admitted')), { status: 409 });
    await assert.rejects(f.gate.withExclusive(() => assert.fail('unrelated maintenance was admitted')), { status: 409 });
    await f.gate.withShared(async () => {
      await f.gate.assertWrite({ modelName: 'AdminSession' });
      await assert.rejects(f.gate.assertWrite({ modelName: 'Lead' }), { status: 409 });
    }, { signIn: true });
    await f.gate.withExclusive(async () => {
      await f.gate.assertExclusive();
      await f.State.updateOne({ _id: workspace.databaseName }, { $set: { resetCleanupPending: false } });
    }, { allowResetCleanup: true });
    assert.equal(await f.gate.withShared(() => 'ready'), 'ready');
  });
});

test('nested fire-and-forget work retains its reader after the originating request ends', async () => {
  const f = fixture(), entered = deferred(), finish = deferred(); let background;
  await f.gate.withShared(() => {
    background = f.gate.withShared(async () => { entered.resolve(); await finish.promise; });
  });
  await entered.promise;
  assert.equal(f.state.readers.length, 1);
  await assert.rejects(f.gate.withExclusive(() => {}), error => error.status === 409);
  finish.resolve(); await background;
  assert.equal(f.state.readers.length, 0);
});

test('generation changes and expired reader leases fail closed before writes', async () => {
  const f = fixture();
  await f.gate.withShared(async () => {
    f.state.dataVersion++;
    await assert.rejects(f.gate.assertWrite({ modelName: 'Lead' }), error => error.code === 'WORKSPACE_GENERATION_CHANGED');
  });
  const expired = fixture();
  await expired.gate.withShared(async () => {
    expired.advance(60_001);
    await assert.rejects(expired.gate.assertWrite({ modelName: 'Invoice' }), error => error.status === 409);
  });
});

test('callbacks inherited from a completed request cannot write into the new generation', async () => {
  const f = fixture(); let callback, resource;
  await f.gate.withShared(() => {
    resource = new AsyncResource('old-studio-callback');
    callback = () => resource.runInAsyncScope(() => f.gate.assertWrite({ modelName: 'StudioConfig' }));
  });
  await f.gate.withExclusive(async () => { f.state.dataVersion++; });
  await assert.rejects(callback(), error => error.status === 409);
  resource.emitDestroy();
});

test('heartbeats retain active readers and invalidate the context on database failure', async () => {
  const f = fixture();
  await f.gate.withShared(async () => {
    f.advance(15_000); await f.timers[0]();
    assert.ok(Number(f.state.readers[0].expiresAt) > 1_060_000);
    const original = f.State.updateOne;
    f.State.updateOne = async () => { throw new Error('private database connection'); };
    await f.timers[0]();
    f.State.updateOne = original;
    await assert.rejects(f.gate.assertWrite({ modelName: 'Task' }), error => error.status === 409);
  });
});

test('a stale exclusive owner cannot clear a replacement lease or commit after expiry', async () => {
  const f = fixture();
  await f.gate.withExclusive(async () => {
    f.advance(EXCLUSIVE_LEASE_MS + 1);
    await assert.rejects(f.gate.assertExclusive(), error => error.status === 409);
    await assert.rejects(f.gate.assertWrite({ modelName: 'User' }), error => error.status === 409);
    f.state.maintenanceToken = 'replacement';
  });
  assert.equal(f.state.maintenanceToken, 'replacement');
});

test('tenant jobs bypass the personal gate and cannot acquire personal exclusive maintenance', async () => {
  const f = fixture({ workspace: () => ({ _id: 'a'.repeat(24) }) });
  assert.equal(await f.gate.withShared(() => 'tenant'), 'tenant');
  await f.gate.assertWrite({ modelName: 'Invoice' });
  await assert.rejects(f.gate.withExclusive(() => {}), error => error.status === 403);
  assert.equal(f.calls.length, 0);
});

test('commercial leases fence an old workspace snapshot and remain independent across studios', async () => {
  const f = fixture({ workspace: currentWorkspace, enableTenants: () => true });
  const firstId = 'a'.repeat(24), secondId = 'b'.repeat(24);
  const first = { _id: firstId, databaseName: 'studio_' + firstId, resetRevision: 0 };
  const second = { _id: secondId, databaseName: 'studio_' + secondId, resetRevision: 0 };
  await runInWorkspace(first, () => f.gate.withShared(async lease => {
    await runInWorkspace(second, () => f.gate.withExclusive(async secondLease => {
      assert.equal(secondLease.key, second.databaseName);
      await f.gate.assertExclusive();
    }));
    assert.equal(lease.key, first.databaseName);
    await f.gate.assertWrite({ modelName: 'Task' });
    await assert.rejects(f.gate.withExclusive(() => assert.fail('Shared studio cannot reset')), error => error.status === 409);
  }));
  await runInWorkspace(first, () => f.gate.withExclusive(async lease => {
    await f.gate.assertExclusive();
    await f.State.updateOne({ _id: lease.key, maintenanceToken: lease.token }, { $inc: { dataVersion: 1 } });
  }));
  await assert.rejects(runInWorkspace(first, () => f.gate.withShared(() => assert.fail('Old studio must reload'))),
    error => error.code === 'WORKSPACE_GENERATION_CHANGED');
  await runInWorkspace({ ...first, resetRevision: 1 }, () => f.gate.withShared(async lease => assert.equal(lease.dataVersion, 1)));
  await runInWorkspace(second, () => f.gate.withShared(async lease => assert.equal(lease.dataVersion, 0)));
  assert.equal(f.state, undefined);
});

test('paused integrations skip provider workers without running their callbacks', async () => {
  const f = fixture({ paused: true }); let called = false;
  assert.deepEqual(await f.gate.withShared(() => { called = true; }, { integrations: true }), { skipped: true, paused: true });
  assert.equal(called, false); assert.equal(f.state.readers.length, 0);
  assert.equal(await f.gate.withShared(() => 'local archive'), 'local archive');
});

test('HTTP client closing during database admission cannot strand a reader or run a handler', async () => {
  const f = fixture({ workspace: currentWorkspace, enableTenants: () => true });
  const studio = { _id: 'a'.repeat(24), databaseName: 'studio_' + 'a'.repeat(24) };
  await runInWorkspace(studio, async () => {
    const res = new EventEmitter();
    let ran = false;
    f.gate.middleware()({ method: 'GET', originalUrl: '/api/studio/settings' }, res, () => { ran = true; });
    // A tab closes before the asynchronous lease acquisition has completed.
    res.destroyed = true;
    res.emit('close');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal((await f.gate.getState()).readers.length, 0);
    assert.equal(ran, false);
    await f.gate.withExclusive(() => f.gate.assertExclusive());
    await f.gate.startDrain();
  });
});

test('HTTP middleware releases a closed response but retains independent provider work', async () => {
  const f = fixture(), entered = deferred(), finish = deferred(), response = new EventEmitter();
  Object.assign(response, { headersSent: false, set() {}, status() { return this; }, json() { this.headersSent = true; this.emit('finish'); } });
  const req = { originalUrl: '/api/invoices/a/send' }; let background;
  f.gate.middleware()(req, response, () => {
    background = f.gate.withShared(async () => { entered.resolve(); await finish.promise; });
    response.emit('close');
  });
  await entered.promise;
  assert.equal(req.studioDataVersion, 0);
  await assert.rejects(f.gate.withExclusive(() => {}), error => error.status === 409);
  finish.resolve(); await background;
  assert.equal(f.state.readers.length, 0);
});

test('provider webhooks are paused while archive handlers gate themselves', async () => {
  const f = fixture({ paused: true }), done = deferred(), response = new EventEmitter();
  Object.assign(response, { headersSent: false, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; done.resolve(); } });
  f.gate.middleware()({ originalUrl: '/api/auth/google/webhook' }, response, () => assert.fail('paused webhook must not run'));
  await done.promise; assert.equal(response.statusCode, 503); assert.equal(response.body.code, 'WORKSPACE_INTEGRATIONS_PAUSED');
  let next = false;
  f.gate.middleware()({ originalUrl: '/api/studio/security/workspace-reset' }, {}, () => { next = true; });
  assert.equal(next, true);
});

test('the write plugin covers document, query, insertMany, bulkWrite and aggregate writes', async () => {
  const f = fixture(), hooks = [];
  const mongoose = { plugin(callback) { callback({ pre(...args) { hooks.push(['pre', ...args]); }, post(...args) { hooks.push(['post', ...args]); }, on(...args) { hooks.push(['event', ...args]); } }); } };
  f.gate.installWriteFence(mongoose); f.gate.installWriteFence(mongoose);
  assert.ok(hooks.some(hook => hook[0] === 'pre' && Array.isArray(hook[1]) && hook[1].includes('save')));
  assert.ok(hooks.some(hook => hook[0] === 'pre' && Array.isArray(hook[1]) && hook[1].includes('updateMany')));
  assert.ok(hooks.some(hook => hook[0] === 'pre' && Array.isArray(hook[1]) && hook[1].includes('insertMany') && hook[1].includes('bulkWrite')));
  assert.ok(hooks.some(hook => hook[0] === 'pre' && hook[1] === 'aggregate'));
  await assert.rejects(f.gate.assertWrite({ modelName: 'Lead' }), error => error.code === 'WORKSPACE_WRITE_UNFENCED');
  await f.gate.assertWrite({ modelName: 'StudioArchiveChunk' });
  await f.gate.assertWrite({ modelName: 'SaaSAccount' });
  await f.gate.withShared(() => f.gate.assertWrite({ modelName: 'Lead' }));
});

test('real Mongoose document and query middleware fence writes and release operation pins', async () => {
  const f = fixture(), mongoose = new (require('mongoose').Mongoose)();
  f.gate.installWriteFence(mongoose);
  const Model = mongoose.model('Lead', new mongoose.Schema({ name: { type: String, required: true } }));
  let writes = 0;
  Model.collection.updateOne = async () => { writes++; return { acknowledged: true, matchedCount: 1 }; };
  Model.collection.insertOne = async doc => { writes++; return { acknowledged: true, insertedId: doc._id }; };
  Model.collection.deleteOne = async () => { writes++; return { acknowledged: true, deletedCount: 1 }; };
  Model.collection.insertMany = async () => { writes++; return { acknowledged: true }; };
  Model.collection.bulkWrite = async () => { writes++; return { acknowledged: true }; };
  await assert.rejects(Model.updateOne({}, { $set: { name: 'unfenced' } }), error => error.code === 'WORKSPACE_WRITE_UNFENCED');
  await assert.rejects(new Model({ name: 'unfenced' }).save(), error => error.code === 'WORKSPACE_WRITE_UNFENCED');
  await assert.rejects(Model.insertMany([{ name: 'unfenced' }]), error => error.code === 'WORKSPACE_WRITE_UNFENCED');
  await assert.rejects(Model.bulkWrite([{ insertOne: { document: { name: 'unfenced' } } }]), error => error.code === 'WORKSPACE_WRITE_UNFENCED');
  assert.equal(writes, 0);
  await f.gate.withShared(async () => {
    await Model.updateOne({}, { $set: { name: 'safe' } });
    const doc = await new Model({ name: 'safe' }).save();
    await doc.deleteOne();
    await Model.insertMany([{ name: 'safe' }]);
    await Model.bulkWrite([{ insertOne: { document: { name: 'safe' } } }]);
  });
  assert.equal(writes, 5); assert.equal(f.state.readers.length, 0);
});

test('expired readers persistently block exclusive work until documented operator maintenance', async () => {
  const f = fixture(), entered = deferred(), finish = deferred();
  const old = f.gate.withShared(async () => { entered.resolve(); await finish.promise; });
  await entered.promise; f.advance(60_001);
  await assert.rejects(f.gate.withExclusive(() => assert.fail('must stay blocked')), error => error.code === 'WORKSPACE_UNCERTAIN_READERS');
  assert.equal(f.state.uncertainReaders, true);
  finish.resolve(); await old;
  assert.equal(await f.gate.withShared(() => 'normal work'), 'normal work');
  assert.equal((await f.gate.getState()).uncertainReaders, true);
  await assert.rejects(f.gate.withExclusive(() => {}), error => error.code === 'WORKSPACE_UNCERTAIN_READERS');
  // Simulates documented operator-only DB repair after every old process and
  // transaction has stopped. There is deliberately no HTTP auto-clear API.
  await f.State.updateOne({ _id: 'legacy' }, { $set: { uncertainReaders: false, readers: [] } });
  await f.gate.withExclusive(() => 'maintenance admitted');
});

test('concurrent bulk operations retain their own leases through reverse completion and errors', async () => {
  const f = fixture(), mongoose = new (require('mongoose').Mongoose)();
  f.gate.installWriteFence(mongoose);
  const Model = mongoose.model('BulkRecord', new mongoose.Schema({ name: { type: String, required: true } }));
  const enteredA = deferred(), enteredB = deferred(), finishA = deferred(), finishB = deferred();
  Model.collection.insertMany = async rows => {
    const name = rows[0].name;
    (name === 'A' ? enteredA : enteredB).resolve();
    await (name === 'A' ? finishA : finishB).promise;
    if (name === 'B') throw new Error('synthetic failed insertion');
    return { acknowledged: true };
  };
  let bulkA, bulkB;
  await f.gate.withShared(() => { bulkA = Model.insertMany([{ name: 'A' }]); });
  await enteredA.promise;
  await f.gate.withShared(() => { bulkB = Model.insertMany([{ name: 'B' }]); });
  const failureB = assert.rejects(bulkB, /synthetic failed insertion/);
  await enteredB.promise;
  assert.equal(f.state.readers.length, 2);
  finishB.resolve(); await failureB;
  assert.equal(f.state.readers.length, 1);
  await assert.rejects(f.gate.withExclusive(() => {}), error => error.status === 409);
  finishA.resolve(); await bulkA;
  assert.equal(f.state.readers.length, 0);
  await f.gate.withShared(async () => {
    await assert.rejects(Model.insertMany([{}]), /validation/i);
  });
  assert.equal(f.state.readers.length, 0);
});

test('paused incoming enquiry webhooks cannot recreate business records after reset',async()=>{
 const f=fixture({paused:true}),done=deferred(),response=new EventEmitter();let next=false;
 Object.assign(response,{headersSent:false,status(code){this.statusCode=code;return this;},json(body){this.body=body;done.resolve();}});
 f.gate.middleware()({originalUrl:'/API/WEBHOOKS/ENQUIRIES/?delivery=1'},response,()=>{next=true;});
 await done.promise;assert.equal(next,false);assert.equal(response.statusCode,503);assert.equal(response.body.code,'WORKSPACE_INTEGRATIONS_PAUSED');
});
test('SaaS control-plane paths bypass the personal maintenance state entirely',()=>{
 const f=fixture();
 for(const originalUrl of ['/api/saas/config','/API/SAAS/signup','/api/saas/billing/webhook?delivery=1','/api/saas']){
  let next=false;f.gate.middleware()({originalUrl},{},()=>{next=true;});assert.equal(next,true,originalUrl);
 }
 assert.equal(f.calls.length,0);
});
