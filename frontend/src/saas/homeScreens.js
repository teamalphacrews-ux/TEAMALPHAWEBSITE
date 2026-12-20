export const homeMedia = '/assets/studio-x-os/screens/home-20261215/';
export const homeImage = (key, device, dark = false) => homeMedia + key + (dark ? '-dark' : '') + '-' + device + '.webp';

const openingMedia = '/assets/studio-x-os/screens/home-opening-20261215/';
export const openingHandsetSizes = '(max-width: 700px) clamp(143px, min(21.75svh, 51.9vw), 245px), min(18.2vw, 225px, max(155px, 22.5svh))';
export function openingImageSet(key, device, dark = false) {
  const name = key + (dark ? '-dark' : '') + '-' + device;
  const [small, medium, full] = device === 'tablet' ? [320, 560, 1230] : [256, 480, 786];
  return [
    openingMedia + name + '-' + small + '.webp ' + small + 'w',
    openingMedia + name + '-' + medium + '.webp ' + medium + 'w',
    homeImage(key, device, dark) + ' ' + full + 'w',
  ].join(', ');
}

// Original captures of the same sample workspace on each device, in tour order.
export const screenGroups = [
  ['Studio', [
    ['overview', 'Overview', 'See today’s shoots, open tasks and upcoming payments together.'],
    ['enquiries', 'Enquiries', 'Follow a new enquiry from the first conversation to a booking.'],
    ['contacts', 'Contacts', 'Find a client and pick up where you left off.'],
    ['contactNew', 'Add a contact', 'Save contact details when someone gets in touch.'],
    ['contact', 'Client details', 'See bookings, conversations and sessions for one client.'],
    ['projects', 'Projects', 'See which weddings and events are coming up.'],
    ['project', 'Project details', 'Bring the schedule, documents, crew and next steps together for one job.'],
  ]],
  ['Quotes & payments', [
    ['quotes', 'Quotations', 'Check which proposals are still waiting for a reply.'],
    ['quoteNew', 'Start a quote', 'Start from a saved package or build a new quotation.'],
    ['quote', 'Quote editor', 'Set coverage, deliverables and pricing before sharing the quote.'],
    ['invoices', 'Invoices', 'Check which invoices have been issued and what clients still owe.'],
    ['invoice', 'Invoice editor', 'Review the payment schedule before issuing an invoice.'],
    ['finance', 'Finance', 'Check deposits, outstanding balances and studio expenses.'],
  ]],
  ['Shoot & delivery', [
    ['calendar', 'Calendar', 'See your consultations and sessions alongside the crew schedule.'],
    ['crew', 'Crew', 'Check the team’s availability before assigning a shoot.'],
    ['shoot', 'Shoot day', 'Check the schedule and handover details on location.'],
    ['tasks', 'Production', 'Follow each edit from assignment through review.'],
    ['project-delivery', 'Delivery', 'Check off the photographs, films and albums promised to the client.'],
  ]],
  ['Client experience', [
    ['smartLink', 'Client Smart Link', 'See the project as the couple sees it.'],
    ['sharedQuote', 'Proposal', 'A client can review the proposal from their private link.'],
    ['clientQuote', 'Accepted quote', 'Keep the agreed package on hand after acceptance.'],
    ['clientInvoice', 'Client invoice', 'Clients can find issued invoices alongside the original quote.'],
    ['publicInvoice', 'Invoice document', 'The studio’s document design carries through to the payment details.'],
    ['clientPayments', 'Payment schedule', 'Clients can check the next instalment and its due date.'],
    ['clientDelivery', 'Delivery updates', 'Show clients the progress your team has shared with them.'],
    ['support', 'Client support', 'Keep a client’s messages with their project.'],
  ]],
  ['Workspace settings', [
    ['team', 'Team access', 'Choose which areas of the business each team member can access.'],
    ['settings', 'Settings', 'Choose studio defaults and personal preferences.'],
    ['set-branding', 'Branding', 'Set up the identity your clients see on documents.'],
    ['set-notifications', 'Reminders', 'Choose how to hear about upcoming work and updates.'],
    ['integrations', 'Integrations', 'Review the services available to connect to your studio.'],
    ['email', 'Email', 'See the setup steps for your studio inbox.'],
    ['whatsapp', 'WhatsApp', 'Open WhatsApp to share links from your own number.'],
    ['drafts', 'Offline drafts', 'Find device copies of work you have saved locally.'],
    ['set-backups', 'Data management', 'Review backup and recovery options for your studio.'],
    ['activity', 'Activity', 'Look back at the latest changes in the workspace.'],
  ]],
];
export const screens = screenGroups.flatMap(([, items]) => items);
