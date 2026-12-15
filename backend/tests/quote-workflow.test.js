const test = require("node:test");
test.beforeEach(require('./sessionFixture'));
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const adminUserId = "507f1f77bcf86cd79943fd01";
const clientUserId = "507f1f77bcf86cd79943fd02";
// Authorization uses the saved account role, independent of JWT role claims.
test.beforeEach((t) => {
  t.mock.method(User, "findById", (id) => ({
    select: async () => id === adminUserId ? { _id: id, role: "admin" }
      : id === clientUserId ? { _id: id, role: "client" } : null,
  }));
});
const validate = require("../utils/studioRecords");
const { expired, publicQuote } = require("../utils/quoteLifecycle");
const Quotation = require("../models/Quotation");
const QuoteTemplate = require("../models/QuoteTemplate");
const Invoice = require("../models/Invoice");
const StudioConfig = require("../models/StudioConfig");
const QuoteDelivery = require("../models/QuoteDelivery");
const StudioContact = require("../models/StudioContact");
const StudioProject = require("../models/StudioProject");
const Notification = require("../models/Notification");
const workflow = require("../services/quoteWorkflow");
const mailer = require("../services/studioMailer");
const routes = require("../routes/quoteWorkflowRoutes");
const studioRoutes = require("../routes/studioRoutes");
const publicRoutes = require("../routes/publicQuoteRoutes");
const id = "507f1f77bcf86cd799439022";
const token = "c".repeat(64);
const body = { clientName: "Sample", email: "sample@example.com", title: "Wedding", items: [{ title: "Wedding", description: "Photography", quantity: 2, unitPricePaise: 100001 }], validUntil: "2099-12-31" };
const quote = { _id: id, ...validate.quotation(body), revision: 2, status: "Sent" };
process.env.JWT_SECRET = "quote-workflow-test-only-secret";
function dispatch(router, method, url, body = {}, role = "admin", app) {
  const signed = jwt.sign({ user: { id: role === "admin" ? adminUserId : clientUserId, role } }, process.env.JWT_SECRET);
  return new Promise((resolve,reject) => router.handle({ method, url, body, app, headers: { authorization: "Bearer " + signed }, header: name => name.toLowerCase() === "authorization" ? "Bearer " + signed : undefined }, { statusCode: 200, set() { return this; }, status(n) { this.statusCode = n; return this; }, json(data) { resolve({ status: this.statusCode, body: data }); } }, error => error ? reject(error) : resolve({ status:404 })));
}
test("quotation project links require the selected contact to belong to the project", async t => {
  t.mock.method(StudioContact,"exists",async () => true);
  t.mock.method(StudioProject,"exists",async filter => !filter.$or);
  await assert.rejects(routes.references({contactId:id,studioProjectId:id}), {status:400});
});
test("percent discounts round paise once and preserve fixed-discount compatibility", () => {
  const p = validate.quotation({ ...body, discountType: "percent", discountValue: 12.5, discountPaise: 1, totalPaise: 1 });
  assert.equal(p.discountPaise, 25000);
  assert.equal(p.totalPaise, 175002);
  assert.equal(validate.quotation({ ...body, discountType: "amount", discountValue: 123.45 }).discountPaise, 12345);
  assert.equal(validate.quotation({ ...body, discountPaise: 12345 }).discountValue, 123.45);
  for (const values of [{ discountType: "percent", discountValue: 100.01 }, { discountValue: -1 }, { discountValue: 1.001 }, { discountType: "arbitrary" }]) assert.throws(() => validate.quotation({ ...body, ...values }), { status:400 });
});
test("quotation metadata validates booleans, references, numbering, reminders and safe design", () => {
  const values = validate.quotation({ ...body, expiryEnabled: false, autoCreateInvoice: false, reminderDays: [7,3,7], documentNumber: "TA/2026-001", design: { coverImage: "/assets/studio-wedding.webp", colorTheme: "#123abc", fontTheme: "classic" }, role: "admin" });
  assert.deepEqual(values.reminderDays, [3,7]);
  assert.equal(values.expiryEnabled,false);
  assert.equal(values.role,undefined);
  for (const patch of [{ autoCreateInvoice: "true" }, { reminderDays: [0] }, { documentNumber: "bad\nnumber" }, { contactId: "x" }, { design: { coverImage: "javascript:alert(1)" } }, { design: { coverImage: "https://user:pass@example.com/image" } }, { design: { colorTheme: "red" } }]) assert.throws(() => validate.quotation({ ...body, ...patch }), { status:400 });
});
test("the delivery task switch is optional, boolean-only and private", () => {
  assert.equal(Object.hasOwn(validate.quotation(body), "autoCreateDeliveryTasks"), false);
  assert.equal(new Quotation(body).autoCreateDeliveryTasks, false);
  const enabled = validate.quotation({
    ...body, autoCreateDeliveryTasks: true, deliveryTasksCreatedAt: new Date(),
  });
  assert.equal(enabled.autoCreateDeliveryTasks, true);
  assert.equal(Object.hasOwn(enabled, "deliveryTasksCreatedAt"), false);
  assert.equal(validate.quotation({ ...body, autoCreateDeliveryTasks: false }).autoCreateDeliveryTasks, false);
  for (const value of ["true", 1, null, {}])
    assert.throws(() => validate.quotation({ ...body, autoCreateDeliveryTasks: value }), { status: 400 });
  const client = publicQuote({ ...quote, autoCreateDeliveryTasks: true, deliveryTasksCreatedAt: new Date() }, {});
  assert.equal(Object.hasOwn(client, "autoCreateDeliveryTasks"), false);
  assert.equal(Object.hasOwn(client, "deliveryTasksCreatedAt"), false);
});
test("quotation and template designs keep the bundled wallpapers and existing cover options", () => {
  const presetNames = [
    'classic-banner', 'teal-resin', 'forest-canopy', 'fern-study', 'misty-valley', 'desert-dunes',
    'tidal-shore', 'coastal-dusk', 'alpine-lake', 'first-light-peaks', 'ink-on-paper',
  ];
  const covers = [
    ...presetNames.map(name => '/assets/quote-wallpapers/' + name + '.webp'),
    '/assets/banner.jpg', '/assets/services/haldi.jpg', 'https://example.test/custom.jpg',
  ];
  for (const coverImage of covers) {
    const q = { ...body, design: { coverImage } };
    assert.equal(validate.quotation(q).design.coverImage, coverImage);
    assert.equal(routes.templateValues({ ...q, name: 'Cover template' }).design.coverImage, coverImage);
  }
  for (const coverImage of [
    '/assets/quote-wallpapers/unknown.webp',
    '/assets/quote-wallpapers/thumbs/teal-resin.webp',
    '/assets/quote-wallpapers/../banner.jpg',
  ]) assert.throws(() => validate.quotation({ ...body, design: { coverImage } }), { status: 400 });
});
test("expiry can be disabled without exposing private client identifiers", () => {
  const q = { ...quote, validUntil: null, expiryEnabled: false, contactId: "private", studioProjectId: "private", notes: "Public notes" };
  assert.equal(expired(q),false);
  const view = publicQuote(q,{});
  assert.equal(view.expiresAt,null);
  assert.equal(view.expiryEnabled,false);
  assert.equal(view.contactId,undefined);
  assert.equal(view.studioProjectId,undefined);
});
test("templates retain reusable settings and exclude all client/project identity", () => {
  const value = routes.templateValues({ ...body, name:"Wedding", validityDays:30, contactId:id, studioProjectId:id, discountType:"percent", discountValue:5, notes:"Notes", autoCreateInvoice:false, expiryEnabled:false, remindersEnabled:true, reminderDays:[3] });
  assert.equal(value.discountType,"percent");
  assert.equal(value.autoCreateInvoice,false);
  assert.equal(value.expiryEnabled,false);
  assert.deepEqual(value.reminderDays,[3]);
  for (const key of ["contactId","studioProjectId","email","clientName","lead","documentNumber"]) assert.equal(value[key],undefined);
});
test("soft copy deliverables are optional, bounded, and reusable in quote templates", () => {
  const labels = [" Complete RAW data ", "Edited photos", "edited photos"];
  const expected = ["Complete RAW data", "Edited photos"];
  const values = validate.quotation({ ...body, softCopyDeliverables: labels });
  assert.deepEqual(values.softCopyDeliverables, expected);
  assert.equal(values.totalPaise, quote.totalPaise);
  const template = { ...body, name: "Wedding" };
  const reusable = routes.templateValues({ ...template, softCopyDeliverables: labels });
  assert.deepEqual(new QuoteTemplate(reusable).toObject().softCopyDeliverables, expected);
  assert.equal(Object.hasOwn(routes.templateValues(template), "softCopyDeliverables"), false);
  assert.deepEqual(routes.templateValues({ ...template, softCopyDeliverables: [] }).softCopyDeliverables, []);
  assert.deepEqual(publicQuote(quote, {}).softCopyDeliverables, []);
  for (const invalid of [null, "Reels", [22], [""], ["a\nb"], ["x".repeat(161)], Array(31).fill("Reels")]) {
    assert.throws(() => validate.quotation({ ...body, softCopyDeliverables: invalid }), { status: 400 });
  }
});
test("album options validate optional dimensions, finishes and a positive integer page count", () => {
  const albumOptions = {
    pageCount: 35,
    size: " 30 × 12 in (open spread) ",
    paperFinish: "Matte",
    cover: "Linen",
    binding: "Lay-flat",
    presentationBox: "  ",
    totalPaise: 1,
  };
  const expected = {
    pageCount: 35,
    size: "30 × 12 in (open spread)",
    paperFinish: "Matte",
    cover: "Linen",
    binding: "Lay-flat",
  };
  const values = validate.quotation({ ...body, albumOptions });
  assert.deepEqual(values.albumOptions, expected);
  assert.equal(values.totalPaise, quote.totalPaise);
  assert.equal(Object.hasOwn(validate.quotation(body), "albumOptions"), false);
  assert.deepEqual(publicQuote(quote, {}).albumOptions, {});
  const template = { ...body, name: "Wedding album" };
  const reusable = routes.templateValues({ ...template, albumOptions });
  assert.deepEqual(new QuoteTemplate(reusable).toObject().albumOptions, expected);
  assert.equal(Object.hasOwn(routes.templateValues(template), "albumOptions"), false);
  assert.deepEqual(routes.templateValues({ ...template, albumOptions: {} }).albumOptions, {});
  for (const invalid of [
    null, [], "Album",
    { pageCount: 0 }, { pageCount: 2.5 }, { pageCount: "24" },
    { pageCount: Number.MAX_SAFE_INTEGER + 1 }, { size: "x".repeat(101) },
    { cover: "A\nB" }, { binding: 12 },
  ]) assert.throws(() => validate.quotation({ ...body, albumOptions: invalid }), { status: 400 });
});
test("quote deliverables survive creation, older clients' edits, duplication, and public review", async t => {
  let saved;
  t.mock.method(StudioConfig, "findOne", async () => ({}));
  t.mock.method(Quotation, "create", async values => {
    const document = new Quotation({ _id: id, ...values });
    assert.equal(document.validateSync(), undefined);
    const row = document.toObject();
    saved ||= row;
    return row;
  });
  t.mock.method(Quotation, "findById", async () => saved);
  t.mock.method(Quotation, "exists", async () => false);
  t.mock.method(Quotation, "findOne", async () => ({ ...saved, status: "Sent" }));
  t.mock.method(Quotation, "findOneAndUpdate", async (filter, update) => {
    assert.equal(filter.revision, saved.revision);
    saved = { ...saved, ...update.$set, revision: saved.revision + update.$inc.revision };
    return saved;
  });
  const selected = ["Complete RAW data", "Reels"];
  const albumOptions = { pageCount: 20, size: "12 × 12 in (closed album)", presentationBox: "Linen box" };
  const created = await dispatch(studioRoutes, "POST", "/quotations", {
    ...body, documentNumber: "DEMO-Q-01", softCopyDeliverables: selected, albumOptions,
    autoCreateDeliveryTasks: true,
  });
  assert.equal(created.status, 201);
  assert.deepEqual(created.body.softCopyDeliverables, selected);
  assert.deepEqual(created.body.albumOptions, albumOptions);
  const revised = await dispatch(studioRoutes, "PUT", `/quotations/${id}`, { ...body, revision: saved.revision });
  assert.equal(revised.status, 200);
  assert.deepEqual(revised.body.softCopyDeliverables, selected);
  assert.deepEqual(revised.body.albumOptions, albumOptions);
  assert.equal(revised.body.autoCreateDeliveryTasks, true);
  const preview = await dispatch(routes, "GET", `/quotations/${id}/preview`);
  assert.equal(preview.status, 200);
  assert.deepEqual(preview.body.softCopyDeliverables, selected);
  assert.deepEqual(preview.body.albumOptions, albumOptions);
  assert.equal(preview.body.totalPaise, quote.totalPaise);
  const shared = await dispatch(publicRoutes, "GET", `/${token}`);
  assert.equal(shared.status, 200);
  assert.deepEqual(shared.body.softCopyDeliverables, selected);
  assert.deepEqual(shared.body.albumOptions, albumOptions);
  saved.deliveryTasksCreatedAt = new Date();
  const duplicate = await dispatch(routes, "POST", `/quotations/${id}/duplicate`);
  assert.equal(duplicate.status, 201);
  assert.deepEqual(duplicate.body.softCopyDeliverables, selected);
  assert.deepEqual(duplicate.body.albumOptions, albumOptions);
  assert.equal(duplicate.body.autoCreateDeliveryTasks, true);
  assert.equal(Object.hasOwn(duplicate.body, "deliveryTasksCreatedAt"), false);
  const albumCleared = await dispatch(studioRoutes, "PUT", `/quotations/${id}`, {
    ...body, revision: saved.revision, albumOptions: {},
  });
  assert.equal(albumCleared.status, 200);
  assert.deepEqual(albumCleared.body.albumOptions, {});
  assert.deepEqual(albumCleared.body.softCopyDeliverables, selected);
  const cleared = await dispatch(studioRoutes, "PUT", `/quotations/${id}`, {
    ...body, revision: saved.revision, softCopyDeliverables: [],
  });
  assert.equal(cleared.status, 200);
  assert.deepEqual(cleared.body.softCopyDeliverables, []);
});
test("all quotation workflow routes enforce admin authorization", async () => {
  assert.equal((await dispatch(routes, "DELETE", `/quotations/${id}`, {}, "client")).status, 403);
  for (const [method,path] of [["GET","preview"],["GET","email-history"],["POST","email"],["POST","share"],["POST","schedule"],["DELETE","schedule"],["POST","duplicate"],["POST","cancel"],["POST","archive"],["PATCH","project"],["PATCH","number"],["PUT","settings"]]) assert.equal((await dispatch(routes,method,`/quotations/${id}/${path}`,{},"client")).status,403);
});
test("deleting a quotation returns its identity or the maintenance code without hiding the failure", async t => {
  const gate = require('../services/studioArchiveGate');
  const deletion = require('../services/quoteDeletion');
  const remove = t.mock.method(deletion, 'deleteDraftQuote', async ({ id, actorId }) => {
    assert.equal(actorId, adminUserId);
    return { _id: id };
  });
  const url = `/quotations/${id}`;
  assert.equal((await dispatch(routes, "DELETE", "/quotations/not-an-id")).status, 400);
  const deleted = await dispatch(routes, "DELETE", url);
  assert.equal(deleted.status, 200);
  assert.equal(deleted.body.deletedId, id);
  t.mock.method(gate, 'withRecordDeletion', async () => {
    throw Object.assign(new Error('Workspace is busy.'), { code: 'WORKSPACE_BUSY', status: 409 });
  });
  const blocked = await dispatch(routes, "DELETE", url);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.code, 'WORKSPACE_BUSY');
  assert.equal(remove.mock.callCount(), 1);
});
test("admin preview excludes tokens and cannot accept a quotation", async t => {
  t.mock.method(Quotation,"findById", async () => ({ ...quote, shareToken:token }));
  t.mock.method(StudioConfig,"findOne", async () => ({}));
  const result = await dispatch(routes,"GET",`/quotations/${id}/preview`);
  assert.equal(result.status,200);
  assert.equal(result.body.preview,true);
  assert.equal(result.body.shareToken,undefined);
});
test("concurrent Share requests converge on a single client token", async t => {
  let stored = { ...quote, status:"Draft" }, claims = 0;
  t.mock.method(Quotation,"findById", () => ({ select: async () => ({ ...stored }) }));
  t.mock.method(Quotation,"findOneAndUpdate", async (filter,update) => {
    assert.deepEqual(filter.shareTokenHash,{$exists:false});
    if (stored.status !== "Draft") return null;
    claims++;
    stored = { ...stored, ...update.$set };
    return stored;
  });
  const results = await Promise.all([workflow.shareQuote(id),workflow.shareQuote(id)]);
  assert.equal(results[0].token,results[1].token);
  assert.equal(claims,1);
  assert.equal(workflow.safeQuote(stored).shareToken,undefined);
});
test("manual sharing works without email and returns the canonical client link", async t => {
  const previous = process.env.FRONTEND_URL;
  process.env.FRONTEND_URL = 'https://teamalpha.example.test';
  t.after(() => { if (previous === undefined) delete process.env.FRONTEND_URL; else process.env.FRONTEND_URL = previous; });
  let stored = { ...quote, status: 'Draft' };
  t.mock.method(mailer, 'mailerReady', () => false);
  t.mock.method(mailer, 'sendStudioMail', () => { throw Error('Manual sharing must not send email'); });
  t.mock.method(QuoteDelivery, 'findOneAndUpdate', () => { throw Error('Manual sharing must not queue email'); });
  t.mock.method(Quotation, 'findById', () => ({ select: async () => ({ ...stored }) }));
  t.mock.method(Quotation, 'findOneAndUpdate', async (_filter, update) => (stored = { ...stored, ...update.$set }));
  const result = await dispatch(routes, 'POST', `/quotations/${id}/share`);
  assert.equal(result.status, 200);
  assert.equal(result.body.quote.status, 'Sent');
  assert.equal(result.body.url, `https://teamalpha.example.test/quote/${result.body.token}`);
  assert.equal(result.body.quote.shareToken, undefined);
  assert.equal(result.body.quote.shareTokenHash, undefined);
  assert.equal(stored.shareTokenHash, require('../utils/quoteLifecycle').tokenHash(result.body.token));
});
test("the shared quote reads its saved wallpaper before and after client acceptance", async t => {
  const coverImage = "/assets/quote-wallpapers/alpine-lake.webp";
  let stored = {
    ...quote,
    ...validate.quotation({ ...body, design: { coverImage }, autoCreateInvoice: false }),
    status: "Draft",
  };
  t.mock.method(Quotation, "findById", () => ({ select: async () => stored }));
  t.mock.method(Quotation, "findOne", async filter =>
    stored.shareTokenHash === filter.shareTokenHash && filter.status.$in.includes(stored.status) ? stored : null);
  t.mock.method(Quotation, "findOneAndUpdate", async (_filter, update) => {
    assert.equal(Object.hasOwn(update.$set, "design"), false);
    stored = { ...stored, ...update.$set };
    return stored;
  });
  t.mock.method(StudioConfig, "findOne", async () => ({ coverImage: "/assets/banner.jpg" }));
  const { token: shareToken } = await workflow.shareQuote(id);
  const link = "/" + shareToken;
  const sent = await dispatch(publicRoutes, "GET", link);
  assert.equal(sent.status, 200);
  assert.equal(sent.body.design.coverImage, coverImage);
  const accepted = await dispatch(publicRoutes, "POST", link + "/accept", {
    acceptedBy: "Sample", consent: true, revision: stored.revision,
  });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.status, "Accepted");
  assert.equal(accepted.body.design.coverImage, coverImage);
  assert.equal((await dispatch(publicRoutes, "GET", link)).body.design.coverImage, coverImage);
});
test("an invalid public website configuration cannot mark a quote as shared", async t => {
  const previous = process.env.FRONTEND_URL;
  process.env.FRONTEND_URL = 'https://user:password@example.test';
  t.after(() => { if (previous === undefined) delete process.env.FRONTEND_URL; else process.env.FRONTEND_URL = previous; });
  t.mock.method(workflow, 'shareQuote', () => { throw Error('Do not mutate a quotation before validating its public origin'); });
  const result = await dispatch(routes, 'POST', `/quotations/${id}/share`);
  assert.equal(result.status, 503);
  assert.equal(result.body.token, undefined);
});
test("email validation rejects header injection; missing configuration does not create a sent record", async t => {
  assert.throws(() => workflow.emailValues({subject:"Hello\r\nBcc:someone@example.com"}),{status:400});
  t.mock.method(mailer,"mailerReady", () => false);
  t.mock.method(QuoteDelivery,"findOneAndUpdate", () => { throw Error("Must not queue"); });
  await assert.rejects(workflow.queueEmail(quote,{}),{status:503});
  assert.equal(mailer.escapeHtml('<script>"x"</script>'),"&lt;script&gt;&quot;x&quot;&lt;/script&gt;");
});
test("delivery cancels stale quotation revisions before SMTP is called", async t => {
  const job = { _id:id, quotation:id, revision:1, kind:"email" };
  t.mock.method(QuoteDelivery,"findOneAndUpdate", async () => job);
  t.mock.method(Quotation,"findById", () => ({ select: async () => quote }));
  t.mock.method(QuoteDelivery,"findByIdAndUpdate", async (id,update) => ({...job,...update.$set}));
  t.mock.method(mailer,"sendStudioMail", () => { throw Error("Must not send"); });
  assert.equal((await workflow.processDelivery(id)).status,"cancelled");
});
test("scheduled email is rejected after expiry and uses an idempotent request key", async t => {
  t.mock.method(mailer,"mailerReady", () => true);
  t.mock.method(mailer,"frontendOrigin", () => "https://studio.example.com");
  let saved;
  t.mock.method(QuoteDelivery,"findOneAndUpdate", async (filter,update) => { saved={filter,update};return update.$setOnInsert; });
  const scheduledFor = new Date(Date.now()+3600000).toISOString();
  await workflow.queueEmail(quote,{subject:"Quotation",message:"Review",idempotencyKey:"request_123"},scheduledFor);
  assert.equal(saved.filter.key,`scheduled:${id}:2:request_123`);
  assert.equal(saved.update.$setOnInsert.status,"queued");
  assert.equal(saved.update.$setOnInsert.recipient,quote.email);
  await assert.rejects(workflow.queueEmail({...quote,validUntil:new Date()}, {}, new Date(Date.now()+3*86400000).toISOString()),{status:400});
});
test("SMTP acknowledgement creates sent history; uncertain errors are not automatically retried", async t => {
  const job = { _id:id, quotation:id, revision:2, kind:"confirmation",subject:"Confirmed",message:"Thanks" };
  let stored={...job,status:"queued"}, calls=0, uncertain=false;
  t.mock.method(QuoteDelivery,"findOneAndUpdate", async () => stored.status === "queued" ? (stored={...stored,status:"processing"}) : null);
  t.mock.method(QuoteDelivery,"findById", async () => stored);
  t.mock.method(QuoteDelivery,"findByIdAndUpdate", async (id,update) => (stored={...stored,...update.$set}));
  t.mock.method(Quotation,"findById", () => ({ select: async () => ({...quote,status:"Accepted",shareToken:token}) }));
  t.mock.method(Quotation,"findByIdAndUpdate", async () => ({}));
  t.mock.method(StudioConfig,"findOne", async () => ({}));
  t.mock.method(mailer,"frontendOrigin", () => "https://studio.example.com");
  t.mock.method(mailer,"sendStudioMail", async () => { calls++;if(uncertain)throw Error("timeout");return {messageId:"mail-1"}; });
  assert.equal((await workflow.processDelivery(id)).status,"sent");
  assert.equal(stored.messageId,"mail-1");
  stored={...job,status:"queued"};uncertain=true;
  assert.equal((await workflow.processDelivery(id)).status,"unknown");
  assert.equal((await workflow.processDelivery(id)).status,"unknown");
  assert.equal(calls,2);
});
test("client acceptance supports no expiry and automatic invoice disabled", async t => {
  let stored = { ...quote, expiryEnabled:false, validUntil:null, autoCreateInvoice:false };
  t.mock.method(Quotation,"findOne", async () => stored);
  t.mock.method(Quotation,"findOneAndUpdate", async (filter,update) => {
    assert.equal(filter.validUntil,undefined);
    assert.equal(update.$set.invoiceId,undefined);
    stored = {...stored,...update.$set};
    return stored;
  });
  t.mock.method(StudioConfig,"findOne", async () => ({}));
  t.mock.method(Invoice,"findOneAndUpdate", () => { throw Error("Must not create invoice"); });
  const result = await dispatch(publicRoutes,"POST",`/${token}/accept`,{acceptedBy:"Client",consent:true,revision:2});
  assert.equal(result.status,200);
  assert.equal(result.body.status,"Accepted");
  assert.equal(result.body.invoiceReady,false);
  assert.equal(result.body.autoCreateInvoice,false);
});
test("acceptance retries record one studio notification and preserve a persistent marker", async t => {
  assert.ok(Quotation.schema.path("acceptedNotifiedAt"));
  let stored={...quote,status:"Accepted",autoCreateInvoice:false}, notifications=0;
  t.mock.method(Quotation,"findOne",async () => stored);
  t.mock.method(Quotation,"findOneAndUpdate",async (filter,update) => {
    if (filter.acceptedNotifiedAt && stored.acceptedNotifiedAt) return null;
    stored={...stored,...update.$set};return stored;
  });
  t.mock.method(StudioConfig,"findOne",async () => ({}));
  t.mock.method(Notification,"create",async () => {notifications++;return {};});
  t.mock.method(mailer,"mailerReady",() => false);
  const data={acceptedBy:"Client",consent:true,revision:2};
  for(let i=0;i<2;i++)assert.equal((await dispatch(publicRoutes,"POST",`/${token}/accept`,data,"admin",{})).status,200);
  assert.equal(notifications,1);
  assert.ok(stored.acceptedNotifiedAt instanceof Date);
});
test("confirmation retries report the persisted delivery state honestly", async t => {
  t.mock.method(mailer,"mailerReady",() => true);
  t.mock.method(mailer,"frontendOrigin",() => "https://studio.example.com");
  t.mock.method(QuoteDelivery,"findOneAndUpdate",async () => ({status:"sent"}));
  assert.equal(await workflow.queueConfirmation(quote),"sent");
});
test("reminder recovery schedules only the newest missed reminder", async t => {
  const keys=[];
  t.mock.method(QuoteDelivery,"exists",async () => null);
  t.mock.method(mailer,"mailerReady",() => true);
  t.mock.method(Quotation,"find",() => ({
    sort() { return this; },
    async limit() { return [{...quote,remindersEnabled:true,reminderDays:[3,7,14,21,30],sharedAt:new Date(Date.now()-15*86400000)}]; },
  }));
  t.mock.method(QuoteDelivery,"updateMany",async () => ({}));
  t.mock.method(QuoteDelivery,"updateOne",async filter => {keys.push(filter.key);return {};});
  t.mock.method(QuoteDelivery,"find",() => ({sort:() => ({limit:async () => []})}));
  await workflow.runQuoteDeliveryJobs();
  assert.deepEqual(keys,[`reminder:${id}:2:14`]);
});

