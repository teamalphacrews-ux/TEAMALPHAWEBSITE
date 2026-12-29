'use strict';

// Local, owner-reviewed campaigns. No network calls, provider credentials,
// pricing assumptions or financial ledger changes live in this module.
const { randomUUID } = require('node:crypto');
const DAY = 86_400_000;
const LIMIT = 250;
const money = x => Number.isSafeInteger(x) && x >= 0;
const currency = x => typeof x === 'string' && /^[A-Z]{3}$/.test(x);
const text = (x, n) => typeof x === 'string' && x.length <= n && !!x.trim() && !/[\x00-\x1f\x7f]/.test(x);
const conflict = (message, status = 409) => { throw Object.assign(new Error(message), { code: 'META_CAMPAIGN', status }); };
function fields(input, allowed) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !allowed.includes(key))) conflict('Invalid campaign input.', 400);
}

// A rate card is a trusted server-side snapshot scoped to one market. Values
// are integer minor units. A different period, market or currency is unpriced.
function rate(data, category, market, at) {
  const card = data.rateCard;
  const value = card?.ratesMinor?.[category];
  if (!currency(card?.currency) || (data.budget && card.currency !== data.budget.currency) ||
      !market || market !== card.market || !(at >= card.validFrom && at < card.validUntil) ||
      !money(value)) return null;
  return value;
}
function jobCategory(data, job) {
  if (!job) return null;
  if (!job.template) return 'service';
  return data.templates.find(t => t.name === job.template.name && t.language === job.template.language)?.category?.toLowerCase();
}
function usage(data, now = Date.now(), excludeId) {
  const zone = data.billingTimeZone || 'UTC';
  const month = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit' });
  const period = month.format(now);
  const result = { delivered: 0, failed: 0, unknown: 0, pending: 0, unpriced: 0,
    free: 0, charged: 0, knownMinor: 0, reservedMinor: 0, currency: data.budget?.currency || data.rateCard?.currency || null,
    limitMinor: data.budget?.limitMinor ?? null, period, timeZone: zone,
    pricingWindow: data.rateCard ? { market: data.rateCard.market, validFrom: data.rateCard.validFrom,
      validUntil: data.rateCard.validUntil } : null };
  const seen = new Set();
  const jobs = new Map((data.outbox || []).map(job => [job.id, job]));
  for (const t of data.threads) {
    for (const m of t.messages || []) {
      if ((excludeId && m.id === excludeId) || m.direction !== 'out' || ['history', 'echo'].includes(m.origin) || m.status === 'cancelled') continue;
      const at = m.deliveredAt ?? m.at;
      if (!Number.isFinite(at) || at > now || month.format(at) !== period) continue;
      if (m.providerId && seen.has(m.providerId)) continue;
      if (m.providerId) seen.add(m.providerId);
      if (m.status === 'failed') { result.failed++; continue; }
      const delivered = ['delivered', 'read'].includes(m.status);
      if (delivered) result.delivered++;
      else if (m.status === 'unknown') result.unknown++;
      else result.pending++;
      const p = m.pricing || {};
      const free = p.billable === false || p.subtype === 'free_tier' ||
        ['free_customer_service', 'free_entry_point'].includes(p.type);
      // A reply window by itself says nothing about billing.
      if (delivered && free && p.billable !== true) { result.free++; continue; }
      if (delivered && (free || (p.billable !== true && p.type !== 'regular'))) {
        result.unpriced++;
        continue;
      }
      const category = p.category || m.category?.toLowerCase() || jobCategory(data, jobs.get(m.id));
      const amount = rate(data, category, p.market || t.market, at);
      if (delivered) result.charged++;
      if (amount === null) result.unpriced++;
      else if (delivered) result.knownMinor += amount;
      else result.reservedMinor += amount;
    }
  }
  result.estimatedMinor = result.unpriced || !money(result.knownMinor) ? null : result.knownMinor;
  return result;
}
function fits(data, now, additional, excludeId) {
  if (!data.budget) return true;
  if (!money(additional)) return false;
  const u = usage(data, now, excludeId);
  const total = u.knownMinor + u.reservedMinor + additional;
  return money(data.budget.limitMinor) && !u.unpriced && money(total) && total <= data.budget.limitMinor;
}
function withinBudget(data, now = Date.now(), thread, job) {
  if (!data.budget) return true;
  if (thread && job) return fits(data, now, rate(data, jobCategory(data, job), thread.market, now), job.id);
  const rates = ['service', 'utility', 'marketing'].map(k => rate(data, k, data.rateCard?.market, now));
  return rates.every(money) && fits(data, now, Math.max(...rates));
}

