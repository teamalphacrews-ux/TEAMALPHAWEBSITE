import { quotationExpiryTime, quotationStatus } from '../../utils/quotationStatus.js';

export const QUOTATION_STATUSES = ['Draft', 'Open', 'Accepted', 'Expired', 'Declined', 'Cancelled', 'Archived'];

export function quoteDateOnly(value) {
  if (value == null || value === '') return '';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : '';
}

export function quoteReference(quote) {
  return quote.documentNumber || String(quote._id ?? '').slice(-6).toUpperCase() || 'New';
}

export function quoteDeadlineDay(quote) {
  return quote.expiryEnabled === false ? '' : quoteDateOnly(quote.validUntil);
}

const quoteDayFormatter = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});

export function formatQuoteDay(value) {
  const day = quoteDateOnly(value);
  return day ? quoteDayFormatter.format(new Date(day + 'T12:00:00Z')) : '—';
}

const searchText = value => String(value ?? '').trim().replace(/\s+/g, ' ')
  .normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').toLowerCase();

function compareKnown(a, b, direction) {
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    return Number(Number.isFinite(b)) - Number(Number.isFinite(a));
  }
  return direction * (a - b);
}

function updatedTime(quote) {
  const updatedAt = Date.parse(quote.updatedAt);
  return Number.isFinite(updatedAt) ? updatedAt : Date.parse(quote.createdAt);
}

function quoteAmount({ totalPaise }) {
  return totalPaise == null || totalPaise === '' ? NaN : Number(totalPaise);
}

export function buildQuotationRegister(quotes, { query = '', status = 'All', sort = 'newest', now = Date.now() } = {}) {
  const counts = Object.fromEntries(QUOTATION_STATUSES.map(value => [value, 0]));
  counts.All = quotes.length;
  const term = searchText(query);
  const rows = [];

  for (const quote of quotes) {
    const lifecycle = quotationStatus(quote, now);
    if (Object.hasOwn(counts, lifecycle) && lifecycle !== 'All') counts[lifecycle]++;
    if (status !== 'All' && lifecycle !== status) continue;
    if (term && !searchText([quote.clientName, quoteReference(quote), quote.title].join(' ')).includes(term)) continue;
    rows.push({ quote, status: lifecycle });
  }

  rows.sort(({ quote: a }, { quote: b }) => {
    const newest = () => compareKnown(updatedTime(a), updatedTime(b), -1);
    if (sort === 'amount') return compareKnown(quoteAmount(a), quoteAmount(b), -1) || newest();
    if (sort === 'deadline') return compareKnown(quotationExpiryTime(a), quotationExpiryTime(b), 1) || newest();
    return newest();
  });

  return { rows, counts };
}
