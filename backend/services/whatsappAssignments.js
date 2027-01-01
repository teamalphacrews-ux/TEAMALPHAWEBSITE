const mongoose = require('mongoose');
const { currentWorkspace } = require('../saas/tenantContext');
const { deliveryCandidates } = require('./deliveryCandidates');
const { hasFeature } = require('../saas/entitlements');
const { accessStatus } = require('../saas/plans');
const { validDay, validTimezone } = require('../utils/calendarDateRange');
const { DEFAULT_STUDIO_TIMEZONE } = require('../utils/studioDay');
const { deliveryTypes } = require('../utils/productionTask');

const DAY = 86400000;
const id = value => String(value?._id || value || '');
const nameKey = value => String(value || '').trim().toLowerCase();
const date = value => value instanceof Date && Number.isFinite(+value);
const editors = ['EDITOR', 'SPOT EDITOR'];
const types = ['Wedding', 'Pre-Wedding', 'Engagement', 'Meeting', 'Birthday', 'Other'];
function phoneDigits(value, explicit = true) {
  try { return require('./whatsappService').normalizePhone(value, explicit); } catch { return ''; }
}

// The marker belongs to one assignment, not the latest update to its task
// or session. Hidden markers are excluded from API responses and backups.
function trackAssignments(schema, hook) {
  const marker = new mongoose.Schema({
    photographerId: { type: mongoose.Schema.Types.ObjectId, required: true },
    at: { type: Date, required: true },
    consentAt: { type: Date, required: true },
  });
  schema.add({ whatsappAssignments: { type: [marker], select: false, default: undefined } });
  schema.index({ 'whatsappAssignments.at': 1, _id: 1 }, {
    partialFilterExpression: { 'whatsappAssignments.at': { $type: 'date' } },
  });
  const hide = { transform: (_doc, row) => { delete row.whatsappAssignments; } };
  schema.set('toJSON', hide);
  schema.set('toObject', hide);
  schema.pre('save', hook);
}

function uniqueIndex(rows, keyOf) {
  const index = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (key) index.set(key, index.has(key) ? null : row);
  }
  return index;
}

function optedIn(person) {
  const consent = person?.whatsappAssignmentPermission;
  const digits = phoneDigits(person?.phone);
  return currentWorkspace() && person?.status === 'Active' && date(consent?.grantedAt) &&
    !consent.revokedAt && digits && consent.phoneKey === require('./clientDispatch').keyFor(digits);
}

// Calendar holds names, Tasks hold IDs. A collision must never re-route an
// existing assignment to another person, even if only one of them opted in.
async function roster(session) {
  const people = await require('../models/Photographer').find()
    .select('name phone specialty status +whatsappAssignmentPermission').session(session || null).lean();
  const names = uniqueIndex(people, p => nameKey(p.name));
  const phones = uniqueIndex(people, p => phoneDigits(p.phone, false));
  const eligible = new Map();
  for (const person of people) {
    if (optedIn(person) && phones.get(phoneDigits(person.phone)) === person) eligible.set(id(person), person);
  }
  return {
    byName: name => eligible.get(id(names.get(nameKey(name)))),
    byId: value => eligible.get(id(value)),
  };
}

function marker(person, at) {
  const consentAt = person.whatsappAssignmentPermission.grantedAt;
  return consentAt <= at ? { photographerId: person._id, consentAt, at } : null;
}

async function eventMarkers(event, previous, session) {
  const at = new Date();
  const members = uniqueIndex(event.teamMembers || [], nameKey);
  if (!currentWorkspace() || !members.size || event.isReadOnly || event.origin === 'google' || !(event.end > at)) return [];
  const before = new Set((previous?.teamMembers || []).map(nameKey));
  const existing = new Map((previous?.whatsappAssignments || []).map(item => [id(item.photographerId), item]));
  const directory = await roster(session);
  const markers = [];
  for (const [key, name] of members) {
    const person = name && directory.byName(name);
    if (!person) continue;
    const item = before.has(key) ? existing.get(id(person)) : marker(person, at);
    if (item) markers.push(item);
  }
  return markers.length && await linkedRecordsActive(event, session) ? markers : [];
}

async function markEvent() {
  if (!currentWorkspace() || (!this.isNew && !this.isModified('teamMembers')) || (this.isNew && !this.teamMembers?.length)) return;
  const session = this.$session();
  const previous = this.isNew ? null : await this.constructor.findById(this._id)
    .select('teamMembers +whatsappAssignments').session(session).lean();
  this.whatsappAssignments = await eventMarkers(this, previous, session);
}

async function markEditor() {
  if (!currentWorkspace() || (this.isNew && !this.assignee)) return;
  if (this.status !== 'pending' || this.chatAssignment || !this.assignee) {
    if (this.isModified(['assignee', 'status'])) this.whatsappAssignments = [];
    return;
  }
  if (!this.isNew && !this.isModified('assignee')) return;
  const at = new Date();
  const person = (await roster(this.$session())).byId(this.assignee);
  const item = editors.includes(person?.specialty) && marker(person, at);
  this.whatsappAssignments = item && await linkedRecordsActive(this, this.$session()) ? [item] : [];
}

