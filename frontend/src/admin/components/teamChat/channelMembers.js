// A selected list stays private even if it happens to include today's entire team.
export function channelSelection(view, creating) {
  const { room, members, me } = view;
  const ids = creating ? [me] : room.memberIds;
  return {
    restricted: !creating && room.restricted,
    ids: [...ids],
    version: creating ? 0 : room.version,
    eligible: members.map(m => m.id).sort().join(','),
  };
}

export function selectionChanges(view, draft) {
  const { room, members } = view;
  const selected = draft.restricted ? draft.ids : members.map(m => m.id);
  const added = members.filter(m => selected.includes(m.id) && !room.memberIds.includes(m.id));
  const removed = members.filter(m => !selected.includes(m.id) && room.memberIds.includes(m.id));
  const stale = room.version !== draft.version || draft.eligible !== members.map(m => m.id).sort().join(',');
  return { stale, added, removed, changed: Boolean(added.length || removed.length || room.restricted !== draft.restricted) };
}

export function toggleMember(draft, id, allIds) {
  const current = draft.restricted ? draft.ids : allIds;
  const ids = current.includes(id) ? current.filter(value => value !== id) : [...current, id];
  return { ...draft, restricted: true, ids };
}
