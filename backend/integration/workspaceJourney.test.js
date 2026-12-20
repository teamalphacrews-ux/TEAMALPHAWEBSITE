// STUDIO_AUDIT_MONGOD=/absolute/path/to/mongod node --test integration/workspaceJourney.test.js
// Creates its own loopback replica set and two synthetic studios. No existing DB URI is accepted.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, realpath, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { randomBytes } = require('node:crypto');
const { spawn, fork } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { MongoClient, ObjectId } = require('mongoose').mongo;
const { planLimits } = require('../saas/plans');

async function unusedPort() {
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  server.close();
  await once(server, 'close');
  return port;
}
async function stop(child, signal) {
  if (!child || child.exitCode != null || child.signalCode != null) return;
  const exited = once(child, 'exit');
  if (signal) child.kill(signal);
  else child.disconnect();
  await exited;
}
test('commercial enquiry, project, task, quote, payment and recovery survive application and database restarts', {
  skip: process.env.STUDIO_AUDIT_MONGOD ? false : 'requires a local mongod executable', timeout: 90000,
}, async t => {
  for (const name of ['MONGO_URI', 'MONGODB_URI', 'MONGO_URL', 'DATABASE_URL'])
    assert.ok(!process.env[name], 'Refusing a supplied database environment: ' + name);
  const dir = await mkdtemp(path.join(tmpdir(), 'studio-journey-'));
  const port = await unusedPort();
  const credentials = { JWT_SECRET: randomBytes(32).toString('hex'), BACKUP_SECRET: randomBytes(32).toString('hex'), VAULT_SECRET: randomBytes(32).toString('base64') };
  const db = new MongoClient('mongodb://127.0.0.1:' + port + '/?directConnection=true', { serverSelectionTimeoutMS: 15000 });
  let mongo, service, origin;
  t.after(async () => {
    await stop(service);
    await db.close();
    await stop(mongo, 'SIGTERM');
    await rm(dir, { recursive: true, force: true });
  });
  async function startMongo(first) {
    mongo = spawn(process.env.STUDIO_AUDIT_MONGOD, ['--dbpath', dir, '--bind_ip', '127.0.0.1', '--port', String(port),
      '--replSet', 'studioAudit', '--logpath', path.join(dir, 'mongo.log'), '--logappend'], { stdio: 'ignore' });
    await once(mongo, 'spawn');
    await db.connect();
    const admin = db.db('admin');
    const options = await admin.command({ getCmdLineOpts: 1 });
    assert.equal(await realpath(options.parsed.storage.dbPath), await realpath(dir));
    assert.equal(options.parsed.net.bindIp, '127.0.0.1');
    assert.equal(options.parsed.net.port, port);
    assert.equal((await admin.command({ serverStatus: 1 })).pid, mongo.pid);
    if (first) await admin.command({ replSetInitiate: { _id: 'studioAudit', members: [{ _id: 0, host: '127.0.0.1:' + port }] } });
    for (let n = 0; n < 120; n++) {
      if ((await admin.command({ hello: 1 })).isWritablePrimary) return;
      await delay(100);
    }
    assert.fail('disposable replica set did not elect a primary');
  }
  async function startApp({ writeFence = true } = {}) {
    service = fork(path.join(__dirname, 'workspaceJourneyServer.js'), [String(port)], { execArgv: [], env: {
      NODE_ENV: 'test', SAAS_ENABLED: 'true', SAAS_SIGNUP_ENABLED: 'true', ...credentials,
      STUDIO_JOURNEY_WRITE_FENCE: String(writeFence),
      FRONTEND_URL: 'http://127.0.0.1', PUBLIC_FRONTEND_URL: 'http://127.0.0.1',
      API_PUBLIC_URL: 'http://127.0.0.1',
      SAAS_GOOGLE_CLIENT_ID: 'fixture.apps.googleusercontent.com',
      SAAS_GOOGLE_CLIENT_SECRET: 'local-fixture-only',
      SAAS_GOOGLE_REDIRECT_URI: 'http://127.0.0.1/api/saas/oauth/google/callback',
    }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    const listenPort = await new Promise((resolve, reject) => {
      const failed = () => reject(new Error('HTTP fixture exited during startup'));
      service.once('exit', failed);
      service.once('message', value => { service.off('exit', failed); resolve(value); });
    });
    origin = 'http://127.0.0.1:' + listenPort;
  }
  const request = async (method, route, token, body, expected = 200) => {
    const response = await fetch(origin + '/api' + route, {
      method, headers: { ...(token && { 'x-auth-token': token }), 'Content-Type': 'application/json' },
      ...(body && { body: JSON.stringify(body) }),
    });
    const data = await response.json();
    const description = route.replace(/(\/(?:quotes|invitations)\/)[^/]+/, '$1[link]');
    assert.equal(response.status, expected, method + ' ' + description + ' ' + (data.msg || data.error || ''));
    return data;
  };
  async function signUp(name) {
    const password = randomBytes(20).toString('hex');
    const auth = await request('POST', '/saas/signup', null, { firstName: name, lastName: 'Test', studioName: name,
      email: name.toLowerCase() + '@example.test', password }, 201);
    const { token } = auth;
    await request('GET', '/leads', token, null, 409);
    for (const step of [1, 2]) await request('PATCH', '/saas/setup', token, { step, details: {} });
    await request('POST', '/saas/setup/complete', token, { details: {} });
    return { ...auth, password };
  }
  await startMongo(true);
  // The legacy gallery journey uses its existing route-level fixtures. The
  // commercial reset journey runs with the model fence installed as in production.
  await startApp({ writeFence: false });
  await require('./legacyGalleryJourney')(t, port, credentials.JWT_SECRET, request);
  await stop(service);
  await startApp();
  const a = await signUp('North'), b = await signUp('South');
  const token = a.token, tenantDB = db.db('studio_' + a.user.workspace.id);
  const setPlan = async (studio, planId) => {
    const { seatLimit } = planLimits({ planId });
    const result = await db.db('audit_registry').collection('saasworkspaces').updateOne(
      { _id: new ObjectId(studio.user.workspace.id) }, { $set: { planId, seatLimit } });
    assert.equal(result.matchedCount, 1);
  };
  await Promise.all([setPlan(a, 'scale'), setPlan(b, 'scale')]);
  const invitation = await request('POST', '/saas/invitations', token, { email: 'editor@example.test', role: 'staff' }, 201);
  const inviteCode = new URL(invitation.acceptUrl).pathname.split('/').pop();
  const editor = await request('POST', '/saas/invitations/' + inviteCode + '/accept', null, {
    firstName: 'Sample', lastName: 'Editor', password: randomBytes(20).toString('hex'),
  });
  const preferencesPath = '/studio/preferences';
  await t.test('workspace palette stays private to each account and separate from display mode', async () => {
    const saved = await request('PATCH', preferencesPath, token, { colorTheme: 'rosso-corsa', theme: 'dark' });
    assert.equal(saved.preferences.colorTheme, 'rosso-corsa');
    assert.equal(saved.preferences.theme, 'dark');
    for (const otherToken of [b.token, editor.token]) {
      assert.equal((await request('GET', preferencesPath, otherToken)).preferences.colorTheme, 'default');
    }
    await request('PATCH', preferencesPath, token, { colorTheme: '#ff0000' }, 400);
    const system = await request('PATCH', preferencesPath, token, { theme: 'system' });
    assert.equal(system.preferences.colorTheme, 'rosso-corsa');
  });
  await t.test('assistant credentials and Gmail readiness stay scoped to each commercial studio', async () => {
    const assistants = '/integrations/assistants';
    const status = async current => (await request('GET', assistants + '/status', current)).providers;
    const openai = rows => rows.find(row => row.id === 'openai');
    assert.deepEqual((await status(token)).map(row => row.id).sort(), ['claude', 'openai']);
    assert.equal((await request('GET', '/integrations/gmail/status', token)).connected, false);
    await request('GET', '/integrations/gmail/status', editor.token, null, 403);
    await request('GET', assistants + '/status', editor.token, null, 403);
    await request('GET', '/integrations/whatsapp/status', token, null, 409);
    const setup = async (current, model) => {
      const apiKey = 'fixture-key-for-' + model;
      const saved = await request('POST', assistants + '/openai/connection', current, { model, apiKey });
      assert.equal(saved.configured, true);
      assert.equal(JSON.stringify(saved).includes(apiKey), false);
    };
    await setup(token, 'north-model');
    assert.equal(openai(await status(b.token)).configured, false);
    await setup(b.token, 'south-model');
    assert.equal(openai(await status(token)).model, 'north-model');
    assert.equal(openai(await status(b.token)).model, 'south-model');
    const draft = { task: 'reply', tone: 'professional', context: 'Confirm the sample project is ready for review.', consent: true };
    for (const [current, model] of [[token, 'north-model'], [b.token, 'south-model']]) {
      const result = await request('POST', assistants + '/openai/draft', current, draft);
      assert.equal(result.draft, 'A local draft from ' + model);
    }
    await setPlan(a, 'studio');
    try {
      assert.equal(openai(await status(token)).configured, true);
      const denied = await request('POST', assistants + '/openai/draft', token, draft, 403);
      assert.equal(denied.feature, 'aiDrafting');
      await request('DELETE', assistants + '/openai/connection', token);
      assert.equal(openai(await status(token)).configured, false);
    } finally {
      await setPlan(a, 'scale');
    }
    assert.equal(openai(await status(b.token)).configured, true);
  });
  await t.test('Gmail uses the existing Google callback with separate scoped browser proof', async () => {
    const gmail = '/integrations/gmail';
    const readiness = await request('GET', gmail + '/status', token);
    assert.equal(readiness.configured, true);
    assert.equal(readiness.connected, false);
    const { url } = await request('POST', gmail + '/connect', token, {});
    const begin = new URL(url);
    assert.equal(begin.pathname, '/api/integrations/gmail/begin');
    assert.match(begin.searchParams.get('ticket'), new RegExp('^gmail\\.' + a.user.workspace.id + '\\.[a-f0-9]{64}$'));

    // The provider URL is inspected only. The fixture sends no request to Google.
    const begun = await fetch(origin + begin.pathname + begin.search, { redirect: 'manual' });
    assert.equal(begun.status, 302);
    const destination = new URL(begun.headers.get('location'));
    assert.equal(destination.origin, 'https://accounts.google.com');
    assert.equal(destination.searchParams.get('redirect_uri'), 'http://127.0.0.1/api/saas/oauth/google/callback');
    assert.equal(destination.searchParams.get('scope'), 'https://www.googleapis.com/auth/gmail.readonly');
    assert.equal(destination.searchParams.get('code_challenge_method'), 'S256');
    const cookie = begun.headers.getSetCookie()[0].split(';')[0];
    assert.ok(cookie.startsWith('sx_gmail_oauth_' + a.user.workspace.id + '='));
    const params = new URLSearchParams({ state: destination.searchParams.get('state'), error: 'access_denied' });
    const urlFor = path => origin + path + '?' + params;
    const noProof = await fetch(urlFor('/api/saas/oauth/google/callback'), { redirect: 'manual' });
    assert.equal(noProof.status, 302);
    assert.equal(noProof.headers.get('location'), 'http://127.0.0.1/admin/email?gmail=error&step=state');
    assert.equal(noProof.headers.getSetCookie().length, 0);
    const cancelled = await fetch(urlFor('/api/saas/oauth/google/callback'), { headers: { Cookie: cookie }, redirect: 'manual' });
    assert.equal(cancelled.status, 302);
    assert.equal(cancelled.headers.get('location'), 'http://127.0.0.1/admin/email?gmail=error&step=state');
    assert.ok(cancelled.headers.getSetCookie().some(value => value.startsWith(cookie.split('=')[0] + '=;')));
    assert.equal((await request('GET', gmail + '/status', token)).hasConnection, false);
    assert.equal((await request('GET', gmail + '/status', b.token)).hasConnection, false);
  });
  const booking = { title: 'Practice', start: '2028-02-29T08:00:00Z', end: '2028-02-29T09:00:00Z', teamMembers: ['Sample Crew'] };
  const reserve = values => fetch(origin + '/api/calendar', { method: 'POST',
    headers: { 'x-auth-token': token, 'Content-Type': 'application/json' }, body: JSON.stringify(values),
  });
  const reservations = await Promise.all(Array.from({ length: 6 }, () => reserve(booking)));
  assert.deepEqual(reservations.map(response => response.status).sort(), [201, 409, 409, 409, 409, 409]);
  assert.equal((await request('GET', '/calendar', token)).length, 1);
  const secondSlot = await request('POST', '/calendar', token, {
    ...booking, start: booking.end, end: '2028-02-29T10:00:00Z',
  }, 201);
  await request('PATCH', '/calendar/' + secondSlot._id, token, { start: booking.start }, 409);
  assert.equal((await request('GET', '/calendar', token)).length, 2);
  await setPlan(b, 'starter');
  try {
    assert.equal((await request('POST', '/calendar', b.token, booking, 403)).feature, 'crew');
    await request('POST', '/calendar', b.token, { ...booking, teamMembers: [] }, 201);
  } finally {
    await setPlan(b, 'scale');
  }
  const lead = await request('POST', '/leads', token, { name: 'Example Client', email: 'client@example.test', eventType: 'Wedding' });
  assert.equal((await request('GET', '/leads', b.token)).length, 0);
  const prepare = () => request('POST', '/leads/' + lead._id + '/project', token, {});
  const projects = await Promise.all([prepare(), prepare()]);
  assert.equal(projects[0].project._id, projects[1].project._id);
  assert.equal(await tenantDB.collection('studioprojects').countDocuments(), 1);
  assert.equal(await tenantDB.collection('studiocontacts').countDocuments(), 1);
  const task = await request('POST', '/leads/' + lead._id + '/tasks', token, { title: 'Edit images', clientVisible: true });
  await request('DELETE', '/tasks/' + task._id, token);
  const rawLead = () => tenantDB.collection('leads').findOne({ email: 'client@example.test' });
  assert.equal((await rawLead()).tasks.length, 0);
  const archived = await request('GET', '/studio/security/recovery', token);
  const archivedTask = archived.find(row => row.recordId === task._id);
  assert.ok(archivedTask);
  await request('POST', '/studio/security/recovery/' + archivedTask._id + '/restore', token, { confirmation: 'RESTORE RECORD' });
  assert.deepEqual((await rawLead()).tasks.map(String), [task._id]);
  assert.equal((await request('GET', '/tasks', editor.token)).some(row => row._id === task._id), true);
  await t.test('overview lists retain the dashboard fields and workspace scope', async () => {
    const views = [
      ['/tasks', ['status', 'productionStage', 'dueDate']],
      ['/studio-projects', ['status']],
      ['/calendar', ['_id', 'title', 'start', 'end', 'allDay', 'startDate', 'endDateExclusive', 'location']],
    ];
    for (const [route, fields] of views) {
      const [full, overview] = await Promise.all([
        request('GET', route, token),
        request('GET', route + '?view=overview', token),
      ]);
      const select = rows => rows.map(row => JSON.stringify(fields.map(field => row[field]))).sort();
      assert.ok(full.length > 0);
      assert.deepEqual(select(overview), select(full));
      assert.ok(overview.every(row => Object.keys(row).every(key => fields.includes(key))));
    }
    for (const route of ['/tasks', '/studio-projects']) {
      assert.deepEqual(await request('GET', route + '?view=overview', b.token), []);
    }
    const otherCalendar = await request('GET', '/calendar?view=overview', b.token);
    assert.equal(otherCalendar.length, 1);
    assert.notEqual(otherCalendar[0]._id, secondSlot._id);
    assert.ok(!(await request('GET', '/calendar?view=overview', token)).some(row => row._id === otherCalendar[0]._id));
  });
  const quote = await request('POST', '/studio/quotations', token, { title: 'Coverage', clientName: lead.name, email: lead.email,
    lead: lead._id, studioProjectId: projects[0].project._id, contactId: projects[0].lead.contactId,
    items: [{ title: 'Photography', quantity: 3, unitPricePaise: 10001 }], discountType: 'percent', discountValue: 10, taxRateBps: 1800 }, 201);
  assert.equal(quote.totalPaise, 31864);
  const shared = await request('POST', '/studio/quotations/' + quote._id + '/share', token, {});
  const publicPath = '/quotes/' + shared.token;
  const sent = await request('GET', publicPath);
  const accept = () => request('POST', publicPath + '/accept', null, { acceptedBy: 'Example Client', consent: true, revision: sent.revision });
  await Promise.all([accept(), accept()]);
  await accept();
  assert.equal(await tenantDB.collection('notifications').countDocuments({ eventKey: 'quote-accepted:' + quote._id }), 1);
  const inbox = memberToken => request('GET', '/notifications', memberToken);
  const acceptedNotice = (await inbox(token)).find(row => row.title === 'Quotation accepted');
  assert.ok(acceptedNotice);
  await t.test('reading and clearing acceptance activity is personal and workspace-scoped', async () => {
    const otherNotice = await request('POST', '/notifications/create', b.token, { title: 'South studio activity', type: 'System' });
    assert.equal(acceptedNotice.isRead, false);
    const read = await request('PATCH', '/notifications/' + acceptedNotice._id + '/read', token, {});
    assert.equal(read.isRead, true);
    assert.equal((await inbox(token)).find(row => row._id === acceptedNotice._id).isRead, true);
    assert.equal((await inbox(editor.token)).find(row => row._id === acceptedNotice._id).isRead, false);
    await request('DELETE', '/notifications/clear-all', token);
    assert.equal((await inbox(token)).length, 0);
    assert.equal((await inbox(editor.token)).find(row => row._id === acceptedNotice._id).isRead, false);
    const south = await inbox(b.token);
    assert.equal(south.find(row => row._id === otherNotice._id).isRead, false);
    assert.ok(south.every(row => row._id !== acceptedNotice._id));
  });
  const invoices = await request('GET', '/invoices', token);
  assert.equal(invoices.length, 1);
  let invoice = invoices[0];
  assert.equal(invoice.total, 318.64);
  assert.equal(String(invoice.studioProjectId), projects[0].project._id);
  assert.equal((await request('GET', '/invoices', b.token)).length, 0);
  invoice = await request('POST', '/invoices/' + invoice._id + '/approve', token, { editVersion: invoice.editVersion || 0 });
  const pay = async (amount, editVersion, expected = 200) => request('PUT', '/invoices/' + invoice._id, token,
    { advancePaid: amount, editVersion }, expected);
  invoice = await pay(80.25, invoice.editVersion);
  assert.equal(invoice.advancePaid, 80.25);
  await pay(99, invoice.editVersion - 1, 409);
  assert.equal((await request('GET', '/invoices/' + invoice._id, token)).advancePaid, 80.25);
  const register = async filter => (await request('GET', '/invoices/register?filter=' + filter, token)).rows;
  assert.equal((await register('outstanding'))[0].paymentStatus, 'Part paid');
  await stop(service);
  await db.close();
  await stop(mongo, 'SIGTERM');
  await startMongo(false);
  await startApp();
  const restoredPreferences = (await request('GET', preferencesPath, token)).preferences;
  assert.equal(restoredPreferences.colorTheme, 'rosso-corsa');
  assert.equal(restoredPreferences.theme, 'system');
  const saved = await request('GET', '/invoices/' + invoice._id, token);
  assert.ok(saved.documentNumber || saved.invoiceNumber);
  assert.equal(saved.documentNumber || saved.invoiceNumber, invoice.documentNumber || invoice.invoiceNumber);
  assert.equal(saved.advancePaid, 80.25);
  assert.equal(Math.round((saved.total - saved.advancePaid) * 100), 23839);
  assert.equal((await register('outstanding'))[0].balance, 238.39);
  assert.equal((await request('GET', '/invoices/' + invoice._id, editor.token)).advancePaid, 80.25);
  assert.equal((await rawLead()).tasks.map(String).includes(task._id), true);
  assert.equal((await request('GET', publicPath)).status, 'Accepted');
  await accept();
  assert.ok((await inbox(token)).every(row => row._id !== acceptedNotice._id));
  assert.equal((await inbox(editor.token)).find(row => row._id === acceptedNotice._id).isRead, false);
  assert.equal((await request('GET', '/invoices', token)).length, 1);
  assert.equal((await request('GET', '/invoices', b.token)).length, 0);
  const paid = await pay(318.64, saved.editVersion);
  assert.equal(paid.advancePaid, paid.total);
  const paidRows = await register('paid');
  assert.equal(paidRows.length, 1);
  assert.equal(paidRows[0].invoice._id, invoice._id);
  assert.equal(paidRows[0].paymentStatus, 'Paid');
  assert.equal(paidRows[0].balance, 0);
  await t.test('finance reports overlapping booking, invoice and ledger receipts separately', async () => {
    const recordedDate = new Date(paid.invoiceDate);
    const year = recordedDate.getUTCFullYear();
    const leadRecord = await rawLead();
    await tenantDB.collection('leads').updateOne({ _id: leadRecord._id }, {
      $set: { paymentStatus: 'Deposit Paid', totalAmount: 500, depositAmount: paid.total, createdAt: recordedDate },
    });
    const ledger = (amount, date, type, status) => request('POST', '/studio/ledger', token, {
      title: 'Sample transaction', category: type, amount, date, type, status,
    }, 201);
    const today = recordedDate.toISOString().slice(0, 10);
    const lastYear = (year - 1) + '-12-31';
    await ledger(paid.total, today, 'income', 'Received');
    await ledger(10.01, today, 'expense', 'Paid');
    await ledger(100, today, 'expense', 'Pending');
    await ledger(900, lastYear, 'income', 'Received');
    const read = (route, source, requestedYear = year, session = token) =>
      request('GET', '/finance/' + route + '?source=' + source + '&year=' + requestedYear, session);
    for (const source of ['invoices', 'bookings', 'ledger']) {
      const yearly = await read('overview', source);
      assert.equal(yearly.annualSales, 318.64);
      assert.equal(yearly.expenses, 10.01);
      assert.equal(yearly.annualProfit, source === 'ledger' ? 308.63 : null);
      const thisMonth = (await read('monthly-performance', source))[recordedDate.getUTCMonth()];
      assert.equal(thisMonth.revenue, 318.64);
      assert.equal(thisMonth.cashFlow, source === 'ledger' ? 308.63 : null);
      const income = (await read('transactions', source)).filter(row => row.type === 'income');
      assert.equal(income.length, 1);
      assert.equal(income[0].amount, 318.64);
    }
    assert.equal((await read('pending-payments', 'invoices')).length, 0);
    assert.equal((await read('pending-payments', 'bookings'))[0].pending, 181.36);
    assert.equal((await read('overview', 'ledger', year - 1)).annualSales, 900);
    assert.equal((await read('overview', 'invoices', year, b.token)).annualSales, 0);
  });
  await t.test('a downgrade keeps financial records and the bell available, then restores access to Pro reports and history', async () => {
    const history = '/notifications/history';
    const before = await request('GET', '/studio/finance', token);
    assert.equal(before.entries.length, 4);
    await setPlan(a, 'studio');
    try {
      assert.deepEqual(await request('GET', '/studio/finance', token), before);
      assert.ok((await inbox(editor.token)).some(row => row._id === acceptedNotice._id));
      for (const [route, feature] of [[history, 'activityHistory'], ['/finance/overview', 'financeReports'],
        ['/finance/allocation', 'financeReports'], ['/finance/monthly-performance', 'monthlyAnalytics']]) {
        const denied = await request('GET', route, token, null, 403);
        assert.equal(denied.feature, feature);
        assert.equal(denied.code, 'PLAN_UPGRADE_REQUIRED');
      }
      const otherHistory = await request('GET', history, b.token);
      assert.ok(otherHistory.every(row => row._id !== acceptedNotice._id));
    } finally {
      await setPlan(a, 'scale');
    }
    assert.deepEqual(await request('GET', '/studio/finance', token), before);
    assert.ok((await request('GET', history, editor.token)).some(row => row._id === acceptedNotice._id));
    assert.ok((await request('GET', history, token)).every(row => row._id !== acceptedNotice._id));
  });
  const recovery = '/studio/security/recovery';
  const restore = async (model, recordId) => {
    const records = await request('GET', recovery, token);
    const item = records.find(record => record.model === model && record.recordId === recordId);
    assert.ok(item, model + ' in Recovery bin');
    await request('POST', recovery + '/' + item._id + '/restore', token, { confirmation: 'RESTORE RECORD' });
  };
  const standalone = {
    clientName: 'Draft Client', title: 'Draft coverage',
    items: [{ title: 'Portraits', quantity: 2, unitPricePaise: 12345 }],
  };
  for (const [model, base, protectedId, versionField, details] of [
    ['Invoice', '/invoices', invoice._id, 'editVersion', { invoiceDate: '2026-12-15' }],
    ['Quotation', '/studio/quotations', quote._id, 'revision', { email: 'draft@example.test' }],
  ]) {
    await t.test(model + ' deletion recovers only a permitted draft in the current studio', async () => {
      const list = () => request('GET', base, token);
      const draft = await request('POST', base, token, { ...standalone, ...details }, 201);
      assert.equal(model === 'Invoice' ? draft.documentStatus : draft.status, 'Draft');
      const resource = base + '/' + draft._id;
      const originalVersion = draft[versionField] ?? 0;
      const edited = await request('PUT', resource, token, {
        ...standalone, ...details, documentNumber: draft.documentNumber, [versionField]: originalVersion, title: 'Updated coverage',
      });
      assert.equal(edited[versionField], originalVersion + 1);
      const target = version => resource + '?' + versionField + '=' + version;
      const current = target(edited[versionField]);
      await request('DELETE', base + '/' + protectedId, token, null, 409);
      await request('DELETE', current, b.token, null, 404);
      await request('DELETE', current, editor.token, null, 403);
      await request('DELETE', target(originalVersion), token, null, 409);
      if (model === 'Invoice') {
        const scope = { _id: new ObjectId(draft._id) };
        await tenantDB.collection('invoices').updateOne(scope, { $set: {
          scheduledDelivery: { state: 'scheduled', at: new Date(Date.now() + 86400000) },
        } });
        await request('DELETE', current, token, null, 409);
        await request('DELETE', resource + '/scheduled-delivery', token);
      }
      assert.ok((await list()).some(row => row._id === draft._id));
      assert.equal((await request('DELETE', current, token)).deletedId, draft._id);
      assert.deepEqual((await list()).map(row => row._id), [protectedId]);
      assert.equal((await request('GET', recovery, b.token)).length, 0);
      await restore(model, draft._id);
      const recovered = (await list()).find(row => row._id === draft._id);
      assert.equal(recovered.documentNumber, draft.documentNumber);
      assert.equal(recovered.title, 'Updated coverage');
      assert.equal(recovered.items[0].unitPricePaise, 12345);
    });
  }
  await t.test('contact, enquiry, project and crew deletion use tenant recovery and preserve linked records', async () => {
    const contact = await request('POST', '/contacts', token, { firstName: 'Temporary', lastName: 'Client', email: 'temporary@example.test' }, 201);
    const contactPath = '/contacts/' + contact._id;
    const project = await request('POST', '/studio-projects', token, { name: 'Temporary project', contactId: contact._id }, 201);
    const projectPath = '/studio-projects/' + project._id;
    const enquiryPath = '/leads/' + project.leadId;
    await request('DELETE', '/studio-projects/' + projects[0].project._id, token, null, 409);
    await request('DELETE', projectPath, b.token, null, 404);
    await request('DELETE', contactPath, token, null, 409);
    await request('DELETE', projectPath, editor.token, null, 403);
    assert.equal((await request('DELETE', projectPath, token)).deletedId, project._id);
    await request('GET', projectPath, token, null, 404);
    assert.ok(!(await tenantDB.collection('leads').findOne({ _id: new ObjectId(project.leadId) })).studioProjectId);
    await restore('StudioProject', project._id);
    assert.equal((await request('GET', projectPath, token)).project._id, project._id);
    assert.equal(String((await tenantDB.collection('leads').findOne({ _id: new ObjectId(project.leadId) })).studioProjectId), project._id);
    await request('DELETE', projectPath, token);

    const work = await request('POST', enquiryPath + '/tasks', token, { title: 'Keep linked task' });
    await request('DELETE', enquiryPath, token, null, 409);
    await request('DELETE', '/tasks/' + work._id, token);
    await request('DELETE', enquiryPath, token);
    await restore('Lead', project.leadId);
    assert.ok((await request('GET', '/leads', token)).some(row => row._id === project.leadId));
    await request('DELETE', enquiryPath, token);
    await request('DELETE', contactPath, b.token, null, 404);
    await request('DELETE', contactPath, token);
    await request('GET', contactPath, token, null, 404);
    await restore('StudioContact', contact._id);
    assert.equal((await request('GET', contactPath, token)).contact.email, contact.email);
    await request('DELETE', contactPath, token);

    const crew = await request('POST', '/photographers', token, { name: 'Temporary Crew', email: 'temporary-crew@example.test', specialty: 'LEAD PHOTOGRAPHER' }, 201);
    const crewPath = '/photographers/' + crew._id;
    const sessionPath = '/calendar/' + secondSlot._id;
    await request('PATCH', sessionPath, token, { teamMembers: ['Temporary Crew'] });
    await request('DELETE', crewPath, token, null, 409);
    await request('DELETE', crewPath, editor.token, null, 403);
    await request('PATCH', sessionPath, token, { teamMembers: ['Sample Crew'] });
    await request('DELETE', crewPath, token);
    await restore('Photographer', crew._id);
    assert.ok((await request('GET', '/photographers', token)).some(row => row._id === crew._id));
    await request('DELETE', crewPath, token);
  });
  await t.test('removing and restoring a project draft updates its enquiry and keeps linked projects protected', async () => {
    const contact = await request('POST', '/contacts', token, { firstName: 'Draft', email: 'linked@example.test' }, 201);
    const project = await request('POST', '/studio-projects', token, { name: 'Draft project', contactId: contact._id }, 201);
    const enquiry = () => tenantDB.collection('leads').findOne({ _id: new ObjectId(project.leadId) });
    const projectPath = '/studio-projects/' + project._id;
    const draft = await request('POST', '/studio/quotations', token, {
      ...standalone, email: contact.email, contactId: contact._id, studioProjectId: project._id,
    }, 201);
    const quotePath = '/studio/quotations/' + draft._id;
    assert.equal(String((await enquiry()).quotationId), draft._id);
    assert.match((await request('DELETE', projectPath, token, null, 409)).error, /quote/);
    await request('DELETE', quotePath, token);
    const detached = await enquiry();
    assert.ok(!detached.quotationId && !detached.quotationStatus && !detached.quotationNumber);
    assert.equal(detached.totalAmount, 0);
    await restore('Quotation', draft._id);
    const recovered = await enquiry();
    assert.equal(String(recovered.quotationId), draft._id);
    assert.equal(recovered.totalAmount, draft.totalPaise / 100);
    await request('DELETE', projectPath, token, null, 409);
    await request('DELETE', quotePath, token);
    await request('DELETE', projectPath, token);
    await request('DELETE', '/leads/' + project.leadId, token);
  });
  async function withPausedProjectCreation(contact, whilePaused) {
    const paused = once(service, 'message');
    const creating = fetch(origin + '/api/studio-projects', {
      method: 'POST',
      headers: { 'x-auth-token': token, 'Content-Type': 'application/json', 'x-journey-pause': 'project-create' },
      body: JSON.stringify({ name: 'Concurrent project', contactId: contact._id }),
    });
    try {
      const [signal] = await Promise.race([paused, creating.then(() => assert.fail('Project creation did not pause'))]);
      assert.equal(signal, 'project-create-ready');
      await whilePaused();
    } finally {
      service.send('continue');
    }
    return creating;
  }
  await t.test('contact deletion cannot race a project creation referencing that contact', async () => {
    const contact = await request('POST', '/contacts', token, { firstName: 'Concurrent', email: 'concurrent@example.test' }, 201);
    const contactPath = '/contacts/' + contact._id;
    const created = await withPausedProjectCreation(contact, async () => {
      const busy = await request('DELETE', contactPath, token, null, 409);
      assert.match(busy.error, /studio work is still running/i);
      assert.equal((await request('GET', contactPath, token)).contact._id, contact._id);
    });
    assert.equal(created.status, 201);
    const project = await created.json();
    const linked = await request('DELETE', contactPath, token, null, 409);
    assert.match(linked.error, /linked records/i);
    assert.equal((await request('GET', '/studio-projects/' + project._id, token)).project._id, project._id);
    await request('DELETE', '/studio-projects/' + project._id, token);
    await request('DELETE', '/leads/' + project.leadId, token);
    await request('DELETE', contactPath, token);
  });
  await t.test('Reset data clears only the active studio and retains studio access, setup and subscription', async () => {
    const resetPath = '/saas/workspace/reset';
    const registry = db.db('audit_registry');
    const ownerAccount = { email: a.user.email, password: a.password };
    const otherOwnerSession = await request('POST', '/saas/login', null, ownerAccount);
    const pending = await request('POST', '/saas/invitations', token, { email: 'pending@example.test', role: 'admin' }, 201);
    const pendingCode = new URL(pending.acceptUrl).pathname.split('/').pop();
    const before = await request('GET', '/saas/workspace', token);
    assert.equal(before.seats.used, 2);
    assert.equal(before.seats.reserved, 1);
    await request('POST', '/integrations/assistants/openai/connection', token, { apiKey: 'fixture-key-for-north-model', model: 'north-model' });

    await request('GET', resetPath, editor.token, null, 403);
    const readiness = await request('GET', resetPath, token);
    assert.equal(readiness.eligible, true);
    assert.equal(readiness.phase, 'idle');
    assert.equal(Object.hasOwn(readiness, 'requiresPassword'), false);
    const confirmation = { revision: readiness.revision, confirmation: 'RESET' };

    await request('POST', resetPath, editor.token, confirmation, 403);
    await request('POST', resetPath, token, { ...confirmation, confirmation: 'DELETE' }, 400);
    const extraPassword = await request('POST', resetPath, token, { ...confirmation, password: 'not-an-accepted-field' }, 400);
    assert.equal(extraPassword.code, 'WORKSPACE_RESET_CONFIRMATION');
    const businessBackup = await request('GET', resetPath + '/backup', token);
    assert.equal(businessBackup.workspace.id, a.user.workspace.id);
    assert.equal(businessBackup.includesFileContents, false);
    assert.equal((await request('GET', '/leads', token)).length, 1);
    assert.equal((await request('GET', publicPath)).status, 'Accepted');

    const backupTeamAccount = await registry.collection('saasaccounts').findOne({ email: 'editor@example.test' });
    assert.ok(backupTeamAccount);
    // Force the default profile insert to fail after deletions have begun.
    await tenantDB.command({ collMod: 'studioconfigs', validator: { studioName: { $ne: before.workspace.name } } });
    try {
      await request('POST', resetPath, token, confirmation, 503);
      assert.equal((await request('GET', resetPath, token)).revision, readiness.revision);
      assert.equal((await request('GET', '/leads', token)).length, 1);
      assert.equal((await request('GET', publicPath)).status, 'Accepted');
      assert.equal((await request('GET', '/saas/workspace', token)).seats.used, 2);
    } finally {
      await tenantDB.command({ collMod: 'studioconfigs', validator: {} });
    }
    const result = await request('POST', resetPath, token, confirmation);
    assert.equal(result.setupRequired, false);
    assert.equal(result.phase, 'complete');
    const setup = await request('GET', '/saas/setup', token);
    assert.equal(setup.step, 3);
    assert.equal(setup.workspace.setupRequired, false);
    assert.equal(setup.details.email, a.user.email);
    assert.equal(setup.workspace.id, a.user.workspace.id);
    assert.equal(setup.workspace.planId, before.workspace.planId);
    assert.equal(setup.workspace.subscriptionStatus, before.workspace.subscriptionStatus);

    for (const name of ['leads', 'studioprojects', 'studiocontacts', 'tasks', 'invoices', 'notifications', 'recoveryrecords', 'studioassistantconnections']) {
      assert.equal(await tenantDB.collection(name).countDocuments(), 0, name);
    }
    assert.ok(await registry.collection('saasaccounts').findOne({ _id: backupTeamAccount._id }));
    assert.deepEqual(await request('GET', '/leads', token), []);
    await request('GET', '/saas/setup', otherOwnerSession.token);
    assert.deepEqual(await request('GET', '/leads', editor.token), []);
    await request('GET', '/saas/invitations/' + pendingCode);
    await request('GET', publicPath, null, null, 404);
    assert.equal((await request('GET', '/calendar', b.token)).length, 1);
    const secondAssistant = (await request('GET', '/integrations/assistants/status', b.token)).providers;
    assert.equal(secondAssistant.find(provider => provider.id === 'openai').model, 'south-model');

    assert.deepEqual(await request('GET', '/leads', token), []);
    assert.deepEqual(await request('GET', '/calendar', token), []);
    assert.equal((await request('GET', preferencesPath, token)).preferences.colorTheme, 'default');
    const after = await request('GET', '/saas/workspace', token);
    assert.equal(after.seats.used, before.seats.used);
    assert.equal(after.seats.reserved, before.seats.reserved);
    const newLead = await request('POST', '/leads', token, { name: 'New Sample Client', email: 'new@example.test', eventType: 'Wedding' });
    const repeatedReset = await request('POST', resetPath, token, confirmation);
    assert.equal(repeatedReset.revision, result.revision);
    assert.equal(repeatedReset.phase, 'complete');
    assert.deepEqual((await request('GET', '/leads', token)).map(lead => lead._id), [newLead._id]);
    const login = await request('POST', '/saas/login', null, ownerAccount);
    assert.equal(login.user.id, a.user.id);
    assert.ok(login.user.workspaceDataVersion > 0);
  });
  await t.test('a stale safety flag blocks quote and project deletion but keeps the studio backup available', async () => {
    const contact = await request('POST', '/contacts', token, { firstName: 'Blocked', email: 'blocked@example.test' }, 201);
    const project = await request('POST', '/studio-projects', token, { name: 'Blocked project', contactId: contact._id }, 201);
    const draft = await request('POST', '/studio/quotations', token, { ...standalone, email: contact.email }, 201);
    const states = db.db('audit_registry').collection('studioarchivestates');
    const scope = { _id: tenantDB.databaseName };
    assert.equal((await states.updateOne(scope, { $set: { uncertainReaders: true } })).matchedCount, 1);
    const resetPath = '/saas/workspace/reset';
    const status = await request('GET', resetPath, token);
    assert.equal(status.eligible, false);
    assert.equal(status.code, 'WORKSPACE_UNCERTAIN_READERS');
    assert.equal((await request('GET', resetPath, b.token)).eligible, true);
    for (const path of ['/studio/quotations/' + draft._id, '/studio-projects/' + project._id]) {
      const error = await request('DELETE', path, token, null, 409);
      assert.equal(error.code, 'WORKSPACE_UNCERTAIN_READERS');
    }
    const backup = await request('GET', resetPath + '/backup', token);
    assert.equal(backup.workspace.id, a.user.workspace.id);
    assert.ok(backup.collections.Quotation.some(row => row._id === draft._id));
    assert.ok(backup.collections.StudioProject.some(row => row._id === project._id));
    assert.equal((await states.findOne(scope)).uncertainReaders, true);
    // Stop the fixture before simulating verified offline repair.
    await stop(service);
    const { reconcileStudioMaintenance } = require('../scripts/reconcileStudioMaintenance');
    const repaired = await reconcileStudioMaintenance(db.db('audit_registry'), {
      workspace: status.workspaceId, revision: status.revision, apply: true, stopped: true, backedUp: true,
    });
    assert.equal(repaired.applied, true);
    await startApp();
    assert.equal((await request('GET', resetPath, token)).eligible, true);
    assert.equal((await request('DELETE', '/studio/quotations/' + draft._id, token)).deletedId, draft._id);
    assert.equal((await request('DELETE', '/studio-projects/' + project._id, token)).deletedId, project._id);
  });
  await t.test('an expired active request blocks maintenance until its own release, then expired passive reads clear automatically', async () => {
    const contact = await request('POST', '/contacts', token, { firstName: 'Lease', email: 'lease@example.test' }, 201);
    const project = await request('POST', '/studio-projects', token, { name: 'Lease project', contactId: contact._id }, 201);
    const draft = await request('POST', '/studio/quotations', token, { ...standalone, email: contact.email }, 201);
    const targets = [['/studio/quotations/', draft._id], ['/studio-projects/', project._id]];
    const reset = '/saas/workspace/reset';
    const ready = await request('GET', reset, token);
    assert.equal(ready.eligible, true);
    const confirmation = { revision: ready.revision, confirmation: 'RESET' };
    const states = db.db('audit_registry').collection('studioarchivestates');
    const scope = { _id: tenantDB.databaseName };
    const other = { _id: 'studio_' + b.user.workspace.id };
    const otherBefore = await states.findOne(other);
    // HTTP finish precedes the asynchronous release of its reader.
    async function waitForRelease() {
      for (let i = 0; i < 100; i++) {
        const state = await states.findOne(scope);
        assert.equal(state.uncertainReaders, false);
        if (!state.readers.length) return;
        await delay(20);
      }
      assert.fail('HTTP reader was not released');
    }
    const expiresAt = new Date(Date.now() - 90000);
    async function abandonPassive(id) {
      const reader = { id, phase: 'passive', expiresAt, dataVersion: ready.revision };
      assert.equal((await states.updateOne(scope, { $push: { readers: reader } })).modifiedCount, 1);
    }
    await waitForRelease();
    const resumed = await withPausedProjectCreation(contact, async () => {
      const { readers } = await states.findOne(scope);
      assert.equal(readers.length, 1);
      assert.equal(readers[0].phase, 'active');
      assert.equal((await states.updateOne({ ...scope, 'readers.id': readers[0].id },
        { $set: { 'readers.$.expiresAt': expiresAt } })).modifiedCount, 1);
      await abandonPassive('abandoned-list');
      const before = await states.findOne(scope);
      const blocked = await request('GET', reset, token);
      assert.equal(blocked.eligible, false);
      assert.equal(blocked.code, 'WORKSPACE_UNCERTAIN_READERS');
      assert.deepEqual(await states.findOne(scope), before, 'review must not prune either reader');
      assert.equal((await request('GET', reset, b.token)).eligible, true);
      for (const [base, id] of targets) {
        const error = await request('DELETE', base + id, token, null, 409);
        assert.equal(error.code, 'WORKSPACE_UNCERTAIN_READERS');
      }
      assert.equal((await request('POST', reset, token, confirmation, 409)).code, 'WORKSPACE_UNCERTAIN_READERS');
      const retained = await states.findOne(scope);
      assert.equal(retained.uncertainReaders, false);
      assert.deepEqual(retained.readers, [{ ...readers[0], expiresAt }]);
      await request('GET', '/invoices', token);
      const backup = await request('GET', reset + '/backup', token);
      assert.ok(backup.collections.Quotation.some(row => row._id === draft._id));
      assert.ok(backup.collections.StudioProject.some(row => row._id === project._id));
      assert.ok(await states.findOne({ ...scope, 'readers.id': readers[0].id, uncertainReaders: false }));
    });
    assert.equal(resumed.status, 409);
    assert.equal((await resumed.json()).code, 'WORKSPACE_GENERATION_CHANGED');
    await waitForRelease();
    assert.equal(await tenantDB.collection('studioprojects').countDocuments({ name: 'Concurrent project' }), 0);
    assert.deepEqual(await request('GET', reset, token), ready);

    for (const [base, id] of targets) {
      await abandonPassive('before-delete-' + id);
      assert.equal((await request('DELETE', base + id, token)).deletedId, id);
      assert.deepEqual((await states.findOne(scope)).readers, []);
    }
    await abandonPassive('abandoned-backup');
    const beforeReview = await states.findOne(scope);
    assert.deepEqual(await request('GET', reset, token), ready);
    assert.deepEqual(await states.findOne(scope), beforeReview, 'review must leave passive expiry untouched');
    const completed = await request('POST', reset, token, confirmation);
    assert.equal(completed.phase, 'complete');
    assert.equal(completed.revision, ready.revision + 1);
    assert.equal(await tenantDB.collection('leads').countDocuments(), 0);
    const after = await states.findOne(scope);
    assert.deepEqual(after.readers, []);
    assert.equal(after.uncertainReaders, false);
    assert.deepEqual(await states.findOne(other), otherBefore);
    assert.equal((await request('GET', '/calendar', b.token)).length, 1);
  });

  await t.test('a hard stop during invoice browsing recovers after restart without an operator', async () => {
    const states = db.db('audit_registry').collection('studioarchivestates');
    const scope = { _id: tenantDB.databaseName };
    const ready = await request('GET', '/saas/workspace/reset', token);
    assert.equal(ready.eligible, true);
    const paused = once(service, 'message').then(([message]) => message);
    const waiting = fetch(origin + '/api/invoices', {
      headers: { 'x-auth-token': token, 'x-journey-pause': 'invoice-list' },
    }).then(response => response.status, () => 'closed');
    assert.equal(await Promise.race([paused, waiting]), 'invoice-list-ready');
    const row = await states.findOne(scope);
    assert.equal(row.readers.length, 1);
    const [reader] = row.readers;
    assert.equal(reader.phase, 'passive');
    await stop(service, 'SIGKILL');
    assert.equal(await waiting, 'closed');
    assert.deepEqual(await states.findOne(scope), row);
    // Simulate expiry of just the orphan without a minute-long sleep.
    const expired = await states.updateOne({ ...scope, 'readers.id': reader.id },
      { $set: { 'readers.$.expiresAt': new Date(Date.now() - 10000) } });
    assert.equal(expired.modifiedCount, 1);
    await startApp();
    assert.deepEqual(await request('GET', '/saas/workspace/reset', token), ready);
    await request('GET', '/invoices', token);
    const after = await states.findOne(scope);
    assert.equal(after.readers.some(r => r.id === reader.id), false);
    assert.equal(after.uncertainReaders, false);
    assert.equal(after.dataVersion, row.dataVersion);
    assert.equal((await request('GET', '/calendar', b.token)).length, 1);
  });
});
