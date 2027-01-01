import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import * as socialFlow from '../src/saas/socialAuthFlow.js';
import * as providerConfig from '../src/saas/publicAuthConfig.js';
import * as signupIntent from '../src/saas/signupIntent.js';

const require = createRequire(import.meta.url);
const compiled = Object.fromEntries(['SocialAuth', 'AuthPages', 'PasswordRecoveryPage'].map(name => [name, transformSync(readFileSync(new URL('../src/saas/' + name + '.jsx', import.meta.url), 'utf8'), { loader: 'jsx', jsx: 'automatic', format: 'cjs' }).code]));
const ready = { authEnabled: true, enabled: true, oauth: { google: { enabled: true }, apple: { enabled: true } } };
const component = name => Object.defineProperty(() => null, 'name', { value: name });
function find(node, predicate) {
  if (!node || typeof node !== 'object') return undefined;
  if (predicate(node)) return node;
  for (const child of [node.props?.children].flat(Infinity)) { const found = find(child, predicate); if (found) return found; }
}
function harness({ plan = 'scale', config = ready, loading = false, error = '', hash = '', now = Date.now, request = async () => { throw new Error('unavailable'); } } = {}) {
  const requests = [], sessions = [], storage = new Map(), navigations = [], listeners = new Map(), cleanups = [];
  const hooks = { useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}], useRef: initial => ({ current: initial }), useCallback: callback => callback, useId: () => 'test-id', useEffect: callback => { cleanups.push(callback()); } };
  const window = { history: { replaceState() { window.location.hash = ''; } }, setTimeout: () => 1, clearTimeout() {}, addEventListener: (name, callback) => listeners.set(name, callback), removeEventListener: name => listeners.delete(name), location: { hash, assign: value => navigations.push(value) } };
  const mocks = {
    './FreePlanChoice': component('FreePlanChoice'),
    react: hooks, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-router-dom': { Link: component('Link'), Navigate: component('Navigate'), useParams: () => ({}), useNavigate: () => (path, options) => { navigations.push({ path, replace: options?.replace }); window.location.hash = ''; } },
    'lucide-react': Object.fromEntries(['ArrowRight', 'ArrowUpRight', 'LoaderCircle', 'LockKeyhole', 'ShieldCheck'].map(name => [name, component(name)])),
    '../context/AuthContext': { useAuth: () => ({}) },
    './AuthFrame': { SignupFrame: component('SignupFrame'), PasswordField: component('PasswordField') },
    './EmailCodeForm': { AuthMethodSwitch: component('AuthMethodSwitch'), EmailCodeForm: component('EmailCodeForm') },
    './api': { saasRequest: (path, options) => { requests.push({ path, ...options }); return request(path, options); }, isWorkspaceSession: value => Boolean(value?.token && value?.user?.workspace), openWorkspaceSession: async (value, options) => { sessions.push({ value, options }); }, roleLabel() {}, safeDate() {} },
    './PlanEmblem': { PlanName: component('PlanName') },
    './socialAuthFlow': socialFlow, './publicAuthConfig': providerConfig, './signupIntent': signupIntent,
    './usePublicConfig': { usePublicConfig: () => ({ config, loading, error, retry() {} }) },
    './publicConfigService': { getPublicConfig: ({ signal }) => mocks['./api'].saasRequest('/config', { signal, publicRequest: true }) },
    './productLinks': { PRODUCT_HELP_LINKS: { support: 'https://example.test/support' } },
    './PublicConfigStatus': { default: component('PublicConfigStatus') }, './useSignupPlan': { useSignupPlan: () => plan }, './release': { IS_COMMERCIAL_DEPLOYMENT: true }, './saas.css': {},
  };
  const load = name => {
    const module = { exports: {} };
    runInNewContext(compiled[name], { module, exports: module.exports, require: name => { assert.ok(Object.hasOwn(mocks, name), 'unexpected import: ' + name); return mocks[name]; }, window, sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) }, Date: class extends Date { static now() { return now(); } }, AbortController, URL, URLSearchParams, TextEncoder });
    return module.exports;
  };
  const social = load('SocialAuth'); mocks['./SocialAuth'] = social;
  const recovery = load('PasswordRecoveryPage').default;
  const pages = new Map();
  function render(page, props) {
    if (!pages.has(page)) pages.set(page, { state: [], refs: [] });
    const { state, refs } = pages.get(page);
    let i = 0;
    hooks.useState = initial => {
      const index = i++;
      if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
      return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
    };
    hooks.useRef = initial => refs[i++] ??= { current: initial };
    return page(props);
  }
  const renderRecovery = (reset = false) => render(recovery, { reset });
  const renderLogin = props => render(social.ProductLoginPage, props);
  const renderCallback = () => render(social.SocialCallbackPage);
  const pagesAuth = load('AuthPages');
  return { ...social, ...pagesAuth, renderSignup: () => render(pagesAuth.SignupPage), renderCallback, renderLogin, renderRecovery, requests, sessions, storage, navigations, listeners, cleanup: () => cleanups.forEach(cleanup => cleanup?.()) };
}
const submitEvent = () => ({ preventDefault() {} });
const googleSignup = { ...ready, signupMode: 'google' };
const textContent = node => typeof node === 'string' || typeof node === 'number'
  ? String(node) : [node?.props?.children].flat(Infinity).filter(Boolean).map(textContent).join('');

