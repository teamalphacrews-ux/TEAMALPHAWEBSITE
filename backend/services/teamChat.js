const { Types } = require('mongoose');
const channelsAccess = require('./teamChatChannels');
const chatTasks = require('./teamChatTasks');
const { Membership, Account } = require('../saas/models');
const { currentWorkspace } = require('../saas/tenantContext');
const { validId, failure } = require('../saas/access');
const { hasModule } = require('../utils/moduleAccess');
const User = require('../models/User');
const Project = require('../models/StudioProject');
const { Channel, Post, Read } = require('../models/TeamChat');

const unavailable = () => failure(404, 'This conversation is unavailable.');
const forbidden = () => failure(403, 'Your workspace role does not allow this action.');
const invalid = (text = 'Check the details and try again.') => failure(400, text);
const objectId = () => new Types.ObjectId().toHexString();
const dmKey = (me, peer) => 'dm_' + [me, peer].sort().join('_');
const memberName = user => [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || 'Team member';
const projectKey = id => 'project_' + id;
const byNewest = (a, b) => (b.latest || '').localeCompare(a.latest || '') || a.title.localeCompare(b.title);

function fields(body, names) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !names.includes(k)))
    throw invalid();
}

function clean(value, max) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max)
    throw invalid('Enter between 1 and ' + max + ' characters.');
  return value.trim();
}

