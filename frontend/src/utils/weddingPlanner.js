export function chronological(rows) {
  return [...rows].sort((a,b) => (a.date + a.start).localeCompare(b.date + b.start));
}

export function conflicts(rows) {
  // ISO dates sort as calendar days, including the day after an overnight event.
  const clashes = new Set();
  rows.forEach((row, i) => {
    const next = row.overnight
      ? new Date(Date.parse(row.date + 'T00:00:00Z') + 86400000).toISOString().slice(0,10)
      : row.date;
    for (let j = i + 1; j < rows.length && rows[j].date + rows[j].start < next + row.end; j++) {
      clashes.add(i);
      clashes.add(j);
    }
  });
  return clashes;
}

const stamp = value => new Date(value).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
const escape = text => text.replace(/([\\,;])/g,'\\$1').replace(/\r\n?|\n/g,'\\n');
// RFC 5545 content lines fold at 75 octets, including the continuation space.
function fold(text) {
  const encoder = new TextEncoder();
  let result = '', size = 0;
  for (const ch of text) {
    const count = encoder.encode(ch).length;
    if (size + count > 75) { result += '\r\n '; size = 1; }
    size += count;
    result += ch;
  }
  return result;
}

export function weddingCalendar({ approvedAt, approvedRevision, confirmed }) {
  if (!approvedAt || !approvedRevision || !confirmed?.length) throw new Error('No confirmed schedule yet.');
  const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Studio X OS//Wedding Planner//EN','CALSCALE:GREGORIAN'];
  for (const row of confirmed) {
    lines.push('BEGIN:VEVENT', 'UID:' + row.key + '@studioxos.com', 'DTSTAMP:' + stamp(approvedAt),
      'SEQUENCE:' + approvedRevision, 'DTSTART:' + stamp(row.startAt), 'DTEND:' + stamp(row.endAt),
      'SUMMARY:' + escape(row.title), 'LOCATION:' + escape(row.venue), 'CLASS:PRIVATE', 'END:VEVENT');
  }
  return [...lines, 'END:VCALENDAR', ''].map(fold).join('\r\n');
}

export function downloadWeddingCalendar(plan) {
  const blob = new Blob([weddingCalendar(plan)], {type:'text/calendar;charset=utf-8'});
  const link = document.createElement('a');
  link.download = 'wedding-schedule.ics';
  link.href = URL.createObjectURL(blob);
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
