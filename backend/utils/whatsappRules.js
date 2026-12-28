// Public switch names are stable. Provider credentials and templates stay on the server.
const rules = {
  whatsappReply: { template: 'acknowledgment', count: 1 },
  whatsappPayment: { template: 'payment', count: 3, feature: 'paymentReminders' },
  whatsappQuote: { template: 'quote', count: 3 },
  whatsappQuoteReminder: { template: 'quoteReminder', count: 3, feature: 'quoteReminders' },
  whatsappInvoice: { template: 'invoice', count: 3 },
  whatsappInvoiceReminder: { template: 'invoiceReminder', count: 3, feature: 'paymentReminders' },
  whatsappReceipt: { template: 'receipt', count: 4 },
  whatsappDelivery: { template: 'delivery', count: 4 },
  whatsappDeliveryReminder: { template: 'deliveryReminder', count: 4 },
};
const eventRules = Object.entries(rules).slice(2);
const byTemplate = new Map(Object.entries(rules).map(([key, rule]) => [rule.template, { key, ...rule }]));
module.exports = { rules, eventRules, byTemplate };