function query(value) {
  if (!value) return undefined;
  return new RegExp(clean(value, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
}

async function context(req) {
  const studio = currentWorkspace();
  const me = req.user?.id;
  if (!studio || studio._id !== String(req.saas?.workspace?._id) ||
      !validId(me) || String(req.saas?.membership?.localUserId) !== me ||
      !hasModule(req.user, 'teamChat')) throw forbidden();
  const canProject = hasModule(req.user, 'projects');
  const managesTeam = ['owner', 'admin'].includes(req.saas.membership.role);
  const canAssign = canProject && managesTeam;
  const canUseTasks = hasModule(req.user, 'production');
  // Never derive the directory from client logins, invitation email or supplied IDs.
  const memberships = await Membership.find({ workspaceId: studio._id, state: 'active' })
    .select('accountId localUserId role createdAt').lean();
  const [accounts, users] = await Promise.all([
    Account.find({ _id: { $in: memberships.map(m => m.accountId) }, state: 'active' }).select('_id frozen').lean(),
    User.find({ _id: { $in: memberships.map(m => m.localUserId) }, role: 'admin', accountDisabled: { $ne: true } })
      .select('role moduleAccess studioOwner firstName lastName').lean(),
  ]);
  const active = new Set(accounts.map(a => String(a._id)));
  const eligible = new Map(memberships.filter(m => active.has(String(m.accountId))).map(m => [String(m.localUserId), m]));
  // Frozen accounts retain read access. Keep this server-only flag separate
  // from member profiles returned in the directory or in shared contact cards.
  const frozen = new Set(accounts.filter(a => a.frozen).map(a => String(a._id)));
  const frozenMembers = new Set(memberships.filter(m => frozen.has(String(m.accountId))).map(m => String(m.localUserId)));
  const members = new Map();
  for (const u of users) {
    const id = String(u._id);
    if (eligible.has(id) && hasModule(u, 'teamChat')) {
      const { role, createdAt: joinedAt } = eligible.get(id);
      members.set(id, { id, name: memberName(u), role, joinedAt, canProject: canProject && hasModule(u, 'projects') });
    }
  }
  if (!members.has(me)) throw forbidden();
  return { me, members, frozenMembers, canProject, canAssign, canUseTasks,
    canAssignTask: canUseTasks && managesTeam, sessionId: req.sessionId };
}

function assignees(ctx, channel) {
  return (channel?.assignees || []).map(id => ctx.members.get(String(id)))
    .filter(user => user?.canProject).map(({ id, name }) => ({ id, name }));
}

function projectRoom(ctx, project, channel) {
  return { key: projectKey(project._id), kind: 'project', title: project.name, assignees: assignees(ctx, channel) };
}

// The peer-facing DM key is never a database selector. Bind half of the pair
// to the verified user, even when the caller knows another conversation ID.
async function resolveRoom(ctx, key) {
  if (channelsAccess.isChannel(key)) {
    await channelsAccess.checkAccess(ctx, key);
    return key;
  }
  if (typeof key !== 'string' || !/^(dm|project)_[a-f0-9]{24}$/.test(key)) throw unavailable();
  const [kind, id] = key.split('_');
  if (kind === 'dm') {
    if (id === ctx.me || !ctx.members.has(id)) throw unavailable();
    const dbKey = dmKey(ctx.me, id);
    // Read only this peer's pointer in this pair's private conversation.
    const pointer = await Read.findById(id + ':' + dbKey).select('latest').lean();
    ctx.peerReads ??= new Map();
    ctx.peerReads.set(dbKey, String(pointer?.latest || ''));
    return dbKey;
  }
  if (kind === 'project') {
    if (!ctx.canProject) throw forbidden();
    if (!await Project.exists({ _id: id, status: { $ne: 'Archived' } })) throw unavailable();
  }
  return key;
}

// Clearing a chat only moves this member's history boundary. It must not send a
// read receipt, rewrite shared posts or cover new messages received during confirmation.
async function clearConversation(ctx, params) {
  fields(params, ['room', 'through']);
  if (typeof params.room !== 'string' || !params.room || !validId(params.through)) throw invalid();
  const room = await resolveRoom(ctx, params.room);
  const _id = ctx.me + ':' + room;
  const through = new Types.ObjectId(params.through);
  if (!await Post.exists({ room, _id: through, hiddenFor: { $ne: ctx.me } })) {
    // A lost response can be retried even if the sender has since removed the post.
    if (await Read.exists({ _id, clearedThrough: through })) return { ok: true };
    throw unavailable();
  }
  await Read.updateOne({ _id }, { $max: { clearedThrough: through } }, { upsert: true });
  return { ok: true };
}

// Direct operations (including file downloads and retries by nonce) must
// enforce the same boundary as the timeline, even when the old ID is known.
async function memberHistory(ctx, key) {
  const room = await resolveRoom(ctx, key);
  const read = await Read.findById(ctx.me + ':' + room).select('clearedThrough').lean();
  const limit = String(read?.clearedThrough || '');
  const cleared = id => String(id).toLowerCase() <= limit;
  function where(id) {
    if (!validId(id) || cleared(id)) throw unavailable();
    return { room, _id: id, hiddenFor: { $ne: ctx.me } };
  }
  return { room, cleared, where };
}

const stickerLabels = new Set(['Love it', 'Great shot', 'On my way', 'Thank you', 'All set', 'Let’s go', 'Looks good', 'It’s a wrap', 'Nice work']);
const mediaLabel = { voice: 'Voice message', image: 'Photo', video: 'Video', audio: 'Audio', file: 'File' };

function preview(row) {
  if (row.kind === 'task') return 'Task · ' + row.text;
  if (row.kind === 'sticker') return 'Sticker · ' + row.text;
  const label = mediaLabel[row.attachment?.kind] || (row.kind === 'poll' ? 'Poll' : row.kind === 'meeting' ? 'Meeting' : '');
  const text = row.text?.replace(/\s+/g, ' ').trim();
  return [label, text].filter(Boolean).join(' · ');
}

async function memberReads(ctx, peers) {
  // Preferences can exist before the first project post creates a channel.
  // Include the caller's empty favorites, never another member's preferences.
  const prefix = ctx.me + ':';
  const readRooms = [
    { _id: { $in: ['general', ...peers.keys()].map(k => prefix + k) } },
    { _id: new RegExp('^' + prefix + 'ch_') },
  ];
  if (ctx.canProject) readRooms.push({ _id: new RegExp('^' + prefix + 'project_') });
  const reads = await Read.find({ $or: readRooms }).lean();
  return new Map(reads.map(read => [read._id.slice(prefix.length), read]));
}

async function listRooms(ctx, key, peers, pointers, liveProjects, { alertsOnly = false } = {}) {
  const permitted = [{ _id: /^ch_/ }, { _id: { $in: ['general', ...peers.keys()] } }];
  if (ctx.canProject) permitted.push({ _id: /^project_/ });
  const channels = await Channel.find({ $or: permitted }).lean();
  const byKey = new Map(channels.map(row => [row._id, row]));
  const projectIds = new Set();
  // A project call may precede the first post or assignment. Use the same
  // authorized project lookup so archived projects still stay out of the list.
  for (const k of [key, ...byKey.keys(), ...pointers.keys(), ...(ctx.canProject ? liveProjects : [])]) {
    if (k.startsWith('project_')) projectIds.add(k.slice(8));
  }
  const projects = projectIds.size ? await Project.find({ _id: { $in: [...projectIds] }, status: { $ne: 'Archived' } })
    .select('name').lean() : [];
  function summary(dbKey, room) {
    const read = pointers.get(dbKey);
    return { ...room, latest: '', preview: '', unread: false,
      favorite: Boolean(read?.favorite), muted: Boolean(read?.muted), archived: Boolean(read?.archived) };
  }
  const rooms = [];
  const addChannel = id => {
    const channel = channelsAccess.describe(ctx, id, byKey.get(id), key === id);
    if (channel) rooms.push(summary(id, channel));
  };
  addChannel('general');
  for (const c of channels) {
    if (c._id.startsWith('ch_')) addChannel(c._id);
  }
  for (const p of projects) rooms.push(summary(projectKey(p._id), projectRoom(ctx, p, byKey.get(projectKey(p._id)))));
  for (const [dbKey, peer] of peers) {
    if (byKey.has(dbKey) || pointers.has(dbKey) || key === 'dm_' + peer.id)
      rooms.push(summary(dbKey, { key: 'dm_' + peer.id, title: peer.name, kind: 'dm' }));
  }
  // Scope the one batched lookup to visible rooms, excluding archived projects.
  // Never include file bytes, meeting addresses, voter IDs or other private flags.
  const visible = new Map(rooms.map(room => [room.kind === 'dm' ? dmKey(ctx.me, room.key.slice(3)) : room.key, room]));
  const active = channels.filter(c => c.latest && visible.has(c._id) &&
    String(c.latest) > String(pointers.get(c._id)?.clearedThrough || ''));
  const match = { hiddenFor: { $ne: new Types.ObjectId(ctx.me) } };
  const project = { room: 1, createdAt: 1, authorId: 1 };
  if (!alertsOnly) Object.assign(project, { kind: 1, 'attachment.kind': 1, text: { $substrCP: ['$text', 0, 100] } });
  const latest = active.length ? await Post.aggregate([
    { $match: { ...match, _id: { $in: active.map(c => c.latest) }, room: { $in: active.map(c => c._id) } } },
    { $project: project },
  ]) : [];
  // Most users need one ID lookup. Recalculate only rooms where the latest
  // post is hidden for this member or was concurrently removed.
  const found = new Set(latest.map(row => row.room));
  const missing = active.filter(c => !found.has(c._id)).map(c => c._id);
  // Seek each affected room's first visible post via { room: 1, _id: -1 }.
  // Keep this a single tenant query, including each member's clear boundary.
  if (missing.length) latest.push(...await Channel.aggregate([
    { $match: { _id: { $in: missing } } },
    { $lookup: {
      from: Post.collection.name, localField: '_id', foreignField: 'room', as: 'post',
      let: { cutoff: { $switch: {
        branches: missing.map(room => ({ case: { $eq: ['$_id', room] }, then: pointers.get(room)?.clearedThrough ?? null })),
        default: null,
      } } },
      pipeline: [
        { $match: { ...match, $expr: { $gt: ['$_id', '$$cutoff'] } } },
        { $sort: { _id: -1 } }, { $limit: 1 }, { $project: project },
      ],
    } },
    { $unwind: '$post' },
    { $replaceWith: '$post' },
  ]));
  for (const post of latest) {
    const room = visible.get(post.room);
    room.latest = String(post._id);
    if (!alertsOnly) room.preview = preview(post);
    room.updatedAt = post.createdAt;
    room.unread = String(post.authorId) !== ctx.me && room.latest > String(pointers.get(post.room)?.latest || '');
  }
  for (const [key, room] of visible) {
    if (!room.latest && pointers.get(key)?.clearedThrough) room.cleared = true;
  }
  if (alertsOnly) return rooms.map(({ key, latest, unread, updatedAt, muted, archived }) =>
    ({ key, latest, unread, updatedAt: updatedAt ?? null, muted, archived }));
  return rooms.sort(byNewest);
}

function pollSummary(poll, me) {
  if (!poll) return undefined;
  const voters = new Set();
  const options = poll.options.map(text => ({ text, count: 0, mine: false }));
  for (const { by, choice } of poll.votes) {
    voters.add(String(by));
    options[choice].count++;
    if (String(by) === me) options[choice].mine = true;
  }
  return { options, multiple: poll.multiple, voters: voters.size, closed: poll.closed };
}

function present(ctx, post, parent, tasks) {
  const author = p => ctx.members.get(String(p.authorId))?.name || 'Former member';
  // Resolve contact cards at read time so removed teammates lose their link.
  const contact = post.kind === 'contact' && ctx.members.get(String(post.teammateId));
  const reactions = new Map();
  for (const { by, emoji } of post.reactions || []) {
    const r = reactions.get(emoji) || { emoji, count: 0, mine: false };
    r.count++;
    if (String(by) === ctx.me) r.mine = true;
    reactions.set(emoji, r);
  }
  return {
    id: String(post._id), authorId: String(post.authorId), author: author(post), text: post.text, kind: post.kind,
    createdAt: post.createdAt, editedAt: post.editedAt, pinned: post.pinned,
    meeting: post.meeting, task: tasks?.get(String(post._id)), reactions: [...reactions.values()],
    starred: Boolean(post.stars?.some(id => String(id) === ctx.me)),
    forwarded: post.forwarded === true,
    contact: contact ? { id: contact.id, name: contact.name } : undefined,
    poll: pollSummary(post.poll, ctx.me),
    attachment: post.attachment,
    seen: post.room.startsWith('dm_') && String(post.authorId) === ctx.me
      ? String(post._id) <= (ctx.peerReads?.get(post.room) || '') : undefined,
    reply: post.replyTo && (parent ? {
      id: String(parent._id), authorId: String(parent.authorId), author: author(parent),
      text: parent.text?.slice(0, 180) || mediaLabel[parent.attachment?.kind],
    } : { text: 'Message removed' }),
  };
}

function directPeers(ctx) {
  return new Map([...ctx.members.values()].filter(m => m.id !== ctx.me)
    .map(m => [dmKey(ctx.me, m.id), m]));
}

// The background alert feed has no selected room, post content or read side effects.
async function alertRooms(ctx, liveProjects = []) {
  const peers = directPeers(ctx);
  return listRooms(ctx, '', peers, await memberReads(ctx, peers), liveProjects, { alertsOnly: true });
}

async function conversation(ctx, params, liveProjects = []) {
  const key = params.room ?? 'general';
  const peers = directPeers(ctx);
  const directory = { me: ctx.me, canAssign: ctx.canAssign, canAssignTask: ctx.canAssignTask,
    canProject: ctx.canProject, members: [...ctx.members.values()] };
  // The default view must keep the directory and DM picker usable if the
  // caller is no longer in General. Never auto-open another private chat.
  let initialRooms;
  const [dbKey, pointers] = await Promise.all([params.room === undefined ? key : resolveRoom(ctx, key), memberReads(ctx, peers)]);
  if (params.room === undefined) {
    initialRooms = await listRooms(ctx, key, peers, pointers, liveProjects);
    if (!initialRooms.some(r => r.key === key)) return { ...directory, rooms: initialRooms, room: null, messages: [] };
  }
  const cutoff = pointers.get(dbKey)?.clearedThrough;
  const criteria = { room: dbKey, hiddenFor: { $ne: ctx.me } };
  const { before, after } = params;
  if (before && after) throw invalid();
  if (before || after) {
    if (!validId(before || after)) throw invalid();
    criteria._id = before ? { $lt: before } : { $gt: after };
  }
  // A second device may still be paging with a cursor from before the clear.
  const atBoundary = cutoff && (!after || after.toLowerCase() <= String(cutoff));
  if (atBoundary) criteria._id = { ...criteria._id, $gt: cutoff };
  if (params.q) criteria.text = query(params.q);
  if (params.filter === 'starred') criteria.stars = ctx.me;
  if (params.filter === 'media') criteria.attachment = { $exists: true };
  if (params.filter === 'polls') criteria.kind = 'poll';
  if (params.filter === 'pinned') criteria.pinned = true;
  if (params.filter === 'meetings') criteria.kind = 'meeting';
  if (params.filter === 'tasks') criteria.kind = 'task';
  const [rooms, rows] = await Promise.all([initialRooms || listRooms(ctx, key, peers, pointers, liveProjects),
    Post.find(criteria).sort({ _id: after ? 1 : -1 }).limit(51).lean()]);
  const room = rooms.find(item => item.key === key);
  if (!room) throw unavailable();
  const page = rows.slice(0, 50);
  if (!after) page.reverse();
  // Only count the caller's visible, incoming posts. The lookahead row can
  // signal older unread history without ever exposing its ID or the receipt.
  let unreadStart;
  if (room.unread && !before && !after && !params.q && !params.filter) {
    const readThrough = String(pointers.get(dbKey)?.latest || '');
    const incoming = page.filter(row => String(row.authorId) !== ctx.me && String(row._id) > readThrough);
    if (incoming.length) unreadStart = {
      id: String(incoming[0]._id), count: incoming.length,
      more: rows.length > page.length && String(rows[page.length]._id) > readThrough,
    };
  }
  const ids = page.map(row => row.replyTo).filter(id => id && (!cutoff || String(id) > String(cutoff)));
  const parents = ids.length ? await Post.find({ room: dbKey, _id: { $in: ids }, hiddenFor: { $ne: ctx.me } }).select('authorId text attachment.kind').lean() : [];
  const replies = new Map(parents.map(post => [String(post._id), post]));
  const tasks = await chatTasks.summaries(ctx, page);
  return { ...directory, unreadStart,
    rooms, room, hasMore: after ? !atBoundary && page.length > 0 : rows.length > 50,
    hasNewer: after ? rows.length > 50 : Boolean(before) && !room.cleared,
    messages: page.map(row => present(ctx, row, replies.get(String(row.replyTo)), tasks)) };
}

async function createChannel(ctx, body) {
  fields(body, ['name', 'memberIds']);
  if (body.memberIds !== undefined) channelsAccess.validateIds(ctx, body.memberIds);
  const name = clean(body.name, 45).replace(/\s+/g, ' ');
  const normalized = name.normalize('NFKC').toLowerCase();
  if (!/^[\p{L}\p{N}][\p{L}\p{N}\p{M} _-]*$/u.test(name)) throw invalid('Use letters, numbers, spaces, dashes or underscores.');
  if (normalized === 'general' || await Channel.exists({ normalized }))
    throw failure(409, 'This channel already exists.');
  if (await Channel.countDocuments({ _id: /^ch_/ }) >= 100) throw failure(409, 'This studio already has 100 channels.');
  const key = 'ch_' + objectId();
  try { await Channel.create({ _id: key, name, normalized, createdBy: ctx.me, memberIds: body.memberIds ?? undefined }); }
  catch (err) { if (err.code === 11000) throw failure(409, 'This channel already exists.'); throw err; }
  return { key, title: name };
}

async function projects(ctx, q) {
  if (!ctx.canProject) throw forbidden();
  const matches = await Project.find({ status: { $ne: 'Archived' }, ...(q ? { name: query(q) } : {}) }).sort({ updatedAt: -1 }).select('name').limit(50).lean();
  return { projects: matches.map(p => ({ id: String(p._id), name: p.name })) };
}

async function projectTeam(ctx, id) {
  const room = await resolveRoom(ctx, projectKey(id));
  return { assignees: assignees(ctx, await Channel.findById(room).lean()), canAssign: ctx.canAssign };
}

function meetingInput(value) {
  fields(value, ['start', 'minutes', 'url']);
  const start = typeof value.start === 'string' && Date.parse(value.start);
  if (!start || start <= Date.now() || start > Date.now() + 365 * 86400000)
    throw invalid('Choose a time in the next 365 days.');
  if (!Number.isInteger(value.minutes) || value.minutes < 5 || value.minutes > 480)
    throw invalid('Choose a duration between 5 and 480 minutes.');
  let url;
  if (value.url !== undefined) {
    const raw = clean(value.url, 500);
    let parsed;
    try { parsed = new URL(raw); } catch { /* invalid address below */ }
    if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.href.length > 500)
      throw invalid('Use a secure meeting link without sign-in details.');
    url = parsed.href;
  }
  return { start: new Date(start), minutes: value.minutes, url, cancelled: false };
}

async function append(ctx, record, session, extra = {}) {
  // Check again in the same transaction that updates the room's latest
  // message. Concurrent membership edits invalidate a stale write on retry.
  if (channelsAccess.isChannel(record.room)) await channelsAccess.checkAccess(ctx, record.room, session);
  if (record.task) await chatTasks.create(ctx, record, session);
  const [post] = await Post.create([{ ...record, authorId: ctx.me }], { session });
  await Channel.updateOne({ _id: record.room }, { $set: {
    latest: post._id, lastAuthor: ctx.me, ...extra,
  } }, { session, upsert: true });
  return post;
}

async function assign(ctx, id, body) {
  if (!ctx.canAssign) throw forbidden();
  const room = await resolveRoom(ctx, projectKey(id));
  fields(body, ['assignees']);
  const ids = body.assignees;
  if (!Array.isArray(ids) || ids.length > ctx.members.size || new Set(ids).size !== ids.length ||
      ids.some(i => !validId(i) || !ctx.members.get(i)?.canProject))
    throw invalid('Choose current teammates with access to this project.');
  const names = ids.map(i => ctx.members.get(i).name);
  await Channel.db.transaction(async session => {
    const current = await Channel.findById(room).session(session).lean();
    const previous = (current?.assignees || []).map(String);
    if (ids.length === previous.length && ids.every(i => previous.includes(i))) return;
    await append(ctx, {
      room, kind: 'assignment', nonce: objectId(),
      text: ids.length ? 'Assigned to ' + names.join(', ') : 'Removed all project assignments',
    }, session, { assignees: ids });
  });
  return { assignees: assignees(ctx, { assignees: ids }), canAssign: true };
}

function pollInput(value) {
  fields(value, ['options', 'multiple']);
  if (!Array.isArray(value.options) || value.options.length < 2 || value.options.length > 10 ||
      typeof value.multiple !== 'boolean') throw invalid('Choose between 2 and 10 options.');
  const options = value.options.map(option => clean(option, 100));
  if (new Set(options.map(option => option.normalize('NFKC').toLowerCase())).size !== options.length)
    throw invalid('Choose different poll options.');
  return { options, multiple: value.multiple };
}

async function forwardText(ctx, source) {
  fields(source, ['room', 'id']);
  const history = await memberHistory(ctx, source.room);
  const post = await Post.findOne(history.where(source.id)).select('text kind attachment.kind').lean();
  if (!post) throw unavailable();
  if (post.kind !== 'message' || post.attachment) throw invalid('Only text messages can be forwarded.');
  return post.text;
}

async function send(ctx, body) {
  fields(body, ['room', 'text', 'nonce', 'meeting', 'replyTo', 'poll', 'forward', 'sticker', 'teammateId', 'task']);
  const history = await memberHistory(ctx, body.room);
  const { room } = history;
  const { nonce, replyTo } = body;
  if (typeof nonce !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(nonce)) throw invalid();
  const forwarded = body.forward !== undefined;
  if (forwarded && Object.keys(body).length !== 3) throw invalid();
  const { sticker, teammateId } = body;
  if ([body.poll, body.meeting, sticker, teammateId, body.task].filter(v => v !== undefined).length > 1) throw invalid();
  const task = body.task === undefined ? undefined : chatTasks.prepare(ctx, body.room, body.task);
  if ((sticker !== undefined || teammateId !== undefined) && body.text !== undefined) throw invalid();
  if (sticker !== undefined && !stickerLabels.has(sticker)) throw invalid('Choose a studio sticker.');
  if (teammateId !== undefined && !ctx.members.has(teammateId)) throw unavailable();
  const poll = body.poll === undefined ? undefined : pollInput(body.poll);
  const meeting = body.meeting === undefined ? undefined : meetingInput(body.meeting);
  const kind = task ? 'task' : meeting ? 'meeting' : poll ? 'poll' : sticker ? 'sticker' : teammateId ? 'contact' : 'message';
  const text = forwarded ? await forwardText(ctx, body.forward) : sticker || (teammateId ? 'Team contact' :
    clean(body.text, meeting ? 140 : poll || task ? 200 : 4000));
  const record = { room, nonce, text, meeting, replyTo, poll, forwarded, kind, teammateId, task };
  const dedupe = { room, authorId: ctx.me, nonce };
  const parent = replyTo ? await Post.findOne(history.where(replyTo)).lean() : null;
  if (replyTo !== undefined && !parent) throw unavailable();
  let post = await Post.findOne(dedupe).lean();
  if (!post) {
    try {
      post = await Post.db.transaction(session => append(ctx, record, session));
    } catch (err) {
      if (err.code !== 11000) throw err;
      post = await Post.findOne(dedupe).lean();
      // Two different first messages can race to create the same channel.
      if (!post) post = await Post.db.transaction(session => append(ctx, record, session));
    }
  }
  if (history.cleared(post._id) || post.hiddenFor?.some(id => String(id) === ctx.me)) throw unavailable();
  if (post.attachment || post.kind !== record.kind || String(post.teammateId) !== String(teammateId) ||
      Boolean(post.forwarded) !== forwarded ||
      String(post.task?.assigneeId) !== String(task?.assigneeId) || post.task?.dueDate !== task?.dueDate ||
      post.poll?.multiple !== poll?.multiple || JSON.stringify(post.poll?.options) !== JSON.stringify(poll?.options) ||
      post.text !== text || String(post.replyTo) !== String(replyTo) ||
      post.meeting?.start?.getTime() !== meeting?.start?.getTime() ||
      post.meeting?.minutes !== meeting?.minutes || post.meeting?.url !== meeting?.url)
    throw failure(409, 'That send request has already been used.');
  return { message: present(ctx, post, parent, await chatTasks.summaries(ctx, [post])) };
}

async function markRead(ctx, body) {
  fields(body, ['room', 'messageId']);
  const history = await memberHistory(ctx, body.room);
  if (!await Post.exists(history.where(body.messageId))) throw unavailable();
  await Read.updateOne({ _id: ctx.me + ':' + history.room }, { $max: { latest: new Types.ObjectId(body.messageId) } }, { upsert: true });
  return { ok: true };
}

function reactionChange(post, me, emoji) {
  // RGI includes skin tones, flags and joined sequences. Also support single
  // pictographs without their optional emoji presentation selector.
  if (typeof emoji !== 'string' || emoji.length > 48 ||
      (!/^\p{RGI_Emoji}$/v.test(emoji) && !/^\p{Extended_Pictographic}\uFE0F?$/u.test(emoji)) ||
      /^\p{Emoji_Modifier}$/u.test(emoji)) throw invalid('Choose one emoji.');
  const reactions = post.reactions.filter(r => String(r.by) !== me);
  if (!post.reactions.some(r => String(r.by) === me && r.emoji === emoji))
    reactions.push({ by: me, emoji });
  return { $set: { reactions } };
}

function voteChange(poll, me, choice) {
  if (!poll || !Number.isInteger(choice) || choice < 0 || choice >= poll.options.length) throw invalid();
  if (poll.closed) throw failure(409, 'This poll has ended.');
  const votes = poll.votes.filter(v => String(v.by) !== me || (poll.multiple && v.choice !== choice));
  if (!poll.votes.some(v => String(v.by) === me && v.choice === choice)) votes.push({ by: me, choice });
  return { $set: { 'poll.votes': votes } };
}

function updateFor(post, me, body) {
  if (body.hidden === true) return { $addToSet: { hiddenFor: me }, $pull: { stars: me } };
  if (typeof body.starred === 'boolean') return body.starred ? { $addToSet: { stars: me } } : { $pull: { stars: me } };
  if (typeof body.pinned === 'boolean') return { $set: { pinned: body.pinned } };
  if (body.reaction !== undefined) return reactionChange(post, me, body.reaction);
  if (body.vote !== undefined) return voteChange(post.poll, me, body.vote);
  if (String(post.authorId) !== me || post.kind === 'assignment') throw forbidden();
  if (body.closed === true && post.kind === 'poll') return { $set: { 'poll.closed': true } };
  if (body.cancelled === true && post.kind === 'meeting')
    return { $set: { 'meeting.cancelled': true }, $unset: { 'meeting.url': 1 } };
  if (body.text !== undefined && post.kind === 'message' && !post.attachment && !post.forwarded)
    return { $set: { text: clean(body.text, 4000), editedAt: new Date() } };
  throw invalid();
}

async function change(ctx, id, body) {
  fields(body, ['room', 'pinned', 'text', 'reaction', 'cancelled', 'starred', 'vote', 'closed', 'hidden']);
  if (Object.keys(body).length !== 2 || !validId(id)) throw invalid();
  const history = await memberHistory(ctx, body.room);
  const where = history.where(id);
  // Recompute toggles on write conflicts so concurrent reactions, votes and
  // poll closure cannot overwrite another member's change.
  const updated = await Post.db.transaction(async session => {
    const post = await Post.findOne(where).session(session).lean();
    if (!post) throw unavailable();
    return Post.findOneAndUpdate(where, updateFor(post, ctx.me, body),
      { returnDocument: 'after', runValidators: true, session }).lean();
  });
  if (!updated) throw unavailable();
  if (body.hidden) return { ok: true };
  const parent = updated.replyTo && !history.cleared(updated.replyTo) && await Post.findOne(history.where(String(updated.replyTo)))
    .select('authorId text attachment.kind').lean();
  return { message: present(ctx, updated, parent, await chatTasks.summaries(ctx, [updated])) };
}

async function remove(ctx, id, key) {
  const history = await memberHistory(ctx, key);
  const { room } = history;
  await Post.db.transaction(async session => {
    const post = await Post.findOne(history.where(id)).session(session).lean();
    if (!post) throw unavailable();
    if (String(post.authorId) !== ctx.me || !['message', 'sticker', 'contact'].includes(post.kind)) throw forbidden();
    await Post.deleteOne({ _id: id, room }, { session });
    const previous = await Post.findOne({ room }).sort({ _id: -1 }).session(session).lean();
    await Channel.updateOne({ _id: room, latest: id }, previous
      ? { $set: { latest: previous._id, lastAuthor: previous.authorId } }
      : { $unset: { latest: 1, lastAuthor: 1 } }, { session });
  });
  return { ok: true };
}

module.exports = { resolveRoom, memberHistory, append, present, context, conversation, alertRooms, clearConversation,
  createChannel, projects, projectTeam, assign, send, markRead, change, remove };
