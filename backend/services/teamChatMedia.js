const { AsyncLocalStorage } = require('node:async_hooks');
const multer = require('multer');
const { validId, failure } = require('../saas/access');
const { Post } = require('../models/TeamChat');

const maxBytes = 8 * 1024 * 1024;
const parse = multer({
  storage: multer.memoryStorage(), defParamCharset: 'utf8',
  limits: { fileSize: maxBytes, files: 1, fields: 5, fieldSize: 16000, fieldNameSize: 32,
    fieldNestingDepth: 0, parts: 6 },
}).single('file');
let uploads = 0;

function upload(req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  if (!req.is('multipart/form-data')) return res.status(400).json({ error: 'Choose one file to share.' });
  // Cap transient upload buffers on small API instances.
  if (uploads >= 4) return res.status(503).json({ error: 'Uploads are busy. Please retry shortly.' });
  uploads++;
  res.once('close', () => { uploads--; });
  // Multipart streams can finish outside the original async resource. Preserve
  // both the workspace and the outstanding maintenance lease in the callback.
  parse(req, res, AsyncLocalStorage.bind(err => {
    if (req.aborted || res.destroyed) return;
    if (err?.code === 'LIMIT_FILE_SIZE' || req.file?.size > maxBytes)
      return res.status(413).json({ error: 'Choose a file up to 8 MiB.' });
    if (err || !req.file?.size) return res.status(400).json({ error: 'Choose one non-empty file to share.' });
    next();
  }));
}

const has = (bytes, start, text) => bytes.toString('latin1', start, start + text.length) === text;
function mp4(bytes, track) {
  if (!has(bytes, 4, 'ftyp') || bytes.length < 24 || bytes.readUInt32BE(0) < 16) return false;
  // Safari voice and ordinary MP4 share a container. Identify the track
  // handler inside the movie header, including fragmented recordings.
  const moov = bytes.indexOf('moov');
  if (moov < 4 || bytes.indexOf('mdat') < 4) return false;
  const end = moov - 4 + bytes.readUInt32BE(moov - 4);
  if (end > bytes.length) return false;
  const header = bytes.subarray(moov, end);
  let audio = false;
  for (let i = header.indexOf('hdlr'); i >= 0; i = header.indexOf('hdlr', i + 4)) {
    if (has(header, i + 12, 'vide')) return track === 'video';
    if (has(header, i + 12, 'soun')) audio = true;
  }
  return audio && track === 'audio';
}

function mp3(bytes) {
  let i = 0;
  if (has(bytes, 0, 'ID3')) {
    if (bytes.length < 10) return false;
    // Skip the variable-length ID3 tag, then check for a Layer III frame.
    i = 10 + bytes.subarray(6, 10).reduce((size, b) => size * 128 + (b & 127), 0);
  }
  return i + 4 < bytes.length && bytes[i] === 255 && (bytes[i + 1] & 0xe6) === 0xe2 &&
    (bytes[i + 2] & 0xf0) !== 0xf0 && (bytes[i + 2] & 0x0c) !== 0x0c;
}

const formats = new Map([
  ['image/jpeg', ['jpg', b => has(b, 0, '\xff\xd8\xff') && has(b, b.length - 2, '\xff\xd9')]],
  ['image/png', ['png', b => has(b, 0, '\x89PNG\r\n\x1a\n') && has(b, 12, 'IHDR') && has(b, b.length - 8, 'IEND')]],
  ['image/gif', ['gif', b => (has(b, 0, 'GIF87a') || has(b, 0, 'GIF89a')) && b.length > 13 && b.at(-1) === 59]],
  ['image/webp', ['webp', b => has(b, 0, 'RIFF') && has(b, 8, 'WEBPVP8') && b.readUInt32LE(4) + 8 === b.length]],
  ['application/pdf', ['pdf', b => has(b, 0, '%PDF-') && b.subarray(-1024).includes('%%EOF')]],
  ['video/mp4', ['mp4', b => mp4(b, 'video')]],
  ['audio/mp4', ['m4a', b => mp4(b, 'audio')]],
  ['audio/mpeg', ['mp3', mp3]],
  ['audio/webm', ['webm', b => has(b, 0, '\x1a\x45\xdf\xa3') && b.subarray(4, 128).includes('webm') &&
    /A_(OPUS|VORBIS)/.test(b.toString('latin1', 0, 65536))]],
  ['audio/ogg', ['ogg', b => has(b, 0, 'OggS\x00') && /OpusHead|vorbis/.test(b.toString('latin1', 0, 512))]],
]);
const aliases = new Map([['image/jpg', 'image/jpeg'], ['audio/mp3', 'audio/mpeg'],
  ['audio/x-m4a', 'audio/mp4'], ['audio/m4a', 'audio/mp4']]);