// Standalone work is allowed. Every linked record must still be active in
// this studio. No client names, numbers, notes or titles enter the payload.
async function linkedRecordsActive(row, session = null) {
  const lead = row.lead && await require('../models/Lead').findOne({ _id: row.lead, status: { $ne: 'Archived' } })
    .select('contactId studioProjectId').session(session).lean();
  if (row.lead && !lead) return false;
  if (lead && ['contactId', 'studioProjectId'].some(key => row[key] && lead[key] && id(row[key]) !== id(lead[key]))) return false;
  const projectId = row.studioProjectId || lead?.studioProjectId;
  const contactId = row.contactId || lead?.contactId;
  const project = projectId && await require('../models/StudioProject').findOne({
    _id: projectId, status: { $ne: 'Archived' },
  }).select('leadId contactId').session(session).lean();
  if (projectId && (!project || (contactId && id(contactId) !== id(project.contactId)))) return false;
  if (project?.leadId && (lead ? id(lead) !== id(project.leadId)
    : !await require('../models/Lead').exists({ _id: project.leadId, status: { $ne: 'Archived' } }).session(session))) return false;
  const contact = contactId || project?.contactId;
  return !contact || !!await require('../models/StudioContact').exists({ _id: contact, archived: { $ne: true } }).session(session);
}

function parameters(row, crew, now, timeZone) {
  if (!crew) {
    if (!deliveryTypes.includes(row.deliveryType) || row.status !== 'pending' || row.chatAssignment ||
        ['Delivered', 'Uploaded to Drive'].includes(row.productionStage)) return;
    if (!row.dueDate) return [row.deliveryType, 'No due date'];
    if (!date(row.dueDate)) return;
    const due = row.dueDate.toISOString().slice(0, 10);
    if (due < new Intl.DateTimeFormat('sv-SE', { timeZone }).format(now)) return;
    return [row.deliveryType, due];
  }
  if (row.origin !== 'local' || row.isReadOnly || !types.includes(row.type) || !date(row.start) ||
      !date(row.end) || row.end <= row.start || row.end <= now) return;
  if (row.allDay) return validDay(row.startDate) && validTimezone(row.dateTimezone)
    ? [row.type, row.startDate + ' (all day, ' + row.dateTimezone + ')'] : undefined;
  return [row.type, new Intl.DateTimeFormat('en-IN', {
    timeZone, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
  }).format(row.start)];
}

function source(kind, since, now, tenant) {
  const workspace = currentWorkspace();
  if (!tenant || workspace?._id !== tenant || !date(since) || !date(now) ||
      workspace.setupStep != null || !hasFeature(workspace, 'crew') || !['active', 'trialing'].includes(accessStatus(workspace, +now)) ||
      now <= since || !['crewAssignment', 'editorAssignment'].includes(kind)) return;
  const crew = kind === 'crewAssignment';
  const cutoff = new Date(Math.max(+since, now - DAY));
  return {
    kind, crew, cutoff, now, tenant,
    Model: crew ? require('../models/Event') : require('../models/Task'),
    fields: '+whatsappAssignments lead ' + (crew
      ? 'teamMembers type start end allDay startDate dateTimezone isReadOnly origin studioProjectId contactId'
      : 'deliveryType status productionStage assignee chatAssignment dueDate'),
    filter: { 'whatsappAssignments.at': { $type: 'date', $gt: cutoff, $lte: now },
      ...(crew ? { origin: 'local', isReadOnly: { $ne: true }, end: { $gt: now } } : { status: 'pending', chatAssignment: null }) },
  };
}

async function build(row, scope) {
  const { crew, kind, cutoff, now } = scope;
  if (!row || currentWorkspace()?._id !== scope.tenant || !row.whatsappAssignments?.length) return [];
  if (!scope.directory) {
    scope.directory = await roster();
    const config = await require('../models/StudioConfig').findOne({ key: 'studio' }).select('timezone').lean();
    scope.timeZone = validTimezone(config?.timezone) ? config.timezone : DEFAULT_STUDIO_TIMEZONE;
  }
  const values = parameters(row, crew, now, scope.timeZone);
  if (!values || !await linkedRecordsActive(row)) return [];
  const result = [];
  const names = crew && uniqueIndex(row.teamMembers || [], nameKey);
  for (const { _id, photographerId, at, consentAt } of row.whatsappAssignments) {
    if (!_id || !date(at) || at <= cutoff || at > now) continue;
    const person = scope.directory.byId(photographerId);
    if (!person || +consentAt !== +person.whatsappAssignmentPermission.grantedAt || consentAt > at) continue;
    if (crew ? !names.get(nameKey(person.name)) || scope.directory.byName(person.name) !== person
      : id(row.assignee) !== id(person) || !editors.includes(person.specialty)) continue;
    result.push({
      kind, key: [kind, row._id, photographerId, _id].join(':'), at, phone: '+' + phoneDigits(person.phone),
      parameters: values, photographerId: id(person), ...(crew ? { eventId: id(row) } : { taskId: id(row) }),
    });
  }
  return result;
}

async function* assignmentCandidates(kind, since, now, _origin, tenant) {
  const scope = source(kind, since, now, tenant);
  if (!scope) return;
  const projection = { find: filter => scope.Model.find(filter).select(scope.fields).lean() };
  for await (const row of deliveryCandidates(projection, scope.filter)) yield* await build(row, scope);
}

async function recheckAssignment(candidate, since, now, _origin, tenant) {
  const scope = source(candidate?.kind, since, now, tenant);
  if (!scope) return null;
  const _id = scope.crew ? candidate.eventId : candidate.taskId;
  if (!mongoose.isObjectIdOrHexString(_id)) return null;
  const row = await scope.Model.findOne({ _id, ...scope.filter }).select(scope.fields).lean();
  const items = await build(row, scope);
  return items.find(item => item.key === candidate.key && item.phone === candidate.phone &&
    item.photographerId === candidate.photographerId && +item.at === +candidate.at &&
    JSON.stringify(item.parameters) === JSON.stringify(candidate.parameters)) || null;
}

module.exports = { assignmentCandidates, recheckAssignment, trackAssignments, eventMarkers, markEditor, markEvent, phoneDigits, optedIn };
