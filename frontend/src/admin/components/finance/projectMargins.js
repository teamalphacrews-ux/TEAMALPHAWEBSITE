const key = value => String(value?._id ?? value ?? '');
const amount = value => Number.isSafeInteger(value) && value >= 0;

// Use the server's reconciled booking/invoice pairs. Adding bookings, invoice
// payments and income entries together would count the same transfer repeatedly.
function eligible(match) {
  const { margin, total, bookingPaid, invoicePaid, ledgerPaid } = match;
  return !match.issue && match.draft === false && match.bookingId && match.invoiceId && match.projectId &&
    margin && key(margin.projectId) === key(match.projectId) && total > 0 &&
    [total, bookingPaid, invoicePaid, ledgerPaid, margin.tax, margin.pending, margin.paid, margin.count].every(amount) &&
    bookingPaid <= total && invoicePaid <= total && ledgerPaid <= Math.max(bookingPaid, invoicePaid) &&
    margin.tax <= total && amount(margin.paid + margin.pending) &&
    Boolean(margin.count) === Boolean(margin.paid + margin.pending) &&
    margin.net === total - margin.tax - margin.paid - margin.pending;
}

function uniqueKeys(matches, field) {
  const seen = new Set(), duplicates = new Set();
  for (const match of matches) {
    const value = key(match[field]);
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  return value => !duplicates.has(key(value));
}

// Partial crew payouts already split the fee into paid and pending expenses.
// Break those rows down by category without re-adding their original fee.
function projectCosts(entries) {
  const byProject = new Map();
  for (const entry of entries) {
    const project = key(entry.studioProjectId);
    if (!project || entry.type !== 'expense' || !['Paid', 'Pending'].includes(entry.status)) continue;
    if (!byProject.has(project)) byProject.set(project, { categories: new Map(), count: 0 });
    const stored = byProject.get(project);
    const paise = Math.round(entry.amount * 100);
    if (!Number.isSafeInteger(paise) || paise <= 0 || paise / 100 !== entry.amount ||
        (entry.category != null && typeof entry.category !== 'string')) {
      stored.invalid = true;
      continue;
    }
    stored.count++;
    const { categories } = stored;
    const name = entry.category?.trim() || 'Other';
    const cost = categories.get(name) || { name, paid: 0, pending: 0 };
    cost[entry.status === 'Paid' ? 'paid' : 'pending'] += paise;
    categories.set(name, cost);
  }
  return byProject;
}

export function projectProfitability({ matches, entries, projects, leads }) {
  const directory = new Map(projects.map(project => [key(project), project]));
  const bookings = new Map(leads.map(lead => [key(lead), lead]));
  const expenses = projectCosts(entries);
  const unique = ['projectId', 'invoiceId', 'bookingId'].map(field => {
    const check = uniqueKeys(matches, field);
    return match => check(match[field]);
  });
  const rows = [];
  for (const match of matches) {
    if (!eligible(match) || !unique.every(check => check(match))) continue;
    const project = directory.get(key(match.projectId));
    const booking = bookings.get(key(match.bookingId));
    const { paid, pending, tax, count, net } = match.margin;
    const beforeTax = match.total - tax;
    const breakdown = expenses.get(key(match.projectId));
    const costs = [...(breakdown?.categories.values() || [])];
    // Hide an incomplete category breakdown, keeping the server totals intact.
    const complete = !breakdown?.invalid && (breakdown?.count || 0) === count && ['paid', 'pending'].every(field =>
      costs.reduce((sum, cost) => sum + cost[field], 0) === match.margin[field]);
    rows.push({
      match, projectName: project?.name, name: project?.name || match.name || 'Project', date: booking?.eventDate || project?.startDate,
      billed: match.total, beforeTax, tax, balance: match.total - match.invoicePaid, received: match.ledgerPaid, paid, pending,
      contribution: count ? net : null, cash: match.ledgerPaid - paid,
      review: match.bookingPaid !== match.invoicePaid || match.ledgerPaid !== match.invoicePaid,
      costs: complete ? costs : [],
    });
  }
  rows.sort((a, b) => (a.contribution ?? Infinity) - (b.contribution ?? Infinity) || a.name.localeCompare(b.name));
  return { rows, excluded: matches.length - rows.length };
}

export function projectTotals(rows) {
  const totals = {};
  for (const field of ['billed', 'balance', 'tax', 'received', 'paid', 'pending', 'beforeTax', 'contribution', 'cash']) {
    let total = 0;
    for (const row of rows) {
      if (row[field] === null || !Number.isSafeInteger(total + row[field])) {
        total = null;
        break;
      }
      total += row[field];
    }
    totals[field] = total;
  }
  return totals;
}

export function unlinkedBookings(leads, matches) {
  const linked = new Set(matches.map(match => key(match.bookingId)));
  return leads.filter(lead => lead.status === 'Converted' && !linked.has(key(lead))).length;
}
