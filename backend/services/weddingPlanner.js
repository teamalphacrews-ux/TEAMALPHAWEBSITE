const { randomBytes, createHash } = require('node:crypto');
const Project = require('../models/StudioProject');
const Contact = require('../models/StudioContact');
const Quote = require('../models/Quotation');
const Studio = require('../models/StudioConfig');
const { accessStatus } = require('../saas/plans');
const { currentWorkspace } = require('../saas/tenantContext');
const { hasFullAccess } = require('../utils/moduleAccess');
const { linkIsActive, clientLinkOptions } = require('../utils/documentDefaults');
const { validDay, validTimezone } = require('../utils/calendarDateRange');
const { DEFAULT_STUDIO_TIMEZONE } = require('../utils/studioDay');

const fail = (status, msg) => { throw Object.assign(new Error(msg), { status }); };
const missing = () => fail(404, 'The wedding planner is unavailable. Check the Smart Link with your studio.');
const changed = () => fail(409, 'The planner has changed. Refresh and review the latest version before continuing.');
const address = row => String(row?.email || '').trim().toLowerCase();
const active = () => currentWorkspace() && ['active','trialing'].includes(accessStatus(currentWorkspace()));
const canReview = req => active() && ['owner','admin'].includes(req.workspaceRole) && hasFullAccess(req.user);
function authorize(req) {
  if (!canReview(req))
    fail(403, 'The planner requires an active workspace and full administrator access.');
}
const digest = values => createHash('sha256').update(JSON.stringify(values)).digest('hex');
const binding = quote => digest([currentWorkspace()._id, quote._id, quote.revision,
  quote.contactId, quote.studioProjectId, address(quote)]);
const isShared = q => q.plannerSecret?.shareHash === q.shareTokenHash && q.plannerSecret?.binding === binding(q);

async function eligible(q) {
  if (!active() || q?.status !== 'Accepted' || q.archivedAt || q.cancelledAt || !q.shareTokenHash || !linkIsActive(q) ||
      !clientLinkOptions({}, q.clientLinkOptions).allowChat || !q.studioProjectId || !q.contactId || !address(q)) return false;
  const [project, contact] = await Promise.all([
    Project.exists({ _id:q.studioProjectId, contactId:q.contactId, status:'Booked' }),
    Contact.findOne({ _id:q.contactId, archived:{ $ne:true } }).select('email').lean(),
  ]);
  return project && address(contact) === address(q);
}

// Resolve wall time on the server. Reject both missing and ambiguous daylight-
// saving hours rather than exporting a calendar entry with the wrong offset.
function resolveTime(zone) {
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone:zone, year:'numeric', month:'2-digit',
    day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' });
  const wallTime = instant => {
    const p = Object.fromEntries(formatter.formatToParts(instant).map(part => [part.type, part.value]));
    return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute);
  };
  return (date, time, overnight = false) => {
    const target = Date.parse(date + 'T' + time + ':00Z') + (overnight ? 86400000 : 0);
    const matches = new Set();
    for (const hours of [-36,0,36]) {
      const probe = target + hours * 3600000;
      const candidate = target - (wallTime(probe) - probe);
      if (wallTime(candidate) === target) matches.add(candidate);
    }
    if (matches.size !== 1) fail(400, 'Choose an unambiguous time outside the clock change in ' + zone + '.');
    return new Date([...matches][0]);
  };
}
function text(value, limit, label, optional = false) {
  if (typeof value !== 'string' || value.length > limit || (!optional && !value.trim()) ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value) || (!optional && /[\r\n]/.test(value)))
    fail(400, 'Check ' + label + ' (up to ' + limit + ' characters).');
  return value.trim();
}
function schedule(rows, plan) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 20) fail(400, 'Add between 1 and 20 events.');
  const instant = resolveTime(plan.zone);
  const keys = new Set([...plan.proposal, ...plan.confirmed].map(row => row.key));
  const validTime = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  return rows.map((row, index) => {
    const { key, date, start, end, overnight = false } = row || {};
    if (typeof date !== 'string' || !validDay(date) || !/^20\d\d-/.test(date) ||
        !validTime(start) || !validTime(end) || typeof overnight !== 'boolean' ||
        (overnight ? end >= start : end <= start))
      fail(400, 'Check the date and times for event ' + (index + 1) + '. Use “Ends next day” only when crossing midnight.');
    if (key !== undefined && !keys.delete(key)) fail(400, 'Choose a different event for each entry.');
    return {
      key:key || randomBytes(16).toString('hex'),
      title:text(row.title,80,'the event name'), venue:text(row.venue,200,'the venue'),
      shots:text(row.shots ?? '',600,'the photo priorities',true),
      date, start, end, overnight, startAt:instant(date,start), endAt:instant(date,end,overnight),
    };
  }).sort((a,b) => a.startAt - b.startAt);
}

