const extensionId = import.meta.env.VITE_STUDIO_FOCUS_EXTENSION_ID || 'gfgbmgabahmfndendamhljflcclhlpie';

// Only a session nonce and deadline cross the extension boundary.
export async function siteBlocker(type, run) {
  const runtime = window.chrome?.runtime;
  if (!runtime?.sendMessage) return null;
  const message = { type };
  if (run) message.sessionId = run.id;
  if (type === 'start') message.endsAt = run.end;
  let timer;
  try {
    const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(null), 4000); });
    return await Promise.race([runtime.sendMessage(extensionId, message), timeout]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
