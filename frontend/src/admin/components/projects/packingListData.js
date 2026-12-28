import { hasFeature } from '../../../saas/planAccess.js';
import { hasModuleAccess } from '../../../utils/moduleAccess.js';

export const itemLimit = 60;
export const titleLimit = 90;
const kit = [
  'Camera bodies and backup body',
  'Lenses and filters',
  'Charged batteries and chargers',
  'Empty memory cards and spares',
  'Lights, triggers and stands',
  'Microphones and headphones',
  'Tripod or stabilizer',
  'Card reader and backup drive',
];
const validId = value => typeof value === 'string' && /^[\w-]{1,100}$/.test(value);
const label = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
export const starterKit = () => kit.map(title => ({ title, packed: false }));

export function packingScope(user, eventId) {
  if (!hasModuleAccess(user, 'calendar') || !hasFeature(user?.workspace, 'shootDay')) return '';
  const memberId = user._id || user.id;
  const workspaceId = user.workspace?.id || user.workspace?._id || (!user.workspace && !user.accountId ? 'personal' : null);
  if (![memberId, workspaceId, eventId].every(validId)) return '';
  const generation = Number.isSafeInteger(user.workspaceDataVersion) ? user.workspaceDataVersion : 0;
  // The account removal and workspace recovery paths already purge this preference namespace.
  return ['teamalpha-studio-preferences', memberId, 'packing-v1', workspaceId, generation, eventId].join(':');
}

export function loadPackingList(key, storage = () => globalThis.localStorage) {
  try {
    if (!key) return { items: starterKit(), temporary: true };
    const data = storage().getItem(key);
    if (data === null) return { items: starterKit(), temporary: false };
    const rows = JSON.parse(data);
    if (Array.isArray(rows) && rows.length <= itemLimit && rows.every(row =>
      label(row?.title) && row.title.length <= titleLimit && typeof row.packed === 'boolean')) {
      return { items: rows.map(({ title, packed }) => ({ title: label(title), packed })), temporary: false };
    }
  } catch { /* Private browsing may block device storage. */ }
  return { items: starterKit(), temporary: true };
}
export function storePackingList(key, items, storage = () => globalThis.localStorage) {
  if (!key) return false;
  try {
    // Only gear labels and check marks belong here, never event or contact details.
    storage().setItem(key, JSON.stringify(items.map(({ title, packed }) => ({ title, packed }))));
    return true;
  } catch { return false; }
}

export function editPackingList(items, action, index, value) {
  if (action === 'reset') return items.map(item => ({ ...item, packed: false }));
  if (action === 'restore') return starterKit();
  if (action === 'add' && items.length >= itemLimit) throw new Error('Remove an item before adding another.');
  if (action !== 'add' && !items[index]) throw new Error('This item changed. Check your list and try again.');
  if (action === 'remove') return items.filter((_, i) => i !== index);
  if (action === 'toggle') return items.map((item, i) => i === index ? { ...item, packed: !item.packed } : item);
  if (!['add', 'rename'].includes(action)) throw new Error('Choose a valid packing action.');
  const title = label(value);
  if (!title || title.length > titleLimit) throw new Error('Enter a short item name.');
  if (items.some((item, i) => (action === 'add' || i !== index) && item.title.toLowerCase() === title.toLowerCase()))
    throw new Error('That item is already on this packing list.');
  if (action === 'add') return [...items, { title, packed: false }];
  return items.map((item, i) => i === index ? { ...item, title, packed: title === item.title && item.packed } : item);
}