function approved(data, spec) {
  fields(spec, ['name', 'language', 'parameters']);
  if (!text(spec.name, 512) || !text(spec.language, 10) || !Array.isArray(spec.parameters) || spec.parameters.length) {
    conflict('Use a marketing template without placeholders.', 400);
  }
  const matches = data.templates.filter(item => item.name === spec.name && item.language === spec.language);
  const item = matches[0];
  if (matches.length !== 1 || item.status !== 'APPROVED' || item.category !== 'MARKETING' ||
      !text(item.body, 1024) || /[{}]/.test(item.body)) conflict('Choose a currently approved marketing template.');
  return item;
}
function audience(data, ids, now) {
  const chosen = new Map();
  const deny = new Set();
  const blocked = t => t.blocked || t.identityReview || t.consent?.marketing !== true ||
    t.status !== 'open' || t.handoff || t.snoozeUntil > now ||
    (t.sender && t.sender !== data.connection?.phoneNumberId) ||
    (t.scope && t.scope !== data.connection?.portfolioId);
  // Conflicting identities are excluded rather than choosing a more permissive thread.
  const keys = t => [t.participant, t.phone].filter(Boolean);
  const suppress = t => keys(t).forEach(k => deny.add(k));
  for (const t of data.threads) {
    if (blocked(t) || t.messages?.some(m => m.direction === 'out' && m.at > now - DAY &&
        (m.campaignId || m.pricing?.category === 'marketing') && m.status !== 'cancelled')) suppress(t);
  }
  for (const c of data.campaigns || []) {
    if (c.collectedAt > now - DAY) for (const id of c.issued || []) {
      const t = data.threads.find(t => t.id === id);
      if (t) suppress(t);
    }
  }
  const byId = new Map(data.threads.map(t => [t.id, t]));
  for (const id of ids) {
    const t = byId.get(id);
    if (!t || !text(t.participant, 160) || keys(t).some(k => deny.has(k))) continue;
    chosen.set(t.id, t);
    suppress(t);
  }
  return [...chosen.values()];
}
function estimate(data, threads, at) {
  let total = 0;
  for (const t of threads) {
    const value = rate(data, 'marketing', t.market, at);
    if (value === null || !money(total + value)) return null;
    total += value;
  }
  return total;
}
function ready(data) {
  return data.features?.campaigns === true && data.features?.send !== false && data.enabled !== false && data.connection?.connected !== false;
}
function campaign(data, actor, body, now = Date.now()) {
  if (actor?.owner !== true || !text(actor.id, 128)) conflict('Only the studio owner can manage campaigns.', 403);
  if (body?.action === 'budget') {
    fields(body, ['action', 'limitMinor', 'currency']);
    if (body.limitMinor !== null && (!money(body.limitMinor) || !currency(body.currency))) conflict('Check the budget and currency.', 400);
    data.budget = body.limitMinor === null ? null : { currency: body.currency, limitMinor: body.limitMinor };
    return usage(data, now);
  }
  const action = body?.action;
  if (!ready(data) && !['cancel', 'pause'].includes(action)) conflict('Campaigns are disabled.', 403);
  data.campaigns ||= [];
  if (action === 'plan') {
    fields(body, ['action', 'name', 'threadIds', 'template']);
    if (!text(body.name, 100) || !Array.isArray(body.threadIds) || !body.threadIds.length ||
        body.threadIds.length > LIMIT || !body.threadIds.every(id => text(id, 128))) {
      conflict('Select 1 to 250 individual conversations and give this campaign a name.', 400);
    }
    const template = approved(data, body.template);
    const targets = audience(data, body.threadIds, now);
    if (!targets.length) conflict('No selected recipients have eligible marketing permission.');
    const record = { id: randomUUID(), name: body.name.trim(), status: 'planned',
      template: { name: template.name, language: template.language, parameters: [] }, text: template.body,
      threadIds: targets.map(t => t.id), suppressed: body.threadIds.length - targets.length,
      estimatedMinor: estimate(data, targets, now), currency: data.rateCard?.currency || null,
      createdAt: now, createdBy: actor.id, epoch: data.connection?.connectedAt };
    data.campaigns.push(record);
    return structuredClone(record);
  }
  fields(body, ['action', 'id', ...(action === 'approve' ? ['acceptUnknownCost'] : []),
    ...(action === 'schedule' ? ['scheduledAt'] : [])]);
  const c = data.campaigns.find(c => c.id === body.id);
  if (!c || !text(body.id, 128)) conflict('Campaign not found.', 404);
  if (c.status === 'collected' && action === 'cancel') {
    // Block queued work at the common dispatch gate. Never recall accepted sends.
    c.status = 'cancelled';
    return structuredClone(c);
  }
  if (['cancelled','collected'].includes(c.status)) conflict('This campaign has already closed.');
  if (action === 'cancel') c.status = 'cancelled';
  else if (action === 'pause' && c.status === 'scheduled') c.status = 'paused';
  else if (action === 'approve' && ['planned','paused'].includes(c.status)) {
    if (approved(data, c.template).body !== c.text || c.epoch !== data.connection?.connectedAt) conflict('Plan again after sender or template changes.');
    if (c.estimatedMinor === null && body.acceptUnknownCost !== true) conflict('Review the unconfirmed messaging cost before approving.');
    if (!fits(data, now, c.estimatedMinor)) conflict('Budget exceeded or cost unavailable.');
    c.approvedBy = actor.id;
    c.approvedAt = now;
    c.status = 'approved';
  } else if (action === 'schedule' && c.status === 'approved') {
    if (!Number.isSafeInteger(body.scheduledAt) || body.scheduledAt < now || body.scheduledAt > now + 90 * DAY) {
      conflict('Choose a date in the next 90 days.', 400);
    }
    c.scheduledAt = body.scheduledAt;
    c.status = 'scheduled';
  } else conflict('Review the campaign and its current status.');
  return structuredClone(c);
}

