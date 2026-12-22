import { test } from 'node:test';
import assert from 'node:assert/strict';
import { channelSelection, selectionChanges, toggleMember } from '../src/admin/components/teamChat/channelMembers.js';

const ids = ['owner', 'staff', 'admin'];
const team = {
  me: 'owner', members: ids.map(id => ({ id })),
  room: { version: 2, restricted: false, memberIds: ids },
};

test('new selected channels start with the creator, independent of the open room', () => {
  const draft = channelSelection({ ...team, room: null }, true);
  assert.deepEqual(draft.ids, [team.me]);
  assert.equal(draft.restricted, false);
  const selected = toggleMember({ ...draft, restricted: true }, 'staff', ids);
  assert.deepEqual(selected.ids, [team.me, 'staff']);
  assert.deepEqual(draft.ids, [team.me]);
});

test('removing a teammate restricts future access without changing the workspace roster', () => {
  const draft = channelSelection(team, false);
  assert.equal(selectionChanges(team, draft).changed, false);
  const next = toggleMember(draft, 'staff', ids);
  assert.equal(next.restricted, true);
  assert.deepEqual(selectionChanges(team, next).removed, [{ id: 'staff' }]);
  assert.deepEqual(team.room.memberIds, ['owner', 'staff', 'admin']);
  const again = toggleMember(next, 'staff', ids);
  assert.equal(again.restricted, true);
  assert.equal(selectionChanges(team, again).changed, true);
  assert.equal(selectionChanges(team, { ...again, restricted: false }).changed, false);
});

test('opening a selected group to everyone identifies newly invited members', () => {
  const group = { ...team, room: { version: 5, restricted: true, memberIds: ['owner', 'staff'] } };
  const draft = channelSelection(group, false);
  assert.equal(selectionChanges(group, draft).changed, false);
  const next = { ...draft, restricted: false };
  assert.deepEqual(selectionChanges(group, next).added, [{ id: 'admin' }]);
  assert.deepEqual(selectionChanges(group, toggleMember(next, 'staff', ids)).removed, [{ id: 'staff' }]);
});

test('stale membership drafts are detected across polls, ignoring only directory ordering', () => {
  const draft = channelSelection(team, false);
  assert.equal(selectionChanges({ ...team, members: [...team.members].reverse() }, draft).stale, false);
  assert.equal(selectionChanges({ ...team, members: team.members.slice(1) }, draft).stale, true);
  assert.equal(selectionChanges({ ...team, room: { ...team.room, version: 3 } }, draft).stale, true);
});
