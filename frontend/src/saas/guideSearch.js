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
