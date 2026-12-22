const router = require('express').Router();
const chat = require('../services/teamChat');
const media = require('../services/teamChatMedia');
const channels = require('../services/teamChatChannels');
const preferences = require('../services/teamChatPreferences');
const calls = require('../services/teamChatCall');
const updates = require('../services/teamChatUpdates');
const { observeChatStorage, prepareChatStorage, report, capacityError } = require('../services/teamChatStorage');

// server.js applies the workspace, session and module checks before this router.
// Resolve room membership again on every operation, including read receipts.
const route = handler => async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  let stage = 'members';
  try {
    const ctx = await chat.context(req);
    // Plain reads and ephemeral call/typing signals never need a unique
    // index to be built. Enforce readiness before every persistent change.
    const ephemeral = ['/calls', '/group-calls', '/typing'].includes(req.route.path);
    if (req.method !== 'GET' && req.method !== 'HEAD' && !ephemeral) {
      stage = 'storage';
      await prepareChatStorage(req.route.path);
    } else if (req.method === 'GET') observeChatStorage();
    stage = req.method + ' ' + req.route.path;
    const result = await handler(ctx, req, res);
    if (!res.headersSent) res.json(result);
  } catch (err) {
    if (res.headersSent) return res.end();
    const known = [400, 403, 404, 409, 413, 415].includes(err.status);
    if (!known) report(stage, err);
    if (!known && capacityError(err)) {
      return res.status(503).json({ code: 'CHAT_STORAGE_LIMIT',
        error: 'Team chat storage is full. Please contact Studio X OS support.' });
    }
    res.status(known ? err.status : 503).json({ error: known ? err.message : 'Team chat is temporarily unavailable. Please retry.' });
  }
};

// Never hold up or fail a committed send if an optional wake-up fails.
const announce = (handler, action) => route(async (ctx, req, res) => {
  const result = await handler(ctx, req, res);
  if (!action || req.body.action === action) updates.notify(ctx, req.body.room).catch(() => {});
  return result;
});

function withCalls(ctx, view) {
  // The selected room is also an entry in the authorized directory.
  for (const room of view.rooms) {
    const live = calls.group.state(ctx, room.key, { alerts: true });
    if (live) room.groupCall = live;
  }
  view.call = calls.state(ctx, { alerts: true });
  view.serverTime = Date.now();
  return view;
}

router.get('/updates', updates.wait);
router.get('/alerts', route(async ctx => {
  const rooms = await chat.alertRooms(ctx, calls.group.projectRooms(ctx));
  return withCalls(ctx, { me: ctx.me, rooms });
}));
router.get('/', route(async (ctx, req) => {
  const view = await chat.conversation(ctx, req.query, calls.group.projectRooms(ctx));
  view.groupCallLimit = calls.group.limit;
  view.typing = view.room ? preferences.typists(ctx, view.room) : [];
  return withCalls(ctx, view);
}));
router.post('/calls', announce(async (ctx, req, res) => {
  // Ending a ringing call has no client-supplied room. Wake the verified
  // recipient promptly so their phone stops ringing when the caller cancels.
  const previous = req.body?.action === 'end' && calls.state(ctx);
  const result = await calls.signal(ctx, req.body, () => res.emit('teamChatWaiting'));
  if (previous?.phase === 'ringing' && !previous.incoming && previous.id === req.body.id) {
    updates.notify(ctx, 'dm_' + previous.peer.id).catch(() => {});
  }
  return result;
}, 'ring'));
router.post('/group-calls', announce((ctx, req, res) =>
  calls.group.signal(ctx, req.body, () => res.emit('teamChatWaiting')), 'start'));
router.patch('/preferences', route((ctx, req) => preferences.setPreference(ctx, req.body)));
router.delete('/conversation', route((ctx, req) => chat.clearConversation(ctx, req.query)));
router.post('/typing', route((ctx, req) => preferences.typing(ctx, req.body)));
router.get('/projects', route((ctx, req) => chat.projects(ctx, req.query.q)));
router.get('/projects/:id', route((ctx, req) => chat.projectTeam(ctx, req.params.id)));
router.patch('/projects/:id', route((ctx, req) => chat.assign(ctx, req.params.id, req.body)));
router.post('/channels', route((ctx, req) => chat.createChannel(ctx, req.body)));
router.patch('/channels/:key/members', route((ctx, req) =>
  channels.updateMembers(ctx, req.params.key, req.body, (context, key, ids) => {
    updates.membersRemoved();
    calls.group.removeMembers(context, key, ids);
  })));
router.post('/attachments', media.upload, announce(media.send));
router.get('/messages/:id/file', route(media.download));
router.post('/messages', announce((ctx, req) => chat.send(ctx, req.body)));
router.post('/read', route((ctx, req) => chat.markRead(ctx, req.body)));
router.patch('/messages/:id', route((ctx, req) => chat.change(ctx, req.params.id, req.body)));
router.delete('/messages/:id', route((ctx, req) => chat.remove(ctx, req.params.id, req.query.room)));

module.exports = router;
