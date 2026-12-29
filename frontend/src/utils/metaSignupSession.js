// Embedded Signup v4 delivers an authorization code and a window message
// independently. This boundary has no SDK loader, persistence or HTTP client.
// Bind both callbacks to a specific server-issued lease and popup.
const validId = value => typeof value === 'string' && /^\d{5,30}$/.test(value);
const origins = new Set(['https://www.facebook.com', 'https://web.facebook.com']);
export function signupOptions(configId, mode) {
  if (!validId(configId) || !['coexistence','new'].includes(mode)) throw new Error('Invalid signup configuration.');
  const extras = { setup: {} };
  if (mode === 'coexistence') {
    extras.featureType = 'whatsapp_business_app_onboarding';
    // The event data format is independent of the Embedded Signup version.
    extras.sessionInfoVersion = '3';
  }
  return { config_id: configId, response_type: 'code', override_default_response_type: true, extras };
}

export function signupSession({state, expiresAt, mode, popup, clock = Date.now, finish, stopped = () => {}}) {
  if (typeof state !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(state) || !popup ||
    typeof finish !== 'function' || !Number.isSafeInteger(expiresAt) || expiresAt <= clock() ||
    !['coexistence', 'new'].includes(mode)) throw new Error('Start a fresh signup session.');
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
      if (!ready() || code) return false;
      const value = response?.authResponse?.code;
      if (typeof value !== 'string' || !/^[\x21-\x7e]{1,2048}$/.test(value)) return stop('incomplete');
      code = value;
      return complete();
    },
    message(event) {
      if (!ready() || event?.source !== popup || !origins.has(event.origin) ||
          typeof event.data !== 'string' || event.data.length>16000) return false;
      let payload;
      try { payload = JSON.parse(event.data); } catch { return false; }
      if (payload?.type !== 'WA_EMBEDDED_SIGNUP') return false;
      if (['CANCEL','ERROR'].includes(payload.event)) return stop('incomplete');
      const kind = mode === 'new' ? 'FINISH' : 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING';
      if (selected || payload.event !== kind) return false;
      const {business_id: portfolioId, waba_id: businessAccountId, phone_number_id: phoneNumberId} = payload.data || {};
      // Coexistence may return only the WABA. The server must resolve the
      // portfolio and a unique phone from Meta, never from a user-entered ID.
      const optional = id => (mode === 'coexistence' && id === undefined) || validId(id);
      if (!validId(businessAccountId) || !optional(portfolioId) || !optional(phoneNumberId) ||
          payload.data.waba_ids !== undefined) return stop('incomplete');
      selected = {businessAccountId, ...(portfolioId && {portfolioId}), ...(phoneNumberId && {phoneNumberId})};
      return complete();
    },
  };
}