// Call inside the same transaction that inserts the returned jobs into the
// outbox. A collected job still requires the common per-send policy checks.
function collectDue(data, now = Date.now()) {
  if (!ready(data)) return [];
  const jobs = [];
  let reserved = 0;
  for (const c of data.campaigns || []) {
    if (c.status !== 'scheduled' || c.scheduledAt > now) continue;
    let valid = c.epoch === data.connection?.connectedAt && now < c.scheduledAt + DAY &&
      (!data.agents || data.agents.some(a => a.id === c.approvedBy && a.owner === true));
    try { valid = valid && approved(data, c.template).body === c.text; }
    catch { valid = false; }
    if (!valid) { c.status = 'paused'; continue; }
    const targets = audience(data, c.threadIds, now);
    const cost = estimate(data, targets, now);
    if ((c.estimatedMinor !== null && (cost === null || cost > c.estimatedMinor || c.currency !== data.rateCard?.currency)) ||
        !fits(data, now, cost === null ? null : cost + reserved)) { c.status = 'paused'; continue; }
    reserved += cost || 0;
    c.status = 'collected';
    c.collectedAt = now;
    c.issued = targets.map(t => t.id);
    c.suppressed += c.threadIds.length - targets.length;
    for (const threadId of c.issued) jobs.push({
      threadId, template: structuredClone(c.template), text: c.text, requestId: randomUUID(),
      campaignId: c.id, actorId: c.approvedBy,
    });
  }
  return jobs;
}
module.exports = { usage, campaign, withinBudget, collectDue };
