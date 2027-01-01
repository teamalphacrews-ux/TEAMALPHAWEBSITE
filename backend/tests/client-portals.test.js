const test = require('node:test');
const assert = require('node:assert/strict');
const { createPortalPolicy, verifiedOrigin } = require('../saas/portalHosts');
const { runInWorkspace } = require('../saas/tenantContext');

const studio = 'a'.repeat(24), other = 'b'.repeat(24), secret = 'd'.repeat(64);
const origin = 'https://couples.fictional.test', another = 'https://couples.other.test';
const canonical = 'https://studio.example.test';
const config = (pairs = [[studio, origin], [other, another]]) => ({
  FRONTEND_URL: canonical, API_PUBLIC_URL: 'https://api.example.test', SAAS_ENABLED: 'true',
  SAAS_VERIFIED_CLIENT_PORTALS: JSON.stringify(pairs),
});
const workspace = _id => ({ _id, state: 'active', databaseName: 'studio_' + _id });

test('only exact operator-verified origins and matching tenant tokens can generate branded links', () => {
  const env = config();
  assert.equal(verifiedOrigin(undefined, env), undefined);
  runInWorkspace(workspace(studio), () => {
    assert.equal(verifiedOrigin(undefined, env), origin);
    assert.equal(verifiedOrigin(studio + '.' + secret, env), origin);
    assert.equal(verifiedOrigin(undefined, { ...env, SAAS_ENABLED: 'false' }), undefined);
    assert.equal(verifiedOrigin(undefined, config([])), undefined);
    for (const token of [secret, null, other + '.' + secret, studio + '.bad'])
      assert.throws(() => verifiedOrigin(token, env), { status: 503 });
  });
  runInWorkspace(workspace(other), () => assert.equal(verifiedOrigin(undefined, env), another));
  runInWorkspace({ ...workspace(studio), state: 'suspended' }, () =>
    assert.throws(() => verifiedOrigin(undefined, env), { status: 503 }));
  const policy = createPortalPolicy(env);
  assert.equal(policy.matches(origin), true);
  for (const alias of [origin + '/', origin + '.example', origin.toUpperCase(), canonical, '', undefined])
    assert.equal(policy.matches(alias), false);
});

test('a single invalid or duplicate mapping invalidates the whole opt-in without logging the configuration', () => {
  const invalid = [
    null, {}, [studio, origin], [['unknown', origin]], [[studio, origin], [studio, another]],
    [[studio, origin], [other, origin]], [[studio, origin, true]],
    ...['http://clients.any.test', 'https://*.any.test', 'https://a..test', 'https://A.example.test',
      'https://127.0.0.1', 'https://[::1]', 'https://admin.localhost', 'https://dev.internal',
      'https://user:pass@clients.example.test', origin + '/', origin + ':443', origin + ':8080',
      origin + '/app', origin + '?k=v', origin + '#k', 'https://studioxos.com', canonical,
      'https://clients.studioxos.com', 'https://api.example.test'].map(value => [[studio, origin], [other, value]]),
  ];
  for (const rows of invalid) assert.throws(() => createPortalPolicy(config(rows)), { status: 503 });
  assert.throws(() => createPortalPolicy({ ...config(), SAAS_VERIFIED_CLIENT_PORTALS: 'malformed' }), { status: 503 });
});

test('the public portal accepts only matching document actions and no session credentials', () => {
  const policy = createPortalPolicy(config());
  function call(method, path, headers = {}) {
    const res = {
      code: 200, next: false, headers: {}, vary() {}, status(code) { this.code = code; return this; },
      end() {}, set(key, value) { this.headers[key] = value; },
    };
    policy.guard({ method, path, headers: { origin, ...headers }, is: () => true }, res, () => { res.next = true; });
    assert.equal(res.headers['Access-Control-Allow-Credentials'], undefined);
    return res;
  }
  const quote = '/api/quotes/' + studio + '.' + secret;
  const invoice = '/api/public-invoices/' + studio + '.' + secret;
  for (const [path, method] of [[quote, 'GET'], [invoice, 'GET'], [quote + '/project', 'GET'], [quote + '/accept', 'POST'],
    [quote + '/approval-code', 'POST'], [quote + '/messages', 'POST'], [quote + '/messages', 'GET'], [invoice + '/payments/order', 'POST']]) {
    const result = call(method, path);
    assert.ok(result.next);
    assert.equal(result.headers['Access-Control-Allow-Origin'], origin);
    const options = call('OPTIONS', path, { 'access-control-request-method': method, 'access-control-request-headers': 'Content-Type' });
    assert.equal(options.code, 204);
    assert.equal(options.next, false);
    assert.equal(options.headers['Access-Control-Allow-Methods'], method);
  }
  for (const path of ['/api/auth/me', '/api/saas/login', '/api/enquiry-forms/' + studio + '.' + secret,
    '/api/quotes/' + secret, quote.replace(studio, other), invoice.replace(studio, other),
    quote + '/other', quote + '/%2e%2e/admin', invoice + '/project', invoice + '/approval-code', quote.replace(studio, other) + '/approval-code', '/api/saas/oauth/apple/callback',
    '/api/studio-whatsapp/webhook', '/socket.io/', '/admin']) {
    for (const method of ['GET', 'POST', 'OPTIONS']) {
      const result = call(method, path, { 'access-control-request-method': 'GET' });
      assert.equal(result.code, 403);
      assert.equal(result.next, false);
      assert.equal(result.headers['Access-Control-Allow-Origin'], undefined);
    }
  }
  for (const key of ['cookie', 'authorization', 'x-auth-token', 'x-studio-device']) {
    assert.equal(call('GET', quote, { [key]: 'not-a-session' }).code, 403);
    assert.equal(call('OPTIONS', quote, { 'access-control-request-method': 'GET',
      'access-control-request-headers': 'Content-Type,' + key }).code, 403);
  }
  assert.equal(call('DELETE', invoice).code, 403);
  assert.equal(call('GET', '/api/auth/me', { origin: canonical }).next, true);
});

