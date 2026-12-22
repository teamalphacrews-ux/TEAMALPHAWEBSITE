const { Types } = require('mongoose');
const Task = require('../models/Task');
const { validId, failure } = require('../saas/access');
const { taskValues } = require('../utils/productionTask');
const channels = require('./teamChatChannels');

// Validate the peer-facing room, not the stored two-party DM key.
function prepare(ctx, key, input) {
  if (!ctx.canAssignTask) throw failure(403, 'Only owners and admins with Tasks access can assign tasks.');
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(field => !['assigneeId', 'dueDate'].includes(field))) {
    throw failure(400, 'Check the task details.');
  }
  const { assigneeId, dueDate } = input;
  const member = ctx.members.get(assigneeId);
  if (!validId(assigneeId) || !member || assigneeId === ctx.me || ctx.frozenMembers.has(assigneeId) ||
      (key.startsWith('dm_') && key !== 'dm_' + assigneeId) ||
      (key.startsWith('project_') && !member.canProject)) {
    throw failure(400, 'Choose an available teammate in this chat.');
  }
  if (dueDate !== undefined && (typeof dueDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate) ||
      !Number.isFinite(Date.parse(dueDate)) || new Date(dueDate).toISOString().slice(0, 10) !== dueDate)) {
    throw failure(400, 'Choose a valid due date.');
  }
  return { taskId: new Types.ObjectId(), assigneeId, dueDate };
}

async function create(ctx, { room, text, task }, session) {
  const { taskId, assigneeId, dueDate } = task;
  // Recheck the recipient inside the same transaction that writes the channel.
  if (channels.isChannel(room)) await channels.checkAccess({ me: assigneeId }, room, session);
  const values = taskValues({ title: text, dueDate });
  await Task.create([{
    ...values, _id: taskId,
    chatAssignment: { assigneeId, name: ctx.members.get(assigneeId).name, assignedBy: ctx.me },
  }], { session });
}

// The post preserves the title and date shared in chat. Don't leak later
// edits, client details or production notes to users without Tasks access.
async function summaries(ctx, posts) {
  const cards = posts.filter(post => post.kind === 'task' && post.task);
  if (!cards.length) return new Map();
  const tasks = await Task.find({ _id: { $in: cards.map(p => p.task.taskId) } })
    .select('status chatAssignment.assigneeId chatAssignment.assignedBy').lean();
  const records = new Map(tasks.map(t => [String(t._id), t]));
  return new Map(cards.map(post => {
    const assigneeId = String(post.task.assigneeId);
    const member = ctx.members.get(assigneeId);
    const task = records.get(String(post.task.taskId));
    const linked = String(task?.chatAssignment?.assigneeId) === assigneeId &&
      String(task?.chatAssignment?.assignedBy) === String(post.authorId);
    const editable = linked && (ctx.canAssignTask || (ctx.canUseTasks && assigneeId === ctx.me));
    return [String(post._id), {
      assigneeId: member?.id, name: member?.name || 'Former member', dueDate: post.task.dueDate,
      status: linked ? task.status : 'unavailable', editId: editable ? String(task._id) : undefined,
    }];
  }));
}

module.exports = { prepare, create, summaries };
