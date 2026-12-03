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
const records = require("../utils/contactRecords");
const Contact = require("../models/StudioContact");
const Project = require("../models/StudioProject");
const Document = require("../models/ContactDocument");
const router = require("../routes/contactRoutes");
const contactId = "507f1f77bcf86cd799439011", projectId = "507f1f77bcf86cd799439012";
process.env.JWT_SECRET = "test-only-contact-workflow-secret";
function dispatch(method, url, body, role = "admin") {
  const token = role ? jwt.sign({ user: { id: role === "admin" ? adminUserId : clientUserId, role } }, process.env.JWT_SECRET) : "";
  return new Promise((resolve, reject) => router.handle({ method, url, body, headers: token ? { authorization: "Bearer " + token } : {}, header: (name) => name.toLowerCase() === "authorization" && token ? "Bearer " + token : undefined }, { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { resolve({ status: this.statusCode, body }); } }, (err) => err ? reject(err) : resolve({ status: 404 })));
}
test("contact records are independent of login accounts and strictly whitelist identity fields", () => {
  const value = records.contact({ firstName: " Maya ", email: "MAYA@example.com", company: "Studio", contactType: "Lead", password: "must-not-store", role: "admin", cloudLink: "https://example.com" });
  assert.equal(value.firstName, "Maya"); assert.equal(value.email, "maya@example.com"); assert.equal(value.lastName, "");
  assert.equal(value.password, undefined); assert.equal(value.role, undefined); assert.equal(value.cloudLink, undefined);
  assert.deepEqual(records.contact({ note: "Internal note" }, true), { note: "Internal note" });
  for (const patch of [{ firstName: "" }, { email: "bad" }, { contactType: "Admin" }, { phone: {} }, { archived: "yes" }]) assert.throws(() => records.contact({ firstName: "Maya", email: "maya@example.com", ...patch }), { status: 400 });
});
test("project validation rejects impossible ranges and forged identifiers", () => {
  const valid = { contactId, name: "Maya's wedding", startDate: "2028-02-29", endDate: "2028-03-01", additionalClients: [projectId, projectId], notes: [{ body: "injected" }], owner: "ignored" };
  const value = records.project(valid); assert.equal(value.startDate.toISOString(), "2028-02-29T00:00:00.000Z"); assert.deepEqual(value.additionalClients, [projectId]); assert.equal(value.notes, undefined); assert.equal(value.owner, undefined);
  for (const patch of [{ contactId: "bad" }, { startDate: "2027-02-29" }, { endDate: "2028-02-28" }, { additionalClients: "bad" }, { status: "Paid" }]) assert.throws(() => records.project({ ...valid, ...patch }), { status: 400 });
  assert.deepEqual(records.project({ status: "Booked" }, true), { status: "Booked" });
});
test("contact and project endpoints reject unauthenticated and client requests before storage", async () => {
  for (const [method, path] of [["GET", "/contacts"], ["POST", "/contacts"], ["GET", "/contacts/" + contactId], ["PATCH", "/contacts/" + contactId], ["DELETE", "/contacts/" + contactId], ["GET", "/studio-projects"], ["POST", "/studio-projects"], ["GET", "/studio-projects/" + projectId], ["PATCH", "/studio-projects/" + projectId], ["POST", "/studio-projects/" + projectId + "/notes"], ["POST", "/contact-documents"], ["PATCH", "/contact-documents/" + projectId]]) {
    assert.equal((await dispatch(method, path, {}, "client")).status, 403, method + " " + path);
    assert.equal((await dispatch(method, path, {}, null)).status, 401, method + " " + path);
  }
});
test("contact creation persists only validated fields and does not create a user", async (t) => {
  let captured;
  t.mock.method(Contact, "create", async (value) => { captured = value; return { _id: contactId, ...value }; });
  const response = await dispatch("POST", "/contacts", { firstName: "Maya", email: "MAYA@example.com", password: "injected", role: "admin" });
  assert.equal(response.status, 201); assert.equal(captured.password, undefined); assert.equal(captured.role, undefined); assert.equal(captured.email, "maya@example.com");
});
test("partial project date edits are checked against the persisted opposite endpoint", async (t) => {
  t.mock.method(Project.db, "transaction", work => work({}));
  t.mock.method(Project, "findById", async () => ({ contactId, startDate: new Date("2028-03-01"), endDate: new Date("2028-03-02") }));
  t.mock.method(Project, "findByIdAndUpdate", async () => { assert.fail("Invalid range must never reach persistence"); });
  assert.equal((await dispatch("PATCH", "/studio-projects/" + projectId, { endDate: "2028-02-29" })).status, 400);
});
test("generic drafts cannot attach to another contact's project or claim delivery", async (t) => {
  t.mock.method(Contact, "findOne", async () => ({ _id: contactId }));
  t.mock.method(Project, "exists", async () => null);
  t.mock.method(Document, "create", async () => { assert.fail("Invalid relationship must never reach persistence"); });
  const body = { contactId, studioProjectId: projectId, type: "Contract", title: "Wedding agreement", content: "Terms", status: "Sent" };
  assert.equal((await dispatch("POST", "/contact-documents", body)).status, 400);
  t.mock.method(Project, "exists", async () => ({ _id: projectId }));
  let saved; t.mock.method(Document, "create", async (value) => { saved = value; return value; });
  assert.equal((await dispatch("POST", "/contact-documents", body)).status, 201); assert.equal(saved.status, "Draft");
});
test("project notes are bounded, timestamped, and cannot replace existing notes", async (t) => {
  let captured;
  t.mock.method(Project, "findByIdAndUpdate", async (_id, update) => { captured = update; return { _id: projectId }; });
  assert.equal((await dispatch("POST", "/studio-projects/" + projectId + "/notes", { body: " Site visit complete ", createdAt: "2000-01-01" })).status, 201);
  assert.equal(captured.$push.notes.$each[0].body, "Site visit complete"); assert.equal(captured.$push.notes.$slice, -200); assert.notEqual(captured.$push.notes.$each[0].createdAt.getFullYear(), 2000);
  assert.equal((await dispatch("POST", "/studio-projects/" + projectId + "/notes", { body: "" })).status, 400);
});
test('crew edits are atomic and reject ambiguous or stale project connections',async t=>{
 const Lead=require('../models/Lead'),Photographer=require('../models/Photographer'),production=require('../services/projectWorkspace');
 t.mock.method(Project,'findById',async()=>({_id:projectId,contactId,status:'Booked'}));
 t.mock.method(production,'productionFor',async()=>({lead:{_id:contactId}}));
 let person={_id:projectId,name:'Sara',status:'Active'},count=1,matched=1,captured;
 t.mock.method(Photographer,'findById',()=>({select:()=>({lean:async()=>person})}));
 t.mock.method(Photographer,'countDocuments',async()=>count);
 t.mock.method(Lead,'updateOne',async(filter,update)=>{captured={filter,update};return{matchedCount:matched};});
 const url='/studio-projects/'+projectId+'/crew';
 assert.equal((await dispatch('PATCH',url,{action:'assign',photographerId:projectId})).status,200);assert.deepEqual(captured.update,{$addToSet:{people:'Sara'}});assert.equal(String(captured.filter.contactId),contactId);
 assert.equal((await dispatch('PATCH',url,{action:'remove',photographerId:projectId})).status,200);assert.deepEqual(captured.update,{$pull:{people:'Sara'}});
 count=2;assert.equal((await dispatch('PATCH',url,{action:'assign',photographerId:projectId})).status,409);count=1;person={...person,status:'Inactive'};assert.equal((await dispatch('PATCH',url,{action:'assign',photographerId:projectId})).status,400);person={...person,status:'Active'};matched=0;assert.equal((await dispatch('PATCH',url,{action:'assign',photographerId:projectId})).status,409);
 assert.equal((await dispatch('PATCH',url,{action:'assign',photographerId:projectId},'client')).status,403);assert.equal((await dispatch('PATCH',url,{action:'assign',photographerId:projectId},null)).status,401);
});

