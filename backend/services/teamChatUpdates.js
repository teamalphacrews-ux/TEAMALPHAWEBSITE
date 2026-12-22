const { currentWorkspace } = require('../saas/tenantContext');
const { validId } = require('../saas/access');
const { Channel } = require('../models/TeamChat');
const channels = require('./teamChatChannels');
const archiveGate = require('./studioArchiveGate');

// Ephemeral, instance-local hints only. The normal conversation request
// independently verifies the session and room before returning any content.
const waiting = new Map();
let total = 0;

function scope() {
  const workspace = currentWorkspace();
  return workspace && workspace._id + ':' + (workspace.resetRevision || 0);
}

// Mounted after auth, requireAdmin and requireTeamChat. Never accept a
// workspace, room, user or cursor from the client on this endpoint.
function wait(req, res) {
  const key = scope();
  const id = req.user?.id;
  if (!key || !validId(id) || !req.sessionId) return res.sendStatus(403);
  if (res.destroyed) return;
  const studio = waiting.get(key) || { byUser: new Map(), revision: 0 };
  const listeners = studio.byUser.get(id) || new Set();
  if (total >= 2000 || listeners.size >= 3) return res.status(429).json({ wake: false });
  waiting.set(key, studio);
  studio.byUser.set(id, listeners);
  listeners.add(finish);
  total++;
  const timer = setTimeout(() => finish(false), 10000);
  const disconnect = () => finish();
  res.once('close', disconnect);
  res.emit('teamChatWaiting');

  function finish(wake) {
    if (!listeners.delete(finish)) return;
    total--;
    clearTimeout(timer);
    res.off('close', disconnect);
    if (!listeners.size) studio.byUser.delete(id);
    if (!studio.byUser.size) waiting.delete(key);
    if (wake !== undefined && !res.destroyed) res.json({ wake });
  }
}

// A removal may commit while a channel audience lookup is still in flight.
// Discard concurrent hints in this studio and let normal polling catch up.
function membersRemoved() {
  const studio = waiting.get(scope());
  if (studio) studio.revision++;
}

// Only invoked after the operation succeeded and resolved the room. A fresh
// channel lookup also handles restricted General and membership edits.
async function notify(ctx, room) {
  const studio = waiting.get(scope());
  if (!studio || !ctx.members.has(ctx.me)) return;
  const { byUser, revision } = studio;
  if (byUser.size === 1 && byUser.has(ctx.me)) return;
  let recipients;
  if (channels.isChannel(room)) {
    // Keep the originating request's lease while the optional membership
    // lookup completes, even if its HTTP response has already finished.
    const doc = await archiveGate.withShared(
      () => Channel.findById(room).select('normalized memberIds').lean(), { deferEffects: true });
    if (studio.revision !== revision) return;
    recipients = channels.describe(ctx, room, doc, true)?.memberIds;
  } else if (room.startsWith('dm_') && validId(room.slice(3))) {
    recipients = [room.slice(3)];
  } else if (room.startsWith('project_') && validId(room.slice(8)) && ctx.canProject) {
    recipients = [...byUser.keys()].filter(id => ctx.members.get(id)?.canProject);
  }
  for (const id of recipients || []) {
    if (id === ctx.me || !ctx.members.has(id)) continue;
    for (const finish of byUser.get(id) || []) finish(true);
  }
}

module.exports = { wait, notify, membersRemoved };
