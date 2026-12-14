const { isShareToken, parseShareWorkspaceId } = require('../saas/publicTokens');
const { currentWorkspace, runInWorkspace } = require('../saas/tenantContext');
const { requiresSetup } = require('../saas/setupAccess');
const { tokenHash } = require('../utils/quoteLifecycle');
const { clientLinkOptions, linkIsActive } = require('../utils/documentDefaults');
const { validSignature } = require('../utils/razorpay');
const Invoice = require('../models/Invoice');
const payments = require('../services/invoicePayments');
const gate = require('../services/studioArchiveGate');

const withPayments = fn => gate.withShared(fn, { integrations: true, rejectPaused: true });
const unavailable = res => res.status(404).json({ error: 'Test payment is unavailable for this link.' });
const guarded = fn => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  try { await fn(req, res); } catch (error) {
    const status = [400, 404, 409, 502].includes(error.status) ? error.status : 503;
    res.status(status).json({ error: status < 500 ? error.message : 'Test checkout is unavailable. Try again shortly.' });
  }
};

async function linkedInvoice(token, fromProject) {
  if (!isShareToken(token) || parseShareWorkspaceId(token) !== (currentWorkspace()?._id || null)) return null;
  let filter;
  if (fromProject) {
    const quote = await require('../services/clientProject').acceptedQuote(token);
    if (!quote.invoiceId || !clientLinkOptions({}, quote.clientLinkOptions).showPayments) return null;
    filter = { _id: quote.invoiceId, sourceQuotation: quote._id };
  } else {
    filter = { shareTokenHash: tokenHash(token) };
  }
  const invoice = await Invoice.findOne({ ...filter, documentStatus: 'Sent', status: { $ne: 'Cancelled' } }).select('+testCheckout');
  if (!invoice || !linkIsActive(invoice) || invoice.clientLinkOptions?.showPayments === false) return null;
  return invoice;
}

function register(router, { fromProject = false } = {}) {
  const client = action => guarded(async (req, res) => {
    const account = payments.currentMerchant();
    if (!account) return unavailable(res);
    const invoice = await linkedInvoice(req.params.token, fromProject);
    if (!invoice) return unavailable(res);
    res.json(await withPayments(() => action(invoice, account, req.body || {})));
  });
  router.post('/:token/payments/order', client((invoice, account, body) => payments.createOrder(invoice, account, body.amountPaise)));
  router.post('/:token/payments/verify', client(payments.verify));
}

// Resolve the studio from the signed endpoint's configured secret, never from
// order notes, a browser session or a workspace identifier in the payload.
const webhook = guarded(async (req, res) => {
  const id = req.params.workspaceId;
  const account = payments.merchantFor(id);
  if (!account) return unavailable(res);
  if (!Buffer.isBuffer(req.rawBody) || !validSignature(req.get('X-Razorpay-Signature'),
    payments.sign(req.rawBody, account.webhookSecret))) return res.status(400).json({ error: 'Invalid webhook signature.' });
  let workspace = null;
  if (id !== 'legacy') {
    workspace = await require('../saas/models').Workspace.findOne({ _id: id, state: 'active' });
    if (!workspace || workspace.state !== 'active' || requiresSetup(workspace) ||
        String(workspace._id) !== id || workspace.databaseName !== 'studio_' + id) return unavailable(res);
  }
  await runInWorkspace(workspace, () => withPayments(() => payments.captureEvent(account, req.body)));
  res.json({ received: true });
});

module.exports = { register, webhook };
