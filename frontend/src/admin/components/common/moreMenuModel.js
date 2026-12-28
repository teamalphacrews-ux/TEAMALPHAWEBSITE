import { AlarmClock, CalendarDays, CalendarCheck, CircleCheck, Clock, Inbox, List, Pin, UserPlus, Users, UserRound } from 'lucide-react';
import { sidebarItemKey, sortSidebarItems } from '../../../utils/sidebarOrder.js';

// Sessions may still contain a layout from an older version of More.
export function menuLayout(saved) {
  return saved === 'dial' ? 'dial' : 'directory';
}

export function currentMenuCard(cards, selection) {
  return cards.find(card => card.key === selection) ?? cards.find(card => card.currentPage)
    ?? cards.find(card => card.id === 'studio') ?? cards[0];
}

// A card heading opens the full register. The links below it use the
// register's own filters and keep their deep links when layouts change.
const views = {
  '/admin/crm': [
    ['Open enquiries', '?stage=Active', Inbox],
    ['Needs attention', '?stage=Attention', AlarmClock],
    ['Follow-ups', '?stage=Follow-up', Clock],
    ['Meetings', '?stage=Meeting', CalendarDays],
  ],
  '/admin/contacts': [
    ['Clients', '?type=Client', Users],
    ['Leads', '?type=Lead', UserPlus],
    ['Other', '?type=Other', UserRound],
    ['List view', '?view=list', List],
  ],
  '/admin/studio-projects': [
    ['Pinned', '?status=Pinned', Pin],
    ['Booked', '?status=Booked', CalendarCheck],
    ['Completed', '?status=Completed', CircleCheck],
    ['Timeline', '?view=timeline', CalendarDays],
  ],
};

export function matchesMenuView(item, params) {
  const matches = query => Array.from(new URLSearchParams(query)).every(([key, value]) => params.get(key) === value);
  if (item.query) return matches(item.query);
  return !item.links?.some(link => link.query && matches(link.query));
}

export function menuCards(sections, { sidebarSort, sidebarOrder, language }, pathname) {
  const sort = items => sortSidebarItems(items, sidebarSort, sidebarOrder, language);
  const active = page => pathname === page.path || pathname.startsWith(page.path + '/');
  return sort((sections[0]?.items ?? []).map(tile => {
    const links = tile.path
      ? (views[tile.path] ?? []).map(([name, query, icon]) => ({ name, path: tile.path, query, icon }))
      : sort(tile.items);
    return { ...tile, links, key: sidebarItemKey(tile),
      currentPage: tile.path ? (active(tile) ? tile : null) : links.find(active) };
  }));
}

export const wrapIndex = (index, count) => ((index % count) + count) % count;

export function pagePull(distance, width, index, count) {
  if (count < 2 || width <= 0) return 0;
  const pull = distance / width;
  if (count === 2 && (index ? pull > 0 : pull < 0)) {
    // Give a little feedback at a hard end without exposing an empty slot.
    return .16 * Math.tanh(pull * 2);
  }
  return Math.min(1, Math.max(-1, pull));
}

export function swipeStep(distance, width, elapsed, velocity = distance / Math.max(16, elapsed)) {
  if (width <= 0 || Math.abs(distance) < 22) return 0;
  const direction = Math.sign(distance);
  const speed = velocity * direction;
  // A deliberate pull back cancels a partial drag. A new flick can still
  // advance after holding the card, independent of the original press time.
  if (speed < -.24 && Math.abs(distance) < width * .6) return 0;
  return speed >= .2 || Math.abs(distance) >= width * .25 ? direction : 0;
}
