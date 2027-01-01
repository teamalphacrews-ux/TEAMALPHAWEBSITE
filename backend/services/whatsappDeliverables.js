const { isIP } = require('node:net');
const { currentWorkspace } = require('../saas/tenantContext');
const { parseShareWorkspaceId } = require('../saas/publicTokens');
const { deliveryUrl, deliveryTypes } = require('../utils/productionTask');

const day = 86400000;
const stages = ['Ready', 'Uploaded to Drive', 'Delivered', 'Awaiting your selection'];
const visibleFields = ['lead','clientVisible','deliveryType','productionStage','deliveryUrl','photoProofs','clientTitle','clientUpdate'];

// A task's updatedAt also changes on internal edits. Record publication only
// when the client-facing content changes, using a server-controlled timestamp.
function markPublication() {
  if (!this.isNew && !this.isModified(visibleFields)) return;
  this.deliveryPublishedAt = this.lead && this.clientVisible && this.deliveryUrl && stages.includes(this.productionStage)
    ? new Date() : undefined;
}

function validUrl(value, originOnly = false) {
  try {
    if (typeof value !== 'string' || !/^https:\/\//i.test(value) || /[\x00-\x1f]/.test(value)) return '';
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.replace(/\.$/,'').includes('.') ||
        isIP(url.hostname) || /\.(?:localhost|local|internal)\.?$/i.test(url.hostname)) return '';
    if (originOnly && (url.pathname !== '/' || url.search || url.hash)) return '';
    return originOnly ? url.origin : deliveryUrl(value);
  } catch { return ''; }
}
const emailOf = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
function phoneOf(value) {
  try { return '+' + require('./whatsappService').normalizePhone(value,true); }
  catch { return ''; }
}

function windowFor(task, since, now) {
  const at = +task.deliveryPublishedAt;
  if (!Number.isFinite(at) || at <= since || at > now || !task.lead || task.clientVisible !== true ||
      !stages.includes(task.productionStage) || !deliveryTypes.includes(task.deliveryType) ||
      !validUrl(task.deliveryUrl)) return '';
  if (now - at < day) return 'delivery';
  if (now - at >= 2 * day && now - at < 3 * day && task.deliveryType === 'Album' &&
      task.status === 'pending' && ['Ready','Awaiting your selection'].includes(task.productionStage)) return 'deliveryReminder';
  return '';
}

