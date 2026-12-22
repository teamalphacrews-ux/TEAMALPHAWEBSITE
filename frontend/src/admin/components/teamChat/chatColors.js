import { createContext, useContext } from 'react';

// Spread the first few members around the colour wheel. A Pro workspace
// can have 20 active people, including several with the same initials.
const hues = [20, 252, 170, 353, 302, 138, 215, 52, 282, 324, 235, 82, 155, 292, 198, 38, 113, 337, 267, 185];

export function memberHues(members) {
  // Use the full directory, never the current page of messages or display names.
  return new Map(members.map(member => member.id).sort().map((id, i) => [id, hues[i % hues.length]]));
}

export const MemberHues = createContext(new Map());

export function useMemberColor(id) {
  const hue = useContext(MemberHues).get(id);
  return hue == null ? undefined : { '--tc-hue': hue };
}
