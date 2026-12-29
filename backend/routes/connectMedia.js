'use strict';

// Built-in, deterministic test assets only. No URL, file, multipart or client
// bytes are ever accepted. Real media would need a separate scanned store.
const express = require('express');
const { createHash, randomBytes } = require('node:crypto');
const { deflateSync, crc32 } = require('node:zlib');
const { safe } = require('../services/connectStore');
const TTL = 5 * 60000;
const digest = value => createHash('sha256').update(value).digest('hex');
const fail = (status = 403) => {
  throw Object.assign(new Error('The simulated attachment is unavailable.'), { status, code: 'META_MEDIA' });
};

// Small RGB print swatch and a single-page camera call sheet, generated from
// constants. Previews contain no account, message or customer data.
function swatch() {
  const integer = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
  function chunk(label, payload) {
    const content = Buffer.concat([Buffer.from(label), payload]);
    return Buffer.concat([integer(payload.length), content, integer(crc32(content))]);
  }
  const width = 256, height = 144;
  const palette = ['182932', '315759', '89a995', 'e5c991', 'f5ede2'];
  const row = Buffer.alloc(1 + width * 3);
  for (let i = 0; i < width; i++)
    row.write(palette[Math.floor(i * palette.length / width)], 1 + i * 3, 3, 'hex');
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([integer(width), integer(height), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(Buffer.concat(Array(height).fill(row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function callSheet() {
  const lines = 'BT /F1 22 Tf 38 325 Td (Demo shoot schedule) Tj /F1 13 Tf 0 -38 Td (09:00  Ceremony) Tj 0 -24 Td (11:00  Portraits) Tj 0 -58 Td (StudioXOS simulation only) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 360 380] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + lines.length + ' >>\nstream\n' + lines + '\nendstream',
  ];
  let pdf = '%PDF-1.4\n', table = 'xref\n0 6\n0000000000 65535 f \n';
  objects.forEach((object, i) => {
    table += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += (i + 1) + ' 0 obj\n' + object + '\nendobj\n';
  });
  return Buffer.from(pdf + table + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF\n');
}

function sample(type) {
  if (type === 'image') return { type, filename: 'demo-palette.png', mimeType: 'image/png',
    caption: 'Demo wedding colour palette', bytes: swatch() };
  if (type === 'document') return { type, filename: 'demo-schedule.pdf', mimeType: 'application/pdf',
    caption: 'Demo shoot schedule', bytes: callSheet() };
  fail(400);
}

function check(data, actor, threadId, now) {
  safe();
  const c = data.connection;
  if (data.enabled !== true || !data.studioId || !actor?.id || actor.owner !== true ||
    !data.agents?.some(agent => agent.id === actor.id && agent.owner === true) ||
    !c?.connected || !c.phoneNumberId || !c.portfolioId || !c.businessAccountId || !Number.isSafeInteger(c.connectedAt)
    || !Number.isSafeInteger(now) || now < c.connectedAt) fail();
  const thread = data.threads.find(t => t.id === threadId);
  if (!thread?.participant || thread.sender !== c.phoneNumberId || thread.scope !== c.portfolioId ||
    thread.blocked || thread.identityReview || thread.status !== 'open') fail();
  return { studioId: data.studioId, actorId: String(actor.id), threadId, participant: thread.participant,
    sender: c.phoneNumberId, portfolio: c.portfolioId, account: c.businessAccountId, epoch: c.connectedAt };
}

function grant(data, actor, threadId, type, now) {
  const binding = check(data, actor, threadId, now);
  const { bytes, ...asset } = sample(type);
  const grantId = randomBytes(32).toString('base64url');
  const expiresAt = now + TTL;
  data.mediaGrants = (data.mediaGrants || []).filter(g => g.expiresAt > now).slice(-63);
  data.mediaGrants.push({ ...binding, hash: digest(grantId), contentHash: digest(bytes),
    mediaId: '9' + randomBytes(8).readBigUInt64BE().toString(), type, issuedAt: now, expiresAt });
  return { ...asset, size: bytes.length, grantId, expiresAt };
}

function lookup(data, actor, threadId, grantId, now) {
  const binding = check(data, actor, threadId, now);
  if (typeof grantId !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(grantId)) fail();
  const hash = digest(grantId);
  const g = data.mediaGrants?.find(entry => entry.hash === hash);
  if (!g || Object.entries(binding).some(([key, value]) => g[key] !== value) ||
    !Number.isSafeInteger(g.issuedAt) || g.issuedAt > now || g.expiresAt !== g.issuedAt + TTL || now >= g.expiresAt) fail();
  const { bytes, ...asset } = sample(g.type);
  if (!bytes.length || bytes.length > 65536 || digest(bytes) !== g.contentHash) fail();
  return { ...asset, mediaId: g.mediaId, bytes, expiresAt: g.expiresAt };
}

function resolve(data, actor, threadId, grantId, now) {
  const { type, filename, caption, mediaId } = lookup(data, actor, threadId, grantId, now);
  return { mediaId, type, caption, ...(type === 'document' ? { filename } : {}) };
}

module.exports = function connectMedia({ store, clock = Date.now }) {
  const router = express.Router();
  function handler(key, action) {
    return (req, res) => {
      res.set('Cache-Control', 'private, no-store');
      res.set('Referrer-Policy', 'no-referrer');
      res.set('X-Content-Type-Options', 'nosniff');
      try {
        safe();
        if (!req.studioId || !req.actor?.id || req.actor.owner !== true) fail();
        const body = req.body;
        if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(req.query || {}).length ||
          !req.is('application/json') || Object.keys(body).length !== 2 || !Object.hasOwn(body, key)
          || typeof body.threadId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(body.threadId)) fail(400);
        const result = action(req.studioId, req.actor, body, clock());
        res.json({ simulation: true, ...result });
      } catch (error) {
        res.status(error.code === 'META_MEDIA' ? error.status : 403)
          .json({ simulation: true, code: 'META_MEDIA', error: 'Choose a current demo attachment for this conversation.' });
      }
    };
  }
  router.post('/grant', handler('type', (studioId, actor, body, now) =>
    store.change(studioId, data => grant(data, actor, body.threadId, body.type, now))));
  router.post('/preview', handler('grantId', (studioId, actor, body, now) => {
    const { bytes, mimeType, filename, caption, type, expiresAt } =
      lookup(store.read(studioId), actor, body.threadId, body.grantId, now);
    return { mimeType, filename, caption, type, expiresAt, size: bytes.length,
      dataUrl: 'data:' + mimeType + ';base64,' + bytes.toString('base64') };
  }));
  return router;
};
module.exports.resolve = resolve;
