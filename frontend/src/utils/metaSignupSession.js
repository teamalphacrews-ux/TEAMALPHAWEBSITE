// Embedded Signup returns an authorization code and a window message
// independently. Neither callback can select the studio or Graph endpoint.
const validId = value => typeof value === 'string' && /^\d{5,30}$/.test(value);
const origins = new Set(['https://www.facebook.com', 'https://web.facebook.com']);
const businessApp = 'whatsapp_business_app_onboarding';
const supported = (version, mode) => ['v4', 'v5'].includes(version) && ['new', 'coexistence'].includes(mode);

// Report only known reasons from the verified popup. Never display or persist
// the provider's free-form message, session ID or other error details.
function signupFailure(code) {
  if (typeof code !== 'number' && typeof code !== 'string') return 'provider';
  switch (String(code)) {
    case '3441128': return 'samePortfolio';
    case '2655111':
    case '3441107':
    case '3441126': return 'providerAccess';
    default: return 'provider';
  }
}

export function signupOptions(configId, mode, version = 'v4') {
  if (!validId(configId) || !supported(version, mode)) throw new Error('Invalid signup configuration.');
  const extras = { setup: {} };
  if (version === 'v5') {
    // In v5 Business app onboarding is enabled by default. Never offer it
    // to an owner who acknowledged only the new-number flow.
    extras.version = version;
    if (mode === 'new') extras.features = [{ name: businessApp, enabled: false }];
  } else if (mode === 'coexistence') {
    extras.featureType = businessApp;
    extras.sessionInfoVersion = '3';
  }
  return { config_id: configId, response_type: 'code', override_default_response_type: true, extras };
}

function readAssets(data, version, mode) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.waba_ids !== undefined) return null;
  const { business_id: portfolioId, phone_number_id: phoneNumberId } = data;
  if (version === 'v5') {
    // The Messaging account holds templates and webhook subscriptions.
    // A primary WhatsApp account ID is a different asset and cannot replace it.
    const ids = data.messaging_account_ids;
    if (data.waba_id !== undefined || !Array.isArray(ids) || ids.length !== 1 || !validId(ids[0]) ||
        data.is_on_biz_app !== (mode === 'coexistence') || !validId(portfolioId) || !validId(phoneNumberId)) return null;
    return { businessAccountId: ids[0], portfolioId, phoneNumberId };
  }
  // v4 coexistence can return just the Messaging account. The server must
  // resolve the portfolio and a unique phone directly from Meta in that case.
  const optional = value => (mode === 'coexistence' && value === undefined) || validId(value);
  if (data.messaging_account_ids !== undefined || !validId(data.waba_id) ||
      !optional(portfolioId) || !optional(phoneNumberId)) return null;
  return { businessAccountId: data.waba_id, ...(portfolioId && { portfolioId }), ...(phoneNumberId && { phoneNumberId }) };
}

export function signupSession({ state, expiresAt, mode, version = 'v4', popup, clock = Date.now, finish, stopped = () => {} }) {
  if (typeof state !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(state) || !popup ||
      typeof finish !== 'function' || !Number.isSafeInteger(expiresAt) || expiresAt <= clock() ||
      !supported(version, mode)) throw new Error('Start a fresh signup session.');
  let selected, code, closed = false;
  const close = () => { closed = true; selected = code = undefined; };
  const stop = reason => { close(); stopped(reason); return false; };
  function ready() {
    if (!closed && clock() >= expiresAt) return stop('expired');
    return !closed;
  }
  function complete() {
    if (!selected || !code || !ready()) return false;
    const exchange = { ...selected, mode, state, code };
    close();
    return finish(exchange);
  }
  return {
    cancel: close,
    login(response) {
      if (!ready()) return false;
      const value = response?.authResponse?.code;
      if (typeof value !== 'string' || !/^[\x21-\x7e]{1,2048}$/.test(value)) return stop('incomplete');
      if (code && code !== value) return stop('conflict');
      code = value;
      return complete();
    },
    message(event) {
      if (!ready() || event?.source !== popup || !origins.has(event.origin) ||
          typeof event.data !== 'string' || event.data.length > 16000) return false;
      let payload;
      try { payload = JSON.parse(event.data); } catch { return false; }
      if (payload?.type !== 'WA_EMBEDDED_SIGNUP') return false;
      if (payload.event === 'CANCEL') return stop('cancelled');
      if (payload.event === 'ERROR') return stop(signupFailure(payload.data?.error_code));
      const kind = mode === 'new' ? 'FINISH' : 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING';
      if (payload.event !== kind) return false;
      const next = readAssets(payload.data, version, mode);
      if (!next) return stop('incomplete');
      if (selected && (selected.businessAccountId !== next.businessAccountId ||
          selected.portfolioId !== next.portfolioId || selected.phoneNumberId !== next.phoneNumberId)) return stop('conflict');
      selected = next;
      return complete();
    },
  };
}
