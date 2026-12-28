import { sortSidebarItems } from '../../../utils/sidebarOrder.js';
import { studioText } from '../../../utils/studioTranslations.js';

// Search vocabulary only. The caller supplies every destination and permission.
const aliases = {
  Overview: 'dashboard summary',
  Enquiries: 'leads crm follow-up follow up inquiries',
  Contacts: 'clients address book',
  Quotations: 'quotes proposals estimates pricing',
  Finance: 'invoices payments expenses',
  Email: 'gmail mail inbox',
  'Team chat': 'internal messages channels direct meetings calls',
  'Client support': 'chat messages',
  'Crew & scheduling': 'team photographers',
  Tasks: 'post production editing delivery',
  Calendar: 'shoots events dates',
  'Team & access': 'permissions users',
  Settings: 'profile configuration preferences appearance notifications sound',
};

export function findMenuPages(sections, { sidebarSort, sidebarOrder, language }, query = '') {
  const term = query.trim().replace(/\s+/g, ' ').toLowerCase();
  const matches = ({ name, label }) => !term || [name, label ?? studioText(language, name), aliases[name]]
    .some(text => text?.toLowerCase().includes(term));
  const seen = new Set();
  return sections.flatMap(section => {
    const showAll = matches(section);
    const pages = section.items.filter(item => {
      if (!item.path || seen.has(item.path) || (!showAll && !matches(item))) return false;
      seen.add(item.path);
      return true;
    });
    if (!pages.length) return [];
    return [{ ...section, items: sortSidebarItems(pages, sidebarSort, sidebarOrder, language) }];
  });
}