test('partial draft edits preserve project links, content and protected state', async t => {
  const draft = { _id: projectId, contactId, studioProjectId: projectId, type: 'Contract', title: 'Initial title', content: 'Keep this text', status: 'Draft' };
  t.mock.method(Document, 'findOne', async filter =>
    Object.entries(filter).every(([key, value]) => String(draft[key]) === String(value)) ? { ...draft } : null);
  t.mock.method(Contact, 'findOne', async () => ({ _id: contactId }));
  t.mock.method(Project, 'exists', async () => true);
  let writes = 0;
  t.mock.method(Document, 'findOneAndUpdate', async (filter, update) => {
    if (!Object.entries(filter).every(([key, value]) => String(draft[key]) === String(value))) return null;
    writes++;
    return Object.assign(draft, update.$set);
  });
  const url = '/contact-documents/' + projectId;
  assert.equal((await dispatch('PATCH', url, { title: 'New title', status: 'Archived' })).status, 200);
  assert.equal(draft.title, 'New title');
  assert.equal(draft.studioProjectId, projectId);
  assert.equal(draft.content, 'Keep this text');
  assert.equal(draft.status, 'Draft');
  assert.equal((await dispatch('PATCH', url, { title: 'Wrong owner', contactId: projectId })).status, 404);
  assert.equal((await dispatch('PATCH', url, { studioProjectId: null, content: '' })).status, 200);
  assert.equal(draft.studioProjectId, null);
  assert.equal(draft.content, '');
  assert.equal(writes, 2);
});

