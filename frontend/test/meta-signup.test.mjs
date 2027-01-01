import test from 'node:test';
import assert from 'node:assert/strict';
import {signupOptions,signupSession} from '../src/utils/metaSignupSession.js';
const popup={};
const mode='coexistence';
const code={authResponse:{code:'synthetic'}};
function fixture() {
  const calls=[];
  let time=0;
  const flow=signupSession({state:'x'.repeat(43), expiresAt:5000, mode, popup, clock:()=>time, finish:t=>calls.push(t)});
  const event={source:popup, origin:'https://www.facebook.com',data:JSON.stringify({
    type:'WA_EMBEDDED_SIGNUP', event:'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
    data:{phone_number_id:'120000', business_id:'130000', waba_id:'140000'}})};
  return {flow,calls,event,expire:()=>{time=5000;}};
}
test('signup requires an exact origin, expected popup, code and single matching finish event',()=>{
  const {flow,calls,event}=fixture();
  assert.equal(signupOptions('120000',mode).extras.featureType,'whatsapp_business_app_onboarding');
  assert.equal(signupOptions('120000','new').extras.featureType,undefined);
  flow.login(code);
  flow.message({...event,origin:'https://unrelated.example.invalid'});
  flow.message({...event,source:{}});
  flow.message({...event,data:JSON.stringify({type:'WA_EMBEDDED_SIGNUP',event:'FINISH'})});
  assert.equal(calls.length,0);
  flow.message(event);
  flow.message(event);
  flow.login(code);
  assert.equal(calls.length,1);
  assert.equal(calls[0].businessAccountId,'140000');
});
test('callbacks in reverse order respect cancellation and expiry without contacting any SDK',()=>{
  for (const option of ['cancel','expire','finish']) {
    const {flow,calls,event,expire}=fixture();
    flow.message(event);
    if (option==='cancel') flow.cancel();
    if (option==='expire') expire();
    flow.login(code);
    assert.equal(calls.length,option==='finish'?1:0);
  }
});

const v5Data = {
  business_id: '110000', phone_number_id: '130000', messaging_account_ids: ['120000'],
  primary_waac_ids: ['140000'], is_on_biz_app: true, dataset_ids: [],
};
const v5Message = (event, data = v5Data, source = popup) => ({
  source, origin: 'https://web.facebook.com',
  data: JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event, data }),
});
const coexisting = 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING';
const sessionArgs = { state: 'x'.repeat(43), expiresAt: 5000, clock: () => 4000, mode, popup, version: 'v5' };

test('Coexistence errors close signup without exchanging a code or sharing provider details', () => {
  for (const [error_code, expected] of [
    [3441128, 'samePortfolio'], ['3441128', 'samePortfolio'],
    [3441107, 'providerAccess'], ['3441126', 'providerAccess'], [2655111, 'providerAccess'],
    [undefined, 'provider'], [['3441128'], 'provider'], ['3441128 other', 'provider'],
  ]) {
    const reasons = [];
    const flow = signupSession({ ...sessionArgs, finish: assert.fail, stopped: reason => reasons.push(reason) });
    const error = v5Message('ERROR', { error_code, error_message: 'private provider text', session_id: 'private' });
    flow.login(code);
    flow.message({ ...error, source: {} });
    flow.message({ ...error, origin: 'https://unrelated.example.invalid' });
    assert.deepEqual(reasons, []);
    flow.message(error);
    flow.message(v5Message(coexisting));
    flow.login(code);
    assert.deepEqual(reasons, [expected]);
  }
});

test('v5 requests the correct product and exchanges only the single approved Messaging account', () => {
  for (const selected of ['new', 'coexistence']) {
    const business = selected === 'coexistence';
    const options = signupOptions('123456', selected, 'v5');
    assert.equal(options.extras.version, 'v5');
    assert.equal(options.extras.sessionInfoVersion, undefined);
    assert.equal(options.extras.featureType, undefined);
    assert.deepEqual(options.extras.features,
      business ? undefined : [{ name: 'whatsapp_business_app_onboarding', enabled: false }]);
    const finished = [];
    const flow = signupSession({ ...sessionArgs, mode: selected, finish: value => finished.push(value), stopped: assert.fail });
    const event = v5Message(business ? coexisting : 'FINISH', { ...v5Data, is_on_biz_app: business });
    if (business) flow.login(code);
    flow.message(event);
    if (!business) flow.login(code);
    flow.message(event);
    flow.login(code);
    assert.deepEqual(finished, [{ state: sessionArgs.state, mode: selected, code: 'synthetic',
      portfolioId: v5Data.business_id, phoneNumberId: v5Data.phone_number_id, businessAccountId: '120000' }]);
  }
});

