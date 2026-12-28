const { createHash } = require('node:crypto');
const { resolveDeadlineBase, dueAtEndOfDay, localDay } = require('../utils/productionDeadlines');
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

function buildTemplateTasks(template, lead, now = new Date(), base = resolveDeadlineBase({ lead, now })) {
  if (!template?.id || !Array.isArray(template.stages) || !template.stages.length) throw fail('Choose a saved production template.');
  if (!base.day) throw fail('The project event date is invalid.');
  const deadlines = new Map();
  return template.stages.map((stage, index) => {
    if (!deadlines.has(stage.dueDays)) deadlines.set(stage.dueDays, dueAtEndOfDay(base, stage.dueDays));
    return {
      title: stage.title, status: 'pending', lead: lead._id,
      dueDate: deadlines.get(stage.dueDays),
      clientVisible: stage.clientVisible === true, clientTitle: stage.clientVisible ? stage.title : '',
      deliveryType: stage.category, productionStage: 'Not started',
      templateKey: template.id + ':' + index,
    };
  });
}

function savedTemplate(config, templateId) {
  const id = templateId || config?.productionDefaults?.defaultTemplateId;
  if (!id) return undefined;
  const template = config?.productionDefaults?.templates?.find(item => item.id === id);
  if (!template) throw fail('Production template not found.', 404);
  return template;
}

async function schedule(lead, template, session, options) {
  const Event = options.Event || require('../models/Event');
  const Project = options.Project || require('../models/StudioProject');
  const project = lead.studioProjectId && await Project.findOne({
    _id: lead.studioProjectId, leadId: { $in: [lead._id, null] }, status: { $ne: 'Archived' },
  }, 'startDate endDate', { session }).lean();
  // Only linked calendar records count. A shared contact, a proposed shoot
  // brief or the date of a follow-up meeting must not shift a deadline.
  const links = [{ lead: lead._id, studioProjectId: null }];
  if (project) links.push({ studioProjectId: project._id, lead: { $in: [lead._id, null] } });
  const range = await Event.aggregate([
    { $match: { $or: links, type: { $ne: 'Meeting' }, start: { $type: 'date' }, end: { $type: 'date' },
      $expr: { $gt: ['$end', '$start'] } } },
    { $group: { _id: null,
      timedEnd: { $max: { $cond: ['$allDay', null, '$end'] } },
      allDayEnd: { $max: { $cond: ['$allDay', '$endDateExclusive', null] } },
    } },
  ]).option({ session, maxTimeMS: 3000 });
  const base = resolveDeadlineBase({ ...range[0], lead, project, timezone: options.timezone, now: options.now });
  const tasks = buildTemplateTasks(template, lead, options.now, base);
  return { base, tasks };
}

// Preview and apply use the same schedule. Never promise new dates for
// existing stages, which may have been moved or completed by the studio.
async function previewOf({ base, tasks }, session, Task) {
  const existing = await Task.find({ lead: tasks[0].lead, templateKey: { $in: tasks.map(task => task.templateKey) } },
    'templateKey', { session }).lean();
  const keys = new Set(existing.map(task => task.templateKey));
  const additions = tasks.filter(task => !keys.has(task.templateKey));
  const previewKey = createHash('sha256').update(JSON.stringify([base, additions])).digest('hex');
  return { ...base, previewKey, existing: existing.length, additions: additions.map(task => ({
    title: task.title, day: localDay(task.dueDate, base.timezone), clientVisible: task.clientVisible,
  })) };
}

async function previewProductionTemplate(leadId, templateId) {
  const config = await require('../models/StudioConfig').findOne({ key: 'studio' }, 'productionDefaults timezone').lean();
  const template = savedTemplate(config, templateId);
  if (!template) throw fail('Choose a saved production template.');
  const lead = await require('../models/Lead').findById(leadId, 'studioProjectId eventDate').lean();
  if (!lead) throw fail('Project enquiry not found.', 404);
  const plan = await schedule(lead, template, undefined, { timezone: config.timezone });
  return previewOf(plan, undefined, require('../models/Task'));
}

async function writeTemplateTasks(leadId, template, session, options = {}) {
  const Task = options.Task || require('../models/Task'), Lead = options.Lead || require('../models/Lead');
  // Serialize template writers on their shared enquiry before upserting stages.
  const lead = await Lead.findOneAndUpdate({ _id: leadId }, { $currentDate: { updatedAt: true } }, { returnDocument: 'after', session, timestamps: false });
  if (!lead) throw fail('Project enquiry not found.', 404);
  const plan = await schedule(lead, template, session, options);
  if (options.previewKey && (await previewOf(plan, session, Task)).previewKey !== options.previewKey)
    throw fail('The schedule or template changed. Review the updated dates and apply again.', 409);
  const ids = [], createdAt = new Date();
  for (const values of plan.tasks) {
    const task = await Task.findOneAndUpdate(
      { lead: lead._id, templateKey: values.templateKey },
      { $setOnInsert: { ...values, createdAt, updatedAt: createdAt } },
      { returnDocument: 'after', upsert: true, runValidators: true, timestamps: false, session },
    );
    ids.push(task._id);
  }
  await Lead.updateOne({ _id: lead._id }, { $addToSet: { tasks: { $each: ids } } }, { session });
  return { applied: true, count: ids.length, template: template.name };
}

async function applyProductionTemplate(leadId, templateId, options = {}) {
  const Task = options.Task || require('../models/Task'), Lead = options.Lead || require('../models/Lead'), Config = options.Config || require('../models/StudioConfig');
  const apply = async session => {
    const config = await Config.findOne({ key: 'studio' }, 'productionDefaults timezone', { session });
    const template = savedTemplate(config, templateId);
    if (!template) {
      if (!await Lead.exists({ _id: leadId }).session(session || null)) throw fail('Project enquiry not found.', 404);
      return { applied: false, count: 0 };
    }
    return writeTemplateTasks(leadId, template, session, { ...options, timezone: config.timezone });
  };
  return options.session ? apply(options.session) : Task.db.transaction(apply);
}

async function finishAcceptedProduction(quoteId, leadId, existingSession) {
  const Quote = require('../models/Quotation');
  const finish = async session => {
    const quote = await Quote.findOneAndUpdate(
      { _id: quoteId, status: 'Accepted', cancelledAt: null, archivedAt: null, pendingProductionTemplate: { $exists: true } },
      { $unset: { pendingProductionTemplate: 1 } }, { returnDocument: 'before', session },
    );
    // The snapshot is consumed in the same commit as the production tasks.
    if (quote) {
      const config = await require('../models/StudioConfig').findOne({ key: 'studio' }, 'timezone', { session }).lean();
      await writeTemplateTasks(leadId, quote.pendingProductionTemplate, session, { now: quote.acceptedAt, timezone: config?.timezone });
    }
  };
  return existingSession ? finish(existingSession) : Quote.db.transaction(finish);
}

const applyDefaultProduction = (leadId, session) => applyProductionTemplate(leadId, undefined, { session });
module.exports = { buildTemplateTasks, savedTemplate, applyProductionTemplate, applyDefaultProduction, finishAcceptedProduction, previewProductionTemplate };