test('contact detail requires explicit links or a unique matching identity for standalone documents', async t => {
  const address = 'sam@example.test';
  t.mock.method(Contact, 'findOne', async () => ({ _id: contactId, firstName: 'Sam', lastName: 'Example', email: address }));
  let addressOwners = 1;
  t.mock.method(Contact, 'countDocuments', async ({ email }) => {
    assert.ok(email.test(address)); return addressOwners;
  });
  const calls = {};
  const allDay = { allDay: true, startDate: '2026-12-03', endDateExclusive: '2026-12-04', dateTimezone: 'Asia/Kolkata' };
  const createdAt = '2026-12-01T12:00:00Z';
  for (const name of ['StudioProject', 'Quotation', 'Invoice', 'Event', 'ContactDocument']) {
    t.mock.method(require('../models/' + name), 'find', filter => {
      calls[name] = filter;
      const fixture = name === 'Event' ? allDay : name === 'Invoice' ? { createdAt } : null;
      let selected;
      return {
        select(fields) { selected = fields.split(' '); return this; },
        sort() { return this; },
        lean: async () => fixture ? [Object.fromEntries(Object.entries(fixture).filter(([key]) => selected.includes(key)))] : [],
      };
    });
  }
  const response = await dispatch('GET', '/contacts/' + contactId);
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.sessions, [allDay]);
  assert.equal(response.body.invoices[0].createdAt, createdAt);
  for (const [model, emailField] of [['Quotation', 'email'], ['Invoice', 'clientEmail']]) {
    const [direct, legacy] = calls[model].$or;
    assert.deepEqual(direct, { contactId });
    assert.ok(legacy[emailField].test(address));
    assert.equal(legacy[emailField].test('sam@another.example'), false);
    assert.ok(legacy.clientName.test('Sam Example'));
    assert.equal(legacy.contactId, null);
    assert.equal(legacy.studioProjectId, null);
  }
  assert.equal(calls.Invoice.$or[1].sourceQuotation, null);
  addressOwners = 2;
  assert.equal((await dispatch('GET', '/contacts/' + contactId)).status, 200);
  assert.deepEqual(calls.Invoice, { contactId });
  assert.deepEqual(calls.Quotation, { contactId });
});

test('contact deletion checks direct and legacy links in recovery and leaves linked contacts intact', async t => {
  const recovery = require('../services/studioRecovery');
  const transaction = { name: 'test transaction' };
  const address = 'sam+test@example.test';
  const contact = { _id: contactId, firstName: 'Sam', lastName: 'Example', email: address };
  let stored = contact, linkedModel, addressOwners = 1, deletes = 0;
  const filters = {};
  t.mock.method(Contact, 'countDocuments', async ({ email }, options) => {
    assert.equal(options.session, transaction);
    assert.ok(email.test(address.toUpperCase()));
    assert.equal(email.test('samtest@example.test'), false);
    return addressOwners;
  });
  const relatedModels = ['StudioProject', 'Lead', 'Quotation', 'Invoice', 'Event', 'ContactDocument', 'WhatsAppConversation'];
  for (const name of relatedModels) {
    t.mock.method(require('../models/' + name), 'exists', filter => ({
      session: async session => {
        assert.equal(session, transaction);
        filters[name] = filter;
        return name === linkedModel ? { _id: projectId } : null;
      },
    }));
  }
  t.mock.method(recovery, 'recoverableDelete', async ({ Model, filter, actorId, beforeDelete }) => {
    assert.equal(Model, Contact);
    assert.equal(String(filter._id), contactId);
    assert.equal(String(actorId), adminUserId);
    if (!stored) return null;
    await beforeDelete({ row: stored, session: transaction });
    deletes++;
    const removed = stored;
    stored = null;
    return removed;
  });

  const path = '/contacts/' + contactId;
  for (const name of relatedModels) {
    linkedModel = name;
    assert.deepEqual(await dispatch('DELETE', path), {
      status: 409,
      body: { error: 'This contact has linked records. Archive the contact to keep its history.' },
    });
    assert.equal(stored, contact);
  }
  assert.equal(deletes, 0);
  assert.deepEqual(filters.StudioProject, { $or: [{ contactId }, { additionalClients: contactId }] });
  for (const name of ['Lead', 'Event', 'ContactDocument', 'WhatsAppConversation']) {
    assert.deepEqual(filters[name], { contactId });
  }
  for (const [name, emailKey, parentKey] of [['Quotation', 'email', 'lead'], ['Invoice', 'clientEmail', 'leadId']]) {
    const [direct, legacy] = filters[name].$or;
    assert.deepEqual(direct, { contactId });
    assert.ok(legacy[emailKey].test(address));
    assert.ok(legacy.clientName.test('Sam Example'));
    assert.equal(legacy.clientName.test('Sam'), false);
    assert.equal(legacy.contactId, null);
    assert.equal(legacy.studioProjectId, null);
    assert.equal(legacy[parentKey], null);
  }
  assert.equal(filters.Invoice.$or[1].sourceQuotation, null);

  linkedModel = undefined;
  addressOwners = 2;
  assert.equal((await dispatch('DELETE', '/contacts/invalid')).status, 400);
  assert.deepEqual(await dispatch('DELETE', path), { status: 200, body: { success: true } });
  assert.deepEqual(filters.Quotation, { contactId });
  assert.deepEqual(filters.Invoice, { contactId });
  assert.equal(deletes, 1);
  assert.equal(stored, null);
  assert.equal((await dispatch('DELETE', path)).status, 404);
  assert.equal(deletes, 1);
});