test('the signup lease rejects mixed versions, ambiguous accounts, wrong modes and conflicting callbacks', () => {
  for (const fields of [{ waba_id: '120000' }, { waba_ids: ['120000'] },
    { is_on_biz_app: false }, { is_on_biz_app: 'true' }, { messaging_account_ids: undefined },
    { messaging_account_ids: ['120000','130000'] }, { messaging_account_ids: [120000] },
    { phone_number_id: undefined }, { business_id: null }]) {
    const reasons = [];
    const flow = signupSession({ ...sessionArgs, finish: assert.fail, stopped: s => reasons.push(s) });
    flow.message(v5Message(coexisting, { ...v5Data, ...fields }));
    flow.login(code);
    assert.deepEqual(reasons, ['incomplete']);
  }
  for (const reason of ['conflict', 'cancelled', 'provider', 'mixedVersion', 'conflictingCode']) {
    const reasons = [];
    const flow = signupSession({ ...sessionArgs, version: reason === 'mixedVersion' ? 'v4' : 'v5',
      finish: assert.fail, stopped: s => reasons.push(s) });
    if (reason === 'conflictingCode') {
      flow.login(code);
      flow.login({ authResponse: { code: 'conflicting' } });
    } else {
      flow.message(v5Message(coexisting));
      if (reason === 'conflict') flow.message(v5Message(coexisting, { ...v5Data, phone_number_id: '333333' }));
      if (reason === 'cancelled' || reason === 'provider') flow.message(v5Message(reason === 'provider' ? 'ERROR' : 'CANCEL',
        { error_message: 'private provider detail' }));
    }
    flow.login(code);
    flow.message(v5Message(coexisting));
    assert.deepEqual(reasons, [reason === 'conflictingCode' ? 'conflict' : reason === 'mixedVersion' ? 'incomplete' : reason]);
  }
});

test('the browser allows one active lease and releases an incomplete closed popup after queued callbacks', async t => {
  const { prepareSignup } = await import('../src/utils/metaSignupBrowser.js');
  let time = Date.now();
  t.mock.method(Date, 'now', () => time);
  const lease = { ...sessionArgs, appId: '123456', configId: '654321', graphVersion: 'v25.0', expiresAt: time + 50000 };
  let activePopup, timer, listener, callback;
  const browser = {
    location: { protocol: 'https:' },
    document: { createElement() { return {}; }, head: { appendChild() {} } },
    open() { activePopup = {}; return activePopup; },
    addEventListener(type, fn) { if (type === 'message') listener = fn; },
    removeEventListener(type, fn) { if (type === 'message' && listener === fn) listener = null; },
    setInterval(fn) { timer = fn; return fn; },
    clearInterval(fn) { if (timer === fn) timer = null; },
  };
  const ready = prepareSignup(lease, browser);
  browser.FB = { init() {}, login(accept, options) {
    assert.equal(options.extras.version, 'v5');
    browser.open();
    callback = accept;
  } };
  browser.fbAsyncInit();
  const reasons = [], results = [];
  const run = { signal: new AbortController().signal, finish: v => results.push(v), stopped: reason => reasons.push(reason) };
  (await ready)(run);
  const second = await prepareSignup({ ...lease, state: 'y'.repeat(43) }, browser);
  assert.throws(() => second(run));
  listener(v5Message(coexisting, v5Data, activePopup));
  activePopup.closed = true;
  timer();
  const lateCallback = callback, lateTimer = timer;
  time += 4200;
  timer();
  assert.equal(timer, null);
  assert.equal(listener, null);
  assert.deepEqual(reasons, ['incomplete']);
  second(run);
  lateTimer();
  lateCallback(code);
  await Promise.resolve();
  assert.deepEqual(results, []);
  listener(v5Message(coexisting, v5Data, activePopup));
  activePopup.closed = true;
  timer();
  time += 1000;
  callback(code);
  await Promise.resolve();
  assert.equal(results.length, 1);
  assert.equal(results[0].state, 'y'.repeat(43));
  assert.equal(listener, null);
  assert.equal(timer, null);
});
