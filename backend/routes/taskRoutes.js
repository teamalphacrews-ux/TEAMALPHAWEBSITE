const router = require("express").Router();
const { manualCreation } = require('../utils/manualCreation');
const { hasModule } = require('../utils/moduleAccess');
const Task = require("../models/Task");
const Lead = require("../models/Lead");
const { taskValues, validateTaskLinks, createProductionTask } = require("../utils/productionTask");
router.use(
  require("../middleware/auth"),
  require("../middleware/requireAdmin"),
);
const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    res
      .status(error.status || (error.name === "CastError" ? 404 : 503))
      .json({
        error: error.status
          ? error.message
          : "Production tasks are unavailable. Please retry.",
      });
  }
};
async function saveTaskEdit(task, patch, session) {
  const body = patch || { status: task.status === "completed" ? "pending" : "completed" };
  const values = taskValues({ ...body, lead: task.lead }, task.toObject());
  if (task.chatAssignment && values.assignee)
    throw Object.assign(new Error("This task is assigned to a workspace teammate."), { status: 400 });
  await validateTaskLinks(values, session);
  const completedNow = task.status !== "completed" && values.status === "completed";
  if (session) {
    // Serialize completion and reopening with delivery task generation.
    const lead = await Lead.updateOne({ _id: task.lead }, { $currentDate: { updatedAt: true } }, { session, timestamps: false });
    if (!lead.matchedCount) throw Object.assign(new Error("The selected project no longer exists."), { status: 400 });
  }
  Object.assign(task, values);
  const saved = await task.save(session ? { session } : undefined);
  return { saved, completedNow };
}
router.get(
  "/",
  wrap(async (req, res) => {
    // The overview computes workload and statuses without the linked client records.
    if (req.query.view === 'overview') {
      return res.json(await Task.find().select('status productionStage dueDate -_id').lean());
    }
    const lead = req.query?.clientNames === '1' && hasModule(req.user, 'contacts')
      ? {
          path: 'lead',
          populate: {
            path: 'contactId',
            select: 'firstName lastName',
            match: { archived: { $ne: true } },
            // Keep tasks grouped when a previously linked contact is unavailable.
            transform: (contact, id) => contact ?? id,
          },
        }
      : 'lead';
    res.json(await Task.find().populate(lead).populate('assignee', 'name specialty').sort({ createdAt: -1 }));
  }),
);
function templateSelection(input) {
  if (typeof input?.leadId !== 'string' || !/^[a-f\d]{24}$/i.test(input.leadId) ||
      typeof input.templateId !== 'string' || input.templateId.length > 200)
    throw Object.assign(new Error('Choose a project and a production template.'), { status: 400 });
  return input;
}
router.get(
  '/template-preview',
  wrap(async (req, res) => {
    if (!hasModule(req.user, 'enquiries')) return res.status(403).json({ error: 'Enquiries access required.' });
    const { leadId, templateId } = templateSelection(req.query);
    const plan = await require('../services/productionTemplates').previewProductionTemplate(leadId, templateId);
    if (!hasModule(req.user, 'calendar') || !hasModule(req.user, 'projects')) {
      delete plan.day;
      delete plan.source;
    }
    res.set('Cache-Control', 'no-store').json(plan);
  }),
);
router.post(
  '/apply-template',
  wrap(async (req, res) => {
    const { leadId, templateId, previewKey } = templateSelection(req.body);
    if (previewKey !== undefined && (typeof previewKey !== 'string' || !/^[0-9a-f]{64}$/.test(previewKey)))
      return res.status(400).json({ error: 'Review the production template again.' });
    res.json(await require('../services/productionTemplates').applyProductionTemplate(leadId, templateId, { previewKey }));
  }),
);
router.post(
  "/",
  wrap(async (req, res) => {
    const { record, replayed } = await manualCreation(req, Task, session => createProductionTask(req.body, session));
    res.status(replayed ? 200 : 201).json(record);
  }),
);
router.patch(
  "/:id",
  wrap(async (req, res) => {
    const task = await Task.findById(req.params.id);
    if (!task) return res.status(404).json({ error: "Task not found." });
    const patch = req.body && Object.keys(req.body).length ? req.body : null;
    if (patch && Object.keys(patch).some(key => key === 'chatAssignment' || key.startsWith('chatAssignment.')))
      return res.status(400).json({ error: "Workspace assignments are set in Team chat." });
    const updatesStatus = !patch || Object.hasOwn(patch, "status") || Object.hasOwn(patch, "productionStage");
    const result = task.lead && updatesStatus
      ? await Task.db.transaction(async session => {
          const current = await Task.findById(task._id, null, { session });
          return current ? saveTaskEdit(current, patch, session) : null;
        })
      : await saveTaskEdit(task, patch);
    if (!result) return res.status(404).json({ error: "Task not found." });
    const { saved, completedNow } = result;
    let deliveryTasks;
    if (completedNow && saved.lead) {
      const followUp = await require("../services/quoteDeliveryTasks").reconcileQuoteDeliveryTasks({ leadId: saved.lead, includeTasks: true })
        .catch(() => console.error("Quote delivery task sync will retry."));
      deliveryTasks = followUp?.deliveryTasks;
    }
    res.json(deliveryTasks?.length ? { ...saved.toObject(), deliveryTasks } : saved);
  }),
);
router.delete(
  "/:id",
  wrap(async (req, res) => {
    await require('../services/studioRecovery').recoverableDelete({ Model: Task, filter: { _id: req.params.id }, actorId: req.user.id });
    res.json({ message: "Task deleted." });
  }),
);
module.exports = router;
