const { Channel } = require('../models/TeamChat');
const { validId, failure } = require('../saas/access');

const unavailable = () => failure(404, 'This conversation is unavailable.');
const changed = () => failure(409, 'Channel membership changed. Reopen Members to review the latest list.');
const isChannel = key => typeof key === 'string' && /^(general|ch_[a-f0-9]{24})$/.test(key);

// Absence of memberIds is intentional. Old channels and General include future
// teammates until someone explicitly chooses a member list.
function visible(ctx, key, doc) {
  if (key !== 'general' && !doc?.normalized) return false;
  return doc?.memberIds === undefined || (Array.isArray(doc.memberIds) && doc.memberIds.some(id => String(id) === ctx.me));
}

async function checkAccess(ctx, key, session) {
  const query = Channel.findById(key).select('normalized memberIds');
  if (session) query.session(session);
  if (!visible(ctx, key, await query.lean())) throw unavailable();
}

function describe(ctx, key, doc, selected) {
  if (!visible(ctx, key, doc)) return null;
  const restricted = doc?.memberIds !== undefined;
  const room = { key, title: key === 'general' ? 'General' : doc.name, kind: 'channel', restricted };
  if (selected) {
    const role = ctx.members.get(ctx.me).role;
    room.memberIds = restricted ? doc.memberIds.map(String).filter(id => ctx.members.has(id)) : [...ctx.members.keys()];
    room.version = doc?.memberVersion || 0;
    room.canManageMembers = role === 'owner' || role === 'admin' || String(doc?.createdBy) === ctx.me;
  }
  return room;
}

function validateIds(ctx, ids) {
  if (ids === null) return;
  if (!Array.isArray(ids) || ids.length > ctx.members.size || !ids.includes(ctx.me) ||
      ids.some(id => !validId(id) || !ctx.members.has(id)) || new Set(ids).size !== ids.length)
    throw failure(400, 'Select yourself and active teammates with Team chat access.');
}

async function updateMembers(ctx, key, body, onRemove) {
  if (!isChannel(key)) throw unavailable();
  const current = await Channel.findById(key).select('normalized name memberIds createdBy memberVersion').lean();
  const room = describe(ctx, key, current, true);
  if (!room) throw unavailable();
  if (!room.canManageMembers || ctx.frozenMembers.has(ctx.me))
    throw failure(403, 'You cannot manage this channel.');
  if (!body || !Number.isSafeInteger(body.version) || body.version < 0 ||
      Object.keys(body).some(k => !['version', 'memberIds'].includes(k)))
    throw failure(400, 'Check the membership details and try again.');
  if (body.version !== room.version) throw changed();
  const ids = body.memberIds;
  validateIds(ctx, ids);
  const removed = ids ? room.memberIds.filter(id => !ids.includes(id)) : [];
  if (removed.some(id => ctx.members.get(id).role === 'owner'))
    throw failure(400, 'The studio owner cannot be removed from this channel.');

  // Check the revision in the write as well. Messages may create General's
  // first document concurrently but must never overwrite audience changes.
  const version = room.version === 0 ? { $in: [null, 0] } : room.version;
  const update = ids === null ? { $unset: { memberIds: 1 } } : { $set: { memberIds: ids } };
  let saved;
  try {
    saved = await Channel.findOneAndUpdate({ _id: key, memberVersion: version },
      { ...update, $inc: { memberVersion: 1 } },
      { upsert: !current, returnDocument: 'after' }).lean();
  } catch (err) {
    if (err.code === 11000) throw changed();
    throw err;
  }
  if (!saved) throw changed();
  if (removed.length) onRemove(ctx, key, removed);
  return describe(ctx, key, saved, true);
}

module.exports = { isChannel, checkAccess, describe, validateIds, updateMembers };
