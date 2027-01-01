// Keep user-entered receipts distinct from the balance. A paid status can
// settle a legacy invoice, but must never hide an invalid payment entry.
export function invoicePayment({ advancePaid, status }, totalPaise) {
  const amount = Number(advancePaid ?? 0);
  const receivedPaise = Math.round(amount * 100);
  if (!Number.isSafeInteger(totalPaise) || totalPaise < 0) {
    return { balancePaise: null, error: 'Check the invoice items, discount and charges. The total must be a valid non-negative amount.' };
  }
  if (!Number.isFinite(amount) || amount < 0) {
    return { balancePaise: null, error: 'Enter zero or a positive amount for payments received.' };
  }
  // Compare the round trip in rupees. Multiplication alone can give 28.999…
  // for a legitimate ₹0.29 payment.
  if (!Number.isSafeInteger(receivedPaise) || receivedPaise / 100 !== amount) {
    return { balancePaise: null, error: 'Enter payments received with no more than two decimal places.' };
  }
  if (receivedPaise > totalPaise) {
    return { balancePaise: null, error: 'Payments cannot exceed the total. Check payments received or update the invoice items.' };
  }
  return { balancePaise: status === 'Paid' ? 0 : totalPaise - receivedPaise, error: '' };
}
