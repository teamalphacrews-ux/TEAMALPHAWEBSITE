const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULTS, QUOTE_PRESET_GROUPS, parseAdvancedSettings, clone } = require('../utils/studioSettings');
const StudioConfig = require('../models/StudioConfig');
const { buildTemplateTasks, applyProductionTemplate } = require('../services/productionTemplates');

test('frontend and backend settings defaults stay aligned', () => {
  assert.deepEqual(require('../../frontend/src/admin/studio-settings-defaults.json'), DEFAULTS);
});
test('quote presets validate each supplied group without adding defaults to older settings', () => {
  assert.equal(Object.hasOwn(parseAdvancedSettings({}), 'quotePresets'), false);
  assert.equal(Object.hasOwn(new StudioConfig().toObject(), 'quotePresets'), false);
  assert.deepEqual(parseAdvancedSettings({ quotePresets: {} }).quotePresets, {});
  const input = Object.fromEntries(Object.keys(QUOTE_PRESET_GROUPS).map(key => [key, [' Sample preset ']]));
  input.photos = [];
  input.albumSizes = [' 30 × 12 in (open spread) '];
  const expected = { ...input };
  for (const key of Object.keys(expected)) expected[key] = expected[key].map(item => item.trim());
  const values = parseAdvancedSettings({ quotePresets: input });
  assert.deepEqual(values.quotePresets, expected);
  assert.deepEqual(new StudioConfig(values).toObject().quotePresets, expected);
  for (const invalid of [
    null, [], { unknown: [] }, { 'video.$[]': [] }, { video: 'Highlight film' },
    { video: ['Highlight film', ' highlight film '] }, { photos: [100] },
    { other: [' '] }, { softCopies: ['line one\nline two'] }, { albumBindings: ['x'.repeat(101)] },
    { albumCovers: Array.from({ length: 31 }, (_, index) => 'Cover ' + index) },
  ]) assert.throws(() => parseAdvancedSettings({ quotePresets: invalid }), { status: 400 });
});
test('studio profile validates GSTIN, social domains, WhatsApp and safe image references', () => {
  const values = parseAdvancedSettings({ legalName: 'Team Alpha', gstin: '29abcde1234f1z5', whatsappNumber: '+91 (98765) 43210', instagramUrl: 'https://www.instagram.com/teamalpha', facebookUrl: 'https://facebook.com/teamalpha', profilePhotoUrl: '/api/studio/profile-images/607f1f77bcf86cd799439011' });
  assert.equal(values.gstin, '29ABCDE1234F1Z5'); assert.equal(values.whatsappNumber, '919876543210');
  const scoped = '/api/studio/profile-images/507f1f77bcf86cd799439022.607f1f77bcf86cd799439011';
  assert.equal(parseAdvancedSettings({ profilePhotoUrl: scoped, logoUrl: scoped }).profilePhotoUrl, scoped);
  assert.throws(() => parseAdvancedSettings({ profilePhotoUrl: scoped + '/secret' }), error => error.status === 400);
  for (const body of [{ gstin: '1234' }, { whatsappNumber: '0123' }, { instagramUrl: 'https://instagram.com.attacker.test/x' }, { facebookUrl: 'javascript:alert(1)' }, { logoUrl: 'https://user:secret@example.test/pic.png' }, { profilePhotoUrl: '/api/studio/profile-images/../settings' }]) assert.throws(() => parseAdvancedSettings(body), error => error.status === 400);
});
test('payment defaults reject under-allocation, excessive precision and impossible deadlines', () => {
  const valid = clone(DEFAULTS.billingDefaults); valid.paymentScheduleEnabled = true;
  assert.equal(parseAdvancedSettings({ billingDefaults: valid }).billingDefaults.paymentMilestones.length, 3);
  for (const patch of [{ paymentMilestones: [{ label: 'Booking', percent: 99, offsetDays: 0 }] }, { defaultDiscountType: 'percent', defaultDiscountValue: 101 }, { defaultTaxPercent: 18.001 }, { invoiceDueDays: 7 }, { quotationPrefix: '../TA' }, { paymentMilestones: [{ label: 'Only payment', percent: 100, offsetDays: 0 }] }]) assert.throws(() => parseAdvancedSettings({ billingDefaults: { ...valid, ...patch } }), error => error.status === 400);
});
test('approval cannot be disabled and reminder days and email headers are bounded', () => {
  assert.throws(() => parseAdvancedSettings({ automation: { ...DEFAULTS.automation, invoiceApprovalRequired: false } }));
  assert.deepEqual(parseAdvancedSettings({ automation: { ...DEFAULTS.automation, quoteReminderDays: [14, 3, 3] } }).automation.quoteReminderDays, [3, 14]);
  for (const body of [{ automation: { ...DEFAULTS.automation, invoiceReminderDays: [0, 367] } }, { communication: { ...DEFAULTS.communication, senderName: 'Studio\r\nBCC: victim@example.test' } }, { communication: { ...DEFAULTS.communication, replyTo: 'bad' } }, { security: { ...DEFAULTS.security, idleTimeoutMinutes: 0 } }, { security: { ...DEFAULTS.security, permissions: { discounts: 'anyone' } } }, { backups: { enabled: 'true', frequency: 'daily', retentionDays: 30 } }]) assert.throws(() => parseAdvancedSettings(body), error => error.status === 400);
});
test('production templates reject missing defaults, duplicate identities and unsafe visibility types', () => {
  const template = { id: 'wedding', name: 'Wedding', stages: [{ title: 'Album', category: 'Album', dueDays: 30, clientVisible: false }] };
  const valid = { defaultTemplateId: template.id, templates: [template] };
  assert.equal(parseAdvancedSettings({ productionDefaults: valid }).productionDefaults.templates[0].stages[0].clientVisible, false);
  for (const value of [{ ...valid, defaultTemplateId: 'missing' }, { ...valid, templates: [template, template] }, { ...valid, templates: [{ ...template, stages: [{ ...template.stages[0], clientVisible: 'true' }] }] }]) assert.throws(() => parseAdvancedSettings({ productionDefaults: value }));
});
test('production task target dates use the Indian event date and preserve private checklist stages', () => {
  const tasks = buildTemplateTasks({ id: 'wedding', stages: [{ title: 'Internal backup', category: 'Other', dueDays: 0, clientVisible: false }, { title: 'Edited photos', category: 'Photos', dueDays: 30, clientVisible: true }] }, { _id: 'lead', eventDate: '2026-10-31T20:00:00Z' });
  assert.equal(tasks[0].dueDate.toISOString(), '2026-11-01T18:29:59.999Z');
  assert.equal(tasks[1].dueDate.toISOString(), '2026-12-01T18:29:59.999Z');
  assert.equal(tasks[0].clientTitle, ''); assert.equal(tasks[1].clientTitle, 'Edited photos');
});
test('reapplying a template keeps existing task progress and repairs enquiry references without duplicates', async () => {
  const store = new Map(), ids = new Set(); let serial = 0;
  const lead = { _id: '607f1f77bcf86cd799439011', eventDate: '2026-10-01' };
  const Task = { db: { transaction: work => work({}) }, findOneAndUpdate: async (filter, update) => { if (!store.has(filter.templateKey)) store.set(filter.templateKey, { _id: String(++serial), ...update.$setOnInsert }); return store.get(filter.templateKey); } };
  const Lead = { findOneAndUpdate: async () => lead, updateOne: async (_, update) => update.$addToSet.tasks.$each.forEach(id => ids.add(id)) };
  const Config = { findOne: async () => ({ productionDefaults: { defaultTemplateId: 'wedding', templates: [{ id: 'wedding', name: 'Wedding', stages: [{ title: 'Photos', category: 'Photos', dueDays: 30, clientVisible: true }] }] } }) };
  const Event = { aggregate: () => ({ option: async () => [] }) };
  await applyProductionTemplate(lead._id, '', { Task, Lead, Config, Event });
  store.get('wedding:0').status = 'completed'; ids.clear();
  await applyProductionTemplate(lead._id, 'wedding', { Task, Lead, Config, Event });
  assert.equal(store.size, 1); assert.equal(store.get('wedding:0').status, 'completed'); assert.equal(ids.size, 1);
});
