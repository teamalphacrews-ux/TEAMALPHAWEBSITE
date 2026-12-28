export const sourceOf = lead => lead.source || 'Not recorded';

export function sourceReport(leads) {
  const rows = new Map();
  for (const lead of leads) {
    const source = sourceOf(lead);
    const row = rows.get(source) || { source, count:0, booked:0, open:0 };
    row.count++;
    if (lead.status === 'Converted') row.booked++;
    else if (lead.status !== 'Archived') row.open++;
    rows.set(source,row);
  }
  return [...rows.values()].sort((a,b) => b.booked - a.booked || b.count - a.count || a.source.localeCompare(b.source))
    .map(row => ({ ...row, rate:Math.round(1000 * row.booked / row.count) / 10 }));
}

export function salesQueue(leads, view, id) {
  if (view === 'mine') return leads.filter(lead => id && lead.salesOwner === id);
  if (view === 'unassigned') return leads.filter(lead => !lead.salesOwner);
  return leads;
}
