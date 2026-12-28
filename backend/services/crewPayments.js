// An agreement starts as one pending expense. A partial payout splits off
// a paid ledger row. The final payout settles the remaining row in place.
const Finance = require('../models/Finance');
const Event = require('../models/Event');
const Project = require('../models/StudioProject');
const Photographer = require('../models/Photographer');
const { hasModule } = require('../utils/moduleAccess');
const { date } = require('../utils/studioRecords');
const { currentWorkspace } = require('../saas/tenantContext');
const { hasFeature } = require('../saas/entitlements');
const { assertPaymentDate } = require('./paymentReconciliation');

const validId = value => typeof value === 'string' && /^[a-f\d]{24}$/.test(value);
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const stale = () => fail('This fee changed. Review the current balance before recording another payment.', 409);
const canView = user => hasFeature(currentWorkspace(), 'crew') &&
  ['finance', 'projects', 'calendar', 'crew'].every(module => hasModule(user, module));
function authorize(req, write = true) {
  if (!canView(req.user) || (write && req.saas && !['owner', 'admin'].includes(req.workspaceRole)))
    fail('Finance, Projects, Calendar and Crew access are required to manage crew fees.', 403);
}
async function choices(req) {
  authorize(req, false);
  const [members, events] = await Promise.all([
    Photographer.find({ status: 'Active' }).select('name specialty').sort({ name: 1 }).lean(),
    Event.find({ studioProjectId: { $ne: null } }).select('title start startDate studioProjectId teamMembers')
      .sort({ start: -1 }).lean(),
  ]);
  return { members, events };
}
function feeTerms(input) {
  const { ratePaise, unit, units } = input || {};
  if (!Number.isSafeInteger(ratePaise) || ratePaise < 1 || !['flat', 'day', 'hour'].includes(unit) ||
      !Number.isSafeInteger(units) || units < 1 || units > 10000 ||
      (unit === 'flat' && units !== 1) || ratePaise * units > 1e11 || !date(input.dueDate))
    fail('Choose a due date, positive rate and whole units. The total must be at most ₹1,00,00,00,000.');
  return { ratePaise, unit, units, dueDate: input.dueDate };
}
async function addFee(req) {
  authorize(req);
  const terms = feeTerms(req.body);
  const { projectId, memberId, eventId } = req.body;
  if (!validId(projectId) || !validId(memberId) || (eventId != null && !validId(eventId)) || req.body.verified !== true)
    fail('Select a project and crew member and confirm the fee.');
  const [project, member, event] = await Promise.all([
    Project.findOne({ _id: projectId, status: { $ne: 'Archived' } }).select('name').lean(),
    Photographer.findOne({ _id: memberId, status: 'Active' }).select('name').lean(),
    eventId && Event.findOne({ _id: eventId, studioProjectId: projectId }).select('title teamMembers').lean(),
  ]);
  if (!project || !member || (eventId && !event)) fail('Choose an active project, linked event and crew member.');
  if (event && !event.teamMembers?.includes(member.name)) fail('Choose a crew member assigned to this event.');
  const row = new Finance({
    type: 'expense', category: 'Crew', managedExpense: true, status: 'Pending', studioProjectId: projectId,
    description: 'Crew fee', amount: terms.ratePaise * terms.units / 100, date: terms.dueDate,
    // Index the assignment, not a client-generated key, so two tabs cannot
    // accidentally create the same agreement for the same person and scope.
    crewAssignment: [projectId, memberId, eventId || 'project'].join('/'),
    crewFee: { ...terms, memberId, name: member.name, project: project.name, eventId: eventId || null,
      event: event?.title || '', paidPaise: 0, revision: 0 },
    crewActor: req.user.id,
  });
  row.crewFeeId = row._id;
  try { await row.save(); }
  catch (err) {
    if (err.code === 11000) fail('A fee already exists here. Check Crew payments before adding another.', 409);
    throw err;
  }
  return { id: row.id, balancePaise: terms.ratePaise * terms.units };
}

const pending = (id, revision) => {
  if (!validId(id) || !Number.isSafeInteger(revision) || revision < 0) fail('Choose a current crew fee.');
  return { _id: id, crewFeeId: id, 'crewFee.revision': revision, type: 'expense', status: 'Pending' };
};
async function reviseFee(req) {
  authorize(req);
  const terms = feeTerms(req.body);
  const query = pending(req.params.id, req.body.revision);
  if (req.body.verified !== true) fail('Confirm the revised fee.');
  // A posted payment locks the terms, preserving the history of the agreement.
  const result = await Finance.updateOne({ ...query, 'crewFee.paidPaise': 0 }, {
    $set: { 'crewFee.unit': terms.unit, 'crewFee.ratePaise': terms.ratePaise, 'crewFee.units': terms.units,
      'crewFee.dueDate': terms.dueDate, date: terms.dueDate, amount: terms.units * terms.ratePaise / 100, crewActor: req.user.id },
    $inc: { 'crewFee.revision': 1 },
  }, { runValidators: true });
  if (!result.matchedCount) stale();
  return { id: req.params.id, balancePaise: terms.units * terms.ratePaise };
}
async function recordPayout(req) {
  authorize(req);
  const { amountPaise, revision, verified } = req.body || {};
  const filter = pending(req.params.id, revision);
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0 || verified !== true) fail('Confirm the amount already paid.');
  const paidDate = date(req.body.date);
  await assertPaymentDate(paidDate);
  try {
    return await Finance.db.transaction(async session => {
      const row = await Finance.findOne(filter).select('+crewFee').session(session).lean();
      if (!row) stale();
      const fee = row.crewFee;
      const due = fee.units * fee.ratePaise - fee.paidPaise;
      if (!Number.isSafeInteger(due) || due / 100 !== row.amount) stale();
      if (amountPaise > due) fail('The payment exceeds the remaining crew fee.');
      const balancePaise = due - amountPaise;
      const update = balancePaise ? { amount: balancePaise / 100 } : { status: 'Paid', date: paidDate, crewActor: req.user.id };
      const result = await Finance.updateOne(filter, {
        $set: update, $inc: { 'crewFee.revision': 1, 'crewFee.paidPaise': amountPaise },
      }, { session, runValidators: true });
      if (!result.matchedCount) stale();
      if (balancePaise) {
        await new Finance({ type: 'expense', category: 'Crew', managedExpense: true, status: 'Paid', studioProjectId: row.studioProjectId,
          crewFeeId: row._id, description: 'Crew payment', amount: amountPaise / 100, date: paidDate,
          crewActor: req.user.id }).save({ session });
      }
      return { id: req.params.id, balancePaise };
    });
  } catch (err) {
    if (err.code === 20) fail('Crew payments require a transactional database. No payment was recorded.', 503);
    throw err;
  }
}
module.exports = { choices, addFee, reviseFee, recordPayout, canView, feeTerms };
