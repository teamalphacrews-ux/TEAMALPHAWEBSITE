const test = require('node:test');
const assert = require('node:assert/strict');
const { runInWorkspace } = require('../saas/tenantContext');
const { bookingCandidates, recheckBooking } = require('../services/whatsappBookings');
const { dateStart } = require('../utils/calendarDateRange');
const { addDays } = require('../utils/documentDefaults');
const { localDay } = require('../utils/productionDeadlines');

const origin = 'https://fictional.example.test';
const DAY = 86400000;

test('booking candidates require a matching tenant, safe origin and activation time', async () => {
  const id = 'a'.repeat(24);
  const workspace = { _id: id, databaseName: 'studio_' + id, state: 'active', subscriptionStatus: 'active', planId: 'starter' };
  const scan = (kind, since = new Date(1), url = origin, tenant = id) =>
    Array.fromAsync(bookingCandidates(kind, since, new Date(), url, tenant));
  assert.deepEqual(await scan('welcome'), []);
  await runInWorkspace(workspace, async () => {
    assert.deepEqual(await scan('welcome', null), []);
    assert.deepEqual(await scan('welcome', new Date(1), 'http://localhost'), []);
    assert.deepEqual(await scan('welcome', new Date(1), origin, 'b'.repeat(24)), []);
    assert.deepEqual(await scan('eventReminder'), []);
    assert.deepEqual(await scan('other'), []);
    assert.equal(await recheckBooking(null, null, null, origin, id), null);
  });
});