function metadata(name, type, bytes, voice) {
  const mime = aliases.get(type) || type;
  const format = formats.get(mime);
  if (!format || !Buffer.isBuffer(bytes) || bytes.length > maxBytes || !format[1](bytes))
    throw failure(415, 'Choose a supported image, PDF, MP4 or audio file with matching contents.');
  const kind = mime === 'application/pdf' ? 'file' : mime.split('/')[0];
  if (voice && kind !== 'audio') throw failure(400, 'Voice messages require audio.');
  // Never use a supplied extension, path or bidirectional control in a download.
  const base = name.normalize('NFKC').replace(/\.[^.]*$/, '')
    .replace(/[\p{C}<>:"/\\|?*]/gu, '').replace(/^\.+/, '').trim();
  const safe = Array.from(base).slice(0, 100).join('') || 'attachment';
  return { name: safe + '.' + format[0], mime, size: bytes.length, kind: voice ? 'voice' : kind };
}

const unavailable = () => failure(404, 'This attachment is unavailable.');
async function send(ctx, req) {
  const { memberHistory, append, present } = require('./teamChat');
  const { body, file } = req;
  if (!file || !body || Object.keys(body).some(k => !['room', 'nonce', 'text', 'replyTo', 'voice'].includes(k)) ||
      Object.values(body).some(value => typeof value !== 'string') ||
      !body.nonce || !/^[A-Za-z0-9_-]{8,80}$/.test(body.nonce) ||
      (body.text || '').length > 4000 || (body.voice !== undefined && body.voice !== 'true'))
    throw failure(400, 'Check the attachment details and try again.');
  const { nonce, replyTo } = body;
  const history = await memberHistory(ctx, body.room);
  const { room } = history;
  const parent = validId(replyTo) ? await Post.findOne(history.where(replyTo)).lean() : null;
  if (replyTo !== undefined && !parent) throw unavailable();
  const text = (body.text || '').trim();
  const attachment = metadata(file.originalname, file.mimetype, file.buffer, body.voice === 'true');
  const record = { room, nonce, text, replyTo, kind: 'message', attachment, attachmentBytes: file.buffer };
  // Share the plain-message unique key, including across concurrent requests.
  // Compare exact bytes on a retry so even equal-size files cannot collide.
  const key = { room, nonce, authorId: ctx.me };
  for (let attempt = 0; ; attempt++) {
    const prior = await Post.findOne(key).select('+attachmentBytes');
    if (prior) {
      if (history.cleared(prior._id) || prior.hiddenFor?.some(id => String(id) === ctx.me)) throw unavailable();
      if (!prior.attachment || !prior.attachmentBytes || prior.text !== text || String(prior.replyTo) !== String(replyTo) ||
          Object.keys(attachment).some(k => prior.attachment[k] !== attachment[k]) ||
          !file.buffer.equals(prior.attachmentBytes))
        throw failure(409, 'That send request has already been used.');
      return { message: present(ctx, prior, parent) };
    }
    try {
      const post = await Post.db.transaction(session => append(ctx, record, session));
      return { message: present(ctx, post, parent) };
    } catch (err) {
      // A simultaneous first send may also create the channel.
      if (err.code !== 11000 || attempt >= 2) throw err;
    }
  }
}

async function download(ctx, req, res) {
  const history = await require('./teamChat').memberHistory(ctx, req.query.room);
  const post = await Post.findOne(history.where(req.params.id)).select('attachment +attachmentBytes');
  if (!post?.attachment || !post.attachmentBytes) throw unavailable();
  const { name, mime, kind } = post.attachment;
  const file = metadata(name, mime, post.attachmentBytes, kind === 'voice');
  const disposition = file.kind === 'file' ? 'attachment' : 'inline';
  const encoded = encodeURIComponent(file.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16));
  res.set({
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Content-Type': file.mime, 'Content-Length': String(file.size),
    'Content-Disposition': disposition + "; filename*=UTF-8''" + encoded,
  });
  res.end(post.attachmentBytes);
}

module.exports = { upload, send, download };
