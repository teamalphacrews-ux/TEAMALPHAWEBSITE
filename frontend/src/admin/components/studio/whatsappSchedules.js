import { internationalWhatsAppPhone } from '../../../utils/whatsappData.js';

export const schedules = [
  ['Online enquiries', [
    ['whatsappReply', 'Enquiry confirmation', 'Thank the client when they submit your online form.'],
    ['whatsappOwnerAlert', 'Owner alert', 'Notify you when a new enquiry arrives through the form.'],
  ]],
  ['Bookings', [
    ['whatsappWelcome', 'Booking welcome', 'Share the project Smart Link after the client accepts the first quote for a booking.'],
    ['whatsappEventReminder', 'Event reminder', 'Ask for shoot details 15 days before a linked event. Requires Smart Link chat.'],
  ]],
  ['Quotations', [
    ['whatsappQuote', 'Quote link', 'Send the current quote when you first share it. Drafts stay private.'],
    ['whatsappQuoteReminder', 'Quote follow-up', 'Follow up after 48 hours if the quote is open and reminders are on.'],
  ]],
  ['Crew & editors', [
    ['whatsappCrewAssignment', 'Event assignment', 'Notify each crew member newly assigned to a calendar event.'],
    ['whatsappEditorAssignment', 'Editing assignment', 'Notify an editor or spot editor newly assigned to a pending post-production task.'],
  ]],
  ['Invoices & payments', [
    ['whatsappInvoice', 'Invoice link', 'Send the invoice when you first share the issued document.'],
    ['whatsappInvoiceReminder', 'Invoice follow-up', 'After 48 hours if still unpaid. Skips days with a scheduled payment reminder.'],
    ['whatsappPayment', 'Payment reminders', 'Follow each invoice’s schedule. Only the outstanding instalment is requested.'],
    ['whatsappReceipt', 'Payment receipt', 'Confirm the new amount posted to the ledger during payment reconciliation.'],
  ]],
  ['Deliverables', [
    ['whatsappDelivery', 'Delivery update', 'Send the Smart Link when you publish photos, films or an album for the couple.'],
    ['whatsappDeliveryReminder', 'Album review reminder', 'Follow up once after 48 hours. Approval or a change request stops the reminder.'],
  ]],
];

const options = schedules.flatMap(([, items]) => items);
export const automationKeys = options.map(([key]) => key);
export const messageLabels = { emailReply: 'Client email', ownerAlert: 'Owner email',
  ...Object.fromEntries(options.map(([key, title]) => [key, title])) };
export const messageStates = { queued: 'Queued', sending: 'Sending', unknown: 'Check with provider',
  submitted: 'Provider accepted', sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Failed', skipped: 'Skipped' };

export function recipient(kind) {
  if (kind === 'whatsappOwnerAlert' || kind === 'ownerAlert') return 'Owner';
  if (kind === 'whatsappCrewAssignment' || kind === 'whatsappEditorAssignment') return 'Crew';
  return 'Client';
}

export function activityPath(row) {
  if (row.task) return '/admin/post-production?task=' + encodeURIComponent(row.task);
  if (row.event) return '/admin/calendar?event=' + encodeURIComponent(row.event);
  if (row.invoice) return '/admin/invoices/' + encodeURIComponent(row.invoice);
  if (row.kind === 'whatsappWelcome' && row.project) return '/admin/studio-projects/' + encodeURIComponent(row.project);
  if (row.quotation) return '/admin/quotations?quote=' + encodeURIComponent(row.quotation);
  if (row.project) return '/admin/studio-projects/' + encodeURIComponent(row.project);
  if (row.lead) return '/admin/crm?lead=' + encodeURIComponent(row.lead);
  if (row.photographer) return '/admin/crew';
  return '';
}

export function ownerReady(form) {
  return form.whatsappOwnerConsent === true && !!internationalWhatsAppPhone(form.whatsappOwnerPhone);
}

export function changeOwnerNumber(form, phone) {
  return { ...form, whatsappOwnerPhone: phone, whatsappOwnerConsent: false, whatsappOwnerAlert: false };
}

export function ownerChanged(form, draft) {
  return (form.whatsappOwnerPhone || '') !== (draft.whatsappOwnerPhone || '') ||
    !!form.whatsappOwnerConsent !== !!draft.whatsappOwnerConsent;
}

export function unavailableReason(key, channels, form, templates, saved = form) {
  if (['whatsappPayment', 'whatsappQuoteReminder', 'whatsappInvoiceReminder'].includes(key) && channels.payment === false)
    return 'Requires Plus or Pro.';
  if (['whatsappCrewAssignment', 'whatsappEditorAssignment', 'whatsappEventReminder'].includes(key) && channels.autoAssign === false)
    return 'Requires Plus or Pro.';
  if (channels.whatsappSender === false || channels.whatsappCallback === false) return 'Connect the sender and webhook first.';
  if (!channels[key] && channels.httpsLinks === false && !['whatsappReply', 'whatsappPayment', 'whatsappCrewAssignment', 'whatsappEditorAssignment'].includes(key))
    return 'Configure an HTTPS website.';
  if (!channels[key] || templates?.[key] === 'missing') return 'Configure the sender and template.';
  if (templates && templates[key] !== 'approved') return templates[key] === 'ineligible'
    ? 'Check template approval, language and fields.' : 'Template could not be verified.';
  if (['whatsappReply', 'whatsappOwnerAlert'].includes(key) && !form.enabled) return 'Open the enquiry form first.';
  if (key === 'whatsappOwnerAlert' && !ownerReady(form)) return 'Confirm your owner number first.';
  if (channels.whatsappProvider === 'telnyx' && !templates &&
      (!saved[key] || (key === 'whatsappOwnerAlert' && ownerChanged(saved, form))))
    return 'Verify the sender and templates first.';
  return '';
}

// Bulk activation needs a fresh verification. Deactivation always remains available.
export function scheduleKeys(channels, form, enabled, templates = null) {
  const next = { ...form };
  for (const key of automationKeys) {
    if (!enabled || (templates?.[key] === 'approved' && !unavailableReason(key, channels, form, templates))) next[key] = enabled;
  }
  return next;
}

// The two editors share the form version, but only submit fields they can change.
export function enquiryPreferences(form, rotate = false) {
  const { version, followUpDays, enabled, autoAssign, emailReply, ownerAlert, whatsappReply, whatsappPayment } = form;
  return { version, followUpDays, enabled, autoAssign, emailReply, ownerAlert, whatsappReply, whatsappPayment, rotate };
}

export function automationPreferences(form, draft) {
  const values = enquiryPreferences(draft);
  for (const key of automationKeys) {
    if (!!draft[key] !== !!form[key]) values[key] = !!draft[key];
  }
  if (ownerChanged(form, draft)) {
    values.whatsappOwnerConsent = ownerReady(draft);
    values.whatsappOwnerPhone = values.whatsappOwnerConsent ? internationalWhatsAppPhone(draft.whatsappOwnerPhone) : '';
    if (!values.whatsappOwnerConsent) values.whatsappOwnerAlert = false;
  }
  return values;
}
