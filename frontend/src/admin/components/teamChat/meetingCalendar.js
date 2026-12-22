// Native datetime-local controls have no time zone. Convert exactly once before posting.
export function localTimeValue(date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

// Never let a stale private selection fall back to broadcasting in the group.
export function meetingDestination(room, peers, audience, teammateId) {
  if (room.kind === 'dm') {
    return peers.some(person => 'dm_' + person.id === room.key) ? room.key : null;
  }
  if (audience === 'group') return room.key;
  if (audience === 'person' && peers.some(person => person.id === teammateId)) return 'dm_' + teammateId;
  return null;
}

export function meetingLink(input) {
  if (!input || input.length > 500 || /[\s\\]/u.test(input) || !/^https:\/\//i.test(input)) return '';
  try {
    const url = new URL(input);
    return url.username || url.password || url.href.length > 500 ? '' : url.href;
  } catch {
    return '';
  }
}

export function prepareMeeting({ title, start, duration, link }, now = Date.now()) {
  const text = title.trim();
  const date = new Date(start);
  const minutes = Number(duration);
  const url = meetingLink(link.trim());
  if (!text || text.length > 140) return { error: 'Enter a meeting title up to 140 characters.' };
  if (!Number.isFinite(date.getTime()) || localTimeValue(date) !== start || date <= now || date - now > 365 * 86400000) {
    return { error: 'Choose a future start time within the next 365 days.' };
  }
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 480) {
    return { error: 'Enter a duration from 5 to 480 whole minutes.' };
  }
  if (link.trim() && !url) return { error: 'Use an HTTPS link up to 500 characters without sign-in credentials.' };
  return { text, meeting: { start: date.toISOString(), minutes, ...(url && { url }) } };
}

const stamp = date => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const escapeTitle = text => text.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/[;,]/g, '\\$&');

// iCalendar content lines use CRLF and wrap after 75 octets, never inside a UTF-8 character.
function fold(line) {
  let output = '', length = 0;
  for (const char of line) {
    const cp = char.codePointAt(0);
    const bytes = cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4;
    if (length + bytes > 75) {
      output += '\r\n ';
      length = 1;
    }
    output += char;
    length += bytes;
  }
  return output;
}

export function calendarFile({ id, meeting, text }) {
  if (meeting.cancelled) return '';
  const start = new Date(meeting.start);
  const end = new Date(start.getTime() + meeting.minutes * 60000);
  const url = meetingLink(meeting.url);
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Studio X OS//Team chat//EN', 'BEGIN:VEVENT',
    'UID:' + encodeURIComponent(id) + '@studioxos.com', 'DTSTAMP:' + stamp(new Date()),
    'DTSTART:' + stamp(start), 'DTEND:' + stamp(end), 'CLASS:PRIVATE',
    'SUMMARY:' + escapeTitle(text), ...(url ? ['URL:' + url] : []),
    'END:VEVENT', 'END:VCALENDAR', '',
  ].map(fold).join('\r\n');
}
