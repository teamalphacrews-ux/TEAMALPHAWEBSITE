const Quote = require('../models/Quotation');
const Delivery = require('../models/QuoteDelivery');
const Notification = require('../models/Notification');
const Lease = require('../models/StudioOperationLease');
const { currentWorkspace } = require('../saas/tenantContext');
const { isShareToken, parseShareWorkspaceId } = require('../saas/publicTokens');
const { linkIsActive } = require('../utils/documentDefaults');
const { expired, tokenHash } = require('../utils/quoteLifecycle');

const unavailable = { status: 404, error: 'This quotation link is unavailable.' };
const changed = { status: 409, error: 'The quotation has changed. Reload it before requesting changes.' };
const minute = 60000;

// Use a tenant-local bucket only after validating the link. Repeated invalid
// tokens must never allocate leases. The durable write limit is one per revision.
async function takeSlot(id) {
  const bucket = Math.floor(Date.now() / minute);
  const slot = await Lease.findOneAndUpdate({ _id: 'quote-request:' + id + ':' + bucket }, {
    $inc: { revision: 1 }, $set: { until: new Date((bucket + 1) * minute), expiresAt: new Date((bucket + 2) * minute) },
  }, { new: true, upsert: true });
  return slot.revision <= 8;
}

async function requestChanges(token, body) {
  const workspace = currentWorkspace();
  if (!isShareToken(token) || parseShareWorkspaceId(token) !== (workspace?._id || null)) return unavailable;
  const hash = tokenHash(token);
  const visible = await Quote.findOne({ shareTokenHash: hash, status: 'Sent' })
    .select('revision linkRevokedAt linkExpiresAt clientLinkOptions').lean();
  if (!visible || !linkIsActive(visible) || visible.clientLinkOptions?.allowChat === false) return unavailable;
  if (!await takeSlot(visible._id + ':' + visible.revision)) return { status: 429, error: 'Please wait a minute before trying again.' };
  if (!Number.isSafeInteger(body?.revision) || body.revision < 1 || typeof body.message !== 'string' ||
      body.message.length > 1200 || !body.message.trim() || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(body.message) ||
      Object.keys(body).some(key => !['message', 'revision'].includes(key))) {
    return { status: 400, error: 'Describe your changes in 1–1,200 characters.' };
  }
  const { revision } = body;
  const message = body.message.trim().replace(/\r\n?/g, '\n');
  const record = async session => {
    const now = new Date();
    const filter = { _id: visible._id, shareTokenHash: hash, status: 'Sent', acceptedAt: null,
      archivedAt: null, cancelledAt: null, linkRevokedAt: null, 'clientLinkOptions.allowChat': { $ne: false },
      $or: [{ linkExpiresAt: null }, { linkExpiresAt: { $gt: now } }] };
    const quote = await Quote.findOne(filter).select('revision changeRequestedRevision expiryEnabled validUntil +changeRequests')
      .session(session).lean();
    if (!quote) return unavailable;
    if (revision !== quote.revision) return changed;
    if (expired(quote, now)) return { status: 410, error: 'This quotation has expired. Please contact your studio.' };
    const replay = quote.changeRequestedRevision === revision;
    if (replay && quote.changeRequests?.at(-1)?.message !== message)
      return { status: 409, error: 'A request was already sent for this version. Contact your studio for further changes.' };
    if (!replay) {
      const claim = await Quote.updateOne({
        ...filter, revision, changeRequestedRevision: { $ne: revision },
        ...(quote.expiryEnabled === false ? { expiryEnabled: false } : { validUntil: quote.validUntil }),
      }, {
        $set: { changeRequestedRevision: revision },
        $push: { changeRequests: { $each: [{ revision, message, at: now }], $slice: -5 } },
      }, { session, runValidators: true });
      if (!claim.matchedCount) return changed;
    }
    await Delivery.updateMany({ quotation: quote._id, revision, kind: 'reminder', status: 'queued' },
      { $set: { status: 'cancelled', error: 'The client requested changes.' } }, { session });
    // Keep the message in the protected quote. The bell links to the studio
    // editor, never to the client capability. Replays recover an interrupted
    // standalone write without duplicating the notification.
    await Notification.updateOne({ eventKey: 'quote-changes:' + quote._id + ':' + revision }, {
      $setOnInsert: { title: 'Quotation changes requested', type: 'System',
        description: 'Review the client’s note on version ' + revision + ' before sharing a revised quote.',
        link: '/admin/quotations?quote=' + quote._id },
    }, { upsert: true, session });
    return { status: replay ? 200 : 201 };
  };
  return workspace ? Quote.db.transaction(record) : record(null);
}

module.exports = { requestChanges };
