(() => {
  'use strict';
  const origin = 'https://studioxos.com';
  const nonce = '__STUDIO_NONCE__';
  if (window.top !== window || location.origin !== origin || window.StudioOSNative?.available ||
      !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(nonce)) return false;

  // WebView.postWebMessage targets the main frame and has no source Window.
  // Do not treat a page's postMessage, an iframe or a synthetic event as native.
  function handshake(event) {
    if (event.source != null || !event.isTrusted || event.data !== nonce ||
        event.ports?.length !== 1 || window.top !== window || location.origin !== origin) return;
    event.stopImmediatePropagation();
    stopListening();
    if (!window.StudioOSNative?.available) install(event.ports[0]);
    else event.ports[0].close();
  }
  function stopListening() {
    clearTimeout(expiry);
    window.removeEventListener('message', handshake, true);
  }
  const expiry = setTimeout(stopListening, 15000);
  window.addEventListener('message', handshake, true);
  return true;

  // Older web releases can still offer browser-only identity providers.
  function matchWebControls() {
    if (!document.head || !document.createElement || document.getElementById?.('studio-mobile-presentation')) return;
    const style = document.createElement('style');
    style.id = 'studio-mobile-presentation';
    style.textContent = `
      .xh-account[data-entry="login"] :is(.saas-social-auth,.saas-auth-divider,.xh-create-studio,a[href^="/signup"]) { display:none !important; }
      .sx-dir-pages::before { -webkit-backdrop-filter:none !important; backdrop-filter:none !important; }
    `;
    document.head.appendChild(style);
  }
  function install(port) {
    matchWebControls();
    const pending = new Map();
    const maxBytes = 50 * 1024 * 1024;
    const chunkSize = 192 * 1024;
    let workspace = null;
    let lifetime = new AbortController();
    let closed = false;
    const aborted = () => new DOMException('The studio session changed. Please try again.', 'AbortError');
    function assertCurrent(signal) {
      if (closed || signal.aborted || location.origin !== origin) throw aborted();
    }
    function showFailure(error) {
      if (error.name !== 'AbortError') window.alert(error.message || 'Please try again.');
    }
    function requireTap() {
      if (document.hidden || (navigator.userActivation && !navigator.userActivation.isActive)) {
        throw new DOMException('Tap the action in Studio X OS to continue.', 'NotAllowedError');
      }
    }
    function send(message, timeout = 30000) {
      return new Promise((resolve, reject) => {
        const signal = lifetime.signal;
        assertCurrent(signal);
        const requestId = crypto.randomUUID();
        const cancel = () => finish(aborted());
        const timer = setTimeout(() => finish(new Error('The app took too long to respond. Please try again.')), timeout);
        function finish(error, result) {
          clearTimeout(timer);
          pending.delete(requestId);
          signal.removeEventListener('abort', cancel);
          if (error) reject(error);
          else resolve(result);
        }
        pending.set(requestId, finish);
        signal.addEventListener('abort', cancel);
        try { port.postMessage(JSON.stringify({ requestId, ...message })); }
        catch (error) { finish(error); }
      });
    }
    port.onmessage = event => {
      let reply;
      try { reply = JSON.parse(event.data); } catch { return; }
      const finish = pending.get(reply?.requestId);
      if (!finish) return;
      if (typeof reply.error === 'string') {
        finish(/cancelled|canceled/i.test(reply.error)
          ? new DOMException(reply.error, 'AbortError') : new Error(reply.error));
      } else if ('result' in reply) finish(null, reply.result);
    };
    function close() {
      closed = true;
      lifetime.abort();
      port.close();
    }
    port.onmessageerror = close;
    window.addEventListener('pagehide', close, { once: true });

    function reset(next = null) {
      lifetime.abort();
      lifetime = new AbortController();
      if (workspace !== null || next === null) void send({ type: 'contextChanged' }).catch(() => {});
      workspace = next;
    }
    async function setWorkspaceContext(value) {
      const userId = String(value?.userId || '');
      const workspaceKey = String(value?.workspaceKey || '');
      const validId = /^[a-f\d]{24}$/i;
      if (!validId.test(userId) || !(workspaceKey === 'legacy' || validId.test(workspaceKey))) {
        throw new TypeError('A signed-in studio is required.');
      }
      const next = userId + ':' + workspaceKey;
      if (workspace !== next) reset(next);
      return send({ type: 'workspaceContext', userId, workspaceKey });
    }
    function encode(blob, signal) {
      return new Promise((resolve, reject) => {
        assertCurrent(signal);
        const reader = new FileReader();
        const cancel = () => reader.abort();
        reader.onabort = () => reject(aborted());
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = () => reject(new Error('This file could not be read.'));
        reader.onloadend = () => signal.removeEventListener('abort', cancel);
        signal.addEventListener('abort', cancel);
        reader.readAsDataURL(blob);
      });
    }
    async function saveFile(blob, filename = 'Studio-X-OS-file') {
      if (!(blob instanceof Blob) || blob.size > maxBytes) throw new TypeError('Choose a file of 50 MB or less.');
      const id = crypto.randomUUID();
      const signal = lifetime.signal;
      try {
        await send({ type: 'documentStart', id, filename: String(filename), size: blob.size, mime: blob.type });
        for (let offset = 0, index = 0; offset < blob.size; offset += chunkSize, index++) {
          const data = await encode(blob.slice(offset, offset + chunkSize), signal);
          assertCurrent(signal);
          await send({ type: 'documentChunk', id, index, data });
        }
        assertCurrent(signal);
        await send({ type: 'documentEnd', id }, 180000);
      } catch (error) {
        // Never hold up a failed export waiting for another reply from Android.
        void send({ type: 'documentAbort', id }).catch(() => {});
        throw error;
      }
    }
    async function download(link) {
      const signal = lifetime.signal;
      const filename = link.download || 'Studio-X-OS-file';
      const url = new URL(link.href);
      if (url.origin !== origin || url.protocol !== 'blob:') throw new Error('This file is unavailable.');
      const response = await fetch(url.href, { signal });
      if (!response.ok) throw new Error('This download is unavailable. Please retry.');
      const blob = await response.blob();
      assertCurrent(signal);
      return saveFile(blob, filename);
    }
    function externalURL(raw) {
      const url = new URL(raw, location.href);
      const privateKey = /^(?:token|auth|authorization|access_token|refresh_token|id_token|session|password)$/i;
      if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 2048 ||
          [...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1)).keys()].some(k => privateKey.test(k))) {
        throw new TypeError('This link cannot be shared outside the app.');
      }
      return url.href;
    }
    function shareData(value) {
      const title = String(value?.title || '');
      const text = String(value?.text || '');
      const url = value?.url ? externalURL(value.url) : '';
      if (value?.files?.length || (!title.trim() && !text.trim() && !url) ||
          title.length > 200 || text.length > 10000) throw new TypeError('Share a link or short text.');
      return { type: 'share', title, text, url };
    }
    try {
      Object.defineProperties(navigator, {
        canShare: { configurable: true, value: value => {
          try { shareData(value); return true; } catch { return false; }
        } },
        share: { configurable: true, value: async value => {
          requireTap();
          await send(shareData(value), 180000);
        } },
      });
    } catch { /* Retain WebView's own sharing support when fixed. */ }

    document.addEventListener('click', event => {
      const link = event.target?.closest?.('a[href]');
      if (!link || event.defaultPrevented) return;
      // The app also generates blob clicks asynchronously after building reports.
      if (link.hasAttribute('download') && link.href.startsWith('blob:')) {
        event.preventDefault();
        void download(link).catch(showFailure);
      } else if (link.target.toLowerCase() === '_blank' && link.protocol === 'https:') {
        event.preventDefault();
        if (!event.isTrusted) return;
        try {
          requireTap();
          void send({ type: 'open', url: externalURL(link.href) }).catch(showFailure);
        } catch (error) { showFailure(error); }
      }
    });
    window.print = () => {
      try { requireTap(); void send({ type: 'print' }).catch(showFailure); }
      catch (error) { showFailure(error); }
    };

    Object.defineProperty(window, 'StudioOSNative', { value: Object.freeze({
      available: true,
      platform: 'android',
      saveFile,
      setWorkspaceContext,
      contextChanged() { reset(); },
      deviceStatus() { return send({ type: 'deviceStatus' }); },
      async setPrivacyLock(enabled) {
        if (typeof enabled !== 'boolean') throw new TypeError('Choose a valid privacy setting.');
        requireTap();
        return send({ type: 'privacyLock', enabled }, 180000);
      },
      async openSystemSettings() { requireTap(); return send({ type: 'openSystemSettings' }); },
      async requestNotifications() { throw new Error('Push notifications are unavailable in this Android build.'); },
      async disconnectNotifications() { return false; },
    }) });
    document.documentElement.setAttribute('data-studio-native', 'android');
    window.dispatchEvent(new Event('studio-native:device-change'));
  }
})();
