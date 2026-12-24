import { studioText } from './studioTranslations.js';

// Stored paths are ordering hints. Only navigation items supplied by the caller can be returned.
const MAX_ORDER_HINTS = 64;

export function normalizeSidebarOrder(order) {
  if (!Array.isArray(order)) return [];
  const paths = order.filter(path => typeof path === 'string' && /^\/admin(?:\/[a-z][a-z0-9-]{0,47})?$/.test(path));
  return [...new Set(paths)].slice(0, MAX_ORDER_HINTS);
}

// Groups have no href. Give each an independent, stable hint in the existing
// personal order without using one of its child pages as the group's position.
const GROUP_HINT = '/admin/more-group-';
export const sidebarItemKey = item => item.path ?? (GROUP_HINT + item.id);

// Both the mobile grid and its editor must see the same authorized destinations.
// A page in the dock is still a sidebar page, but isn't a moveable More tile.
export function moreMenuSections(sections, tabs) {
  const dock = new Set(tabs.map(tab => tab.path));
  const tiles = [];
  const groups = [];
  for (const section of sections) {
    const items = section.items.filter(item => !dock.has(item.path));
    if (!items.length) continue;
    if (section.id === 'workspace') {
      tiles.push(...items);
    } else {
      const group = { ...section, items };
      groups.push(group);
      tiles.push(group);
    }
  }
  return tiles.length ? [{ id: 'more', label: 'More menu', items: tiles }, ...groups] : [];
}

export function sortSidebarItems(items, mode, order = [], language = 'en') {
  if (mode === 'alphabetical') {
    const collator = new Intl.Collator(language, { sensitivity: 'base', numeric: true });
    const label = item => item.label ?? studioText(language, item.name);
    return [...items].sort((a, b) => collator.compare(label(a), label(b)));
  }
  if (mode === 'custom') {
    const ranks = new Map(order.map((path, index) => [path, index]));
    return [...items].sort((a, b) => (ranks.get(sidebarItemKey(a)) ?? ranks.size) - (ranks.get(sidebarItemKey(b)) ?? ranks.size));
  }
  return items;
}

function replaceVisibleOrder(order, paths) {
  // Group hints sit between links. Moving a group past a link must never move
  // the link past a dock-only page in the desktop sidebar.
  const groups = new Set(paths.filter(path => path.startsWith(GROUP_HINT)));
  const links = paths.filter(path => !groups.has(path));
  const visible = new Set(links);
  const combined = [...new Set([...order, ...links])].filter(path => !groups.has(path));
  let index = 0;
  const result = combined.map(saved => visible.has(saved) ? links[index++] : saved);
  if (groups.size) {
    let before = result.length;
    for (let i = paths.length - 1; i >= 0; i--) {
      if (groups.has(paths[i])) result.splice(before, 0, paths[i]);
      else before = result.indexOf(paths[i]);
    }
  }
  return result;
}

// Start manual editing from the displayed sort, including any pages which are
// hidden on this device. Otherwise the first move also reorders unrelated pages.
export function editableSidebarOrder(sections, mode, order, language) {
  const sorted = sections.map(section => sortSidebarItems(section.items, mode, order, language).map(sidebarItemKey));
  const known = new Set(sorted.flat());
  const hidden = order.filter(key => !known.has(key)).slice(0, Math.max(0, MAX_ORDER_HINTS - known.size));
  const retained = new Set([...known, ...hidden]);
  const base = mode === 'custom' ? order.filter(key => retained.has(key)) : hidden;
  return sorted.reduce(replaceVisibleOrder, base);
}

export function moveSidebarItem(order, visibleSectionItems, path, delta) {
  if (delta !== -1 && delta !== 1) return order;
  const from = visibleSectionItems.findIndex(item => sidebarItemKey(item) === path);
  return moveSidebarItemTo(order, visibleSectionItems, path, from + delta);
}

export function moveSidebarItemTo(order, visibleSectionItems, path, targetIndex) {
  if (!Number.isInteger(targetIndex) || targetIndex < 0 || targetIndex >= visibleSectionItems.length) return order;
  const paths = visibleSectionItems.map(sidebarItemKey);
  const from = paths.indexOf(path);
  if (from < 0 || from === targetIndex) return order;

  paths.splice(from, 1);
  paths.splice(targetIndex, 0, path);
  return replaceVisibleOrder(order, paths);
}