test('only returning members get the login greeting when opening a workspace', async () => {
  const result = { token: 'test', user: { workspace: { id: 'sample' } } };
  for (const page of ['ProductLoginPage', 'SignupPage']) {
    const h = harness({ request: async () => result });
    await find(h[page](), node => node.type === 'form').props.onSubmit(submitEvent());
    assert.equal(h.sessions.length, 1);
    assert.equal(h.sessions[0].value, result);
    assert.equal(h.sessions[0].options?.signIn === true, page === 'ProductLoginPage');
    h.cleanup();
  }
});

test('Google registration offers only Google and the Starter trial even when Apple is configured', async () => {
  const h = harness({ config: googleSignup });
  const signup = h.SignupPage();
  assert.equal(find(signup, node => node.type === 'form'), undefined);
  assert.doesNotMatch(textContent(signup), /continue with email/i);
  assert.match(textContent(signup), /14-day Starter trial/);
  const provider = find(signup, node => node.type === h.SocialAuthButtons);
  const buttons = h.SocialAuthButtons(provider.props);
  assert.doesNotMatch(textContent(buttons), /apple|or email|email below/i);
  assert.equal(find(buttons, node => node.props?.className?.includes('is-apple')), undefined);
  assert.equal(providerConfig.socialProviderState(googleSignup, 'apple', 'signup'), 'closed');
  const google = find(buttons, node => node.props?.className?.includes('is-google'));
  assert.equal(google.props.disabled, false);
  await google.props.onClick();
  assert.deepEqual(h.requests.map(r => [r.path, r.method, r.body.purpose]), [['/oauth/google/start', 'POST', 'signup']]);
  h.cleanup();
});

async function googleCallback(request, purpose = 'signup', plan = 'scale') {
  const h = harness({ request, config: { ...googleSignup, approvalRequired: true }, hash: '#ticket=' + 'a'.repeat(64) });
  h.storage.set(socialFlow.SOCIAL_FLOW_KEY, JSON.stringify({
    browserProof: 'b'.repeat(64), purpose, provider: 'google', createdAt: Date.now(), plan,
  }));
  h.renderCallback();
  await new Promise(resolve => setImmediate(resolve));
  return h;
}
const details = { needsWorkspace: true, profile: { email: 'owner@example.test', firstName: 'Alex' } };

