export const statuses = {
  open: 'Open', in_progress: 'In progress', waiting: 'Waiting for user', resolved: 'Resolved', closed: 'Closed',
};
export const priorities = { low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' };
export const assignment = { mine: 'Assigned to me', unassigned: 'Unassigned' };
export const assignmentOf = ticket => ticket.assigned ? 'mine' : 'unassigned';

export function ticketChanges(ticket, draft) {
  // A private action must never include a saved user-facing draft or change its status.
  const changes = {};
  if (draft.priority !== ticket.priority) changes.priority = draft.priority;
  if (draft.assignment !== assignmentOf(ticket)) changes.assigned = draft.assignment === 'mine';
  if (draft.mode === 'note') {
    if (!draft.note.trim()) return null;
    changes.note = draft.note.trim();
    return changes;
  }
  if (draft.status !== ticket.status) changes.status = draft.status;
  if (draft.reply.trim()) changes.reply = draft.reply.trim();
  if (draft.attachment && changes.reply) changes.attachments = [draft.attachment];
  if ((draft.attachment || ['resolved', 'closed'].includes(changes.status)) && !changes.reply) return null;
  return Object.keys(changes).length ? changes : null;
}

export async function readAttachment(file) {
  if (!file || !/\.txt$/i.test(file.name) || (file.type && file.type !== 'text/plain') ||
      !file.size || file.size > 8192) throw Error('Choose a plain text file up to 8 KB.');
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
  catch { throw Error('Choose a readable UTF-8 text file.'); }
  if (!text.trim() || /<\s*[!/?a-z]|javascript\s*:|data\s*:.*;base64|\uFFFD/i.test(text) || /\p{Cc}/u.test(text.replace(/[\r\n\t]/g, ''))) throw Error('Choose a nonempty plain text file.');
  return { name: 'details.txt', type: 'text/plain', text };
}

export function articleDraft(values) {
  const checks = values.checks.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
  if (!checks.length || checks.length > 5 || checks.some(check => check.length < 3 || check.length > 240)) {
    throw Error('Add 1–5 checks, each on a separate line with 3–240 characters.');
  }
  const { id, revision, module, title, answer, source } = values;
  return { ...(id && { id, revision }), module, title: title.trim(), answer: answer.trim(), source: source.trim(), checks };
}

export function ratio(numerator, denominator) {
  return denominator > 0 ? ((100 * numerator / denominator).toFixed(1).replace(/\.0$/, '') + '%') : '—';
}
