// Interactive companion to supportBrowser.cjs. This file is only an executable
// test fixture. It cannot attach to a running app, remote database or API.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { dist, fixture } = require('./supportFixture.cjs');

const writeRoutes = /^\/api\/(?:studio\/security\/activity$|saas\/help\/|platform\/(?:help\/|complete$|logout$))/;
const scriptValue = (value) => JSON.stringify(value).replaceAll('<', '\\u003c');

async function preview(t) {
  assert.ok(fs.existsSync(path.join(dist, 'index.html')), 'Build the commercial frontend first');
  let owner;
  const f = await fixture(t, ({ app, base, platformProof }) => {
    const host = new URL(base).host;
    app.use((req, res, next) => {
      const nonce = randomBytes(16).toString('base64');
      res.locals.nonce = nonce;
      res.set({
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy':
          "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; " +
          "connect-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; " +
          "script-src 'self' 'nonce-" +
          nonce +
          "'",
      });
      if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== base))
        return res.sendStatus(403);
      if (
        owner &&
        !['GET', 'HEAD'].includes(req.method) &&
        !(req.method === 'POST' && writeRoutes.test(req.path))
      ) {
        return res.status(403).json({ msg: 'Only support features can be changed in this local preview.' });
      }
      next();
    });
    function enter(res, script) {
      res
        .type('html')
        .send(
          '<!doctype html><meta charset="utf-8"><title>Studio X OS · Local test studio</title>' +
            '<script nonce="' +
            res.locals.nonce +
            '">' +
            script +
            '</script>',
        );
    }
    app.get('/preview/member', (_req, res) => {
      if (!owner) return res.sendStatus(503);
      const { token, user } = owner.session;
      enter(
        res,
        'localStorage.setItem("token",' +
          scriptValue(token) +
          ');' +
          'localStorage.setItem("user",JSON.stringify(' +
          scriptValue(user) +
          '));' +
          'location.replace("/admin/invoices")',
      );
    });
    app.get('/preview/operator', async (_req, res) => {
      if (!owner) return res.sendStatus(503);
      try {
        const { ticket, browserProof } = await platformProof();
        enter(
          res,
          'sessionStorage.setItem("sx-platform-google-proof",' +
            scriptValue(browserProof) +
            ');' +
            'location.replace(' +
            scriptValue('/platform#ticket=' + ticket) +
            ')',
        );
      } catch {
        res.status(503).send('Could not start the local operator session. Refresh to try again.');
      }
    });
  });
  const studio = await f.studio('Daybreak Studio · Sandbox', 'Mira');
  const workspace = await require('../saas/models').Workspace.findById(studio.scope.workspaceId);
  const gate = require('../services/studioArchiveGate');
  await require('../saas/tenantContext').runInWorkspace(workspace, () =>
    gate.withShared(() =>
      require('../models/Invoice').create({
        documentStatus: 'Sent',
        documentNumber: 'INV-2026-45',
        title: 'Studio portraits',
        clientName: 'Sample client',
        invoiceDate: new Date(),
        total: 15000,
        advancePaid: 0,
      }),
    ),
  );
  await f.staleSeat(studio);
  owner = studio;
  return f.base;
}

async function run() {
  const cleanups = [];
  let finish;
  const stop = new Promise((resolve) => {
    finish = resolve;
  });
  process.once('SIGINT', finish);
  process.once('SIGTERM', finish);
  const timer = setTimeout(finish, 90 * 60_000);
  try {
    const base = await preview({ after: (fn) => cleanups.push(fn) });
    console.log('Local Studio X OS support preview · Synthetic data · Stops in 90 minutes');
    console.log(base + '/preview/member');
    console.log(base + '/preview/operator');
    await stop;
  } finally {
    clearTimeout(timer);
    for (const cleanup of cleanups.reverse()) await cleanup();
  }
}

if (require.main === module) {
  run().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