test('Google signup in approval mode requests review, clears the proof and opens no workspace', async () => {
  const h = await googleCallback(async (_path, { body }) => body.studioName
    ? { pendingApproval: true } : { ...details, approvalRequired: true });
  const signup = h.SignupPage();
  assert.match(textContent(signup), /after approval/);
  assert.equal(find(signup, node => node.type === 'form'), undefined);
  const form = find(h.renderCallback(), node => node.type === 'form');
  assert.match(textContent(form), /Request access/);
  find(form, node => node.props?.name === 'studioName').props.onChange({ target: { name: 'studioName', value: ' Daylight ' } });
  await find(h.renderCallback(), node => node.type === 'form').props.onSubmit(submitEvent());
  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[1].body.studioName, 'Daylight');
  const result = h.renderCallback();
  assert.match(textContent(result), /Awaiting approval.*same Google account/);
  assert.equal(find(result, node => node.type === 'form'), undefined);
  assert.equal(h.sessions.length, 0);
  assert.equal(h.storage.size, 0);
  h.cleanup();
});

test('returning Google applicants see the previous decision or continue setup without a second request', async () => {
  for (const reply of ['pending', 'declined', 'approved']) {
    const h = await googleCallback(async () => {
      if (reply === 'declined') throw Object.assign(new Error('Request declined.'), { status: 403 });
      return reply === 'pending' ? { pendingApproval: true } : details;
    }, 'login');
    const result = h.renderCallback();
    assert.equal(h.requests.length, 1);
    assert.equal(h.sessions.length, 0);
    assert.equal(h.storage.size, reply === 'approved' ? 1 : 0);
    assert.match(textContent(result), { pending: /Awaiting approval/, declined: /Request declined/, approved: /Create my studio/ }[reply]);
    assert.doesNotMatch(textContent(result), /Request access/);
    h.cleanup();
  }
});

test('unconfirmed or unavailable Google signup never falls back to email or Apple', () => {
  for (const options of [
    { config: null, error: 'offline' }, { config: googleSignup, loading: true }, { config: googleSignup, error: 'offline' },
    ...[{ enabled: false }, { authEnabled: false }, { oauth: undefined }, { oauth: { apple: ready.oauth.apple } },
      { oauth: { google: { enabled: false } } }, { oauth: { google: { enabled: 'true' } } },
      { signupMode: 'unknown' }, { signupMode: null }]
      .map(overrides => ({ config: { ...googleSignup, ...overrides } })),
  ]) {
    const h = harness(options);
    const page = h.SignupPage();
    assert.equal(find(page, node => node.type === h.SocialAuthButtons || node.type === 'form'), undefined);
    assert.equal(h.requests.length, 0);
    h.cleanup();
  }
});

test('Google registration leaves password and Google sign-in available to existing members', async () => {
  for (const enabled of [true, false]) {
    const h = harness({ config: { ...googleSignup, enabled } });
    const login = h.ProductLoginPage();
    const form = find(login, node => node.type === 'form');
    assert.equal(find(form, node => node.type === 'fieldset').props.disabled, false);
    assert.ok(find(form, node => node.type?.name === 'PasswordField' && node.props.autoComplete === 'current-password'));
    await form.props.onSubmit(submitEvent());
    const buttons = h.SocialAuthButtons(find(login, node => node.type === h.SocialAuthButtons).props);
    await find(buttons, node => node.props?.className?.includes('is-google')).props.onClick();
    assert.deepEqual(h.requests.map(r => [r.path, r.body.purpose]), [['/login', undefined], ['/oauth/google/start', 'login']]);
    h.cleanup();
  }
});

test('legacy and explicit open registration still allow email and Apple', async () => {
  for (const config of [ready, { ...ready, signupMode: 'all' }]) {
    const h = harness({ config });
    const page = h.SignupPage();
    const buttons = h.SocialAuthButtons(find(page, node => node.type === h.SocialAuthButtons).props);
    await find(page, node => node.type === 'form').props.onSubmit(submitEvent());
    await find(buttons, node => node.props?.className?.includes('is-apple')).props.onClick();
    assert.deepEqual(h.requests.map(r => r.path), ['/signup', '/oauth/apple/start']);
    h.cleanup();
  }
});

