// The owner's business-record export is a JSON reference copy. Only the
// separate encrypted recovery archive can be imported by the restore tool.
const validSize = value => Number.isSafeInteger(value) && value > 0;
const validCount = value => Number.isSafeInteger(value) && value >= 0;

export function describeCopy({ records, bytes }) {
  const size = bytes < 1024 ? bytes + ' B' : bytes < 1024 ** 2
    ? (bytes / 1024).toFixed(1) + ' KiB' : (bytes / 1024 ** 2).toFixed(1) + ' MiB';
  return records.toLocaleString() + (records === 1 ? ' record' : ' records') + ' · ' + size;
}

export function checkCopyEstimate(value, status) {
  if (!value || value.workspaceId !== status.workspaceId || value.revision !== status.revision ||
      !validSize(value.bytes) || !validSize(value.maxBytes) || !validCount(value.records) ||
      value.includesFileContents !== false || value.restorable !== false ||
      value.downloadable !== (value.bytes <= value.maxBytes)) {
    throw new Error('The size could not be verified for this studio. Check reset status again.');
  }
  return { bytes: value.bytes, records: value.records, maxBytes: value.maxBytes, downloadable: value.downloadable };
}

export async function verifyDataCopy(response, status) {
  const header = key => response.headers.get('x-backup-' + key);
  const digest = header('sha256');
  const records = Number(header('records'));
  const bytes = Number(header('bytes'));
  if (response.headers.get('content-type')?.split(';')[0] !== 'application/json' ||
      header('workspace') !== status.workspaceId || header('revision') !== String(status.revision) ||
      !validSize(bytes) || !validCount(records) || header('records') !== String(records) ||
      !/^[0-9a-f]{64}$/.test(digest)) {
    throw new Error('The server could not verify this studio’s data copy. Check reset status and try again.');
  }
  if (!globalThis.crypto?.subtle) throw new Error('Open Studio X OS over HTTPS to verify your data copy.');
  const blob = await response.blob();
  if (blob.size !== bytes) throw new Error('The download was incomplete. Please download another copy.');
  const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  const computed = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
  if (digest !== computed) throw new Error('The file failed its integrity check. Please download another copy.');
  return { blob, records, bytes };
}
