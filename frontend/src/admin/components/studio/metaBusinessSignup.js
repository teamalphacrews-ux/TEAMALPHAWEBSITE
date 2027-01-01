const assetId = value => typeof value === 'string' && /^\d{5,30}$/.test(value);
const origins = new Set(['https://www.facebook.com', 'https://facebook.com', 'https://web.facebook.com']);
const onboarding = 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING';

export function signupAvailable(connection) {
  return connection?.available === true && connection.linked === false && !connection.managed &&
    assetId(connection.appId) && assetId(connection.configId) &&
    typeof connection.version === 'string' && /^v\d{1,3}\.\d{1,2}$/.test(connection.version);
}

// Never load third-party JavaScript just for visiting the settings screen.
// Wait for a second, direct user gesture before opening Meta's popup on iOS.
let sdk;
export function prepareSignup(connection) {
  if (!signupAvailable(connection)) return Promise.reject(new Error('setup'));
  if (!sdk) {
    sdk = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const fail = () => {
        clearTimeout(timer);
        script.remove();
        reject(new Error('load'));
      };
      const timer = setTimeout(fail, 15000);
      script.async = true;
      script.crossOrigin = 'anonymous';
      script.referrerPolicy = 'no-referrer';
      script.src = 'https://connect.facebook.net/en_US/sdk.js';
      script.onerror = fail;
      script.onload = () => {
        clearTimeout(timer);
        if (!window.FB?.login || !window.FB.init) return fail();
        try {
          window.FB.init({ appId: connection.appId, version: connection.version,
            autoLogAppEvents: false, xfbml: false, cookie: false, status: false });
          resolve({ appId: connection.appId, version: connection.version });
        } catch { fail(); }
      };
      document.head.appendChild(script);
    }).catch(error => { sdk = null; throw error; });
  }
  return sdk.then(loaded => {
    if (loaded.appId !== connection.appId || loaded.version !== connection.version) throw new Error('reload');
  });
}

// Meta's completion event and SDK callback can arrive in either order. Only
// accept existing Business app onboarding. A standard signup is a different flow.
export function launchSignup(connection, signal, target = window) {
  return new Promise((resolve, reject) => {
    if (!signupAvailable(connection) || signal.aborted) return reject(new Error('setup'));
    let assets, code, finished = false;
    const finish = error => {
      if (finished || (!error && !(assets && code))) return;
      finished = true;
      clearTimeout(timer);
      target.removeEventListener('message', onMessage);
      signal.removeEventListener('abort', cancel);
      if (error) reject(new Error(error));
      else resolve({ code, ...assets });
      assets = code = undefined;
    };
    const cancel = () => finish('cancel');
    function onMessage(event) {
      if (finished || !origins.has(event.origin)) return;
      let result;
      try { result = typeof event.data === 'string' ? JSON.parse(event.data) : event.data; }
      catch { return; }
      if (result?.type !== 'WA_EMBEDDED_SIGNUP') return;
      if (result.event === 'CANCEL') return cancel();
      if (result.event === 'ERROR') return finish('meta');
      if (result.event !== onboarding) {
        if (result.event?.startsWith?.('FINISH')) finish('business');
        return;
      }
      const { waba_id: businessAccountId, phone_number_id: phoneNumberId } = result.data || {};
      // Some coexistence completions include only the WABA. The server
      // resolves that case only when there is a single eligible sender.
      if (!assetId(businessAccountId) || (phoneNumberId !== undefined && !assetId(phoneNumberId))) return finish('business');
      if (assets && (assets.businessAccountId !== businessAccountId || assets.phoneNumberId !== phoneNumberId))
        return finish('business');
      assets = phoneNumberId ? { businessAccountId, phoneNumberId } : { businessAccountId };
      finish();
    }
    const timer = setTimeout(() => finish('timeout'), 10 * 60 * 1000);
    signal.addEventListener('abort', cancel, { once: true });
    target.addEventListener('message', onMessage);
    try {
      target.FB.login(response => {
        if (finished) return;
        const value = response?.authResponse?.code;
        if (typeof value !== 'string' || !/^\S{1,8192}$/.test(value)) return cancel();
        if (code && code !== value) return finish('meta');
        code = value;
        finish();
      }, {
        config_id: connection.configId, response_type: 'code', override_default_response_type: true,
        extras: { setup: {}, featureType: 'whatsapp_business_app_onboarding', sessionInfoVersion: '3' },
      });
    } catch { finish('meta'); }
  });
}
