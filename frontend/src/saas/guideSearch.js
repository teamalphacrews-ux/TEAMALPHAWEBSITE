// The downloaded HTML and the interactive guide must describe the same page.
const titles = {
  'getting-started': 'How to set up your photography studio',
  'overview-appearance': 'Customise your studio dashboard',
  contacts: 'Manage photography clients and contacts',
  enquiries: 'Track photography enquiries and follow-ups',
  'projects-crew': 'Manage photography projects and crew',
  quotations: 'How to create and share a photography quotation',
  invoices: 'How to issue a photography invoice',
  'payment-schedules': 'Set invoice instalments and record payments',
  'client-smart-link': 'Share quotes and updates with a Client Smart Link',
  'client-guide': 'How to use your photographer’s Smart Link',
  'post-production-delivery': 'Track photo editing and album delivery',
  'calendar-shoot-day': 'Schedule photo shoots and plan shoot day',
  finance: 'Track studio expenses and client payments',
  'team-access': 'Set up studio team access and invitations',
  'studio-settings': 'Set studio branding, UPI and bank details',
  'client-support': 'Reply to client questions about a project',
  email: 'Check Gmail availability for your studio',
  whatsapp: 'Share client links through WhatsApp',
  'integrations-ai': 'Draft studio messages with ChatGPT or Claude',
  backups: 'Track footage and manage studio backups',
  'offline-drafts-activity': 'Recover offline drafts and review studio activity',
  troubleshooting: 'Troubleshoot studio access and connections',
};

export function guideMetadata(guide) {
  if (!guide) return {
    title: 'Photography Studio Software Guides · Studio X OS',
    description: 'Learn how to manage photography enquiries, clients, quotes, invoices, bookings and delivery in Studio X OS.',
  };
  return { title: (titles[guide.slug] || guide.title) + ' · Studio X OS', description: guide.summary };
}

// Match only the public content included in this deployment.
const synonyms = {
  forgot: 'forgotten', bookings: 'booking', opening: 'open', gst: 'gstin',
  organise: 'organize', rearrange: 'reorder', move: 'reorder',
  mobile: 'phone', smartphone: 'phone', iphone: 'phone',
  tiles: 'tile', shortcuts: 'shortcut', alerts: 'alert', sounds: 'sound', notifications: 'notification',
  quotation: 'quote', quotations: 'quote', quotes: 'quote',
  instalments: 'instalment', installment: 'instalment', installments: 'instalment',
  inquiry: 'enquiry', inquiries: 'enquiry', enquiries: 'enquiry', leads: 'enquiry', lead: 'enquiry',
  invoices: 'invoice', customer: 'client', customers: 'client', clients: 'client',
  tickets: 'ticket', tasks: 'task', projects: 'project', payments: 'payment', meetings: 'meeting',
  csl: 'smartlink', mute: 'quiet', silent: 'quiet',
};
const fillers = new Set('a an am and are can could do does for from how i in is it me my of on our please should the to we what where with you why option working not'.split(' '));
function words(value) {
  const terms = String(value).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\bsmart\s+link\b/g, 'smartlink').match(/[\p{L}\p{N}]+/gu) || [];
  return terms.map(term => Object.hasOwn(synonyms, term) ? synonyms[term] : term);
}

export function createGuideSearch(guides, categories) {
  const index = guides.map(guide => {
    const sections = guide.sections.map(section => ({
      section,
      heading: new Set(words(section.title)),
      terms: new Set(words([section.title, ...(section.paragraphs || []), ...(section.tips || []),
        ...(section.steps || []).flatMap(step => [step.title, step.body]), section.screenshot?.caption].join(' '))),
    }));
    const metadata = words([guide.title, guide.summary, categories.find(item => item.id === guide.category)?.title,
      ...(guide.prerequisites || []), ...(guide.outcome || [])].join(' '));
    return { guide, sections, heading: new Set(words(guide.title)), terms: new Set([...metadata, ...sections.flatMap(item => [...item.terms])]) };
  });
  return (query, category = 'all') => {
    const tokens = words(query.trim().slice(0, 240));
    const keywords = tokens.filter(term => !fillers.has(term));
    const search = keywords.length ? keywords : tokens;
    const matches = terms => search.every(term => terms.has(term) ||
      (term.length >= 3 && [...terms].some(word => word.startsWith(term))));
    // A direct match in a section heading beats scattered mentions across a guide.
    const relevance = heading => search.reduce((score, term) => score + Number(heading.has(term)), 0);
    const passwordReset = search.includes('password') && search.some(term => ['reset', 'forgotten'].includes(term));
    return index.filter(({ guide, terms }) => (category === 'all' || guide.category === category)
        && (!passwordReset || guide.slug !== 'backups') && matches(terms))
      .map(({ guide, sections, heading }) => {
        const best = search.length ? sections.filter(item => matches(item.terms))
          .sort((a, b) => relevance(b.heading) - relevance(a.heading))[0] : null;
        const rank = relevance(heading) * 2 + (best ? 1 + relevance(best.heading) * 3 : 0);
        return { ...guide, rank, match: best?.section };
      }).sort((a, b) => b.rank - a.rank);
  };
}
