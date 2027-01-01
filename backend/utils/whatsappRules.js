// Public switch names are stable. Provider credentials and templates stay on the server.
const rules = {
  whatsappReply: { template: 'acknowledgment', count: 1, source: 'form' },
  whatsappPayment: { template: 'payment', count: 3, source: 'instalment', feature: 'paymentReminders' },
  whatsappQuote: { template: 'quote', count: 3 },
  whatsappQuoteReminder: { template: 'quoteReminder', count: 3, feature: 'quoteReminders' },
  whatsappInvoice: { template: 'invoice', count: 3 },
  whatsappInvoiceReminder: { template: 'invoiceReminder', count: 3, feature: 'paymentReminders' },
  whatsappReceipt: { template: 'receipt', count: 4 },
  whatsappDelivery: { template: 'delivery', count: 4, source: 'delivery' },
  whatsappDeliveryReminder: { template: 'deliveryReminder', count: 4, source: 'delivery' },
  whatsappOwnerAlert: { template: 'ownerAlert', count: 2, source: 'form', audience: 'owner' },
  whatsappWelcome: { template: 'welcome', count: 2, source: 'booking' },
  whatsappCrewAssignment: { template: 'crewAssignment', count: 3, source: 'assignment', audience: 'crew', feature: 'crew' },
  whatsappEditorAssignment: { template: 'editorAssignment', count: 3, source: 'assignment', audience: 'crew', feature: 'crew' },
  whatsappEventReminder: { template: 'eventReminder', count: 3, source: 'booking', feature: 'team' },
};
const eventRules = Object.entries(rules).filter(([, rule]) => !['form', 'instalment'].includes(rule.source));
const byTemplate = new Map(Object.entries(rules).map(([key, rule]) => [rule.template, { key, ...rule }]));
module.exports = { rules, eventRules, byTemplate };
