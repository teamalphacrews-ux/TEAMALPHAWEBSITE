import test from 'node:test';
import assert from 'node:assert/strict';
import { launchSignup, signupAvailable } from '../src/admin/components/studio/metaBusinessSignup.js';

const config = { appId: '100001', configId: '100002', version: 'v24.0', available: true, linked: false, managed: false };
const completion = { type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
  data: { phone_number_id: '100003', waba_id: '100004' } };
const ok = { authResponse: { code: 'one-use', accessToken: 'do-not-copy' } };

function session() {
  const controller = new AbortController();
  let handler, callback;
  const result = launchSignup(config, controller.signal, {
    addEventListener(type, value) { assert.equal(type, 'message'); handler = value; },
    removeEventListener(type, value) { assert.equal(type, 'message'); assert.equal(handler, value); handler = undefined; },
    FB: { login(fn, options) {
      assert.deepEqual(options, { config_id: config.configId, response_type: 'code', override_default_response_type: true,
        extras: { setup: {}, featureType: 'whatsapp_business_app_onboarding', sessionInfoVersion: '3' } });
      callback = fn;
    } },
  });
  return { result, controller, callback, cleaned: () => handler === undefined,
    message: (data, origin = 'https://www.facebook.com') => handler?.({ origin, data }) };
}

test('signup requires a valid, available and unassigned direct configuration', () => {
  assert(signupAvailable(config));
  for (const patch of [{ managed: true }, { linked: true }, { linked: undefined }, { available: false },
    { appId: 'foo' }, { configId: 123456 }, { version: 'v1?bad' }]) assert(!signupAvailable({ ...config, ...patch }));
  assert(!signupAvailable(null));
});

test('Meta login callback and coexistence completion must both arrive, in either order', async () => {
  for (const callbackFirst of [false, true]) {
    const flow = session();
    for (const domain of ['https://notfacebook.com','https://facebook.com.invalid','http://www.facebook.com','null'])
      flow.message({ ...completion, data: { ...completion.data, waba_id: '100005' } }, domain);
    flow.message('{bad json'); flow.message({ type: 'OTHER', event: 'CANCEL' });
    if (callbackFirst) flow.callback(ok);
    else flow.message(JSON.stringify(completion));
    assert(!flow.cleaned());
    if (callbackFirst) flow.message(completion);
    else flow.callback(ok);
    assert.deepEqual(await flow.result, { code: 'one-use', phoneNumberId: '100003', businessAccountId: '100004' });
    assert(flow.cleaned());
  }
});

test('WABA-only coexistence completion delegates unique number resolution to the server', async () => {
  const flow = session();
  flow.message({ ...completion, data: { waba_id: '100004' } }, 'https://web.facebook.com');
  flow.callback(ok);
  assert.deepEqual(await flow.result, { code: 'one-use', businessAccountId: '100004' });
  assert(flow.cleaned());
});

test('ignore stale callbacks after cancellation and reject ambiguous, invalid or standard registrations', async () => {
  for (const cancel of [
    f => f.controller.abort(),
    f => f.callback({ authResponse: { accessToken: 'token-only' } }),
    f => f.callback({ authResponse: { code: 'invalid payload' } }),
    ...['CANCEL','ERROR','FINISH','FINISH_ONLY_WABA'].map(event => f => f.message({ ...completion, event })),
    ...[{}, { waba_id: '100004', phone_number_id: 'invalid' }, { waba_id: 100004 }, { phone_number_id: '200000' }]
      .map(data => f => f.message({ ...completion, data })),
    f => { f.message(completion); f.message({ ...completion, data: { waba_id: '100006' } }); },
  ]) {
    const flow = session();
    cancel(flow);
    assert(flow.cleaned());
    flow.callback(ok);
    await assert.rejects(flow.result, /cancel|business|meta/);
  }
});
