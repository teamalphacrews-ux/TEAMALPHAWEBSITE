// Send a readable brief through the existing client-support conversation.
// Staff review changes before altering the confirmed project or schedule.
export function shootBrief(input) {
  const event = input.event?.trim();
  if (!event || event.length > 80 || /[\r\n]/.test(event)) throw new Error('Enter an event name up to 80 characters.');
  const lines = ['Shoot details · ' + event];
  if (input.date) {
    const date = new Date(input.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== input.date) throw new Error('Check your event date.');
    lines.push('Date · ' + input.date);
  }
  const clean = (field, label, max) => {
    const value = input[field]?.trim();
    if (!value) return;
    if (value.length > max) throw new Error(label + ' is too long.');
    if (field === 'map' || field === 'moodboard') {
      let url;
      try { url = new URL(value); } catch { /* Show the same correction for incomplete links. */ }
      if (!url || url.protocol !== 'https:' || url.username || url.password || /\s/.test(value))
        throw new Error('Use a complete https link for ' + label.toLowerCase() + '.');
    }
    lines.push(label + ' · ' + value);
  };
  clean('venue', 'Venue and timing', 160);
  clean('map', 'Map', 400);
  clean('contact', 'On-day contact', 100);
  clean('moodboard', 'Reference board', 400);
  clean('notes', 'Shot list and requests', 600);
  if (lines.length < 2) throw new Error('Include at least one detail for your studio.');
  return lines.join('\n');
}
