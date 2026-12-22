// Format a standalone URL locally. Never disclose a message to a remote
// preview service or load assets from a sender-controlled origin.
export function chatLink(text) {
  if (!/^https:\/\/[^\s<>"`\\]+$/iu.test(text)) return null;
  try {
    const url = new URL(text);
    if (url.username || url.password || url.protocol !== 'https:') return null;
    const studio = url.host === 'studioxos.com' || url.host === 'www.studioxos.com';
    return { href: url.href, host: url.host, studio };
  } catch { return null; }
}
