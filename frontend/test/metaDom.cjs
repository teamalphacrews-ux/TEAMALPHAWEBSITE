'use strict';

// Deliberately small, process-local DOM double for React's delegated controls.
// It has no navigation, network transport, script execution or persistent storage.
const assert = require('node:assert/strict');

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
  get options() { return this.childNodes.filter(child => child.tagName === 'OPTION'); }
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
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === 'value' && this.tagName === 'OPTION') this.value = String(value);
  }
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
  const doc = Object.assign(new EventTarget(), {
    nodeType: 9, oninput: null, hidden: false,
    createElement: tag => new Element(doc, tag),
    createElementNS: (ns, tag) => new Element(doc, tag, ns),
    createTextNode: nodeValue => ({ nodeType: 3, nodeValue, get textContent() { return this.nodeValue; } }),
  });
  doc.documentElement = doc.createElement('html');
  doc.body = doc.createElement('body');
  doc.documentElement.appendChild(doc.body);
  return doc;
}

function controls(host, act = require('react').act) {
  const all = tag => [...host.elements()].filter(el => el.tagName === tag);
  const button = label => {
    const buttons = all('BUTTON').filter(el => {
      const name = el.getAttribute('aria-label') || el.textContent;
      return typeof label === 'string' ? name === label : label.test(name);
    });
    assert.equal(buttons.length, 1, 'Expected one matching control');
    return buttons[0];
  };
  const fire = (target, type) => {
    assert.equal(target.getAttribute('disabled'), null);
    host.listeners.get(type)({ target, type, bubbles: true, button: 0 });
  };
  const click = async label => act(async () => fire(button(label), 'click'));
  return { all, button, fire, click };
}

module.exports = { documentDouble, controls };
