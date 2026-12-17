export const statuses = { open: 'Open', in_progress: 'In progress', waiting: 'Waiting for you', resolved: 'Resolved', closed: 'Closed' };
export const ticketFields = [
  ['subject', 'Subject', 100],
  ['description', 'Description', 4000],
  ['impact', 'Impact', 1000],
  ['expected', 'Expected behavior', 1000],
  ['actual', 'Actual behavior', 1000],
  ['steps', 'Steps tried', 1000],
  ['errorRef', 'Error references', 1000],
];
export function previewFields(draft) {
  return Object.fromEntries(ticketFields.map(([key, , max]) => [key, String(draft[key] ?? '').slice(0, max)]));
}
export function ticketPayload(values) {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.trim()]));
}

export async function readEvidence(file) {
  const invalid = new Error('Choose a plain text file (.txt) up to 8 KB.');
  if (!file || !file.size || file.size > 8192 || !/\.txt$/i.test(file.name) || (file.type && file.type !== 'text/plain')) throw invalid;
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
  catch { throw invalid; }
  if (!text.trim() || /<\s*[!/?a-z]|javascript\s*:|data\s*:.*;base64/i.test(text) || /[\p{Cc}]/u.test(text.replace(/[\r\n\t]/g, ''))) throw invalid;
  return { name: 'details.txt', type: 'text/plain', text };
}
