// Only consider the active customer's event type and creative brief.
// Never infer a budget from free text or send enquiries to a recommendation API.
const terms = [
  ['Photo', /\b(?:photos?|photography|photographer|portraits?)\b/i],
  ['Film', /\b(?:films?|cinematography|videos?|videography|cinematic)\b/i],
  ['Album', /\b(?:albums?|photobooks?)\b/i],
  ['Drone', /\b(?:drone|aerial)\b/i],
];
const eventPattern = /\b(pre[- ]?wedding|wedding|engagement|sangeet|family|portrait|brand|maternity|birthday|newborn)\b/i;
const eventOf = value => String(value || '').toLowerCase().match(eventPattern)?.[1].replace(/[ -]/g, '');
export function suggestQuoteTemplate(lead, templates) {
  if (!lead || ['Archived','Converted'].includes(lead.status) || !Array.isArray(templates)) return null;
  const event = eventOf(lead.eventType);
  if (!event) return null;
  const requested = terms.filter(([, pattern]) => pattern.test(lead.remarks || ''));
  let best = null;
  for (const template of templates) {
    if (template.archived || !template.items?.length || !template.name) continue;
    // A generic default document title alone is weak evidence for a match.
    const nameEvent = eventOf(template.name);
    const lines = template.items.map(item => [item.title, item.description].join(' ')).join(' ');
    if ((nameEvent || eventOf(lines)) !== event) continue;
    const services = requested.filter(([, pattern]) => pattern.test(lines)).map(([label]) => label);
    if (requested.length && !services.length) continue;
    const subtotal = template.items.reduce((sum, item) => sum + item.quantity * item.unitPricePaise, 0);
    if (!Number.isSafeInteger(subtotal) || subtotal <= 0) continue;
    if (!best || services.length > best.services.length) best = { template, services, subtotal };
  }
  return best;
}
