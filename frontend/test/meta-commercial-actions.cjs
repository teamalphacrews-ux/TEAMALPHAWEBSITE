'use strict';

// Run in a separate connect-offline process after connect-check bundles MetaCommercial.
// ReactDOM mounts the shipped component. This small DOM double only supports the
// operations and delegated events used here. It cannot check browser layout or focus.
const assert = require('node:assert/strict');
const test = require('node:test');
const { act, createElement } = require('react');
const { a, assets, fixture, message, payload } = require('../../backend/tests/metaWorkflowHarness');

class Element {
  childNodes = [];
  attributes = new Map();
  listeners = new Map();
  style = {};
  constructor(ownerDocument, tag, namespaceURI = 'http://www.w3.org/1999/xhtml') {
    Object.assign(this, { ownerDocument, namespaceURI, nodeType: 1,
      nodeName: tag.toUpperCase(), tagName: tag.toUpperCase() });
  }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes.at(-1) || null; }
  get textContent() { return this.childNodes.map(n => n.textContent).join(''); }
  set textContent(s) {
    this.childNodes = [];
    if (s) this.appendChild(this.ownerDocument.createTextNode(s));
  }
  appendChild(node) { this.insertBefore(node, null); }
  insertBefore(node, before) {
    node.parentNode?.removeChild(node);
    node.parentNode = this;
    const at = before ? this.childNodes.indexOf(before) : this.childNodes.length;
    assert.ok(at >= 0);
    this.childNodes.splice(at, 0, node);
  }
  removeChild(node) {
    const at = this.childNodes.indexOf(node);
    assert.ok(at >= 0);
    this.childNodes.splice(at, 1);
    node.parentNode = null;
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  addEventListener(type, fn, capture) {
    if (!capture) this.listeners.set(type, fn);
  }
  *elements() {
    yield this;
    for (const child of this.childNodes) if (child.nodeType === 1) yield* child.elements();
  }
}

function documentDouble() {
  const doc = {
    nodeType: 9, oninput: null, addEventListener() {},
    createElement: tag => new Element(doc, tag),
    createElementNS: (ns, tag) => new Element(doc, tag, ns),
    createTextNode: nodeValue => ({ nodeType: 3, nodeValue, get textContent() { return this.nodeValue; } }),
  };
  doc.documentElement = doc.createElement('html');
  doc.body = doc.createElement('body');
  doc.documentElement.appendChild(doc.body);
  return doc;
}

test('offline ReactDOM + Express: receive, open, mark read, reply once, refresh delivery and honor STOP', async t => {
  assert.ok(globalThis[Symbol.for('sx.connect.fixture')], 'Use ./connect-offline');
  const h = fixture();
  await h.connect();
  const base = 'https://studio.invalid', token = 'synthetic-session';
  const user = { id: h.actorId(2), workspace: { id: a._id, role: 'admin' } };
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
      const reply = await h.call(url.slice(prefix.length), init.body && JSON.parse(init.body), 2);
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
  try {
    const all = tag => [...host.elements()].filter(el => el.tagName === tag);
    const button = label => {
      const buttons = all('BUTTON').filter(el => {
        const name = el.getAttribute('aria-label') || el.textContent;
        return typeof label === 'string' ? name === label : label.test(name);
      });
      assert.equal(buttons.length, 1, 'Expected one button for ' + label);
      return buttons[0];
    };
    const fire = (target, type) => {
      assert.equal(target.getAttribute('disabled'), null);
      host.listeners.get(type)({ target, type, bubbles: true, button: 0 });
    };
    const click = async label => act(async () => fire(button(label), 'click'));
    const inbound = async (body, id) => assert.equal((await h.post(payload([message(body, id)]))).status, 200);
    await act(async () => root.render(createElement(MetaCommercial, { user, base, token, role: 'admin' })));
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
      statuses: [{ id: 'wamid.sent', status: 'delivered', recipient_id: '12025550100' }],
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
