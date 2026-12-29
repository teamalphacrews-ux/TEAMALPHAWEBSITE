import { signupOptions, signupSession } from './metaSignupSession.js';

// No SDK in the page shell. Only an owner's explicit request with an active
// server lease reaches this loader. Never reinitialize a different app's SDK.
const instances = new WeakMap();
function loadSdk(browser, appId, version) {
  const existing = instances.get(browser);
  if (existing?.appId === appId && existing.version === version) return existing.ready;
  if (existing || browser.FB || browser.fbAsyncInit) throw new Error('Reload to start Meta signup.');
  const ready = new Promise((resolve, reject) => {
    const script = browser.document.createElement('script');
    function cleanup() {
      clearTimeout(timeout);
      if (browser.fbAsyncInit === init) delete browser.fbAsyncInit;
      script.onerror = null;
    }
    function fail() {
      cleanup();
      script.remove();
      reject(new Error('Could not load Meta signup.'));
    }
    function init() {
      try {
        const sdk = browser.FB;
        sdk.init({ appId, version, autoLogAppEvents: false, xfbml: false, cookie: false, status: false });
        if (typeof sdk.login !== 'function') return fail();
        cleanup();
        resolve(sdk);
      } catch { fail(); }
    }
    const timeout = setTimeout(fail, 15000);
    browser.fbAsyncInit = init;
    script.src = 'https://connect.facebook.net/en_US/sdk.js';
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.referrerPolicy = 'no-referrer';
    script.onerror = fail;
    try { browser.document.head.appendChild(script); } catch { fail(); }
  });
  instances.set(browser, { appId, version, ready });
  ready.catch(() => instances.delete(browser));
  return ready;
}

// FB.login does not document a popup return value. Capture the single window
// opened in this click's synchronous call stack only. Never trust an arbitrary
// event.source, including one from another legitimate Facebook window.
function openSignup(browser, sdk, options, login) {
  const original = browser.open;
  let popup, count = 0;
  try {
    browser.open = (...args) => {
      count++;
      popup = original.apply(browser, args);
      return popup;
    };
    sdk.login(login, options);
  } finally {
    browser.open = original;
  }
  if (count !== 1 || !popup || popup === browser) throw new Error('Could not verify the Meta window.');
  return popup;
}

export async function prepareSignup({ appId, configId, version, graphVersion, state, expiresAt, mode }, browser = window) {
  const options = signupOptions(configId, mode);
  if (browser.location.protocol !== 'https:' || typeof appId !== 'string' || !/^\d{5,30}$/.test(appId) ||
      version !== 'v4' || typeof graphVersion !== 'string' || !/^v\d{2}\.\d+$/.test(graphVersion) ||
      typeof state !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(state) ||
      !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) throw new Error('Invalid Meta signup.');
  const sdk = await loadSdk(browser, appId, graphVersion);
  let used = false;
  // Run directly in the next click so the browser permits the popup.
  return function launch({ signal, finish, stopped }) {
    if (used || signal.aborted || expiresAt <= Date.now()) throw new Error('Start a fresh signup.');
    used = true;
    let flow;
    const popup = openSignup(browser, sdk, options, result => {
      // An SDK can call back synchronously, even when the popup is blocked.
      queueMicrotask(() => flow?.login(result));
    });
    const message = event => flow.message(event);
    function abort() {
      cleanup();
      // The owner may cancel in Studio while the Meta window is still open.
      // Disarm both callbacks first, even if the browser prevents closing it.
      try { popup.close(); } catch { /* The browser owns the popup. */ }
    }
    function cleanup() {
      browser.removeEventListener('message', message);
      signal.removeEventListener('abort', abort);
      flow.cancel();
    }
    flow = signupSession({
      state, expiresAt, mode, popup,
      stopped(reason) { cleanup(); stopped(reason); },
      finish(exchange) { cleanup(); finish(exchange); },
    });
    browser.addEventListener('message', message);
    signal.addEventListener('abort', abort, { once: true });
  };
}
