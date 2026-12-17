// Full regression suite on a verified, fresh loopback replica set.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { startRegistry } = require('../tests/platformRegistry');

test('full backend suite on an isolated replica', async (t) => {
  await startRegistry(t);
  const port = String(require('mongoose').connection.port);
  assert.match(port, /^\d+$/);
  const env = { ...process.env, STUDIO_TEST_REPLICA_PORT: port, STUDIO_AUDIT_MONGO_PORT: port };
  delete env.STUDIO_SUPPORT_AI_KEY;
  delete env.STUDIO_SUPPORT_AI_MODEL;
  delete env.STUDIO_AI_SUPPORT_ENABLED;
  const child = spawn(
    process.execPath,
    ['--test', '--test-concurrency=3', 'tests/*.test.js', 'integration/*.test.js'],
    {
      stdio: 'inherit',
      cwd: path.resolve(__dirname, '..'),
      env,
    },
  );
  const [status] = await once(child, 'exit');
  assert.equal(status, 0);
});
