const Quote = require('../models/Quotation');
const Lead = require('../models/Lead');
const Project = require('../models/StudioProject');
const Task = require('../models/Task');
const { identifier, projectLead } = require('../utils/projectWorkspace');
const { currentWorkspace } = require('../saas/tenantContext');
const { finishAcceptedProduction } = require('./productionTemplates');
const { accessStatus } = require('../saas/plans');

const deliveryTaskKey = /^quote-delivery:[a-f\d]{24}:\d+$/;
const eligible = {
  status: 'Accepted',
  acceptedAt: { $type: 'date' },
  sharedAt: { $type: 'date' },
  autoCreateDeliveryTasks: true,
  'softCopyDeliverables.0': { $exists: true },
  pendingProductionTemplate: { $exists: false },
  deliveryTasksCreatedAt: { $exists: false },
};

async function linkedProjectIds(lead, session) {
  const projects = await Project.find({ leadId: lead._id }, '_id', { session }).limit(2).lean();
  return projects.map(project => project._id);
}

async function resolveLink(quote, session) {
  const directLead = quote.lead && await Lead.findById(quote.lead, null, { session }).lean();
  if (quote.lead && !directLead) return null;

  // Older quotes may carry only an enquiry link or only a project link.
  let projectId = quote.studioProjectId || directLead?.studioProjectId;
  if (!projectId && directLead) {
    const projects = await linkedProjectIds(directLead, session);
    if (projects.length > 1) return null;
    projectId = projects[0];
  }
  if (!projectId) {
    const sameContact = !quote.contactId || !directLead?.contactId ||
      identifier(quote.contactId) === identifier(directLead.contactId);
    return directLead && directLead.status !== 'Archived' && sameContact ? { lead: directLead, project: null } : null;
  }

  const project = await Project.findById(projectId, null, { session }).lean();
  if (!project || project.status === 'Archived') return null;
  const clientIds = [project.contactId, ...(project.additionalClients || [])].map(identifier);
  if (quote.contactId && !clientIds.includes(identifier(quote.contactId))) return null;
  const clauses = [{ studioProjectId: project._id }];
  if (project.leadId) clauses.push({ _id: project.leadId });
  const candidates = await Lead.find({ $or: clauses }, null, { session }).lean();
  const lead = projectLead(project, candidates);
  if (!lead || lead.status === 'Archived' || (quote.lead && identifier(lead._id) !== identifier(quote.lead)))
    return null;
  return { lead, project };
}

function softCopyLabels(quote) {
  const labels = new Map();
  for (const entry of quote.softCopyDeliverables) {
    const label = typeof entry === 'string' ? entry.trim() : '';
    if (label && !labels.has(label.toLowerCase())) labels.set(label.toLowerCase(), label);
  }
  return [...labels.values()];
}

async function generateTasks(quoteId, leadOnly, includeTasks) {
  return Quote.db.transaction(async session => {
    const guard = { ...eligible, _id: quoteId };
    const quote = await Quote.findOne(guard, null, { session }).lean();
    if (!quote) return null;
    const labels = softCopyLabels(quote);
    if (!labels.length) return null;
    const link = await resolveLink(quote, session);
    if (!link || (leadOnly && identifier(leadOnly) !== identifier(link.lead._id))) return null;
    const { lead, project } = link;
    const production = { lead: lead._id, templateKey: { $not: deliveryTaskKey } };
    if (await Task.exists({ ...production, status: { $ne: 'completed' } }).session(session)) return null;
    if (!await Task.exists(production).session(session) && project?.status !== 'Completed') return null;

    // Take the same enquiry write lock as production task writers. Touch the
    // linked project as well so its status cannot change under this snapshot.
    const lock = { $currentDate: { updatedAt: true } };
    const lockOptions = { session, timestamps: false };
    if (project && !(await Project.updateOne({ _id: project._id, status: project.status }, lock, lockOptions)).matchedCount)
      return null;
    if (!(await Lead.updateOne({ _id: lead._id, status: { $ne: 'Archived' } }, lock, lockOptions)).matchedCount)
      return null;
    const stamp = new Date();
    if (!(await Quote.updateOne(guard, { $set: { deliveryTasksCreatedAt: stamp } }, { session })).modifiedCount)
      return null;

    const ids = [], tasks = [];
    for (const [index, label] of labels.entries()) {
      const key = `quote-delivery:${quote._id}:${index}`;
      const values = {
        lead: lead._id, templateKey: key, title: 'Deliver ' + label,
        status: 'pending', productionStage: 'Ready', clientVisible: false, deliveryType: 'Other',
        createdAt: stamp, updatedAt: stamp,
      };
      const task = await Task.findOneAndUpdate(
        { lead: lead._id, templateKey: key }, { $setOnInsert: values },
        { session, new: true, upsert: true, runValidators: true, timestamps: false },
      );
      ids.push(task._id);
      if (includeTasks) tasks.push(task.toObject());
    }
    await Lead.updateOne({ _id: lead._id }, { $addToSet: { tasks: { $each: ids } } }, { session });
    return { count: ids.length, tasks };
  });
}

