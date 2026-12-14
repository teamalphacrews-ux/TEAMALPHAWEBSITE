import test from 'node:test';
import assert from 'node:assert/strict';
import { paymentOptions } from '../src/utils/clientPayment.js';
import { readBankDetails, formatBankDetails, paymentChanges } from '../src/utils/studioPaymentSettings.js';

const fields = { holder: 'Luma Studio', bank: 'Test Bank', account: '000012345678', ifsc: 'DEMO0000123' };
const saved = { upiId: 'luma@sample', bankDetails: formatBankDetails(fields), paymentInstructions: 'Include the reference' };

test('bank fields round-trip as printable instructions with leading zeros intact', () => {
  assert.equal(saved.bankDetails, 'Account holder: Luma Studio\nBank name: Test Bank\nAccount number: 000012345678\nIFSC code: DEMO0000123');
  assert.deepEqual(readBankDetails(saved.bankDetails), fields);
  const input = { ...saved, upiId: ' luma@sample ', bankDetails: formatBankDetails({ ...fields, holder: ' Luma Studio ', ifsc: 'demo0000123' }) };
  const { changes } = paymentChanges(input, {});
  assert.deepEqual(changes, saved);
  const options = paymentOptions({ documentStatus: 'Sent', status: 'Pending', currency: 'INR', total: 500, advancePaid: 0,
    documentNumber: 'TEST-01', studio: { name: fields.holder, ...changes }, acceptedPaymentMethods: ['UPI', 'BANKING'] });
  assert.equal(new URL(options.upiUrl).searchParams.get('pa'), changes.upiId);
  assert.equal(options.bankDetails, changes.bankDetails);
});

test('unrelated settings saves omit payment fields, and explicit clears remove them', () => {
  assert.deepEqual(paymentChanges({ ...saved, studioName: 'Updated' }, saved), { changes: {} });
  assert.deepEqual(paymentChanges({ ...saved, upiId: 'new@sample' }, saved), { changes: { upiId: 'new@sample' } });
  const clear = { upiId: '', bankDetails: formatBankDetails(readBankDetails('')), paymentInstructions: '' };
  assert.deepEqual(paymentChanges(clear, saved), { changes: { ...clear, bankDetails: '' } });
});

test('legacy bank instructions remain readable and editable without guessing fields', () => {
  const bankDetails = 'Sample branch\nAccount 00001\nUse the booking reference';
  assert.equal(readBankDetails(bankDetails), null);
  assert.deepEqual(paymentChanges({ bankDetails }, {}), { changes: { bankDetails } });
  assert.deepEqual(paymentChanges({ bankDetails: '' }, { bankDetails }), { changes: { bankDetails: '' } });
});

test('incomplete details and malformed UPI, account numbers and IFSC codes block a save', () => {
  for (const upiId of ['bad', 'a..b@test', 'alice@bank?am=4', '-studio@test']) {
    assert.match(paymentChanges({ upiId }, {}).error, /UPI/);
  }
  for (const [patch, reason] of [[{ holder: ' ' }, /four bank/], [{ ifsc: '' }, /four bank/],
    [{ account: '0123x' }, /digits/], [{ ifsc: 'DEMO1234567' }, /IFSC/]]) {
    const bankDetails = formatBankDetails({ ...fields, ...patch });
    assert.match(paymentChanges({ bankDetails }, {}).error, reason);
  }
});