test('share, retrieve and rotate tenant quote and invoice links against the public handlers', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires an isolated local Mongo replica set',
}, async t => {
  let policy;
  const app = await require('../integration/supportFixture.cjs').fixture(t, ({ app }) => {
    app.use((req, res, next) => policy ? policy.guard(req, res, next) : next());
    const middleware = [require('express').json(), require('../saas/publicTokens').createPublicWorkspaceMiddleware(),
      require('../services/studioArchiveGate').middleware()];
    app.use('/api/quotes', ...middleware, require('../routes/publicQuoteRoutes'));
    app.use('/api/public-invoices', ...middleware, require('../routes/publicInvoiceRoutes'));
  });
  const owner = await app.studio('Fictional portal studio', 'Tara');
  const id = owner.scope.workspaceId;
  Object.assign(process.env, config([[id, origin], [other, another]]));
  policy = createPortalPolicy();
  const { Workspace } = require('../saas/models');
  const user = await Workspace.findById(id);
  const mail = require('../services/studioMailer');
  const quote = await runInWorkspace(user, () => require('../services/studioArchiveGate').withShared(async () => {
    assert.equal(mail.frontendOrigin(), canonical);
    assert.equal(mail.portalOrigin(), origin);
    return require('../models/Quotation').create({ title: 'Wedding', clientName: 'Sample', email: 'sample@example.test',
      documentNumber: 'Q-700', expiryEnabled: false, items: [{ title: 'Film', quantity: 1, unitPricePaise: 500000 }],
      subtotalPaise: 500000, totalPaise: 500000, taxPaise: 0, taxRateBps: 0 });
  }));
  assert.equal(mail.portalOrigin(), canonical);
  async function admin(path, method = 'POST') {
    const reply = await fetch(app.base + '/api/' + path, { method,
      headers: { Authorization: 'Bearer ' + owner.session.token, 'Content-Type': 'application/json',
        'X-Forwarded-Host': 'untrusted.example.test' }, body: method === 'POST' ? JSON.stringify({ host: another }) : undefined });
    assert.equal(reply.status, 200, path);
    return reply.json();
  }
  async function read(path, expected, from = origin, body) {
    const response = await fetch(app.base + '/api/' + path, { method: body ? 'POST' : 'GET',
      headers: { Origin: from, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    assert.equal(response.status, expected);
    assert.equal(response.headers.get('access-control-allow-origin'), expected === 403 ? null : from);
    assert.equal(response.headers.get('access-control-allow-credentials'), null);
    return response;
  }
  const base = 'studio/quotations/' + quote.id;
  const shared = await admin(base + '/share');
  assert.equal(shared.url, origin + '/quote/' + shared.token);
  assert.equal((await admin(base + '/client-link', 'GET')).url, shared.url);
  await read('quotes/' + shared.token, 200);
  await read('quotes/' + shared.token, 403, another);
  await read('auth/me', 403);
  const fresh = await admin(base + '/share/regenerate');
  assert.equal(fresh.url, origin + '/quote/' + fresh.token);
  assert.notEqual(fresh.token, shared.token);
  await read('quotes/' + shared.token, 404);
  await read('quotes/' + fresh.token + '/accept', 200, origin, { revision: 1, consent: true, acceptedBy: 'Sample' });
  await read('quotes/' + fresh.token + '/project', 200);
  const invoice = await runInWorkspace(user, () => require('../models/Invoice').findOne({ sourceQuotation: quote.id }));
  const link = 'invoices/' + invoice.id + '/share';
  const issued = await admin(link);
  assert.ok(issued.url.startsWith(origin + '/invoice/' + id + '.'));
  assert.equal((await admin(link)).url, issued.url);
  const original = issued.url.split('/').at(-1);
  await read('public-invoices/' + original, 200);
  await read('public-invoices/' + original, 403, another);
  const replacement = await admin(link + '/regenerate');
  assert.ok(replacement.url.startsWith(origin + '/invoice/' + id + '.'));
  await read('public-invoices/' + original, 404);
  await read('public-invoices/' + replacement.url.split('/').at(-1), 200);
});
