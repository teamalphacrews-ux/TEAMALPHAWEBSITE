'use strict';

// Only these fields cross the webhook boundary. Never persist a provider
// payload, a contact's address book record, a media URL or a Graph error.
const DAY = 86400000;
const STOP = /^(?:stop(?:\s*all)?|unsubscribe|opt[ _-]?out|please (?:stop|unsubscribe)(?: messaging me)?|do not (?:contact|message) me|don't message me|ಸಂದೇಶ ಕಳುಹಿಸಬೇಡಿ|ನಿಲ್ಲಿಸಿ|बंद करो|मैसेज मत भेजो)[\s.!]*$/iu;
const array = value => Array.isArray(value) ? value : [];
const phone = value => typeof value === 'string' && /^[1-9]\d{6,14}$/.test(value);
const user = value => typeof value === 'string' && /^[A-Z]{2}\.(?:ENT\.)?[A-Za-z0-9]{1,128}$/.test(value);
const providerId = value => typeof value === 'string' && /^[a-zA-Z0-9._=:+/-]{1,300}$/.test(value);
const clean = (value, max = 96) => typeof value === 'string'
  ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max) : '';
const time = value => (typeof value === 'string' || Number.isSafeInteger(value)) &&
  /^\d{1,12}$/.test(value) ? Number(value) * 1000 : 0;
const delivery = ['accepted', 'sent', 'failed', 'delivered', 'read'];
const windowTypes = new Set(['text', 'image', 'video', 'audio', 'document', 'sticker', 'location',
  'contacts', 'interactive', 'button', 'order']);

function message(value, item, origin, since, now, thread) {
  const at = time(item?.timestamp);
  if (!providerId(item?.id) || !at || at > now + 60000) return;
  const echo = origin === 'echo', imported = origin === 'history';
  // A delayed message from a previous connection must not open a new window.
  if (imported ? (at < since - 180 * DAY || at > since) : at < since) return;
  const number = imported ? (thread.context?.wa_id || thread.id) : echo ? item.to : item.from;
  const bsuid = imported ? thread.context?.user_id : echo ? item.to_user_id : item.from_user_id;
  const contact = array(value.contacts).find(c => c &&
    (bsuid ? c.user_id === bsuid : phone(number) && c.wa_id === number));
  const identity = bsuid || contact?.user_id;
  if (identity ? !user(identity) : !phone(number)) return;
  const participant = identity || number;
  const inbound = !echo && (!imported || (identity && identity === item.from_user_id) ||
    (phone(number) && number === item.from));
  const kind = typeof item.type === 'string' && /^[a-z_]{1,25}$/.test(item.type) ? item.type : 'unsupported';
  const body = clean(item.text?.body || item.button?.text || item.interactive?.button_reply?.title ||
    item.interactive?.list_reply?.title || item[kind]?.caption, 4096);
  const media = inbound && origin === 'live' && ['image', 'audio', 'video', 'document'].includes(kind)
    ? item[kind] : null;
  const reference = media && typeof media.id === 'string' && /^\d{5,30}$/.test(media.id) &&
    typeof media.mime_type === 'string' && /^(?:image\/(?:jpeg|png)|application\/pdf|audio\/mpeg|video\/mp4)$/.test(media.mime_type) &&
    (media.sha256 == null || (typeof media.sha256 === 'string' && /^(?:[a-fA-F0-9]{64}|[A-Za-z0-9+/]{43}=)$/.test(media.sha256)))
    ? { mediaId: media.id, mediaMime: media.mime_type, ...(media.sha256 && { mediaHash: media.sha256 }) } : {};
  const stop = inbound && [body, item.button?.payload, item.interactive?.button_reply?.id,
    item.interactive?.list_reply?.id].some(value => STOP.test(clean(value)));
  return {
    type: 'message', providerId: item.id, at, origin, participant, direction: inbound ? 'in' : 'out',
    phone: phone(number) ? number : phone(contact?.wa_id) ? contact.wa_id : '', name: clean(contact?.profile?.name),
    ...reference, kind, text: body || '[' + kind + ']', stop, opensWindow: windowTypes.has(kind),
  };
}

function* events(connection, change, now) {
  const value = change?.value;
  if (value?.messaging_product !== 'whatsapp' ||
      value.metadata?.phone_number_id !== connection.phoneNumberId) return;
  const since = Number(connection.connectedAt);
  const importing = connection.mode === 'coexistence' && connection.history === true;
  if (change.field === 'messages') {
    for (const item of array(value.messages)) {
      const event = message(value, item, 'live', since, now);
      if (event) yield event;
    }
    for (const item of array(value.statuses)) {
      if (!providerId(item?.id) || delivery.indexOf(item.status) < 1) continue;
      // Cloud API reports whole seconds. The initial partial second can
      // legitimately overlap both activation and the first send.
      const at = time(item.timestamp);
      if (!at || at + 999 < since || at > now + 60000 ||
          (item.recipient_user_id == null && item.recipient_id == null) ||
          (item.recipient_user_id != null && !user(item.recipient_user_id)) ||
          (item.recipient_id != null && !phone(item.recipient_id))) continue;
      yield { type: 'status', providerId: item.id, status: item.status, at,
        recipient: item.recipient_user_id, phone: item.recipient_id };
    }
  } else if (change.field === 'smb_message_echoes' && connection.mode === 'coexistence') {
    for (const item of array(value.message_echoes)) {
      const event = message(value, item, 'echo', since, now);
      if (event) yield event;
    }
  } else if (change.field === 'smb_app_state_sync' && importing) {
    for (const item of array(value.state_sync)) {
      if (item?.type !== 'contact' || !['add', 'remove'].includes(item.action)) continue;
      const { user_id: identity, phone_number: number, full_name: name } = item.contact || {};
      const at = time(item.metadata?.timestamp);
      if (!at || at > now + 60000 || (identity ? !user(identity) : !phone(number))) continue;
      const removed = item.action === 'remove';
      yield { type: 'contact', participant: identity || number, at, removed, name: removed ? '' : clean(name) };
    }
  } else if (change.field === 'history' && importing && now < since + DAY) {
    for (const batch of array(value.history)) {
      if (batch?.errors) continue;
      for (const thread of array(batch?.threads)) {
        for (const item of array(thread?.messages)) {
          const event = message(value, item, 'history', since, now, thread);
          if (event) yield event;
        }
      }
    }
  }
}

module.exports = { DAY, delivery, events, providerId, validBusinessUser: user };