// Response allowlist shared only by the client and the reviewer. No contact,
// staff, payment, quota, private calendar or booking fields travel with it.
function eventView({ key, title, venue, shots, date, start, end, overnight, startAt, endAt }) {
  return { key, title, venue, shots, date, start, end, overnight, startAt, endAt };
}
function view(plan) {
  const { revision, state, note, zone, submittedAt, approvedAt, approvedRevision } = plan;
  return { revision, state, note, zone, submittedAt, approvedAt, approvedRevision,
    proposal:plan.proposal.map(eventView), confirmed:plan.confirmed.map(eventView) };
}
async function clientView(q) {
  if (!q.plannerSecret || !active() || !isShared(q) || !await eligible(q)) return null;
  return view(q.plannerSecret);
}

// Compare-and-swap on the same record that controls link access. No timer,
// provider sync, contract mutation, payment or session write is triggered.
async function save(q, body, plan) {
  const revision = q.plannerSecret?.revision || 0;
  if (revision !== body?.revision) changed();
  const next = { ...plan, revision:revision + 1 };
  const result = await Quote.updateOne({
    _id:q._id, contactId:q.contactId, studioProjectId:q.studioProjectId, email:q.email,
    revision:q.revision, status:'Accepted', archivedAt:null, cancelledAt:null, shareTokenHash:q.shareTokenHash, linkRevokedAt:null,
    $or:[{ linkExpiresAt:null }, { linkExpiresAt:{ $gt:new Date() } }],
    'clientLinkOptions.allowChat':{ $ne:false },
    ...(revision ? { 'plannerSecret.revision':revision } : { plannerSecret:null }),
  }, { $set:{ plannerSecret:next } }, { runValidators:true, timestamps:false });
  if (!result.matchedCount) changed();
  return next;
}
async function submit(q, body) {
  if (!await clientView(q)) missing();
  const plan = q.plannerSecret.toObject();
  if (body?.revision !== plan.revision) changed();
  if (body.confirm !== true) fail(400, 'Review and confirm your proposal before sharing.');
  return view(await save(q, body, { ...plan, state:'Pending', submittedAt:new Date(),
    note:'', proposal:schedule(body.events,plan) }));
}

async function forReview(projectId, quoteId) {
  const q = await Quote.findOne({ _id:quoteId, studioProjectId:projectId, status:'Accepted' })
    .select('+plannerSecret +shareTokenHash').lean();
  if (!await eligible(q)) missing();
  // A changed recipient or project must never inherit an earlier client's plan.
  if (q.plannerSecret && q.plannerSecret.binding !== binding(q))
    fail(409, 'This planner belongs to an earlier quotation or client. Choose a new accepted quotation.');
  return q;
}
function reviewView(q) {
  return { target:digest([binding(q),q.shareTokenHash]), shared:!!isShared(q),
    plan:q.plannerSecret ? view(q.plannerSecret) : null };
}
async function review(projectId, quoteId) {
  return reviewView(await forReview(projectId, quoteId));
}
async function decide(projectId, quoteId, body) {
  const q = await forReview(projectId, quoteId);
  if (body?.target !== reviewView(q).target || body.revision !== (q.plannerSecret?.revision || 0)) changed();
  let plan = q.plannerSecret;
  if (body.action === 'enable' && !isShared(q)) {
    if (body.confirm !== true) fail(400, 'Confirm sharing this planner on the selected Smart Link.');
    if (!plan) {
      const studio = await Studio.findOne({ key:'studio' }).select('timezone').lean();
      plan = { state:'Planning', zone:validTimezone(studio?.timezone) ? studio.timezone : DEFAULT_STUDIO_TIMEZONE,
        binding:binding(q), proposal:[], confirmed:[] };
    }
    plan.shareHash = q.shareTokenHash;
  } else if (body.action === 'pause' && isShared(q)) {
    plan.shareHash = '';
  } else if (plan?.state === 'Pending' && isShared(q)) {
    if (body.action === 'approve' && body.confirm === true) {
      plan = { ...plan, state:'Approved', confirmed:plan.proposal, proposal:[], approvedAt:new Date(),
        approvedRevision:plan.revision + 1, note:'' };
    } else if (body.action === 'return' && typeof body.note === 'string' && body.note.trim()) {
      plan = { ...plan, state:'Changes requested', note:text(body.note,500,'the revision note',true) };
    } else fail(400, 'Confirm approval or describe the changes you need.');
  } else changed();
  q.plannerSecret = await save(q,body,plan);
  return reviewView(q);
}
// Signal pending reviews inside this project only. No push notifications or
// private event details go to the team directory or a third-party service.
async function reviewAlerts(req, project) {
  const contact = project.contactId;
  if (!canReview(req) || project.status !== 'Booked' || contact?.archived || !address(contact)) return {};
  const quotes = await Quote.find({ studioProjectId:project._id, contactId:contact._id, status:'Accepted',
    archivedAt:null, cancelledAt:null, linkRevokedAt:null, 'clientLinkOptions.allowChat':{ $ne:false },
    'plannerSecret.state':'Pending' })
    .select('contactId studioProjectId email revision linkExpiresAt plannerSecret.binding plannerSecret.shareHash +shareTokenHash').lean();
  const ids = quotes.filter(row => row.shareTokenHash && isShared(row) && linkIsActive(row) &&
    address(row) === address(contact)).map(row => row._id);
  return ids.length ? { plannerReviewIds:ids } : {};
}
module.exports = { authorize, review, decide, clientView, submit, reviewAlerts };