for (const name of ['SignupPage', 'ProductLoginPage']) {
  test(name + ' shares a synchronous lock between email and provider submissions', async () => {
    let rejectRequest;
    const h = harness({ request: () => new Promise((_resolve, reject) => { rejectRequest = reject; }) });
    let tree = h[name]();
    let provider = find(tree, node => node.type === h.SocialAuthButtons);
    let form = find(tree, node => node.type === 'form');
    assert.equal(provider.props.plan, 'scale');
    assert.equal(provider.props.onStart(), true);
    assert.equal(provider.props.onStart(), false);
    await form.props.onSubmit(submitEvent());
    assert.equal(h.requests.length, 0, 'provider submission blocks email before React rerenders');
    provider.props.onFinish();
    const first = form.props.onSubmit(submitEvent());
    await form.props.onSubmit(submitEvent());
    assert.equal(provider.props.onStart(), false, 'email submission blocks provider before React rerenders');
    assert.equal(h.requests.length, 1, 'repeated email submission cannot race');
    rejectRequest(new Error('offline')); await first;
    assert.equal(provider.props.onStart(), true, 'a failed request releases the shared lock');
    provider.props.onFinish(); h.cleanup();
  });
}

test('registration and provider handlers fail closed when auth is unavailable', async () => {
  const h = harness({ config: { ...ready, authEnabled: false } });
  const signup = h.SignupPage();
  assert.equal(find(signup, node => node.type === 'form'), undefined);
  const login = h.ProductLoginPage();
  await find(login, node => node.type === 'form').props.onSubmit(submitEvent());
  assert.equal(find(login, node => node.type === h.SocialAuthButtons), undefined);
  const buttons = h.SocialAuthButtons({ config: { ...ready, authEnabled: false }, purpose: 'signup' });
  await find(buttons, node => node.type === 'button').props.onClick();
  assert.equal(h.requests.length, 0); h.cleanup();
});

test('provider start retains allowlisted plan and provider locally and submits only purpose', async () => {
  let resolveRequest;
  const h = harness({ request: () => new Promise(resolve => { resolveRequest = resolve; }) });
  const buttons = h.SocialAuthButtons({ config: ready, plan: 'scale', purpose: 'signup' });
  const google = find(buttons, node => node.type === 'button');
  const first = google.props.onClick(); await google.props.onClick();
  assert.equal(h.requests.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(h.requests[0].body)), { purpose: 'signup' });
  assert.ok(h.requests[0].signal instanceof AbortSignal);
  resolveRequest({ browserProof: 'a'.repeat(64), authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?state=example' });
  await first;
  const saved = socialFlow.readSocialFlow(h.storage.get(socialFlow.SOCIAL_FLOW_KEY));
  assert.equal(saved.plan, 'scale'); assert.equal(saved.provider, 'google');
  assert.equal(h.navigations.length, 1);
  h.listeners.get('pageshow')({ persisted: true });
  assert.equal(h.storage.size, 0, 'returning from a provider clears stale browser proof'); h.cleanup();
});

test('provider start aborts its pending request when the component unmounts', async () => {
  const h = harness({ request: (_path, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('cancelled'), { name: 'AbortError' })))) });
  const buttons = h.SocialAuthButtons({ config: ready });
  const pending = find(buttons, node => node.type === 'button').props.onClick();
  h.cleanup(); await pending;
  assert.equal(h.requests[0].signal.aborted, true);
  assert.equal(h.navigations.length, 0); assert.equal(h.storage.size, 0);
});

