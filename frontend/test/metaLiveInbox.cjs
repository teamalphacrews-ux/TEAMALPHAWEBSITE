'use strict';

// Private, single-use QA worker only. Mount the shipped inbox in memory.
// The caller owns the loopback transport, signed session and one-send guard.
const { act, createElement } = require('react');
const { controls, documentDouble } = require('./metaDom.cjs');
const base = 'https://studio.invalid', prefix = '/api/studio-connect', token = 'inbox-component';
const accepted = new Set(['accepted', 'sent', 'delivered', 'read']);
function check(ok) {
  if (!ok) throw new Error('Private inbox check failed.');
}

async function replyInInbox({ user, prompt, threadId, reply, request, signal }) {
  signal.throwIfAborted();
  check(!globalThis.window && !globalThis.document && !globalThis.IS_REACT_ACT_ENVIRONMENT);
  check(user?.workspace?.role === 'owner' && /^[a-f0-9]{64}$/.test(threadId) && prompt && reply);
  const doc = documentDouble(), host = doc.createElement('div');
  doc.body.appendChild(host);
  const thread = '/threads/' + threadId;
  const steps = ['/connection', '/inbox', thread + '/read', '/inbox', thread + '/send', '/inbox'];
  let current, result;
  async function dispatch(url, init) {
    signal.throwIfAborted();
    const path = steps.shift();
    check(path && url === base + prefix + path && init.headers.Authorization === 'Bearer ' + token);
    const post = path.startsWith(thread + '/');
    check(init.method === (post ? 'POST' : 'GET'));
    if (post) {
      const body = JSON.parse(init.body);
      if (path === thread + '/read') check(Object.keys(body).length === 0 && current.unread === 1);
      else check(current.unread === 0 && body.version === current.version && body.text === reply &&
        /^[a-f0-9]{32}$/.test(body.requestId) && Object.keys(body).length === 3);
    }
    const response = await request(prefix + path, { ...init, signal: AbortSignal.any([signal, init.signal]) });
    check(response.ok);
    const data = await response.json();
    if (path === '/connection') check(data.mode === 'test' && !data.history && data.connected && data.canSend);
    if (path === '/inbox') {
      check(data.threads.length === 1 && !data.nextCursor);
      current = data.threads[0];
      check(current.id === threadId && !current.blocked && !current.identityReview &&
        current.messages.length === (result ? 2 : 1) && current.messages.some(m =>
          m.direction === 'in' && m.origin === 'live' && m.status === 'received' && m.text === prompt));
    }
    if (path === thread + '/read') check(data.ok === true);
    if (path === thread + '/send') {
      check(!data.duplicate && accepted.has(data.status));
      result = data;
    }
    return Response.json(data);
  }

  // React.act drains updates, but an effect may start another HTTP request
  // (e.g. refresh after send). Await each response, with no retries or sleeps.
  const pending = new Set();
  const browser = {
    document: doc, location: new URL(base), HTMLIFrameElement: class {},
    localStorage: { getItem: key => key === 'token' ? token : null },
    fetch(url, init) {
      const task = dispatch(url, init);
      pending.add(task);
      return task;
    },
  };
  async function settle(action) {
    signal.throwIfAborted();
    await act(action);
    while (pending.size) {
      const batch = [...pending];
      pending.clear();
      await act(async () => { await Promise.all(batch); });
      signal.throwIfAborted();
    }
  }

  doc.defaultView = browser;
  Object.assign(globalThis, { window: browser, document: doc, IS_REACT_ACT_ENVIRONMENT: true });
  try {
    // Load ReactDOM only after the delegated DOM event surface exists.
    const { createRoot } = require('react-dom/client');
    const MetaCommercial = require('../src/admin/components/integrations/MetaCommercial.jsx').default;
    const root = createRoot(host);
    try {
      const { all, click, fire } = controls(host, settle);
      await settle(async () => root.render(createElement(MetaCommercial, { user, base, token, role: 'owner' })));
      const conversations = all('BUTTON').filter(el => el.textContent.endsWith(prompt));
      check(conversations.length === 1);
      await settle(async () => fire(conversations[0], 'click'));
      check(all('ARTICLE').length === 1 && all('ARTICLE')[0].textContent.startsWith(prompt));
      await click('Mark as read');
      const [editor] = all('TEXTAREA');
      check(editor && !editor.value && current.unread === 0);
      await settle(async () => {
        editor.value = reply;
        fire(editor, 'input');
      });
      await click('Send reply');
      check(result && steps.length === 0 && !editor.value && all('ARTICLE').length === 2);
      check(current.messages.some(m => m.id === result.id && m.direction === 'out' &&
        m.origin === 'api' && m.text === reply && accepted.has(m.status)));
      check(all('ARTICLE').some(el => el.textContent.startsWith(reply) &&
        /(?:Accepted by WhatsApp|Sent|Delivered|Read)$/.test(el.textContent)));
      return result;
    } finally {
      await act(async () => root.unmount());
    }
  } finally {
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  }
}

module.exports = { replyInInbox };
