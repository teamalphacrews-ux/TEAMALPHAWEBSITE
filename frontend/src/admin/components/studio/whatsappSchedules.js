export const schedules = [
  ['Enquiries', [
    ['whatsappReply', 'Enquiry confirmation', 'Thank the client when they submit your online form.'],
  ]],
  ['Quotations', [
    ['whatsappQuote', 'Quote link', 'Send the current quote when you first share it. Drafts stay private.'],
    ['whatsappQuoteReminder', 'Quote follow-up', 'After 48 hours if still open and reminders are on for that quote.'],
  ]],
  ['Invoices & payments', [
    ['whatsappInvoice', 'Invoice link', 'Send the invoice when you first share the issued document.'],
    ['whatsappInvoiceReminder', 'Invoice follow-up', 'After 48 hours if still unpaid. Skips days with a scheduled payment reminder.'],
    ['whatsappPayment', 'Payment reminders', 'Follow each invoice’s schedule. Only the outstanding instalment is requested.'],
    ['whatsappReceipt', 'Payment receipt', 'Confirm the amount newly posted to the ledger during payment reconciliation.'],
  ]],
  ['Deliverables', [
    ['whatsappDelivery', 'Delivery update', 'Send the Smart Link when you publish photos, films or an album for the couple.'],
    ['whatsappDeliveryReminder', 'Album review reminder', 'Follow up once after 48 hours. Approval or a change request stops the reminder.'],
  ]],
];

export const messageLabels = { emailReply: 'Client email', ownerAlert: 'Owner alert',
  ...Object.fromEntries(schedules.flatMap(([,items]) => items.map(([key,title]) => [key,title]))) };
export const messageStates = { queued: 'Queued', sending: 'Sending', unknown: 'Check with provider',
  submitted: 'Provider accepted', sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Failed', skipped: 'Skipped' };

export function activityPath(row) {
  if (row.task) return '/admin/post-production?task=' + row.task;
  if (row.invoice) return '/admin/invoices/' + row.invoice;
  if (row.quotation) return '/admin/quotations?quote=' + row.quotation;
  return '/admin/crm?lead=' + row.lead;
}

export function canEnable(channels, form, key, templates) {
  if (!channels[key] || (key === 'whatsappReply' && !form.enabled)) return false;
  return templates ? templates[key] === 'approved' : channels.whatsappProvider !== 'telnyx';
}

export function scheduleKeys(channels, form, enabled, templates = null) {
  const next = { ...form };
  for (const [,items] of schedules) for (const [key] of items) {
    if (!enabled || canEnable(channels, form, key, templates)) next[key] = enabled;
  }
  return next;
}
