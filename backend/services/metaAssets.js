'use strict';

const { createHash } = require('node:crypto');

const MAX_BYTES = 5 * 1024 * 1024;
const formats = new Map([
  ['image/jpeg', ['image', /\.jpe?g$/i, b => b[0] === 255 && b[1] === 216 && b[2] === 255]],
  ['image/png', ['image', /\.png$/i, b => b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a']],
  ['application/pdf', ['document', /\.pdf$/i, b => b.subarray(0, 5).toString('latin1') === '%PDF-']],
  ['audio/mpeg', ['audio', /\.mp3$/i, b => b.subarray(0, 3).toString('latin1') === 'ID3' ||
    (b[0] === 255 && (b[1] & 0xe6) === 0xe2)]],
  ['video/mp4', ['video', /\.mp4$/i, b => b.length >= 12 && b.subarray(4, 8).toString('latin1') === 'ftyp' &&
    /^(isom|iso[2-9]|mp4[12]|avc1|M4V |dash)$/.test(b.subarray(8, 12).toString('latin1'))]],
]);
const matches = (value, re) => typeof value === 'string' && re.test(value);
const id = value => matches(value, /^\d{5,30}$/);
const nameOK = value => matches(value, /^[a-z0-9_]{1,512}$/);
const languageOK = value => matches(value, /^[a-z]{2,3}(?:_[A-Z]{2})?$/);
const exact = (data, keys) => data && Object.getPrototypeOf(data) === Object.prototype &&
  Object.keys(data).every(key => keys.includes(key));
const control = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u;
const invalid = () => Object.assign(new Error('Check the selected attachment or approved template.'),
  { status: 400, code: 'META_INPUT', ambiguous: false });
const unavailable = () => Object.assign(new Error('WhatsApp could not verify this attachment or template.'),
  { status: 502, code: 'META_UNAVAILABLE', ambiguous: false });

function validBytes(bytes, mime) {
  return Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= MAX_BYTES && formats.get(mime)?.[2](bytes);
}

// Signature checks are a format gate. Never trust the extension or content
// type alone, and serve the bytes as a download on the authenticated route.
function validateFile(file, kind) {
  const { bytes, mime, filename } = file || {};
  const format = formats.get(mime);
  if (!format || format[0] !== kind || !validBytes(bytes, mime) ||
      typeof filename !== 'string' || filename.length > 120 || filename !== filename.trim() ||
      filename.startsWith('.') || /[\p{Cf}\\/:*?"<>|]/u.test(filename) || control.test(filename) ||
      !format[1].test(filename)) throw invalid();
  return true;
}

function parseBody(body) {
  if (typeof body !== 'string' || !body.trim() || body.length > 1024 ||
      control.test(body.replace(/\n/g, ''))) return -1;
  let count = 0;
  const plain = body.replace(/\{\{(\d+)\}\}/g, (token, n) => n === String(++count) ? '' : token);
  return /[{}]/.test(plain) || count > 10 ? -1 : count;
}

function templateRecord(row) {
  if (!nameOK(row?.name) || !languageOK(row.language) || row.status !== 'APPROVED' ||
      row.category !== 'UTILITY' || (row.parameter_format !== undefined && row.parameter_format !== 'POSITIONAL') ||
      !Array.isArray(row.components) || row.components.length !== 1) return null;
  const [part] = row.components;
  if (!exact(part, ['type', 'text', 'example']) || part.type !== 'BODY') return null;
  const parameters = parseBody(part.text);
  return parameters < 0 ? null : { name: row.name, language: row.language, body: part.text, parameters };
}

function selection(input) {
  const { name, language, body, parameters } = input || {};
  if (!exact(input, ['name', 'language', 'body', 'parameters']) || !nameOK(name) || !languageOK(language) ||
      !Array.isArray(parameters) || parseBody(body) !== parameters.length ||
      Array.from(parameters).some(p => typeof p !== 'string' || !p.trim() || p.length > 256 ||
        control.test(p) || /[{}]| {4}/.test(p))) throw invalid();
  return { name, language, body, parameters: [...parameters] };
}

const templateFields = 'name,language,category,status,components,parameter_format';
const cursor = value => matches(value, /^[\w+/=-]{1,2048}$/);
function templateQuery(name, after) {
  return { fields: templateFields, category: '["UTILITY"]', status: '["APPROVED"]', limit: '100',
    ...(name && { name }), ...(after && { after }) };
}

function validTemplateQuery(params) {
  const name = params.get('name'), after = params.get('after');
  if ((name !== null && !nameOK(name)) || (after !== null && !cursor(after))) return false;
  const expected = Object.entries(templateQuery(name, after));
  return params.size === expected.length && expected.every(([key, value]) => params.get(key) === value);
}

// Never follow paging.next. Extract only a bounded cursor and build each new
// URL from the pinned account. Invalidate an ambiguous name/language pair.
async function templates(request, binding, token, check, name) {
  const catalog = new Map(), seen = new Set();
  let after;
  do {
    await check();
    const reply = await request(binding.businessAccountId + '/message_templates', {
      token, query: templateQuery(name, after),
    });
    if (!Array.isArray(reply.data) || reply.data.length > 100) throw unavailable();
    for (const row of reply.data) {
      if (!nameOK(row?.name) || !languageOK(row.language) || (name && name !== row.name)) continue;
      const key = row.name + ':' + row.language;
      catalog.set(key, catalog.has(key) ? null : templateRecord(row));
    }
    if (!reply.paging?.next) break;
    after = reply.paging.cursors?.after;
    if (!cursor(after) || seen.has(after) || seen.size >= 4) throw unavailable();
    seen.add(after);
  } while (true);
  return [...catalog.values()].filter(Boolean);
}

function validMediaURL(href, mediaId) {
  if (!id(mediaId) || typeof href !== 'string' || href.length > 4096 ||
      !/^https:\/\/lookaside\.fbsbx\.com\/whatsapp_business\/attachments\/?\?[^\s#\\]+$/.test(href)) return false;
  const url = new URL(href);
  return url.origin === 'https://lookaside.fbsbx.com' && !url.username && !url.password && !url.hash &&
    url.searchParams.getAll('mid').length === 1 && url.searchParams.get('mid') === mediaId &&
    !url.searchParams.has('access_token');
}

async function download(request, transport, binding, token, mediaId, check, inspect) {
  if (typeof inspect !== 'function') throw unavailable();
  if (!id(mediaId)) throw invalid();
  await check();
  const info = await request(mediaId, { token, query: { phone_number_id: binding.phoneNumberId }, mediaId });
  const { mime_type: mime, file_size: size, sha256, url } = info;
  if (info.id !== mediaId || info.messaging_product !== 'whatsapp' ||
      !Number.isSafeInteger(size) || size < 1 || size > MAX_BYTES || !formats.has(mime) ||
      !matches(sha256, /^(?:[a-fA-F0-9]{64}|[a-zA-Z0-9+/]{43}=)$/) || !validMediaURL(url, mediaId)) throw unavailable();
  await check();
  let response, bytes;
  try {
    response = await transport(url, { method: 'GET', credentials: 'omit', cache: 'no-store',
      redirect: 'error', headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(15000) }, mediaId);
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    const length = response.headers.get('content-length');
    if (response.status !== 200 || response.redirected || (response.url && response.url !== url) ||
        (type !== mime && type !== 'application/octet-stream') || (length !== null && length !== String(size))) throw unavailable();
    bytes = Buffer.alloc(size);
    let total = 0;
    for await (const chunk of response.body) {
      if (chunk.length > size - total) throw unavailable();
      bytes.set(chunk, total);
      total += chunk.length;
    }
    if (total !== size || !validBytes(bytes, mime)) throw unavailable();
    const digest = createHash('sha256').update(bytes).digest();
    if (digest.toString('hex') !== sha256.toLowerCase() && digest.toString('base64') !== sha256) throw unavailable();
  } catch {
    bytes?.fill(0);
    try { await response?.body?.cancel(); } catch { /* Closed or cancelled by async iteration. */ }
    throw unavailable();
  }
  try {
    await check();
    if (await inspect(bytes) !== 'clean') throw unavailable();
    await check();
    return { bytes, mime };
  } catch (error) {
    bytes.fill(0);
    throw error;
  }
}

// Authorize the upload/lookup separately from the message. A STOP, expired
// grant or workspace switch while Meta is responding must stop the send.
function graphAssets({ request, transport, send }) {
  return {
    async templates(binding, token, check) {
      const rows = await templates(request, binding, token, check);
      await check();
      return rows;
    },
    download: (binding, token, mediaId, check, inspect) =>
      download(request, transport, binding, token, mediaId, check, inspect),
    async dispatch(binding, token, input, check, inspect) {
      const { type, to, file, caption } = input;
      if (!matches(to, /^\+?[1-9]\d{6,14}$/) && !matches(to, /^[A-Z]{2}\.(?:ENT\.)?[A-Za-z0-9]{1,128}$/)) throw invalid();
      const message = { phoneNumberId: binding.phoneNumberId, type, to };
      if (type === 'template') {
        if (!exact(input, ['type', 'to', 'template'])) throw invalid();
        const selected = selection(input.template);
        const rows = await templates(request, binding, token, check, selected.name);
        if (!rows.some(row => row.name === selected.name && row.language === selected.language &&
          row.parameters === selected.parameters.length && row.body === selected.body)) throw invalid();
        message.template = selected;
      } else {
        if (!exact(input, ['type', 'to', 'file', 'caption']) ||
            (caption != null && (type === 'audio' || typeof caption !== 'string' || !caption.trim() ||
              caption.length > 1024 || control.test(caption.replace(/\n/g, ''))))) throw invalid();
        if (typeof inspect !== 'function') throw unavailable();
        const { bytes, mime, filename } = file || {};
        validateFile({ bytes, mime, filename }, type);
        // Snapshot before the first await. The multipart upload must contain
        // exactly the bytes inspected, even if the draft changes meanwhile.
        const snapshot = Buffer.from(bytes);
        const form = new FormData();
        try {
          if (await inspect(snapshot) !== 'clean') throw unavailable();
          form.set('messaging_product', 'whatsapp');
          form.set('type', mime);
          form.set('file', new Blob([snapshot], { type: mime }), filename);
        } finally {
          snapshot.fill(0);
        }
        if (type === 'document') message.filename = filename;
        if (caption) message.caption = caption;
        await check();
        const result = await request(binding.phoneNumberId + '/media', { token, form });
        if (!id(result.id)) throw unavailable();
        message.mediaId = result.id;
      }
      await check();
      return send(message, token);
    },
  };
}

module.exports = { graphAssets, validMediaURL, validTemplateQuery, validateFile, selection, MAX_BYTES };
