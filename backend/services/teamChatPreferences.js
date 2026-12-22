const { failure } = require('../saas/access');
const { currentWorkspace } = require('../saas/tenantContext');
const { Read } = require('../models/TeamChat');
const { resolveRoom } = require('./teamChat');

function checkedField(body, options) {
  const field = options.find(name => typeof body?.[name] === 'boolean');
  if (!field || !Object.hasOwn(body, 'room') || Object.keys(body).length !== 2)
    throw failure(400, 'Choose a conversation and one option.');
  return field;
}

async function setPreference(ctx, body) {
  const field = checkedField(body, ['favorite', 'muted', 'archived']);
  const key = await resolveRoom(ctx, body.room);
  await Read.updateOne({ _id: ctx.me + ':' + key }, { $set: { [field]: body[field] } }, { upsert: true });
  return { ok: true };
}

// No draft text is sent or stored. A heartbeat expires even if the tab closes
// abruptly. Only return names from the currently authorized studio directory.
const pulses = new Map();
function scope(id) {
  const studio = currentWorkspace();
  return [studio._id, studio.resetRevision ?? 0, id].join(':');
}

async function typing(ctx, body) {
  checkedField(body, ['active']);
  const room = await resolveRoom(ctx, body.room);
  const key = scope(ctx.me);
  const last = pulses.get(key);
  if (!body.active) {
    if (last?.room === room && last.sessionId === ctx.sessionId) pulses.delete(key);
  } else {
    const pulse = { sessionId: ctx.sessionId, room, expires: Date.now() + 6500 };
    if (pulses.size >= 5000) pulses.delete(pulses.keys().next().value);
    pulses.set(key, pulse);
    setTimeout(() => { if (pulses.get(key) === pulse) pulses.delete(key); }, 6500).unref();
  }
  return { ok: true };
}

function typists(ctx, room) {
  const names = [];
  for (const [id, member] of ctx.members) {
    if (id === ctx.me || (room.kind === 'project' && !member.canProject)) continue;
    if (room.restricted && !room.memberIds.includes(id)) continue;
    if (room.kind === 'dm' && room.key !== 'dm_' + id) continue;
    const pulse = pulses.get(scope(id));
    if (!pulse || pulse.expires <= Date.now()) continue;
    const key = room.kind === 'dm' ? 'dm_' + [ctx.me, id].sort().join('_') : room.key;
    if (pulse.room === key) names.push(member.name);
  }
  return names;
}

module.exports = { setPreference, typing, typists };
