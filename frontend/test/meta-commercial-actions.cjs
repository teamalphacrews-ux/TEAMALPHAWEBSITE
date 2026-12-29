'use strict';

// Run in a separate connect-offline process after connect-check bundles MetaCommercial.
// ReactDOM mounts the shipped component. This small DOM double only supports the
// operations and delegated events used here. It cannot check browser layout or focus.
const assert = require('node:assert/strict');
const test = require('node:test');
const { act, createElement } = require('react');
const { a, assets, fixture, message, payload } = require('../../backend/tests/metaWorkflowHarness');
const { documentDouble, controls } = require('./metaDom.cjs');

function studioSession(t, h, actor, role) {
  const base = 'https://studio.invalid', token = 'synthetic-session';
  const user = { id: h.actorId(actor), workspace: { id: a._id, role } };
  const writes = [];
  const doc = documentDouble();
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const browser = {
    document: doc, location: new URL(base), HTMLIFrameElement: class {},
    localStorage: { getItem: key => key === 'token' ? token : null },
    async fetch(url, init) {
      const prefix = base + '/api/studio-connect';
      assert.ok(url.startsWith(prefix + '/'));
      assert.equal(init.headers.Authorization, 'Bearer ' + token);
      assert.equal(init.method, init.body ? 'POST' : 'GET');
      if (init.method === 'POST') writes.push(url.slice(prefix.length));
      const reply = await h.call(url.slice(prefix.length), init.body && JSON.parse(init.body), actor);
      return Response.json(reply.body, { status: reply.status });
    },
  };
  doc.defaultView = browser;
  Object.assign(globalThis, { window: browser, document: doc, IS_REACT_ACT_ENVIRONMENT: true });
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });
  const { createRoot } = require('react-dom/client');
  const MetaCommercial = require('../.vite/connect/MetaCommercial.cjs').default;
  const root = createRoot(host);
  return { host, root, writes, view: createElement(MetaCommercial, { user, base, token, role }) };
}

test('offline ReactDOM + Express: receive, open, mark read, reply once, refresh delivery and honor STOP', async t => {
  assert.ok(globalThis[Symbol.for('sx.connect.fixture')], 'Use ./connect-offline');
  const h = fixture();
  await h.connect();
  const { host, root, view } = studioSession(t, h, 2, 'admin');
  try {
    const { all, button, fire, click } = controls(host);
    const inbound = async (body, id) => assert.equal((await h.post(payload([message(body, id)]))).status, 200);
    await act(async () => root.render(view));
    assert.match(host.textContent, /No conversations yet/);
    await inbound('Wedding date enquiry', 'wamid.in');
    await click('Refresh');
    assert.match(host.textContent, /1 unread/);
    await click(/Wedding date enquiry/);
    assert.match(all('ARTICLE')[0].textContent, /Wedding date enquiry.*Received/);
    await click('Mark as read');
    assert.doesNotMatch(host.textContent, /1 unread|Mark as read/);
    const [editor] = all('TEXTAREA');
    assert.notEqual(button('Send reply').getAttribute('disabled'), null);
    await act(async () => {
      editor.value = 'Which venue should we check?';
      fire(editor, 'input');
    });
    h.changes.now += 1000;
    await act(async () => {
      const send = button('Send reply');
      fire(send, 'click');
      fire(send, 'click');
    });
    assert.equal(h.calls.filter(path => path === 'messages').length, 1);
    assert.equal(editor.value, '');
    assert.equal(all('ARTICLE').length, 2);
    assert.match(all('ARTICLE')[1].textContent, /Which venue should we check\?.*Accepted by WhatsApp/);
    const delivered = payload([{ field: 'messages', value: {
      messaging_product: 'whatsapp', metadata: { phone_number_id: assets.phoneNumberId },
      statuses: [{ id: 'wamid.sent', status: 'delivered', recipient_id: '12025550100',
        timestamp: String(h.changes.now / 1000) }],
    } }]);
    assert.equal((await h.post(delivered)).status, 200);
    await click('Refresh messages');
    assert.match(all('ARTICLE')[1].textContent, /Which venue should we check\?.*Delivered/);
    await inbound('STOP', 'wamid.stop');
    await click('Refresh messages');
    assert.match(host.textContent, /Client opted out/);
    assert.equal(all('TEXTAREA').length, 0);
    assert.doesNotMatch(host.textContent, /Send reply|synthetic-session|fake-token/);
  } finally {
    await act(async () => root.unmount());
  }
});

test('after plan expiry the owner keeps unread chats and Disconnect but loses Mark as read', async t => {
  assert.ok(globalThis[Symbol.for('sx.connect.fixture')], 'Use ./connect-offline');
  const h = fixture();
  await h.connect();
  assert.equal((await h.post(payload([message('Wedding date enquiry')]))).status, 200);
  h.env.STUDIO_META_SEND_ENABLED = 'false';
  const { host, root, view, writes } = studioSession(t, h, 0, 'owner');
  try {
    const { all, button, click } = controls(host);
    await act(async () => root.render(view));
    await click(/Wedding date enquiry/);
    assert.match(host.textContent, /Replies disabled/);
    assert.equal(button('Mark as read').getAttribute('disabled'), null);
    h.workspaces[0].subscriptionStatus = 'expired';
    await click('Refresh status');
    assert.equal(button('Disconnect').getAttribute('disabled'), null);
    assert.match(host.textContent, /You can still disconnect WhatsApp/);
    await click(/Wedding date enquiry/);
    assert.match(all('ARTICLE')[0].textContent, /Wedding date enquiry/);
    assert.match(host.textContent, /1 unread/);
    assert.equal(all('TEXTAREA').length, 0);
    assert.doesNotMatch(host.textContent, /Mark as read|Send reply|Attach file|Template|Connect with Meta/);
    assert.deepEqual(writes, []);
  } finally {
    await act(async () => root.unmount());
  }
});

