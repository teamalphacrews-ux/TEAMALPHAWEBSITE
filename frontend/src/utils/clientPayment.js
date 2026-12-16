import { clientDashboardSummary, clientPaymentRows } from './clientDashboardData.js';

const unsafeControl = (value, multiline = false) => [...value].some(character => { const code = character.codePointAt(0); return code === 127 || (code < 32 && !(multiline && [9, 10, 13].includes(code))); });
const text = (value, limit) => typeof value === 'string' && !unsafeControl(value) ? value.trim().slice(0, limit) : '';
const bankText = value => typeof value === 'string' && !unsafeControl(value, true) ? value.trim().slice(0, 4000) : '';
export const validUpiId = value => value.length <= 100 && /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}[A-Za-z0-9]@[A-Za-z0-9][A-Za-z0-9.-]{0,30}[A-Za-z0-9]$/.test(value) && !value.includes('..');
const referenceText = value => {
  const reference = text(value, 80);
  return /^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,79}$/.test(reference) && !/^[a-f\d]{64}$/i.test(reference) ? reference : '';
};
const decimalAmount = paise => `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, '0')}`;

// iPadOS may request the desktop site. The app-specific schemes use exactly the
// same encoded parameters as the generic UPI chooser on Android.
export function upiAppLinks(upiUrl, { preview = false, device = globalThis.navigator } = {}) {
  const prefix = 'upi://pay?';
  if (preview || typeof upiUrl !== 'string' || !upiUrl.startsWith(prefix)) return [];
  const ios = /iPhone|iPad|iPod/.test(device?.userAgent) ||
    (device?.platform === 'MacIntel' && device?.maxTouchPoints > 1);
  if (!ios) return [{ label: 'Pay with UPI', url: upiUrl }];
  const query = upiUrl.slice(prefix.length);
  return [
    { label: 'PhonePe', url: 'phonepe://upi/pay?' + query },
    { label: 'Google Pay', url: 'gpay://upi/pay?' + query },
  ];
}

/** Only a public link can opt in to the test checkout. A manual transfer never confirms receipt. */
export function paymentOptions(invoice, { amountPaise, rowNumber, allowCheckout = false, fullBalance = false } = {}) {
  const result = { available: false, amountPaise: null, balancePaise: null, upiId: '', upiUrl: '', bankDetails: '', reference: '', payee: '', reason: 'invoice_unavailable' };
  if (!invoice || invoice.documentStatus !== 'Sent' || invoice.status === 'Cancelled') return result;
  if (invoice.currency !== 'INR') return { ...result, reason: 'currency_unsupported' };
  const summary = clientDashboardSummary({ project: { visibility: { showPayments: true }, invoice: { state: 'issued', document: invoice } } });
  if (!summary.payments.available || summary.payments.balance === null) return { ...result, reason: 'balance_unavailable' };
  const balancePaise = Math.round(summary.payments.balance * 100);
  if (!Number.isSafeInteger(balancePaise) || balancePaise < 0) return { ...result, reason: 'balance_unavailable' };
  result.balancePaise = balancePaise;
  if (!balancePaise) return { ...result, reason: 'paid_in_full' };
  const rows = clientPaymentRows(invoice);
  const next = rows.find(row => row.remaining > 0);
  const nextPaise = next?.remaining ?? balancePaise;
  const selected = amountPaise === undefined ? (fullBalance ? balancePaise : nextPaise) : amountPaise;
  if (!Number.isSafeInteger(selected) || selected <= 0) return { ...result, reason: 'invalid_amount' };
  if (selected > balancePaise) return { ...result, reason: 'amount_exceeds_balance' };
  // A Smart Link refresh can settle the selected row while the payment dialog
  // is open. The same amount might still fit the overall balance.
  if (rowNumber !== undefined && !rows.some(row => row.number === rowNumber && row.remaining === selected)) {
    return { ...result, reason: 'instalment_changed' };
  }
  result.amountPaise = selected;
  result.reference = referenceText(invoice.documentNumber);
  result.payee = text(invoice.studio?.name, 120);
  const methods = Array.isArray(invoice.acceptedPaymentMethods) ? invoice.acceptedPaymentMethods : [];
  if (methods.includes('BANKING')) result.bankDetails = bankText(invoice.studio?.bankDetails);
  const upi = typeof invoice.studio?.upiId === 'string' ? invoice.studio.upiId.trim() : '';
  const acceptsUpi = methods.some(method => ['UPI', 'G-pay'].includes(method));
  if (acceptsUpi && validUpiId(upi) && result.payee && result.reference) {
    result.upiId = upi;
    const fields = [['pa', upi], ['pn', result.payee], ['am', decimalAmount(selected)], ['cu', 'INR'], ['tn', result.reference]];
    result.upiUrl = 'upi://pay?' + fields.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
  }
  const testEnabled = allowCheckout && acceptsUpi && invoice.status === 'Pending' && invoice.razorpayTest === true && balancePaise >= 100;
  result.razorpayTest = testEnabled && selected >= 100 && (rowNumber === undefined || rowNumber === next?.number) &&
    (selected === nextPaise || selected === balancePaise);
  result.canChooseBalance = testEnabled && amountPaise === undefined && nextPaise < balancePaise;
  result.available = Boolean(result.razorpayTest || result.canChooseBalance || result.upiUrl || result.bankDetails);
  result.reason = result.available ? '' : testEnabled ? 'next_payment_only' : 'payment_methods_unavailable';
  return result;
}