async function candidate(task, since, now, origin, tenant) {
  const kind = windowFor(task, since, now);
  if (!kind || currentWorkspace()?._id !== tenant) return null;
  const { linkIsActive, clientLinkOptions } = require('../utils/documentDefaults');
  const { tokenHash } = require('../utils/quoteLifecycle');
  const { publicTask } = require('./clientProject');
  const lead = await require('../models/Lead').findOne({ _id:task.lead, status:'Converted' })
    .select('contactId studioProjectId quotationId phone email').lean();
  if (!lead?.quotationId || (lead.studioProjectId && !lead.contactId)) return null;
  const email = emailOf(lead.email), phone = phoneOf(lead.phone);
  if (!phone || !require('./workspaceChannels').singleAddress(email)) return null;

  // An accepted web enquiry may have no separate project or contact yet.
  // Match null explicitly on both documents, never omit either constraint.
  const target = { contactId:lead.contactId || null, studioProjectId:lead.studioProjectId || null };
  const quote = await require('../models/Quotation').findOne({
    _id:lead.quotationId, ...target, lead:lead._id, status:'Accepted', cancelledAt:null, archivedAt:null,
    sharedAt:{$lte:task.deliveryPublishedAt}, acceptedAt:{$lte:task.deliveryPublishedAt},
  }).select('invoiceId email clientPhone revision linkRevokedAt linkExpiresAt clientLinkOptions +shareToken +shareTokenHash').lean();
  if (!quote?.invoiceId || !linkIsActive(quote,now) || quote.clientLinkOptions?.showDeliverables === false ||
      emailOf(quote.email) !== email || (quote.clientPhone && phoneOf(quote.clientPhone) !== phone) ||
      parseShareWorkspaceId(quote.shareToken) !== tenant || tokenHash(quote.shareToken) !== quote.shareTokenHash) return null;

  // The quote token belongs to this tenant and is live. A separately shared
  // invoice URL is not needed to open the delivery panel on the Smart Link.
  const [invoice,project,contact] = await Promise.all([
    require('../models/Invoice').findOne({
      _id:quote.invoiceId, ...target, leadId:lead._id, sourceQuotation:quote._id,
      documentStatus:'Sent', status:{$in:['Pending','Paid']},
      $or:[{approvedAt:{$lte:task.deliveryPublishedAt}},{sharedAt:{$lte:task.deliveryPublishedAt}}],
    }).select('clientEmail clientPhone sourceRevision linkRevokedAt linkExpiresAt clientLinkOptions').lean(),
    lead.studioProjectId ? require('../models/StudioProject').exists({ _id:lead.studioProjectId, contactId:lead.contactId, leadId:lead._id,
      status:{$in:['Booked','Completed']} }) : true,
    lead.contactId ? require('../models/StudioContact').findOne({ _id:lead.contactId, archived:{$ne:true} })
      .select('email phone').lean() : lead,
  ]);
  if (!project || !contact || emailOf(contact.email) !== email || phoneOf(contact.phone) !== phone ||
      !invoice || emailOf(invoice.clientEmail) !== email || phoneOf(invoice.clientPhone) !== phone ||
      (invoice.sourceRevision != null && invoice.sourceRevision !== quote.revision) ||
      !linkIsActive(invoice,now) || invoice.clientLinkOptions?.showDeliverables === false) return null;

  const visibility = clientLinkOptions({},quote.clientLinkOptions);
  const item = publicTask(task,visibility);
  if (!item.url) return null;
  const reviewable = item.reviewVersion && invoice.clientLinkOptions?.allowChat !== false;
  if (kind === 'deliveryReminder' && !reviewable) return null;
  if (item.reviewVersion && await require('../models/ProjectMessage').exists({
    quotation:quote._id, author:'client', 'albumReview.version':item.reviewVersion,
    'albumReview.decision':{$in:['approve','changes']},
  })) return null;

  const action = kind === 'deliveryReminder' ? 'Review pending' : reviewable ? 'Review requested'
    : item.stage === 'Awaiting your selection' ? 'Selection requested' : item.stage === 'Delivered' ? 'Delivered' : 'Ready to view';
  const link = origin + '/quote/' + quote.shareToken + '#project-delivery';
  if (link.length > 200) return null;
  const at = task.deliveryPublishedAt;
  return {
    kind, key:kind + ':' + task._id + ':' + (+at), at, taskId:String(task._id), email, phone,
    contactId:String(lead.contactId || ''), leadId:String(lead._id), projectId:String(lead.studioProjectId || ''),
    quoteId:String(quote._id), invoiceId:String(invoice._id),
    parameters:[item.type,action,link],
  };
}

// The caller owns consent, account/plan checks, atomic deduplication and sending.
// A fresh read just before dispatch also detects feedback, changes and revocation.
async function* deliveryEvents({ since, now = new Date(), origin }) {
  const tenant = currentWorkspace()?._id;
  const base = validUrl(origin,true), cutoff = +new Date(since), stamp = +new Date(now);
  if (!tenant || !base || !since || !Number.isFinite(cutoff) || !(stamp > cutoff)) return;
  const started = Date.now();
  const clock = () => new Date(stamp + Math.max(0,Date.now() - started));
  const Task = require('../models/Task');
  const filter = {
    clientVisible:true, productionStage:{$in:stages},
    deliveryPublishedAt:{$type:'date', $gt:new Date(Math.max(cutoff,stamp - 3 * day)), $lte:new Date(stamp)},
  };
  for await (const task of require('./deliveryCandidates').deliveryCandidates(Task, filter)) {
    const entry = await candidate(task,cutoff,clock(),base,tenant);
    if (!entry) continue;
    const original = JSON.stringify(entry);
    yield {
      ...entry,
      validate:async () => {
        if (currentWorkspace()?._id !== tenant) return false;
        const latest = await Task.findById(task._id);
        if (!latest || visibleFields.some(field => String(task[field]) !== String(latest[field]))) return false;
        return JSON.stringify(await candidate(latest,cutoff,clock(),base,tenant)) === original;
      },
    };
  }
}
module.exports = { markPublication, deliveryEvents, validUrl };
