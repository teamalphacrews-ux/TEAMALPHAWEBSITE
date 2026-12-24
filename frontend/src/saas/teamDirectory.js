import { workspaceId } from './workspaceValues.js';

export const memberName = person =>
  [person.firstName, person.lastName].filter(Boolean).join(' ').trim() || person.email || 'Team member';

// Workspace membership IDs and local login IDs are different identifiers.
export function signedInMember(members, user, role) {
  const email = user?.email?.trim().toLowerCase();
  return members.find(member => member.role === role && (
    role === 'owner' || (email && member.email?.trim().toLowerCase() === email)
  ));
}

export function selectedMember(members, id, self) {
  return members.find(member => workspaceId(member) === id) ||
    members.find(member => member !== self) || members[0];
}

export function directoryMatches(members, role, query) {
  const term = query.trim().toLowerCase();
  return members.filter(member => (!role || member.role === role) &&
    (!term || [memberName(member), member.email].join(' ').toLowerCase().includes(term)));
}

export function memberInitials(member) {
  return ((member.firstName?.trim()[0] || member.email?.[0] || '?') +
    (member.lastName?.trim()[0] || '')).toUpperCase();
}
