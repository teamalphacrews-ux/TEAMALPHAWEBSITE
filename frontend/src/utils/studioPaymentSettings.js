import { validUpiId } from './clientPayment.js';

// Keep the existing printable bankDetails format for invoices, PDFs and older
// clients. Only split text created by this editor. Never guess legacy values.
const bankFields = [
  ['holder', 'Account holder'],
  ['bank', 'Bank name'],
  ['account', 'Account number'],
  ['ifsc', 'IFSC code'],
];

export function readBankDetails(text = '') {
  if (!text) return { holder: '', bank: '', account: '', ifsc: '' };
  const lines = text.split('\n');
  if (lines.length !== bankFields.length) return null;
  const result = {};
  for (const [index, [key, label]] of bankFields.entries()) {
    const prefix = label + ': ';
    if (!lines[index].startsWith(prefix)) return null;
    result[key] = lines[index].slice(prefix.length);
  }
  return result;
}

export function formatBankDetails(fields) {
  if (!bankFields.some(([key]) => fields[key])) return '';
  return bankFields.map(([key, label]) => label + ': ' + (fields[key] || '')).join('\n');
}

// Only send changed destinations so an unrelated save from a stale tab cannot
// undo an update made by another studio admin.
export function paymentChanges(values, original) {
  const changes = {};
  for (const key of ['upiId', 'bankDetails', 'paymentInstructions']) {
    if (values[key] !== original[key]) changes[key] = values[key]?.trim() || '';
  }
  if (changes.upiId && !validUpiId(changes.upiId)) return { error: 'Enter a valid UPI ID in Billing & payments, such as studio@bank.' };
  if (changes.bankDetails) {
    const fields = readBankDetails(values.bankDetails);
    if (fields) {
      for (const [key] of bankFields) fields[key] = fields[key].trim();
      fields.ifsc = fields.ifsc.toUpperCase();
      if (!Object.values(fields).every(Boolean)) return { error: 'Complete the four bank fields in Billing & payments or clear them to remove bank transfers.' };
      if (!/^[0-9]{1,34}$/.test(fields.account)) return { error: 'Enter the account number using digits only.' };
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(fields.ifsc)) return { error: 'Check the 11-character IFSC code in Billing & payments.' };
      changes.bankDetails = formatBankDetails(fields);
    }
  }
  return { changes };
}