test('React controls scope attachments, reset template consent, and keep unsupported or stale replies off the wire', async t => {
  assert.ok(globalThis[Symbol.for('sx.connect.fixture')], 'Use ./connect-offline');
  const doc = documentDouble(), host = doc.createElement('div');
  doc.body.appendChild(host);
  const user = { id: 'member', workspace: { id: a._id, role: 'admin' } };
  const row = {
    id: 'a'.repeat(64), name: 'Test recipient', participant: 'fixture', version: 1,
    identityReview: false, blocked: false, windowUntil: Date.now() + 3600000,
    messages: [{ id: 'b'.repeat(64), direction: 'in', attachment: true, kind: 'document', at: Date.now() }],
  };
  const entry = { name: 'reminder', language: 'en', body: 'See you on {{1}}.', parameters: 1 };
  const sent = [];
  const base = 'https://studio.invalid', token = 'synthetic';
  const browser = {
    document: doc, location: new URL(base), HTMLIFrameElement: class {}, localStorage: { getItem: () => token },
    async fetch(url, init) {
      const path = url.slice((base + '/api/studio-connect').length);
      if (path === '/connection') return Response.json({ enabled: true, connected: true, state: 'active',
        canSend: true, canMedia: true, canTemplates: true });
      if (path === '/inbox') return Response.json({ simulation: false, threads: [row], studio: user.workspace,
        actor: { id: user.id, owner: false } });
      if (path === '/templates') return Response.json({ templates: [entry] });
      if (path === '/threads/' + row.id + '/send') {
        sent.push(JSON.parse(init.body));
        row.version++;
        return Response.json({ id: 'accepted', status: 'accepted' });
      }
      throw new Error('Unexpected path');
    },
  };
  doc.defaultView = browser;
  Object.assign(globalThis, { window: browser, document: doc, IS_REACT_ACT_ENVIRONMENT: true });
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });
  const { createRoot } = require('react-dom/client');
  const MetaCommercial = require('../.vite/connect/MetaCommercial.cjs').default;
  const root = createRoot(host);
  const { all, button, fire, click } = controls(host);
  const change = async (el, value, action = 'input') => act(async () => {
    Object.assign(el, value);
    fire(el, action);
  });
  const field = type => all('INPUT').find(item => item.type === type || item.getAttribute('type') === type);
  const physicalFile = new File(['%PDF-1.7'], 'quote.pdf', { type: 'application/pdf' });
  try {
    await act(async () => root.render(createElement(MetaCommercial, { user, base, token, role: 'admin' })));
    await click(/Test recipient/);
    assert.ok(button('Download attachment'));
    assert.ok(button('Attach file'));
    await change(field('file'), { files: [physicalFile] }, 'change');
    assert.match(host.textContent, /quote.pdf/);
    row.version++;
    await click('Refresh messages');
    assert.doesNotMatch(host.textContent, /Send file|quote.pdf/);
    await change(field('file'), { files: [physicalFile] }, 'change');
    await change(all('TEXTAREA')[0], { value: 'Pricing' });
    await act(async () => {
      const send = button('Send file');
      fire(send, 'click');
      fire(send, 'click');
    });
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].attachment, { filename: 'quote.pdf', mime: 'application/pdf',
      data: btoa('%PDF-1.7'), caption: 'Pricing' });
    assert.equal(sent[0].text, undefined);

    row.windowUntil = 0;
    await click('Refresh messages');
    assert.doesNotMatch(host.textContent, /Attach file|Send reply/);
    await click('Template');
    await change(all('SELECT')[0], { value: '0' }, 'change');
    assert.notEqual(button('Send template').getAttribute('disabled'), null);
    await change(field('text'), { value: 'Monday' });
    assert.match(host.textContent, /See you on Monday/);
    await change(field('checkbox'), { checked: true }, 'click');
    assert.equal(button('Send template').getAttribute('disabled'), null);
    await change(field('text'), { value: 'Tuesday' });
    assert.notEqual(button('Send template').getAttribute('disabled'), null);
    await change(field('checkbox'), { checked: true }, 'click');
    await click('Send template');
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[1].template, { ...entry, parameters: ['Tuesday'], consent: true });
    assert.ok(sent[1].requestId);
    assert.notEqual(sent[1].requestId, sent[0].requestId);

    await click('Template');
    await change(all('SELECT')[0], { value: '0' }, 'change');
    await change(field('text'), { value: 'Wednesday' });
    await change(field('checkbox'), { checked: true }, 'click');
    row.blocked = true;
    row.version++;
    await click('Refresh messages');
    assert.doesNotMatch(host.textContent, /Wednesday|Send template|The client opted in/);
    assert.equal(sent.length, 2);
  } finally {
    await act(async () => root.unmount());
  }
});
