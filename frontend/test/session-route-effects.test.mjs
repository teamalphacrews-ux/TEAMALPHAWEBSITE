import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { createRoot } from 'react-dom/client';
import * as router from 'react-router-dom';
import * as sessions from '../src/utils/authSession.js';
import * as actions from '../src/utils/workspaceActions.js';

// Real React effects and declarative router, with no rendered DOM or network.
async function mount(t, { activityStatus = 200 } = {}) {
  const profile = { id: 'member', role: 'admin', workspace: { id: 'sample', setupRequired: false } };
  const storage = new Map([['user', JSON.stringify(profile)], ['token', 'test-session']]);
  const requests = [];
  const window = new EventTarget(), document = new EventTarget();
  window.HTMLIFrameElement = class {};
  document.visibilityState = 'visible';
  let deviceReads = 0;
  window.StudioOSNative = {
    async setWorkspaceContext() {},
    async deviceStatus() { deviceReads++; return { pushConfigured: false }; },
  };
  const mocks = {
    react: React, 'react/jsx-runtime': jsx, 'react-router-dom': router,
    '../utils/authSession': sessions, '../utils/workspaceActions': actions, '../utils/apiConfig': '',
    '../utils/accountCleanup': {}, '../utils/workspaceDataEpoch': { reconcileWorkspaceDataEpoch() {} },
    '../offline/draftVault': { draftScope: () => 'sample' },
    '../native/nativeCapabilities': { notifyNativeWorkspaceChanged() {} },
  };
  const load = path => {
    const module = { exports: {} };
    const source = readFileSync(new URL('../src/' + path, import.meta.url), 'utf8');
    runInNewContext(transformSync(source, { loader: 'jsx', jsx: 'automatic', format: 'cjs' }).code, {
      module, require: name => mocks[name], window, document, AbortController, CustomEvent, URL,
      localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
      fetch: async (url, options) => {
        requests.push({ url, ...options });
        const status = url.endsWith('/activity') ? await activityStatus : 200;
        return { status, ok: status === 200, json: async () => profile };
      },
    });
    return module.exports;
  };
  mocks['./deviceFeatures'] = mocks['../native/deviceFeatures'] = load('native/deviceFeatures.js');
  mocks['./useNativeDevice'] = load('native/useNativeDevice.js');
  const auth = mocks['../context/AuthContext'] = load('context/AuthContext.jsx');
  const { NativeDeviceBridge } = load('native/NativeDeviceBridge.jsx');
  let navigate, pathname;
  function Route() {
    navigate = router.useNavigate();
    pathname = router.useLocation().pathname;
    const { token, loading } = auth.useAuth();
    return token && !loading && pathname.startsWith('/admin') ? React.createElement(NativeDeviceBridge) : null;
  }
  globalThis.window = window;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: document, addEventListener() {} });
  t.after(async () => {
    await React.act(() => root.unmount());
    delete globalThis.window;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });
  await React.act(async () => root.render(React.createElement(router.MemoryRouter, { initialEntries: ['/admin'] },
    React.createElement(auth.AuthProvider, null, React.createElement(Route)))));
  return { requests, storage, window, document, path: () => pathname, reads: () => deviceReads,
    go: path => React.act(async () => navigate(path)) };
}

test('workspace navigation keeps session, activity and native subscriptions alive', async t => {
  const h = await mount(t);
  const expected = ['/api/auth/me', '/api/studio/security/activity'];
  assert.deepEqual(h.requests.map(r => r.url), expected);
  assert.equal(h.reads(), 1);
  await h.go('/admin/invoices');
  assert.deepEqual(h.requests.map(r => r.url), expected);
  assert.equal(h.reads(), 1);
  assert.ok(h.requests.every(r => !r.signal.aborted));
  for (const workspaceKey of ['other', 'sample']) {
    const detail = { path: '/admin/finance', userId: 'member', workspaceKey };
    await React.act(async () => { h.window.dispatchEvent(new CustomEvent('studio-native:notification', { detail })); });
    assert.equal(h.path(), workspaceKey === 'sample' ? '/admin/finance' : '/admin/invoices');
  }
  assert.equal(h.reads(), 1);
  for (const event of ['studio-device-refresh', 'studio-native:device-change']) {
    await React.act(async () => { h.window.dispatchEvent(new Event(event)); });
  }
  await React.act(async () => { h.document.dispatchEvent(new Event('visibilitychange')); });
  assert.equal(h.reads(), 4);
  await h.go('/platform');
  assert.equal(h.requests.length, 2);
  assert.ok(h.requests[1].signal.aborted);
  await h.go('/admin');
  assert.deepEqual(h.requests.map(r => r.url), [...expected, ...expected]);
  h.storage.set('token', 'switched-session');
  await React.act(async () => { h.window.dispatchEvent(Object.assign(new Event('storage'), { key: 'token' })); });
  assert.deepEqual(h.requests.slice(4).map(r => r.headers.Authorization), ['Bearer switched-session', 'Bearer switched-session']);
});

test('a delayed activity 401 still expires the current session after a dock change', async t => {
  const { promise, resolve } = Promise.withResolvers();
  const h = await mount(t, { activityStatus: promise });
  await h.go('/admin/contacts');
  await React.act(async () => resolve(401));
  assert.equal(h.path(), '/auth');
  assert.equal(h.storage.has('token'), false);
  assert.equal(h.requests.length, 2);
});

test('leaving the workspace rechecks the session but a late 401 preserves the public link', async t => {
  const { promise, resolve } = Promise.withResolvers();
  const h = await mount(t, { activityStatus: promise });
  await h.go('/quote/example');
  assert.equal(h.requests.filter(r => r.url === '/api/auth/me').length, 2);
  await React.act(async () => resolve(401));
  assert.equal(h.path(), '/quote/example');
  assert.equal(h.storage.has('token'), false);
});