// The client acceptance may have committed before its production transaction
// finished. Only a saved snapshot is a request for setup. Never infer one from
// today's default template or from the independent soft-copy delivery switch.
const pendingSetup = {
  status: 'Accepted', acceptedAt: { $type: 'date' }, archivedAt: null, cancelledAt: null,
  'pendingProductionTemplate.id': { $type: 'string', $ne: '' },
  'pendingProductionTemplate.stages.0': { $exists: true },
  $or: [{ lead: { $type: 'objectId' } }, { studioProjectId: { $type: 'objectId' } }],
};

async function resumeSetup(quoteId) {
  await Quote.db.transaction(async session => {
    const quote = await Quote.findOne({ ...pendingSetup, _id: quoteId }, null, { session }).lean();
    if (!quote) return;
    const link = await resolveLink(quote, session);
    // Never create or convert an enquiry as a side effect of this retry.
    if (!link || link.lead.status !== 'Converted') return;
    const { lead, project } = link;
    if (lead.quotationId && identifier(lead.quotationId) !== identifier(quoteId)) return;
    if (project) {
      // A simultaneous archive or relink must invalidate this snapshot. The
      // shared template writer already acquires the enquiry and quote locks.
      const locked = await Project.updateOne({ _id: project._id, status: project.status },
        { $currentDate: { updatedAt: true } }, { session, timestamps: false });
      if (!locked.matchedCount) return;
    }
    await finishAcceptedProduction(quoteId, lead._id, session);
  });
}

async function reconcileQuoteDeliveryTasks({ leadId, includeTasks = false } = {}) {
  const summary = { quotesCreated: 0, tasksCreated: 0 };
  if (includeTasks) summary.deliveryTasks = [];
  const workspace = currentWorkspace();
  if (workspace && !['active', 'trialing'].includes(accessStatus(workspace))) return summary;
  const filter = { ...eligible };
  if (leadId) {
    const lead = await Lead.findById(leadId, 'studioProjectId').lean();
    if (!lead) return summary;
    const projects = lead.studioProjectId ? [lead.studioProjectId] : await linkedProjectIds(lead);
    filter.$or = [{ lead: lead._id }];
    if (projects.length === 1) filter.$or.push({ lead: null, studioProjectId: projects[0] });
  } else {
    filter.$or = [{ lead: { $type: 'objectId' } }, { studioProjectId: { $type: 'objectId' } }];
  }
  let firstError;
  // Scoped project and task requests must not start unrelated background work.
  if (!leadId) {
    const interrupted = Quote.find(pendingSetup).select('_id').lean().cursor({ batchSize: 100 });
    for await (const candidate of interrupted) {
      try { await resumeSetup(candidate._id); }
      catch (error) { firstError ||= error; }
    }
  }
  const candidates = Quote.find(filter).select('_id').lean().cursor({ batchSize: 100 });
  for await (const candidate of candidates) {
    try {
      const result = await generateTasks(candidate._id, leadId, includeTasks);
      if (!result) continue;
      summary.quotesCreated++;
      summary.tasksCreated += result.count;
      if (includeTasks) summary.deliveryTasks.push(...result.tasks);
    } catch (error) {
      // Leave a failed quote pending so the next run can retry it.
      firstError ||= error;
    }
  }
  if (firstError) throw firstError;
  return summary;
}

module.exports = { reconcileQuoteDeliveryTasks };
