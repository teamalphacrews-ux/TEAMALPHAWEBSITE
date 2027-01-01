const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const source = fs.readFileSync(new URL('../StudioOS/Resources/StudioNativeBridge.js', 'file://' + __filename), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
function boot({ origin = "https://studioxos.com", protocol = "https:", framed = false, holdReads = false, fetcher, nativePostMessage, pathname = '/studio-os/login', active = true } = {}) {
  const messages = [], readers = [], listeners = {};
  const stored = new Map(), redirects = [];
  const sessionStorage = {
    getItem: key => stored.get(key) ?? null,
    setItem: (key, value) => stored.set(key, String(value)),
    removeItem: key => stored.delete(key),
  };
  const location = { origin, protocol, pathname, replace: path => redirects.push(new URL(path, origin)) };
  class Reader {
    readAsDataURL(blob) { this.blob = blob; readers.push(this); if (!holdReads) void this.finish(); }
    async finish() { this.result = 'data:application/octet-stream;base64,' + Buffer.from(await this.blob.arrayBuffer()).toString('base64'); this.onload(); }
  }
  const window = { webkit: { messageHandlers: { studioOS: { postMessage: value => { messages.push(value); return nativePostMessage ? nativePostMessage(value) : Promise.resolve(); } } } }, alert() {} };
  window.top = framed ? {} : window;
  const document = { documentElement: { setAttribute() {} }, querySelector: () => ({ content: 'width=device-width' }), addEventListener: (type, fn) => { listeners[type] = fn; } };
  Object.assign(window, { sessionStorage, location });
  vm.runInNewContext(source, { window, document, navigator: { userActivation: { isActive: active } }, Blob, FileReader: Reader, crypto: { randomUUID }, DOMException, URL, location, sessionStorage, fetch: fetcher });
  return { api: window.StudioOSNative, messages, readers, listeners, location, redirects, sessionStorage };
}
test('subframes receive no native capability', () => {
  const value = boot({ framed: true }); assert.equal(value.api, undefined); assert.equal(value.listeners.click, undefined);
});
test('chunks preserve all bytes and ordering', async () => {
  const value = boot(); const input = Buffer.alloc(192 * 1024 + 1, 73);
  await value.api.saveFile(new Blob([input]), 'fixture.pdf');
  assert.deepEqual(value.messages.map(x => x.type), ['documentStart', 'documentChunk', 'documentChunk', 'documentEnd']);
  const chunks = value.messages.filter(x => x.type === 'documentChunk');
  assert.deepEqual(chunks.map(x => x.index), [0, 1]);
  assert.deepEqual(Buffer.concat(chunks.map(x => Buffer.from(x.data, 'base64'))), input);
});
test('workspace change during encoding sends no stale chunk', async () => {
  const value = boot({ holdReads: true }); const pending = value.api.saveFile(new Blob(['private']), 'private.json');
  const rejected = assert.rejects(pending, error => error.name === 'AbortError');
  await tick(); assert.equal(value.readers.length, 1);
  value.api.contextChanged(); await value.readers[0].finish(); await rejected;
  assert.ok(value.messages.some(x => x.type === 'documentAbort'));
  assert.ok(!value.messages.some(x => ['documentChunk', 'documentEnd'].includes(x.type)));
});
test('workspace change during blob fetch never starts native transfer', async () => {
  let release; const value = boot({ fetcher: () => new Promise(resolve => { release = resolve; }) });
  let prevented = false;
  value.listeners.click({ target: { closest: () => ({ href: 'blob:https://studioxos.com/fixture', download: 'private.json' }) }, preventDefault() { prevented = true; } });
  value.api.contextChanged(); release({ ok: true, blob: async () => new Blob(['private']) }); await tick(); await tick();
  assert.ok(prevented); assert.ok(!value.messages.some(x => x.type === 'documentStart'));
});
test('device controls validate values and preserve explicit actions',async()=>{
 const value=boot();await value.api.deviceStatus();await value.api.setPrivacyLock(true);await value.api.requestNotifications();await value.api.setWorkspaceContext({userId:'507f1f77bcf86cd799439011',workspaceKey:'legacy'});
 assert.deepEqual(value.messages.map(m=>m.type),['deviceStatus','privacyLock','requestNotifications','workspaceContext']);
 await assert.rejects(value.api.setPrivacyLock('false'));await assert.rejects(value.api.setWorkspaceContext({userId:'not-an-account',workspaceKey:'legacy'}));assert.equal(value.messages.length,4);
 await value.api.disconnectNotifications();assert.equal(value.messages.at(-1).type,'disconnectNotifications');
});

test('synchronous native failures become rejected promises', async () => {
  const value = boot({ nativePostMessage() { throw new Error('bridge closed'); } });
  const result = value.api.deviceStatus(); await assert.rejects(result, /bridge closed/);
});
test('malformed blob links preserve click dispatch', () => {
  const value = boot(); let prevented = false;
  assert.doesNotThrow(() => value.listeners.click({ target: { closest: () => ({ href: 'blob:not a URL', download: 'fixture' }) }, preventDefault() { prevented = true; } }));
  assert.equal(prevented, false); assert.equal(value.messages.length, 0);
});
test('switching identity cancels an in-flight document', async () => {
  const value=boot({holdReads:true});
  await value.api.setWorkspaceContext({userId:'507f1f77bcf86cd799439011',workspaceKey:'legacy'});
  const pending=value.api.saveFile(new Blob(['private'])), rejected=assert.rejects(pending,e=>e.name==='AbortError');
  await tick();
  await value.api.setWorkspaceContext({userId:'507f1f77bcf86cd799439012',workspaceKey:'legacy'});
  await value.readers[0].finish();await rejected;
  assert.ok(value.messages.some(x=>x.type==='contextChanged'));
  assert.ok(!value.messages.some(x=>['documentChunk','documentEnd'].includes(x.type)));
});
test('same identity preserves an active document',async()=>{
  const value=boot({holdReads:true}),context={userId:'507f1f77bcf86cd799439011',workspaceKey:'legacy'};
  await value.api.setWorkspaceContext(context);
  const pending=value.api.saveFile(new Blob(['private']));
  await tick();await value.api.setWorkspaceContext(context);await value.readers[0].finish();await pending;
  assert.ok(value.messages.some(x=>x.type==='documentEnd'));assert.ok(!value.messages.some(x=>x.type==='contextChanged'));
});
test('initial handshake preserves pending native notification',async()=>{
  const value=boot();await value.api.setWorkspaceContext({userId:'507f1f77bcf86cd799439011',workspaceKey:'legacy'});
  assert.deepEqual(value.messages.map(x=>x.type),['workspaceContext']);
});

test('bridge is absent on alternate origins and blob documents', () => {
  for (const origin of ['https://studioxos.com:8443','https://studioxos.com.example','http://studioxos.com','https://www.studioxos.com','https://studio-x-os-api.onrender.com','null']) {
    assert.equal(boot({origin}).api, undefined, origin);
  }
  assert.equal(boot({protocol:'blob:'}).api, undefined);
});
test('external blob never enters native transfer', () => {
  const value = boot();
  value.listeners.click({target:{closest:()=>({href:'blob:https://another.example/file'})},preventDefault(){assert.fail('unexpected native transfer');}});
  assert.equal(value.messages.length,0);
});

const googleReply = { browserProof: 'a'.repeat(64), ticket: 'b'.repeat(64) };
const callback = 'https://studioxos.com/studio-os/auth/callback';
const socialFlow = import('../../frontend/src/saas/socialAuthFlow.js');

test('Google handoff is accepted by the web callback without URL parameters or a fragment', async () => {
  const { SOCIAL_FLOW_KEY, socialCallbackState } = await socialFlow;
  const value = boot({ nativePostMessage: () => googleReply });
  await value.api.signInWithGoogle();
  assert.deepEqual(value.messages.map(message => ({ ...message })), [{ type: 'googleSignIn' }]);
  assert.deepEqual(value.redirects.map(url => url.href), [callback]);
  const flow = socialCallbackState(value.sessionStorage.getItem(SOCIAL_FLOW_KEY), value.redirects[0].hash);
  assert.equal(flow.purpose, 'login');
  assert.equal(flow.provider, 'google');
  assert.equal(flow.browserProof, googleReply.browserProof);
  assert.equal(flow.ticket, googleReply.ticket);
});

test('duplicate taps cannot open two Google sessions or discard a pending handoff', async () => {
  const { SOCIAL_FLOW_KEY } = await socialFlow;
  let finish;
  const value = boot({ nativePostMessage: () => new Promise(resolve => { finish = resolve; }) });
  const first = value.api.signInWithGoogle();
  await assert.rejects(value.api.signInWithGoogle());
  assert.equal(value.messages.length, 1);
  finish(googleReply);
  await first;
  const saved = value.sessionStorage.getItem(SOCIAL_FLOW_KEY);
  assert.ok(saved);
  await assert.rejects(value.api.signInWithGoogle());
  assert.equal(value.sessionStorage.getItem(SOCIAL_FLOW_KEY), saved);
  assert.equal(value.messages.length, 1);
  assert.equal(value.redirects.length, 1);
});

test('invalid Google replies never navigate or leave an earlier ticket in storage', async () => {
  const { SOCIAL_FLOW_KEY } = await socialFlow;
  for (const reply of [null, {}, { ...googleReply, browserProof: 'a'.repeat(63) },
    { ...googleReply, ticket: 'x'.repeat(64) }, { ...googleReply, ticket: [googleReply.ticket] }]) {
    const value = boot({ nativePostMessage: () => reply });
    value.sessionStorage.setItem(SOCIAL_FLOW_KEY, 'old');
    await assert.rejects(value.api.signInWithGoogle());
    assert.equal(value.messages.length, 1);
    assert.equal(value.sessionStorage.getItem(SOCIAL_FLOW_KEY), null);
    assert.equal(value.redirects.length, 0);
  }
});

test('cancelling the native Google sheet allows a fresh attempt', async () => {
  const { SOCIAL_FLOW_KEY } = await socialFlow;
  let attempts = 0;
  const value = boot({ nativePostMessage() {
    if (++attempts === 1) return Promise.reject(new Error('Cancelled'));
    return googleReply;
  } });
  await assert.rejects(value.api.signInWithGoogle());
  assert.equal(value.sessionStorage.getItem(SOCIAL_FLOW_KEY), null);
  assert.equal(value.redirects.length, 0);
  await value.api.signInWithGoogle();
  assert.equal(attempts, 2);
  assert.deepEqual(value.redirects.map(url => url.href), [callback]);
});

test('Google login requires the login page, a user gesture and no signed-in workspace', async () => {
  for (const options of [{ pathname: '/studio-os/login/other' }, { active: false }, { signedIn: true }]) {
    const value = boot({ ...options, nativePostMessage: () => googleReply });
    if (options.signedIn) await value.api.setWorkspaceContext({ userId: '507f1f77bcf86cd799439011', workspaceKey: 'legacy' });
    await assert.rejects(value.api.signInWithGoogle());
    assert.ok(!value.messages.some(message => message.type === 'googleSignIn'));
    assert.equal(value.redirects.length, 0);
  }
});

test('a late Google reply is discarded after navigation or a change of workspace', async () => {
  const { SOCIAL_FLOW_KEY } = await socialFlow;
  for (const change of ['navigate', 'context']) {
    let finish;
    const value = boot({ nativePostMessage: message => {
      if (message.type === 'googleSignIn') return new Promise(resolve => { finish = resolve; });
    } });
    const pending = value.api.signInWithGoogle();
    if (change === 'navigate') value.location.pathname = '/admin';
    else value.api.contextChanged();
    finish(googleReply);
    await assert.rejects(pending);
    assert.equal(value.sessionStorage.getItem(SOCIAL_FLOW_KEY), null);
    assert.equal(value.redirects.length, 0);
  }
});

test('blocked session storage fails without redirecting and permits retry when restored', async () => {
  for (const method of ['removeItem', 'setItem']) {
    const value = boot({ nativePostMessage: () => googleReply });
    const original = value.sessionStorage[method];
    value.sessionStorage[method] = () => { throw new DOMException('Storage blocked', 'SecurityError'); };
    await assert.rejects(value.api.signInWithGoogle());
    assert.equal(value.redirects.length, 0);
    value.sessionStorage[method] = original;
    await value.api.signInWithGoogle();
    assert.deepEqual(value.redirects.map(url => url.href), [callback]);
  }
});

test('document-start appearance tracks workspace, login and Device without observing scrolling content', () => {
  const messages = [], ready = [], observers = new Map(), attributes = new Map();
  let shell, css;
  const viewport = { content: 'width=device-width' };
  const root = {
    setAttribute: (key, value) => attributes.set(key, value),
    getAttribute: key => attributes.get(key),
  };
  const document = {
    documentElement: null,
    getElementById: id => id === 'sx-workspace-shell' ? shell : null,
    querySelector: () => viewport,
    createElement: () => ({}),
    addEventListener(event, fn) { if (event === 'DOMContentLoaded') ready.push(fn); },
  };
  class MutationObserver {
    constructor(callback) { this.callback = callback; }
    observe(target, options) {
      assert.ok(options.attributeFilter.length);
      assert.ok(!options.childList && !options.subtree);
      this.target = target;
      observers.set(target, this.callback);
    }
    disconnect() { observers.delete(this.target); }
  }
  const window = { webkit: { messageHandlers: { studioOS: { postMessage: event => messages.push(event) } } } };
  window.top = window;
  const location = { origin: 'https://studioxos.com', protocol: 'https:', pathname: '/admin' };
  vm.runInNewContext(source, { window, document, location, MutationObserver });
  document.documentElement = root;
  document.head = { appendChild: style => { css = style.textContent; } };
  attributes.set('data-vision-mode', 'vision');
  ready.forEach(callback => callback());
  assert.equal(attributes.get('data-studio-native'), 'ios');
  assert.equal(viewport.content.match(/viewport-fit=cover/g).length, 1);
  assert.match(css, /--workspace-dock-safe: max\(12px, var\(--studio-native-bottom, 0px\), env\(safe-area-inset-bottom, 0px\)\)/);
  assert.match(css, /transition-property: transform, opacity/);
  let choice = 'vision';
  shell = { getAttribute: key => key === 'data-studio-theme' ? choice : null };
  attributes.set('data-studio-appearance', 'dark');
  observers.get(root)();
  observers.get(root)();
  for (choice of ['light', 'dark']) {
    attributes.set('data-studio-appearance', choice);
    attributes.set('data-vision-mode', choice);
    observers.get(root)();
    observers.get(shell)();
  }
  choice = 'system';
  observers.get(shell)();
  shell = null;
  attributes.delete('data-studio-appearance');
  observers.get(root)();
  assert.equal(observers.size, 1);
  assert.deepEqual(messages.map(event => event.mode), ['loginVision', 'vision', 'light', 'dark', 'system', 'loginDark']);
});

test('browser setup needs an active signed-in tap and sends only a service name', async () => {
  const user = { userId: '507f1f77bcf86cd799439011', workspaceKey: 'legacy' };
  for (const active of [true, false]) {
    const { api, messages } = boot({ active, pathname: '/admin/email' });
    await assert.rejects(api.openConnectionSettings('gmail'));
    await api.setWorkspaceContext(user);
    await assert.rejects(api.openConnectionSettings('https://example.invalid'));
    assert.equal(messages.length, 1);
    if (active) {
      for (const service of ['gmail', 'drive']) {
        await api.openConnectionSettings(service);
        assert.deepEqual({...messages.at(-1)}, {type: 'connectionSettings',service});
      }
      api.contextChanged();
      await assert.rejects(api.openConnectionSettings('drive'));
    } else {
      await assert.rejects(api.openConnectionSettings('gmail'));
      assert.equal(messages.length, 1);
    }
  }
});
