// Never fall back to the whole directory for an unknown or inaccessible room.
export function conversationPeers({ room, members, me }) {
  return members.filter(person => {
    if (person.id === me) return false;
    if (room?.kind === 'dm') return room.key === 'dm_' + person.id;
    if (room?.kind === 'project') return person.canProject;
    return room?.kind === 'channel' && room.memberIds?.includes(person.id);
  }).sort((a, b) => a.name.localeCompare(b.name));
}
