// A plain-text copy preserves the exact version and receipt displayed to both parties.
export function downloadContract({ title, content, quoteNumber, version, signedAt, signedBy, consent, digest, verification }) {
  const method = verification === 'WhatsApp code' ? 'WhatsApp' : 'email';
  const text = [title, [quoteNumber, 'Version ' + version].filter(Boolean).join(' · '), content,
    ...(signedAt ? [consent, 'Signed by ' + signedBy + ' via ' + method + ' code on ' + new Date(signedAt).toISOString()] : ['Awaiting signature']),
    'Version reference ' + digest].join('\n\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'contract-v' + version + '.txt';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}
