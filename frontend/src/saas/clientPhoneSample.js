import { clientDashboardSummary, clientPaymentRows } from '../utils/clientDashboardData.js';

// The same fictional wedding as the public phone captures. Use the sample's
// date throughout so an instalment never changes status as real time passes.
const asOf = new Date('2026-12-23T06:00:00Z');
export const services = [
  ['Wedding photography', 160000],
  ['Cinematic wedding film', 100000],
  ['Fine art album', 20000],
];
const total = services.reduce((sum, [, price]) => sum + price, 0);

export const sampleQuote = {
  studio: { name: 'Luma Studio · Sample' },
  clientName: 'Anika & Rohan', title: 'Your wedding collection',
  documentNumber: 'Q-26001', status: 'Accepted', acceptedAt: '2026-12-06',
  currency: 'INR', totalPaise: total * 100,
};
const invoice = {
  documentNumber: 'INV-26001', documentStatus: 'Sent', status: 'Pending',
  currency: 'INR', total, advancePaid: 84000, paymentScheduleEnabled: true,
  paymentSchedule: [
    { label: 'Booking', amountPaise: 8400000, dueDate: '2026-12-08' },
    { label: 'Gallery preview', amountPaise: 11200000, dueDate: '2026-12-30' },
    { label: 'Final delivery', amountPaise: 8400000, dueDate: '2027-01-20' },
  ],
};
export const deliveries = [
  { title: 'Wedding photographs', stage: 'In review', dueDate: '2026-12-30' },
  { title: 'Cinematic wedding film', stage: 'Editing', dueDate: '2027-01-12' },
  { title: 'Fine art album', stage: 'Not started', dueDate: '2027-01-20' },
  { title: 'First look portraits', stage: 'Delivered', dueDate: '2026-12-21' },
];
export const sampleSummary = clientDashboardSummary({
  quote: sampleQuote, now: asOf,
  project: { invoice: { state: 'issued', document: invoice }, production: { state: 'in_progress', deliveries } },
});
export const instalments = clientPaymentRows(invoice, asOf);
