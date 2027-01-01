const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const { fixture } = require('../integration/supportFixture.cjs');

test('opt-in verification protects quote acceptance and contract signing with isolated fake Graph transport', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Provide an isolated local replica executable',
}, async t => {
  const f = await fixture(t, ({ app }) => {
    app.use('/api/studio/settings/enquiry-form', require('express').json(),
      require('../saas/access').createWorkspaceMiddleware(), require('../services/studioArchiveGate').middleware(),
      require('../routes/enquiryForms').manage);
    app.use('/api/quotes', require('express').json(), require('../saas/publicTokens').createPublicWorkspaceMiddleware(),
      require('../services/studioArchiveGate').middleware(), require('../routes/publicQuoteRoutes'));
  });
  const a = await f.studio('Fictional studio', 'Sample');
  const workspace = await require('../saas/models').Workspace.findById(a.scope.workspaceId);
  const scope = fn => require('../saas/tenantContext').runInWorkspace(workspace,
    () => require('../services/studioArchiveGate').withShared(fn, { integrations: true }));
  const post = async (path, body, expected = 200) => {
    const response = await fetch(f.base + '/api/' + path, { method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(!path.startsWith('quotes/') && { Authorization: 'Bearer ' + a.session.token }) },
      body: body && JSON.stringify(body) });
    const data = await response.json();
    if (expected) assert.equal(response.status, expected, path.split('/').at(-1) + ' ' + response.status + ' ' + data.error);
    return expected ? data : response.status;
  };
  const phone = '+12025550155';
  const Contact = require('../models/StudioContact'), Quote = require('../models/Quotation');
  const Challenge = require('../models/ApprovalChallenge');
  const contact = await scope(() => Contact.create({ firstName: 'Example', email: 'example@example.test', phone }));
  const project = await scope(() => require('../models/StudioProject').create({ name: 'Fictional project', contactId: contact._id }));
  const draft = () => scope(() => Quote.create({ title: 'Fictional quote', clientName: 'Example',
    contactId: contact._id, email: contact.email, studioProjectId: project._id,
    totalPaise: 15000000, taxPaise: 0, subtotalPaise: 15000000, discountValue: 0,
    items: [{ title: 'Film', unitPricePaise: 15000000, quantity: 1 }], status: 'Draft', expiryEnabled: false,
    autoCreateInvoice: false, terms: 'Review these exact terms' }));
  const share = quote => 'studio/quotations/' + quote.id + '/share';
  const quote = await draft();
  const channel = { token: randomBytes(32).toString('hex'), version: 'v26.0', language: 'en_US',
    phoneNumberId: '1234567', businessAccountId: '9999999',
    approval: { templateId: '8888888', template: 'approval_code', quote: true, contract: true } };
  const configure = () => { process.env.SAAS_STUDIO_CHANNELS = JSON.stringify({ [workspace._id]: { whatsapp: channel } }); };
  Object.assign(process.env, { FRONTEND_URL: 'https://studio.example.test', SAAS_WHATSAPP_APP_SECRET: randomBytes(32).toString('hex'),
    SAAS_WHATSAPP_VERIFY_TOKEN: randomBytes(32).toString('hex'), SAAS_APPROVAL_SECRET: randomBytes(32).toString('hex') });
  const template = { name: 'approval_code', id: '8888888', language: 'en_US', category: 'AUTHENTICATION', status: 'APPROVED',
    components: [{ type: 'BODY', text: '{{1}} is your code.' }, { type: 'FOOTER', code_expiration_minutes: 5 },
      { type: 'BUTTONS', buttons: [{ type: 'URL', url: 'https://www.whatsapp.com/otp/code/?otp_type=COPY_CODE&code=otp{{1}}' }] }] };
  let senderOK = false, deliver = true, outgoing = [], checks = 0;
  t.mock.method(require('../services/whatsappService'), 'createGraphRequest', () => async ({ path, body, method }) => {
    if (!body) { checks++; assert.notEqual(method, 'POST'); }
    if (path === '9999999/phone_numbers') return { data: senderOK ? [{ id: channel.phoneNumberId, status: 'CONNECTED' }] : [] };
    if (path === '9999999/message_templates') return { data: [template] };
    assert.equal(path, '1234567/messages');
    assert.equal(body.to, phone.slice(1));
    const [main, button] = body.template.components;
    assert.deepEqual(button, { type: 'button', sub_type: 'url', index: '0', parameters: main.parameters });
    assert.match(main.parameters[0].text, /^\d{6}$/);
    outgoing.push(main.parameters[0].text);
    if (!deliver) throw new Error('Ambiguous fake response');
    return { contacts: [{ input: body.to, wa_id: deliver === 'other' ? '12025550158' : body.to }], messages: [{ id: 'fake-message' }] };
  });
  const ordinary = await draft();
  const plain = await post(share(ordinary), {});
  assert.equal((await post('quotes/' + plain.token)).whatsappVerification, undefined);
  const settings = 'studio/settings/enquiry-form';
  const inspect = async () => (await post(settings + '/verify-approval', {})).approval;
  const off = (await post(settings)).approval;
  assert.deepEqual(off, { quote: false, contract: false, missing: ['sender', 'template'] });
  assert.deepEqual(await inspect(), off);
  assert.equal(checks, 0);
  channel.approval.quote = channel.approval.contract = false;
  configure();
  assert.deepEqual((await post(settings)).approval, { quote: false, contract: false, missing: [] });
  assert.equal(checks, 0);
  const unavailable = await inspect();
  assert.equal(unavailable.result, 'sender');
  senderOK = true;
  const ready = await inspect();
  assert.deepEqual(Object.keys(ready).sort(), ['checkedAt', 'contract', 'missing', 'quote', 'result']);
  assert.equal(ready.result, 'approved');
  assert.equal(ready.contract || ready.quote, false);
  assert.equal(checks, 3);
  assert.equal(outgoing.length, 0);
  senderOK = false;
  channel.approval.quote = channel.approval.contract = true;
  configure();
  await post(share(quote), {}, 503);
  senderOK = true;
  for (const [field, value] of [['status', 'PENDING'], ['id', '1111111'], ['category', 'UTILITY'], ['language', 'fr']]) {
    const before = template[field]; template[field] = value;
    assert.equal((await inspect()).result, ({ status: 'unapproved', category: 'ineligible' })[field] || 'missing');
    await post(share(quote), {}, 503);
    template[field] = before;
  }
  const { token } = await post(share(quote), {});
  assert.equal(outgoing.length, 0);
  let path = 'quotes/' + token;
  const data = await post(path);
  assert.equal(data.whatsappVerification, true);
  assert.ok(!JSON.stringify(data).includes(phone));
  const signed = { consent: true, acceptedBy: 'Example', revision: quote.revision };
  const request = { ...signed, requestWhatsApp: true, phone: '+12025550159' };
  const code = (status = 200, extra) => post(path + '/approval-code', { ...request, ...extra }, status);
  const accept = (status, extra) => post(path + '/accept', { ...signed, code: outgoing.at(-1), ...extra }, status);
  const advance = () => scope(() => Challenge.updateMany({}, { $set: { requestedAt: new Date(0) } }));
  await accept(400);
  await code(400, { requestWhatsApp: false });
  await code(400, { consent: false });
  await code(409, { revision: 5 });
  deliver = false;
  await code(503);
  await accept(400);
  await advance();
  deliver = true;
  await code();
  await code(429);
  const first = await scope(() => Challenge.findOne().select('+proof').lean());
  assert.equal(first.remaining, 5);
  assert.equal(first.proof.length, 64);
  assert.ok(!Object.values(first).includes(outgoing.at(-1)));
  assert.ok(!JSON.stringify(first).includes(phone.slice(1)));
  await accept(400, { acceptedBy: 'Changed' });
  await accept(400, { consent: false });
  await scope(() => Quote.updateOne({ _id: quote.id }, { $set: { terms: 'Unexpected update' } }));
  await accept(409);
  await scope(() => Quote.updateOne({ _id: quote.id }, { $set: { terms: quote.terms } }));
  const OptOut = require('../models/WhatsAppOptOut');
  const optedOutId = createHash('sha256').update(workspace.id + ':' + phone.slice(1)).digest('hex');
  await scope(() => OptOut.create({ _id: optedOutId, revokedAt: new Date() }));
  await accept(409);
  await code(409);
  await scope(() => OptOut.deleteOne({ _id: optedOutId }));
  await scope(() => Contact.updateOne({ _id: contact.id }, { $set: { phone: '+12025550156' } }));
  await accept(409);
  await scope(() => Contact.updateOne({ _id: contact.id }, { $set: { phone } }));
  channel.approval.quote = false; configure();
  await accept(503);
  await code(503);
  channel.approval.quote = true; configure();
  const wrong = outgoing.at(-1) === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) await accept(400, { code: wrong });
  await accept(400);
  await advance();
  await code();
  await scope(() => Challenge.updateMany({}, { $set: { expiresAt: new Date(0) } }));
  await accept(400);
  const rotated = await post(share(quote) + '/regenerate', {});
  await accept(404);
  path = 'quotes/' + rotated.token;
  await scope(() => Challenge.updateMany({}, { $set: { expiresAt: new Date(Date.now() + 60000) } }));
  await accept(400);
  assert.equal((await scope(() => Challenge.findOne())).remaining, 5);
  await advance();
  await code();
  await advance();
  await code(429);
  const responses = await Promise.all([accept(0), accept(0)]);
  assert.equal(responses.filter(s => s === 200).length, 1);
  assert.ok(responses.some(s => s === 409 || s === 400));
  await accept(409);
  assert.ok((await scope(() => Quote.findById(quote.id))).whatsappVerifiedAt);
  assert.equal((await scope(() => Challenge.findOne().select('+proof'))).proof, undefined);
  const publish = {
    confirm: true, whatsappVerification: true, title: 'Fictional agreement', content: 'One film',
    recipient: contact.email, recipientPhone: phone, contactId: contact.id, studioProjectId: project.id, quoteId: quote.id,
  };
  const publishPath = 'contact-documents/contracts/publish';
  await scope(() => Contact.updateOne({ _id: contact.id }, { $set: { phone: '+12025550156' } }));
  await post(publishPath, { ...publish, recipientPhone: '+12025550156' }, 409);
  await scope(() => Contact.updateOne({ _id: contact.id }, { $set: { phone } }));
  const agreement = await post(publishPath, publish);
  const contract = { name: 'Example', digest: agreement.agreement.digest, consent: true };
  await post(path + '/contract/code', { ...contract, requestWhatsApp: true }, 429);
  await scope(() => Challenge.updateMany({}, { $set: { windowStart: new Date(0) } }));
  deliver = 'other';
  await post(path + '/contract/code', { ...contract, requestWhatsApp: true }, 503);
  await post(path + '/contract/sign', { ...contract, code: outgoing.at(-1) }, 400);
  deliver = true;
  await advance();
  await post(path + '/contract/code', { ...contract, requestWhatsApp: true });
  const sign = (status, extra) => post(path + '/contract/sign', { ...contract, code: outgoing.at(-1), ...extra }, status);
  await sign(400, { consent: false });
  await sign(409, { digest: 'outdated' });
  await sign(400, { name: 'Changed' });
  assert.equal((await sign(200)).verification, 'WhatsApp code');
  await sign(409);
  const receipt = (await post(path + '/project')).agreement;
  assert.equal(receipt.status, 'Signed');
  assert.equal(receipt.whatsappVerification, true);
  assert.equal(receipt.emailHint, undefined);
  assert.equal(receipt.whatsappApproval, undefined);
  assert.equal(outgoing.length, 6);
});