test('a transient notification failure leaves the accepted quote available for an idempotent retry', async t => {
  let stored = { ...quote, status: 'Accepted', autoCreateInvoice: false, emailConfirmationStatus: 'sent' };
  let attempts = 0;
  t.mock.method(Quotation, 'findOne', async () => stored);
  t.mock.method(Quotation, 'findOneAndUpdate', async (_filter, update) => {
    stored = { ...stored, ...update.$set };
    return stored;
  });
  t.mock.method(StudioConfig, 'findOne', async () => ({}));
  t.mock.method(Notification, 'create', async ({ eventKey }) => {
    assert.equal(eventKey, 'quote-accepted:' + id);
    if (++attempts === 1) throw new Error('Injected write failure');
    // The automation worker recorded this notification between HTTP attempts.
    throw Object.assign(new Error('Already present'), { code: 11000, keyValue: { eventKey } });
  });
  const accept = () => dispatch(publicRoutes, 'POST', '/' + token + '/accept', {
    acceptedBy: 'Sample', consent: true, revision: 2,
  }, 'admin', {});
  assert.equal((await accept()).status, 200);
  assert.equal(stored.acceptedNotifiedAt, undefined);
  assert.equal((await accept()).status, 200);
  assert.ok(stored.acceptedNotifiedAt instanceof Date);
  assert.equal((await accept()).status, 200);
  assert.equal(attempts, 2);
});

test('a completed confirmation email cannot be downgraded when acceptance retries race the worker', async t => {
  let stored = { ...quote, status: 'Accepted', acceptedNotifiedAt: new Date(), autoCreateInvoice: false, emailConfirmationStatus: 'none' };
  t.mock.method(Quotation, 'findOne', async () => ({ ...stored }));
  t.mock.method(StudioConfig, 'findOne', async () => ({}));
  t.mock.method(workflow, 'queueConfirmation', async () => {
    stored.emailConfirmationStatus = 'sent';
    return 'queued';
  });
  t.mock.method(Quotation, 'findOneAndUpdate', async (filter, update) => {
    if (filter.emailConfirmationStatus && !filter.emailConfirmationStatus.$in.includes(stored.emailConfirmationStatus)) return null;
    stored = { ...stored, ...update.$set };
    return stored;
  });
  const response = await dispatch(publicRoutes, 'POST', '/' + token + '/accept', {
    acceptedBy: 'Sample', consent: true, revision: 2,
  }, 'admin', {});
  assert.equal(response.status, 200);
  assert.equal(response.body.emailConfirmationStatus, 'sent');
});
