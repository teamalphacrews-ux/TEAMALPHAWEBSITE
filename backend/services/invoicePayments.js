const crypto = require('node:crypto');
const Invoice = require('../models/Invoice');
const { currentWorkspace } = require('../saas/tenantContext');
const { accessStatus } = require('../saas/plans');
const { linkIsActive } = require('../utils/documentDefaults');
const { validSignature, requestRazorpay } = require('../utils/razorpay');

const slots = ['installment', 'balance'];
const minimumPaise = 100;
const orderIdValid = id => typeof id === 'string' && /^order_[a-zA-Z0-9]{1,64}$/.test(id);
const paymentIdValid = id => typeof id === 'string' && /^pay_[a-zA-Z0-9]{1,64}$/.test(id);
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const conflict = () => fail(409, 'The invoice or checkout has changed. Refresh the invoice and check its balance.');
const mismatch = () => fail(400, 'The payment could not be matched to this invoice.');
const sign = (data, secret) => crypto.createHmac('sha256', secret).update(data).digest('hex');

// Explicitly allow only separate test merchants on development/test installations.
// The platform subscription credentials are never used for invoice collections.
function merchantFor(id, env = process.env) {
  if (!['test', 'development'].includes(env.NODE_ENV) ||
      !(id === 'legacy' ? env.SAAS_ENABLED !== 'true' : /^[a-f0-9]{24}$/.test(id))) return null;
  let accounts;
  try { accounts = JSON.parse(env.STUDIO_INVOICE_RAZORPAY_TEST_ACCOUNTS); } catch { return null; }
  if (!accounts || typeof accounts !== 'object' || Array.isArray(accounts)) return null;
  const account = accounts[id];
  if (!account || typeof account.keyId !== 'string' || !/^rzp_test_[a-zA-Z0-9]+$/.test(account.keyId)) return null;
  const { keyId, keySecret, webhookSecret } = account;
  if (![keySecret, webhookSecret].every(value => typeof value === 'string' && value.trim()) ||
      keySecret === webhookSecret || keyId === env.RAZORPAY_KEY_ID ||
      [env.RAZORPAY_KEY_SECRET, env.RAZORPAY_WEBHOOK_SECRET].some(value => value === keySecret || value === webhookSecret)) return null;
  if (Object.values(accounts).some(other => other !== account && (other?.keyId === keyId ||
      [other?.keySecret, other?.webhookSecret].some(value => value === keySecret || value === webhookSecret)))) return null;
  return { keyId, keySecret, webhookSecret };
}

function currentMerchant() {
  const workspace = currentWorkspace();
  if (workspace && !['active', 'trialing'].includes(accessStatus(workspace))) return null;
  return merchantFor(workspace?._id || 'legacy');
}

function toPaise(value) {
  const paise = Math.round(value * 100);
  return Number.isSafeInteger(paise) && paise >= 0 && paise / 100 === value ? paise : null;
}

function invoiceAmounts(invoice) {
  if (invoice.documentStatus !== 'Sent' || invoice.status !== 'Pending' ||
      invoice.currency !== 'INR' || invoice.clientLinkOptions?.showPayments === false || !linkIsActive(invoice) ||
      !invoice.acceptedPaymentMethods?.some(method => ['UPI', 'G-pay'].includes(method))) return null;
  const totalPaise = toPaise(invoice.total), paidPaise = toPaise(invoice.advancePaid);
  if (totalPaise === null || paidPaise === null || paidPaise >= totalPaise) return null;
  const balance = totalPaise - paidPaise;
  const rows = invoice.paymentSchedule;
  let installment = balance;
  if (invoice.paymentScheduleEnabled && rows?.length &&
      rows.every(row => row?.dueDate && Number.isFinite(+new Date(row.dueDate)) &&
        Number.isSafeInteger(row.amountPaise) && row.amountPaise > 0) &&
      rows.reduce((sum, row) => sum + row.amountPaise, 0) === totalPaise) {
    let remaining = -paidPaise;
    for (const row of [...rows].sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate))) {
      remaining += row.amountPaise;
      if (remaining > 0) { installment = remaining; break; }
    }
  }
  return { totalPaise, paidPaise, installment, balance };
}

function available(invoice) {
  return Boolean(currentMerchant() && invoiceAmounts(invoice)?.balance >= minimumPaise);
}

function snapshot(invoice) {
  return {
    _id: invoice._id, status: 'Pending', documentStatus: 'Sent', total: invoice.total,
    advancePaid: invoice.advancePaid, updatedAt: invoice.updatedAt ?? null,
    editVersion: invoice.editVersion || { $in: [0, null] },
  };
}

function currentOrder(order, invoice, account, amounts) {
  return order && amounts && order.keyId === account.keyId && order.editVersion === invoice.editVersion &&
    order.paidPaise === amounts.paidPaise && order.totalPaise === amounts.totalPaise &&
    [amounts.installment, amounts.balance].includes(order.amountPaise);
}