test('accepted bookings and local shoot dates produce only the matching Smart Link', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires a disposable local Mongo replica set',
}, async t => {
  const f = await require('../integration/supportFixture.cjs').fixture(t, ({ app }) => {
    app.use('/api/quotes', require('express').json(), require('../saas/publicTokens').createPublicWorkspaceMiddleware(),
      require('../services/studioArchiveGate').middleware(), require('../routes/publicQuoteRoutes'));
    t.mock.method(require('../services/googleCalendarService'), 'syncToGoogle', async () => {});
    app.use('/api/calendar', require('express').json(), require('../saas/access').createWorkspaceMiddleware(),
      require('../services/studioArchiveGate').middleware(), (req, _res, next) => {
        req.io = { to: () => ({ emit() {} }) };
        next();
      }, require('../routes/calendarRoutes'));
  });
  const owner = await f.studio('Fictional wedding studio', 'Mira');
  const { Workspace } = require('../saas/models');
  const studio = await Workspace.findByIdAndUpdate(owner.scope.workspaceId, { $set: { planId: 'scale' } },
    { returnDocument: 'after' });
  const tenant = studio.id;
  const channels = require('../services/workspaceChannels');
  const client = require('../services/clientDispatch');
  const { withShared } = require('../services/studioArchiveGate');
  const Lead = require('../models/Lead'), Project = require('../models/StudioProject');
  const Contact = require('../models/StudioContact'), Quote = require('../models/Quotation');
  const Invoice = require('../models/Invoice'), Event = require('../models/Event');
  const Config = require('../models/StudioConfig'), Form = require('../models/EnquiryForm');
  const Dispatch = require('../models/ClientDispatch');
  const since = new Date(Date.now() - 60000);
  const phone = '+12025550145', email = 'couple@example.test';
  const timezone = 'Asia/Kolkata';
  Object.assign(process.env, {
    FRONTEND_URL: origin, SAAS_WHATSAPP_APP_SECRET: 'simulated-app-for-tests', SAAS_WHATSAPP_VERIFY_TOKEN: 'simulated-token-for-tests',
    SAAS_STUDIO_CHANNELS: JSON.stringify({ [tenant]: { whatsapp: {
      welcome: 'booking_welcome', eventReminder: 'event_details', language: 'en_US', version: 'v22.0',
      phoneNumberId: '1234567', businessAccountId: '7654321', token: 'fake-only-in-process-provider',
    } } }),
  });
  const posts = [];
  let beforeSubmit;
  const fakeGraph = async request => {
    if (request.path.endsWith('/phone_numbers')) return { data: [{ id: '1234567', status: 'CONNECTED' }] };
    if (request.method === 'POST') {
      posts.push(request.body);
      return { messages: [{ id: 'fake-message-' + posts.length }] };
    }
    if (beforeSubmit) await beforeSubmit();
    const name = request.query.name;
    const text = name === 'booking_welcome' ? '{{1}} {{2}}' : '{{1}} {{2}} {{3}}';
    return { data: [{ name, language: 'en_US', status: 'APPROVED', category: 'UTILITY', components: [{ type: 'BODY', text }] }] };
  };
  const submit = channels.submitTemplate;
  t.mock.method(channels, 'submitTemplate', (kind, to, params, _, config, hooks) =>
    submit(kind, to, params, fakeGraph, config, hooks));
  async function api(path, body, auth = false) {
    const response = await fetch(f.base + '/api/' + path, { method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(auth && { Authorization: 'Bearer ' + owner.session.token }) },
      body: body && JSON.stringify(body) });
    const result = await response.json();
    assert.ok(response.ok, result.error || result.msg || response.statusText);
    return result;
  }

  await runInWorkspace(studio, () => withShared(async () => {
    await Config.updateOne({ key: 'studio' }, { $set: { timezone } }, { upsert: true });
    await Form.create({ _id: 'studio', whatsappWelcome: true, whatsappEventReminder: true,
      whatsappSince: { whatsappWelcome: since, whatsappEventReminder: since } });
    const contact = await Contact.create({ firstName: 'Sample', email, phone });
    const project = await Project.create({ contactId: contact._id, name: 'Private project' });
    const lead = await require('../services/enquiryPipeline').ensureProject(project._id);
    const links = { contactId: contact._id, studioProjectId: project._id, lead: lead._id };
    const update = (Model, id, properties) => Model.updateOne({ _id: id }, { $set: properties });
    await update(Lead, lead.id, { whatsappConsentAt: since, whatsappUpdatesAt: since,
      formEmailKey: client.keyFor(email), formPhoneKey: client.keyFor(phone.slice(1)) });
    const quote = await Quote.create({ ...links, title: 'Private quote', clientName: 'Sample', email, clientPhone: phone,
      documentNumber: 'Q-2027', expiryEnabled: false, items: [{ title: 'Photography', quantity: 1, unitPricePaise: 15000000 }],
      subtotalPaise: 15000000, totalPaise: 15000000, discountValue: 0, taxRateBps: 0, taxPaise: 0 });
    const { token } = await api('studio/quotations/' + quote.id + '/share', {}, true);
    const link = origin + '/quote/' + token;
    const scan = (kind, now, enabled = since) => Array.fromAsync(bookingCandidates(kind, enabled, now, origin, tenant));
    const check = (entry, now) => recheckBooking(entry, since, now, origin, tenant);
    const race = now => Promise.all([client.runClientUpdates(now), client.runClientUpdates(now)]);
    const params = i => posts[i].template.components[0].parameters.map(item => item.text).slice(1);
    assert.deepEqual(await scan('welcome', new Date()), []);
    await api('quotes/' + token + '/accept', { revision: 1, acceptedBy: 'Sample', consent: true });
    assert.equal((await api('quotes/' + token + '/project')).visibility.allowChat, true);
    const invoice = await Invoice.findOne({ sourceQuotation: quote.id });
    const now = new Date();
    const [welcome] = await scan('welcome', now);
    assert.ok(welcome);
    assert.deepEqual(welcome.parameters, [link]);
    assert.equal(welcome.projectId, project.id);
    assert.equal(welcome.quoteId, quote.id);
    assert.equal(welcome.phone, phone);
    assert.deepEqual(await check(welcome, now), welcome);
    assert.deepEqual(await scan('welcome', now, welcome.at), []);
    assert.deepEqual(await scan('welcome', new Date(+welcome.at + DAY)), []);
    assert.equal(await runInWorkspace(null, () => check(welcome, now)), null);
    assert.equal(await check({ ...welcome, parameters: ['wrong-link'] }, now), null);
    await client.runClientUpdates(now);
    assert.equal(posts.length, 0, 'Older WhatsApp permissions do not cover booking updates');
    await update(Lead, lead.id, { whatsappBookingAt: since });
    await race(now);
    assert.equal(posts.length, 1);
    assert.equal(posts[0].to, phone.slice(1));
    assert.deepEqual(params(0), [link]);

    const today = addDays(localDay(now, timezone), 2);
    const day = addDays(today, 15);
    const due = new Date(+dateStart(today, timezone) + 9 * 3600000);
    const start = dateStart(day, timezone);
    const session = { ...links, start, end: new Date(+start + 3600000), title: 'Private title',
      location: 'Private address', description: 'Private notes', type: 'Pre-Wedding' };
    // The calendar UI supplies an enquiry only. Exercise the actual route's
    // resolution of that enquiry into the same primary contact and project.
    const event = await api('calendar', { ...session, contactId: '', studioProjectId: '' }, true);
    assert.equal(event.studioProjectId, project.id);
    assert.equal(event.contactId, contact.id);
    const reminders = (at = due, enabled = since) => scan('eventReminder', at, enabled);
    assert.deepEqual(await reminders(new Date(+due - 1)), []);
    assert.deepEqual(await reminders(due, due), []);
    assert.deepEqual(await reminders(new Date(+due + DAY)), []);
    const [reminder] = await reminders();
    assert.ok(reminder);
    assert.equal(reminder.eventId, event._id);
    assert.equal(+reminder.at, +due);
    assert.deepEqual(reminder.parameters, [start.toLocaleDateString('en-GB', {
      timeZone: timezone, day: 'numeric', month: 'short', year: 'numeric',
    }), link + '#project-brief']);
    assert.ok(!JSON.stringify(reminder).includes('Private'));
    assert.deepEqual(await check(reminder, due), reminder);

    async function invalidate(Model, id, changes, restore) {
      await update(Model, id, changes);
      assert.equal(await check(reminder, due), null, Model.modelName + ' ' + Object.keys(changes).join(', '));
      assert.deepEqual(await reminders(), []);
      await update(Model, id, restore);
    }
    await invalidate(Event, event._id, { origin: 'google' }, { origin: 'local' });
    await invalidate(Event, event._id, { type: 'Meeting' }, { type: 'Pre-Wedding' });
    await invalidate(Event, event._id, { lead: event._id }, { lead: lead.id });
    await invalidate(Event, event._id, { start: new Date(+start - 1) }, { start });
    await invalidate(Project, project.id, { status: 'Completed' }, { status: 'Booked' });
    await invalidate(Contact, contact.id, { phone: '+12025550199' }, { phone });
    await invalidate(Lead, lead.id, { whatsappRevokedAt: now }, { whatsappRevokedAt: null });
    await invalidate(Lead, lead.id, { quotationId: invoice.id }, { quotationId: quote.id });
    await invalidate(Quote, quote.id, { email: 'different@example.test' }, { email });
    await invalidate(Quote, quote.id, { 'clientLinkOptions.allowChat': false }, { 'clientLinkOptions.allowChat': true });
    await invalidate(Quote, quote.id, { linkRevokedAt: now }, { linkRevokedAt: null });
    await invalidate(Quote, quote.id, { linkExpiresAt: due }, { linkExpiresAt: null });
    await invalidate(Quote, quote.id, { shareToken: 'a'.repeat(24) + token.slice(24) }, { shareToken: token });
    await invalidate(Invoice, invoice.id, { sourceRevision: 2 }, { sourceRevision: 1 });
    await invalidate(Invoice, invoice.id, { clientPhone: '+12025550199' }, { clientPhone: phone });
    await Event.create({ ...session, type: 'Wedding' });
    assert.equal((await reminders()).length, 1, 'One reminder per booked project and shoot date');
    await race(due);
    await client.runClientUpdates(due);
    assert.equal(posts.length, 2);
    assert.deepEqual(params(1), reminder.parameters);
    const rows = await Dispatch.find({ project: project.id, state: 'submitted' }).lean();
    assert.equal(rows.length, 2);
    assert.ok(!JSON.stringify(rows).includes(token));

    await api('quotes/' + token + '/messages', { text: 'Shoot details · Private event\nDate · ' + day + '\nVenue and timing · Sample',
      requestId: 'fake-confirmation-001' });
    assert.deepEqual(await reminders(), []);
    assert.equal(await check(reminder, due), null);

    // March 1 to March 16 spans the spring clock change in New York. A
    // timed shoot at midnight is less than 15 x 24 hours from March 1.
    const ny = 'America/New_York';
    const march = (now.getUTCFullYear() + 1) + '-03-01';
    const springDue = new Date(march + 'T09:00:00-05:00');
    const shootDay = addDays(march, 15);
    const springStart = dateStart(shootDay, ny);
    await Config.updateOne({ key: 'studio' }, { $set: { timezone: ny } });
    const spring = await Event.create({ ...session, start: springStart, end: new Date(+springStart + 3600000) });
    await runInWorkspace({ ...studio.toObject(), subscriptionStatus: 'active' }, async () => {
      const [timed] = await reminders(springDue);
      assert.equal(timed.eventId, spring.id);
      assert.equal(+timed.at, +springDue);
      await update(Event, spring.id, { allDay: true, dateTimezone: timezone, startDate: shootDay,
        start: dateStart(shootDay, timezone), endDateExclusive: addDays(shootDay, 1),
        end: dateStart(addDays(shootDay, 1), timezone) });
      const [allDay] = await reminders(springDue);
      assert.deepEqual(allDay, timed);
      assert.deepEqual(await reminders(new Date(+springDue + 9 * 3600000)), []);
    });
    await Config.updateOne({ key: 'studio' }, { $set: { timezone } });

    // The studio revokes the link while template verification is in flight.
    await Event.create({ ...session, start: new Date(+start + DAY), end: new Date(+session.end + DAY) });
    beforeSubmit = () => update(Quote, quote.id, { linkRevokedAt: now });
    await client.runClientUpdates(new Date(+due + DAY));
    assert.equal(posts.length, 2);
    assert.equal(await Dispatch.countDocuments({ kind: 'whatsappEventReminder', state: 'skipped' }), 1);
  }, { integrations: true }));
});
