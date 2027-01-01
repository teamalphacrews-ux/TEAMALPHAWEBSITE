// Use the same fictional couple, package and milestones as the Smart Link demo.
// The only editable choice is the optional album. Nothing leaves React state.
import { sampleQuote, services, instalments, deliveries } from './clientPhoneSample.js';

export const firstStep = { phase: 'enquiry', album: true };
const order = ['enquiry', 'quote', 'draft', 'issued', 'received', 'published'];
export const portraits = deliveries.find(item => item.stage === 'Delivered');
export const albumItem = services.find(([name]) => name === 'Fine art album');

export function changeWedding(state, action) {
  const index = order.indexOf(state.phase);
  if (action === 'reset') return firstStep;
  if (action === 'album' && index === 0) return { ...state, album: !state.album };
  if (action === 'back' && index > 0) return { ...state, phase: order[index - 1] };
  // A repeated click on the previous action cannot also confirm the next one.
  if (index >= 0 && action === order[index + 1] && action) return { ...state, phase: action };
  return state;
}

export function weddingSummary({ phase, album }) {
  const items = services.filter(item => album || item !== albumItem);
  const total = items.reduce((sum, [, price]) => sum + price * 100, 0);
  let left = total;
  const schedule = instalments.map(({ label, amountPaise, dueDate }, index) => {
    const amount = index === instalments.length - 1 ? left : Math.floor(total * amountPaise / sampleQuote.totalPaise);
    left -= amount;
    return { label, amount, dueDate };
  });
  const paid = phase === 'received' || phase === 'published' ? schedule[0].amount : 0;
  return { items, total, schedule, paid, balance: total - paid, delivered: phase === 'published' };
}