async function createOrder(invoice, account, amountPaise) {
  const amounts = invoiceAmounts(invoice);
  if (!amounts) conflict();
  if (!Number.isSafeInteger(amountPaise) || amountPaise < minimumPaise ||
      ![amounts.installment, amounts.balance].includes(amountPaise))
    fail(400, 'Choose the next instalment or the outstanding balance.');
  const slot = amountPaise === amounts.balance ? 'balance' : 'installment';
  const path = 'testCheckout.' + slot;
  const prior = invoice.testCheckout?.[slot];
  const details = { amountPaise, currency: 'INR', keyId: account.keyId, testMode: true };
  if (currentOrder(prior, invoice, account, amounts) && prior.amountPaise === amountPaise) {
    if (prior.orderId) return { ...details, orderId: prior.orderId };
    if (Date.now() - prior.startedAt < 30000) fail(409, 'Checkout is starting. Please try again shortly.');
  }

  // Claim the slot before contacting the provider. A crashed request releases
  // its slot after the provider timeout, and cannot publish a late response.
  const reservation = crypto.randomBytes(16).toString('hex');
  const claim = { reservation, startedAt: new Date(), keyId: account.keyId, amountPaise,
    totalPaise: amounts.totalPaise, paidPaise: amounts.paidPaise, editVersion: invoice.editVersion };
  const filter = snapshot(invoice);
  const claimed = await Invoice.updateOne({ ...filter, [path + '.reservation']: prior?.reservation ?? null },
    { $set: { [path]: claim } }, { timestamps: false });
  if (!claimed.matchedCount) conflict();
  const owner = { _id: invoice._id, [path + '.reservation']: reservation };
  try {
    const order = await requestRazorpay('orders', { ...account, method: 'POST',
      body: { amount: amountPaise, currency: 'INR', receipt: reservation } });
    if (!orderIdValid(order.id) || order.status !== 'created' || order.receipt !== reservation ||
        order.amount !== amountPaise || order.currency !== 'INR') fail(502, 'Unable to confirm the test order.');
    const saved = await Invoice.updateOne({ ...filter, ...owner }, { $set: { [path + '.orderId']: order.id } }, { timestamps: false });
    if (!saved.matchedCount) conflict();
    return { ...details, orderId: order.id };
  } catch (error) {
    await Invoice.updateOne({ ...owner, [path + '.orderId']: null }, { $unset: { [path]: 1 } }, { timestamps: false });
    throw error;
  }
}

function existingReceipt(invoice, orderId, paymentId, keyId) {
  return invoice.testCheckout?.receipts?.find(r => r.orderId === orderId && r.paymentId === paymentId && r.keyId === keyId);
}

async function reconcile(invoice, account, orderId, paymentId) {
  const { keyId } = account;
  if (existingReceipt(invoice, orderId, paymentId, keyId)) return { status: 'verified' };
  const slot = slots.find(name => invoice.testCheckout?.[name]?.orderId === orderId);
  if (!slot) mismatch();
  const order = invoice.testCheckout[slot];
  const amounts = invoiceAmounts(invoice);
  if (!currentOrder(order, invoice, account, amounts)) conflict();
  const payment = await requestRazorpay('payments/' + paymentId, account);
  if (payment.id !== paymentId || payment.method !== 'upi' || payment.order_id !== order.orderId || payment.currency !== 'INR' ||
      payment.amount !== order.amountPaise || payment.amount_refunded !== 0 || payment.refund_status) mismatch();
  if (['authorized', 'created'].includes(payment.status)) return { status: 'pending' };
  if (payment.status !== 'captured' || payment.captured !== true) mismatch();

  // Commit the receipt and cumulative rupee balance together. The editor, a
  // second checkout and a simultaneous webhook must all see the new version.
  const paid = amounts.paidPaise + order.amountPaise;
  const receipt = { keyId, orderId, paymentId, amountPaise: order.amountPaise, receivedAt: new Date() };
  const result = await Invoice.updateOne({
    ...snapshot(invoice), ['testCheckout.' + slot + '.orderId']: orderId,
    'testCheckout.receipts.paymentId': { $ne: paymentId },
    'testCheckout.receipts.orderId': { $ne: orderId },
  }, {
    $push: { 'testCheckout.receipts': receipt },
    $set: { advancePaid: paid / 100, status: paid === amounts.totalPaise ? 'Paid' : 'Pending' },
    $inc: { editVersion: 1 },
    $unset: { 'testCheckout.installment': 1, 'testCheckout.balance': 1 },
  });
  if (!result.matchedCount && !await Invoice.exists({ _id: invoice._id,
    'testCheckout.receipts': { $elemMatch: { keyId, orderId, paymentId } } })) conflict();
  return { status: 'verified' };
}

async function verify(invoice, account, body) {
  const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = body;
  if (!orderIdValid(orderId) || !paymentIdValid(paymentId)) mismatch();
  const saved = existingReceipt(invoice, orderId, paymentId, account.keyId) ||
    slots.map(name => invoice.testCheckout?.[name]).find(order => order?.orderId === orderId && order.keyId === account.keyId);
  if (!saved || !validSignature(signature, sign(saved.orderId + '|' + paymentId, account.keySecret))) mismatch();
  return reconcile(invoice, account, saved.orderId, paymentId);
}

async function captureEvent(account, event) {
  if (!['payment.captured', 'order.paid'].includes(event?.event)) return;
  const { order_id: orderId, id: paymentId } = event.payload?.payment?.entity || {};
  if (!orderIdValid(orderId) || !paymentIdValid(paymentId)) mismatch();
  const invoice = await Invoice.findOne({ $or: slots.map(name => ({ ['testCheckout.' + name + '.orderId']: orderId })) })
    .select('+testCheckout');
  // Ignore unrelated orders and retries after the receipt was committed.
  if (!invoice) return;
  const result = await reconcile(invoice, account, orderId, paymentId);
  if (result.status !== 'verified') fail(503, 'Waiting for payment capture.');
}

module.exports = { merchantFor, currentMerchant, invoiceAmounts, available, createOrder, verify, captureEvent, sign };
