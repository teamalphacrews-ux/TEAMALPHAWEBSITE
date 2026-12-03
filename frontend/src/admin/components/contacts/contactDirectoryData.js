const alphabetical = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
const text = value => String(value ?? '').trim().replace(/\s+/g, ' ');

export function contactNameValue(contact) {
  const fullName = [text(contact.firstName), text(contact.lastName)].filter(Boolean).join(' ');
  return fullName || text(contact.name) || text(contact.fullName) || text(contact.company) || text(contact.email);
}

export const contactDisplayName = contact => contactNameValue(contact) || 'Unnamed contact';

export function contactDirectoryType(contact) {
  const value = text(contact.contactType).toLowerCase();
  if (!value || value === 'client') return 'Client';
  if (value === 'lead') return 'Lead';
  return 'Other';
}

function searchText(value) {
  return text(value).normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').toLowerCase();
}

function compareCreated(a, b, ascending) {
  const first = a.createdAt ? new Date(a.createdAt).getTime() : NaN;
  const second = b.createdAt ? new Date(b.createdAt).getTime() : NaN;
  if (!Number.isFinite(first)) return Number(Number.isFinite(second));
  if (!Number.isFinite(second)) return -1;
  return ascending ? first - second : second - first;
}

export function buildContactDirectory(contacts = [], { query = '', type = 'All', sort = 'name' } = {}) {
  const counts = { All: contacts.length, Client: 0, Lead: 0, Other: 0 };
  const search = searchText(query);
  const phoneDigits = /^[\d\s+().-]+$/.test(search) ? search.replace(/\D/g, '') : '';
  const visible = [];
  for (const contact of contacts) {
    const directoryType = contactDirectoryType(contact);
    counts[directoryType]++;
    if (type !== 'All' && directoryType !== type) continue;
    if (search) {
      const fields = [contactDisplayName(contact), contact.email, contact.phone, contact.company];
      const matchesPhone = phoneDigits && text(contact.phone).replace(/\D/g, '').includes(phoneDigits);
      if (!matchesPhone && !fields.some(field => searchText(field).includes(search))) continue;
    }
    visible.push(contact);
  }
  if (sort === 'recent' || sort === 'oldest') {
    visible.sort((a, b) => compareCreated(a, b, sort === 'oldest'));
  } else {
    visible.sort((a, b) => alphabetical.compare(contactDisplayName(a), contactDisplayName(b)));
  }
  return { visible, counts };
}
