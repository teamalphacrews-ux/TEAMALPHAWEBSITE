const assert = require('node:assert/strict');
const { once } = require('node:events');
const mongoose = require('mongoose');

// Own the database directory and verify the disposable process before any
// writes. No existing replica set or external database URL is accepted.
async function startRegistry(t) {
  const { spawn } = require('node:child_process');
  const { mkdtemp, realpath, rm } = require('node:fs/promises');
  const path = require('node:path');
  const { randomBytes } = require('node:crypto');
  const { setTimeout: wait } = require('node:timers/promises');
  const replica = 'platform_' + randomBytes(8).toString('hex');
  const executable = process.env.STUDIO_AUDIT_MONGOD;
  assert.ok(path.isAbsolute(executable));
  for (const key of ['MONGO_URI', 'MONGODB_URI', 'MONGO_URL', 'DATABASE_URL']) assert.equal(process.env[key], undefined);
  const probe = require('node:net').createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const dir = await mkdtemp(path.join(require('node:os').tmpdir(), 'studio-platform-'));
  const server = spawn(executable, ['--dbpath', dir, '--port', String(port), '--bind_ip', '127.0.0.1',
    '--replSet', replica, '--wiredTigerCacheSizeGB', '0.25', '--logpath', path.join(dir, 'mongo.log')], { stdio: 'ignore' });
  const uri = 'mongodb://127.0.0.1:' + port + '/test_' + replica;
  const client = new mongoose.mongo.MongoClient(uri, { directConnection: true, serverSelectionTimeoutMS: 10000 });
  t.after(async () => {
    await client.close();
    await mongoose.disconnect();
    if (server.pid && server.exitCode === null && server.signalCode === null) {
      const stopped = once(server, 'exit');
      server.kill('SIGTERM');
      await stopped;
    }
    await rm(dir, { recursive: true, force: true });
  });
  await once(server, 'spawn');
  await client.connect();
  const admin = client.db('admin');
  assert.equal((await admin.command({ serverStatus: 1 })).pid, server.pid);
  const { parsed } = await admin.command({ getCmdLineOpts: 1 });
  assert.equal(await realpath(parsed.storage.dbPath), await realpath(dir));
  assert.equal(parsed.net.bindIp, '127.0.0.1');
  assert.equal(parsed.replication.replSet, replica);
  await admin.command({ replSetInitiate: { _id: replica, members: [{ _id: 0, host: '127.0.0.1:' + port }] } });
  for (let n = 0; n < 100 && !(await admin.command({ hello: 1 })).isWritablePrimary; n++) await wait(100);
  assert.equal((await admin.command({ hello: 1 })).isWritablePrimary, true);
  await mongoose.connect(uri, { replicaSet: replica, serverSelectionTimeoutMS: 10000 });
}
module.exports = { startRegistry };
