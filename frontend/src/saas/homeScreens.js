// Boolean modes belong to the original, noncommercial tour. Named modes
// always use the current commercial build, including the native client views.
export const homeMedia = '/assets/studio-x-os/screens/home-20261215/';
const openingMedia = '/assets/studio-x-os/screens/home-opening-20261215/';
export const visionMedia = '/assets/studio-x-os/screens/home-vision-20261223/';
const clientScreens = new Set(['smartLink', 'sharedQuote', 'clientQuote', 'clientInvoice', 'clientPayments', 'clientDelivery']);
const refreshedScreens = new Set([
  'overview', 'projects', 'project', 'enquiries', 'quotes', 'invoices', 'calendar', 'finance', 'team-chat', 'tasks', 'shoot',
]);
const captureRevision = '?v=20261228';

function revision(key) {
  if (key === 'whatsapp') return '?v=20261229';
  if (refreshedScreens.has(key)) return captureRevision;
  if (key === 'smartLink' || key === 'sharedQuote') return '?v=4';
  return clientScreens.has(key) ? '?v=3' : '?v=2';
}
export const hasVisionCapture = key => key !== 'publicInvoice';

export function captureMode(key, mode) {
  return hasVisionCapture(key) ? mode : 'document';
}

function imageName(key, device, mode) {
  const tone = captureMode(key, mode);
  return key + (tone === 'dark' || tone === 'light' ? '-' + tone : '') + '-' + device;
}

export function homeImage(key, device, mode = false) {
  if (typeof mode === 'string') return visionMedia + imageName(key, device, mode) + '.webp' + revision(key);
  return homeMedia + key + (mode ? '-dark' : '') + '-' + device + '.webp';
}

export function overviewVideo(mode) {
  const suffix = mode === 'light' || mode === 'dark' ? '-' + mode : '';
  return (mode ? visionMedia : homeMedia) + 'overview-demo' + suffix + '.mp4' + (mode ? captureRevision : '');
}

const heroCaptures = {
  desktop: new Set(['overview', 'calendar', 'smartLink']),
  phone: new Set(['overview', 'project', 'shoot', 'clientDelivery']),
};

// The hero displays a scaled pair of devices. The full captures stay available
// to the workspace tour and zoom views.
export function heroImageSet(key, device, mode) {
  if (typeof mode !== 'string' || !heroCaptures[device]?.has(key)) return undefined;
  const widths = device === 'desktop' ? [480, 960, 1440, 2160] : [256, 480, 786];
  const stem = visionMedia + imageName(key, device, mode);
  return widths.map((width, index) => {
    const suffix = index === widths.length - 1 ? '' : '-' + width;
    return stem + suffix + '.webp' + revision(key) + ' ' + width + 'w';
  }).join(', ');
}

export const openingScreens = [
  { key: 'overview', title: 'Overview', alt: 'Studio overview with open enquiries, booked projects, sessions and pending tasks', dark: true },
  { key: 'project', title: 'Projects', alt: 'A booked wedding with its next step, crew count and shoot schedule', position: 'near-left' },
  { key: 'finance', title: 'Finance', alt: 'Studio finance and booking payments', position: 'near-right' },
  { key: 'calendar', title: 'Calendar', alt: 'Studio shoot calendar', position: 'far-left', tablet: true },
  { key: 'tasks', title: 'Tasks', alt: 'Production tasks and upcoming deadlines', position: 'far-right', tablet: true },
];

export const openingHandsetSizes = '(max-width: 700px) clamp(143px, min(21.75svh, 51.9vw), 245px), min(18.2vw, 225px, max(155px, 22.5svh))';
export function openingImageSet(key, device, mode = false) {
  const commercial = typeof mode === 'string';
  // Calendar and Tasks have thumbnail variants for tablet only.
  if (commercial && device === 'phone' && openingScreens.some(screen => screen.key === key && screen.tablet)) return undefined;
  const name = commercial ? visionMedia + imageName(key, device, mode)
    : openingMedia + key + (mode ? '-dark' : '') + '-' + device;
  const [small, medium, full] = device === 'tablet' ? [320, 560, 1230] : [256, 480, 786];
  const variant = width => name + '-' + width + '.webp' + (commercial ? revision(key) : '') + ' ' + width + 'w';
  return [variant(small), variant(medium), homeImage(key, device, mode) + ' ' + full + 'w'].join(', ');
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
    ['invoice', 'Invoice editor', 'Check line items, payment dates and the remaining balance.'],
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
    ['whatsapp', 'WhatsApp', 'Choose from 14 automations for couples, owners and crew. A configured WhatsApp Business sender, approved templates and recipient permission are required.'],
    ['drafts', 'Offline drafts', 'Find device copies of work you have saved locally.'],
    ['set-backups', 'Data management', 'Review backup and recovery options for your studio.'],
    ['activity', 'Activity', 'Look back at the latest changes in the workspace.'],
  ]],
];
export const screens = screenGroups.flatMap(([, items]) => items);

// Team chat ships in the commercial workspace and has its own sample thread.
export const commercialScreenGroups = screenGroups.map(([group, entries]) =>
  group === 'Shoot & delivery' ? [group, [...entries,
    ['team-chat', 'Team chat', 'Coordinate the shoot, review the call sheet and schedule a crew meeting.'],
  ]] : [group, entries]);