test('an idle sign-in page waits for the account service and opens Google once', async () => {
  let now = 1000, availability;
  const h = harness({ now: () => now, request: path => {
    if (path === '/config') return new Promise(resolve => { availability = resolve; });
    return Promise.resolve({ browserProof: 'a'.repeat(64), authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?state=example' });
  } });
  const buttons = h.SocialAuthButtons({ config: ready, purpose: 'login' });
  now += 16 * 60 * 1000;
  const google = find(buttons, node => node.props?.className?.includes('is-google'));
  const opening = google.props.onClick();
  await google.props.onClick();
  assert.deepEqual(h.requests.map(r => r.path), ['/config']);
  assert.equal(h.navigations.length, 0);
  availability(ready);
  await opening;
  assert.deepEqual(h.requests.map(r => [r.path, r.method]), [['/config', undefined], ['/oauth/google/start', 'POST']]);
  assert.equal(h.navigations.length, 1);
  h.cleanup();
});

test('an idle Google signup respects a newly closed registration gate', async () => {
  let now = 1000;
  const h = harness({ now: () => now, request: async () => ({ ...googleSignup, enabled: false }) });
  const buttons = h.SocialAuthButtons({ config: googleSignup, purpose: 'signup' });
  now += 16 * 60 * 1000;
  await find(buttons, node => node.props?.className?.includes('is-google')).props.onClick();
  assert.deepEqual(h.requests.map(r => r.path), ['/config']);
  assert.equal(h.navigations.length, 0);
  assert.equal(h.storage.size, 0);
  h.cleanup();
});

test('leaving a sleeping sign-in page cannot open a late Google redirect', async () => {
  let now = 1000, availability;
  const h = harness({ now: () => now, request: () => new Promise(resolve => { availability = resolve; }) });
  const buttons = h.SocialAuthButtons({ config: ready, purpose: 'login' });
  now += 16 * 60 * 1000;
  const opening = find(buttons, node => node.props?.className?.includes('is-google')).props.onClick();
  h.cleanup();
  availability(ready);
  await opening;
  assert.deepEqual(h.requests.map(r => r.path), ['/config']);
  assert.equal(h.requests[0].signal.aborted, true);
  assert.equal(h.navigations.length, 0);
  assert.equal(h.storage.size, 0);
});


test('a Google-only studio shows one available provider on the sign-in form', () => {
  const config = { ...ready, enabled: false, oauth: { google: { enabled: true }, apple: { enabled: false } } };
  const h = harness({ config });
  const login = h.ProductLoginPage();
  const providers = find(login, node => node.type === h.SocialAuthButtons);
  const buttons = h.SocialAuthButtons(providers.props);
  assert.equal(find(buttons, node => node.props?.className?.includes('is-google')).props.disabled, false);
  assert.equal(find(buttons, node => node.props?.className?.includes('is-apple')), undefined);
  h.cleanup();
});

test('closed signup keeps the workspace tour available without offering registration', () => {
  const h = harness({ config: { ...ready, enabled: false } });
  const page = h.SignupPage();
  assert.equal(find(page, node => node.type === h.SocialAuthButtons), undefined);
  assert.equal(find(page, node => node.type === 'form'), undefined);
  assert.ok(find(page, node => node.props?.href === '/studio-os#product-demo'));
  assert.ok(find(page, node => node.props?.href === '/studio-os#plans'));
  h.cleanup();
});

test('the registration form shows only the providers configured for signup', () => {
  const config = { ...ready, oauth: { google: { enabled: true }, apple: { enabled: false } } };
  const h = harness({ config });
  const provider = find(h.SignupPage(), node => node.type === h.SocialAuthButtons);
  const buttons = h.SocialAuthButtons(provider.props);
  assert.equal(find(buttons, node => node.props?.className?.includes('is-google')).props.disabled, false);
  assert.equal(find(buttons, node => node.props?.className?.includes('is-apple')), undefined);
  h.cleanup();
});

const recoveryReady = { ...googleSignup, passwordRecoveryEnabled: true };
const codeMethod = tree => find(tree, node => node.type?.name === 'AuthMethodSwitch')?.props;
const codeForm = tree => find(tree, node => node.type?.name === 'EmailCodeForm')?.props;

test('public sign-in omits the Team Alpha prompt and link on phones and desktop', () => {
  for (const phone of [true, false]) {
    const h = harness({ config: { ...recoveryReady, emailCodeEnabled: true } });
    const login = h.renderLogin({ phone });
    codeMethod(login).onChange(true);
    for (const page of [login, h.renderLogin({ phone })]) {
      assert.doesNotMatch(textContent(page), /Team Alpha/i);
      assert.equal(find(page, node => node.props?.href === 'https://teamalpha.photography/auth' || node.props?.to === '/auth'), undefined);
    }
    h.cleanup();
  }
});

test('phone sign-in keeps password help and the selected signup plan across method changes', () => {
  const h = harness({ config: { ...recoveryReady, emailCodeEnabled: true } });
  const help = tree => find(tree, node => node.props?.to === '/studio-os/forgot-password');
  const create = tree => find(tree, node => node.props?.to === '/signup?plan=scale');
  const phoneLogin = () => h.renderLogin({ phone: true });
  const login = phoneLogin();
  assert.equal(login.props.phoneSignIn, true);
  const password = find(login, node => node.type?.name === 'PasswordField');
  assert.ok(help(password.props.labelAction));
  assert.equal(help(login), undefined); // No second link after the password form.
  assert.ok(create(login));
  codeMethod(login).onChange(true);
  const switched = phoneLogin();
  assert.ok(codeForm(switched));
  assert.ok(help(switched));
  assert.ok(create(switched));
  const wide = h.renderLogin();
  assert.ok(codeForm(wide));
  assert.equal(wide.props.phoneSignIn, false);
  assert.equal(create(wide), undefined); // The wide frame already offers signup.
  assert.equal(h.requests.length, 0);
  h.cleanup();
});

test('email codes require explicit public capabilities and never open password registration', () => {
  const config = { ...recoveryReady, emailCodeEnabled: true };
  for (const options of [{ config: null }, { config: recoveryReady }, { config, loading: true }, { config, error: 'offline' },
    { config: { ...config, emailCodeEnabled: 'true' } }, { config: { ...config, authEnabled: false } }]) {
    const h = harness(options);
    for (const tree of [h.renderLogin(), h.renderRecovery()]) {
      assert.equal(codeMethod(tree), undefined);
      assert.equal(codeForm(tree), undefined);
    }
    assert.equal(h.requests.length, 0);
    h.cleanup();
  }
  const h = harness({ config });
  const signup = h.SignupPage();
  assert.ok(find(signup, node => node.type === h.SocialAuthButtons));
  assert.equal(find(signup, node => node.type === 'form'), undefined);
  assert.equal(codeMethod(signup), undefined);
  assert.equal(codeForm(signup), undefined);
  h.cleanup();
});

test('returning members can switch to a code without submitting their password, even with registration closed', () => {
  const h = harness({ config: { ...recoveryReady, enabled: false, emailCodeEnabled: true } });
  const login = h.renderLogin();
  const password = tree => find(tree, node => node.type?.name === 'PasswordField')?.props;
  password(login).onChange({ target: { value: 'unsent password' } });
  find(login, node => node.type === 'input' && node.props.type === 'email').props.onChange({ target: { value: 'member@example.test' } });
  codeMethod(login).onChange(true);
  const switched = h.renderLogin(), form = codeForm(switched);
  assert.equal(form.purpose, 'login');
  assert.equal(form.email, 'member@example.test');
  assert.equal(password(switched), undefined);
  assert.equal(form.onStart(), true);
  assert.equal(find(switched, node => node.type === h.SocialAuthButtons).props.onStart(), false);
  form.onFinish();
  assert.equal(h.requests.length, 0);
  codeMethod(switched).onChange(false);
  assert.equal(password(h.renderLogin()).value, '');
  h.cleanup();
});

test('forgot password offers code recovery and still allows choosing a private reset link', async () => {
  const h = harness({ config: { ...recoveryReady, emailCodeEnabled: true }, request: async () => ({ accepted: true }) });
  const page = h.renderRecovery();
  assert.equal(codeForm(page).purpose, 'recovery');
  codeForm(page).onEmailChange('member@example.test');
  codeMethod(page).onChange(false);
  const link = h.renderRecovery();
  assert.equal(codeForm(link), undefined);
  await find(link, node => node.type === 'form').props.onSubmit(submitEvent());
  assert.deepEqual(h.requests.map(r => [r.path, r.body.email]), [['/password/forgot', 'member@example.test']]);
  assert.equal(h.sessions.length, 0);
  h.cleanup();
});

test('code recovery completes at sign-in and leaves existing reset links usable', () => {
  const config = { ...recoveryReady, emailCodeEnabled: true };
  const h = harness({ config });
  codeForm(h.renderRecovery()).onRecovered();
  const success = h.renderRecovery();
  assert.match(textContent(success), /signed out of all your studios/i);
  assert.ok(find(success, node => node.props?.href === '/studio-os/login'));
  assert.equal(h.sessions.length, 0);
  h.cleanup();
  const link = harness({ config, hash: '#token=' + 'a'.repeat(64) });
  const page = link.renderRecovery(true);
  assert.equal(codeForm(page), undefined);
  assert.ok(find(page, node => node.props?.label === 'New password'));
  link.cleanup();
});

test('existing password users can request a private link without logging in or opening password registration', async () => {
  const h = harness({ config: recoveryReady, request: async () => ({ accepted: true }) });
  assert.ok(find(h.ProductLoginPage(), node => node.props?.to === '/studio-os/forgot-password'));
  assert.equal(find(h.SignupPage(), node => node.type === 'form'), undefined);
  const input = find(h.renderRecovery(), node => node.type === 'input' && node.props.type === 'email');
  input.props.onChange({ target: { value: ' owner@example.test ' } });
  const form = find(h.renderRecovery(), node => node.type === 'form');
  await Promise.all([form.props.onSubmit(submitEvent()), form.props.onSubmit(submitEvent())]);
  assert.deepEqual(h.requests.map(r => [r.method, r.path, r.publicRequest, r.body.email]),
    [['POST', '/password/forgot', true, 'owner@example.test']]);
  assert.match(textContent(h.renderRecovery()), /If this address belongs to a password account/);
  assert.equal(h.storage.size, 0);
  assert.equal(h.sessions.length, 0);
  h.cleanup();
});

test('recovery without a sender or a valid fragment offers help and sends no credentials', () => {
  const unavailable = harness({ config: googleSignup });
  assert.match(textContent(unavailable.renderRecovery()), /Contact support/);
  assert.equal(find(unavailable.renderRecovery(), node => node.type === 'form'), undefined);
  for (const hash of ['', '#token=short', '#token=' + 'a'.repeat(64) + '&token=duplicate']) {
    const h = harness({ config: recoveryReady, hash });
    const page = h.renderRecovery(true);
    assert.ok(find(page, node => node.props?.to === '/studio-os/forgot-password'));
    assert.equal(find(page, node => node.type === 'form'), undefined);
    assert.equal(h.requests.length, 0);
    h.cleanup();
  }
  unavailable.cleanup();
});

test('a reset link clears browser history, checks confirmation and submits only once without persisting the token', async () => {
  const token = 'a'.repeat(64), password = 'long-enough-example';
  for (const expired of [true, false]) {
    const h = harness({ config: recoveryReady, hash: '#token=' + token, request: async () => {
      if (expired) throw Object.assign(new Error('invalid'), { status: 410 });
      return { changed: true };
    } });
    const page = h.renderRecovery(true);
    assert.deepEqual(h.navigations, [{ path: '/studio-os/reset-password', replace: true }]);
    assert.equal(h.requests.length, 0);
    const change = (label, value) => find(page, node => node.props?.label === label).props.onChange({ target: { value } });
    const form = () => find(h.renderRecovery(true), node => node.type === 'form');
    change('New password', password);
    change('Confirm new password', password + 'x');
    let focused;
    await form().props.onSubmit({ preventDefault() {}, currentTarget: { elements: { namedItem: name => ({ focus: () => { focused = name; } }) } } });
    assert.equal(focused, 'confirmation');
    assert.equal(h.requests.length, 0);
    change('Confirm new password', password);
    const submit = form().props.onSubmit;
    await Promise.all([submit(submitEvent()), submit(submitEvent())]);
    assert.deepEqual(h.requests.map(r => [r.path, r.method, r.publicRequest, r.body.token, r.body.password]),
      [['/password/reset', 'POST', true, token, password]]);
    const result = h.renderRecovery(true);
    assert.match(textContent(result), expired ? /invalid or has expired/ : /signed out of all your studios/);
    assert.equal(find(result, node => node.type === 'form'), undefined);
    assert.equal(h.storage.size, 0);
    assert.equal(h.sessions.length, 0);
    h.cleanup();
  }
});

test('permanent Free requires a fresh affirmative choice on a signup that offers it', async () => {
  const result = { token: 'test', user: { workspace: { id: 'sample' } } };
  for (const [available, choose] of [[false, false], [true, false], [true, true]]) {
    const h = harness({ config: { ...ready, freePlanAvailable: available }, request: async () => result });
    const choice = () => find(h.renderSignup(), node => node.type?.name === 'FreePlanChoice');
    assert.equal(Boolean(choice()), available);
    if (available) assert.equal(choice().props.checked, false);
    if (choose) choice().props.onChange(true);
    await find(h.renderSignup(), node => node.type === 'form').props.onSubmit(submitEvent());
    assert.equal(h.requests[0].body.freePlan, choose || undefined);
    assert.equal(h.requests[0].body.planEdition, undefined);
    h.cleanup();
  }
});

test('verified social signup offers Free at workspace creation and never during approval', async () => {
  for (const approvalRequired of [false, true]) {
    const h = await googleCallback(async (_path, { body }) => body.studioName
      ? { pendingApproval: true } : { ...details, approvalRequired, freePlanAvailable: true });
    const form = () => find(h.renderCallback(), node => node.type === 'form');
    const choice = find(form(), node => node.type?.name === 'FreePlanChoice');
    assert.equal(Boolean(choice), !approvalRequired);
    if (choice) choice.props.onChange(true);
    find(form(), node => node.props?.name === 'studioName').props.onChange({ target: { name: 'studioName', value: 'Example' } });
    await form().props.onSubmit(submitEvent());
    assert.equal(h.requests[0].body.freePlan, undefined);
    assert.equal(h.requests[1].body.freePlan, approvalRequired ? undefined : true);
    h.cleanup();
  }
});

test('a Free pricing link can never silently create a trial or confirm a signup', async () => {
  for (const available of [true, false]) {
    const h = harness({ plan: 'free', config: { ...ready, freePlanAvailable: available },
      request: async () => ({ token: 'test', user: { workspace: { id: 'sample' } } }) });
    const page = () => h.renderSignup();
    const form = () => find(page(), node => node.type === 'form');
    assert.doesNotMatch(textContent(page()), /Starter trial/);
    if (available) {
      const choice = find(form(), node => node.type?.name === 'FreePlanChoice');
      assert.equal(choice.props.checked, false);
      assert.equal(choice.props.required, true);
      await form().props.onSubmit(submitEvent());
      assert.equal(h.requests.length, 0);
      choice.props.onChange(true);
      await form().props.onSubmit(submitEvent());
      assert.equal(h.requests[0].body.freePlan, true);
      assert.equal(h.sessions.length, 1);
    } else {
      assert.equal(form(), undefined);
      assert.match(page().props.title, /Free registration is unavailable/);
    }
    h.cleanup();
  }
});

test('a verified Google account still confirms Free after a pricing link, and cannot enrol after rollback', async () => {
  for (const available of [true, false]) {
    const h = await googleCallback(async (_path, { body }) => body.studioName
      ? { token: 'test', user: { workspace: { id: 'example' } } }
      : { ...details, freePlanAvailable: available }, 'signup', 'free');
    const form = () => find(h.renderCallback(), node => node.type === 'form');
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].body.freePlan, undefined);
    if (!available) {
      assert.equal(form(), undefined);
      assert.match(h.renderCallback().props.title, /Free registration is unavailable/);
    } else {
      assert.doesNotMatch(textContent(h.renderCallback()), /Starter trial/);
      const choice = find(form(), node => node.type?.name === 'FreePlanChoice');
      assert.equal(choice.props.checked, false);
      assert.equal(choice.props.required, true);
      find(form(), node => node.props?.name === 'studioName').props.onChange({ target: { name: 'studioName', value: 'Demo' } });
      await form().props.onSubmit(submitEvent());
      assert.equal(h.requests.length, 1);
      choice.props.onChange(true);
      await form().props.onSubmit(submitEvent());
      assert.equal(h.requests[1].body.freePlan, true);
      assert.equal(h.sessions.length, 1);
    }
    h.cleanup();
  }
});
