'use strict';

// This test only runs inside its own disposable, networkless image.
// Use a harmless local marker signature, never live attachments or malware.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { existsSync, mkdtempSync, writeFileSync, rmSync } = require('node:fs');
const { setTimeout: pause } = require('node:timers/promises');
const { createMediaInspector } = require('./metaMediaScan');
const { MAX_BYTES } = require('./metaAssets');

test('local clamd inspects clean and marked bytes, and fails closed after shutdown', { timeout: 35000 }, async t => {
  const socket = '/run/clamav/clamd.ctl';
  assert.equal(process.getuid(), 1000);
  assert.equal(existsSync(socket), false);
  const dir = mkdtempSync('/tmp/sx-inspect-');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const marked = Buffer.from('This harmless StudioXOS QA marker must be withheld by the local test signature.');
  const hash = createHash('sha256').update(marked).digest('hex');
  writeFileSync(dir + '/qa.hsb', hash + ':' + marked.length + ':StudioXOS.LocalTest\n');
  writeFileSync(dir + '/qa.conf', ['Foreground yes', 'DatabaseDirectory ' + dir,
    'LocalSocket ' + socket, 'LocalSocketMode 600', 'MaxThreads 2',
    'MaxFileSize 8M', 'MaxScanSize 16M', 'StreamMaxLength 8M', 'AlertExceedsMax yes', ''].join('\n'));
  const proc = spawn('/usr/sbin/clamd', ['--config-file=' + dir + '/qa.conf'], { stdio: 'inherit' });
  const closed = once(proc, 'close');
  t.after(() => { if (proc.exitCode == null && proc.signalCode == null) proc.kill('SIGKILL'); });
  for (let i = 0; i < 120 && !existsSync(socket) && proc.exitCode == null; i++) await pause(100);
  assert.ok(existsSync(socket), 'Test engine did not create its private socket');
  const inspect = createMediaInspector({ env: { NODE_ENV: 'development', STUDIO_META_CLAMD_SOCKET: socket } });
  assert.equal(await inspect(Buffer.from('Harmless StudioXOS QA test data without a matching signature.')), 'clean');
  await assert.rejects(inspect(marked), { code: 'META_MEDIA_BLOCKED' });
  assert.equal(await inspect(Buffer.alloc(MAX_BYTES, 42)), 'clean');
  proc.kill('SIGTERM');
  await closed;
  await assert.rejects(inspect(marked), { code: 'META_MEDIA_UNAVAILABLE' });
});
