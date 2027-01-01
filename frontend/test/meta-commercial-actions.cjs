'use strict';

// Run in a separate connect-offline process after connect-check bundles MetaCommercial.
// ReactDOM mounts the shipped component. This small DOM double only supports the
// operations and delegated events used here. It cannot check browser layout or focus.
const assert = require('node:assert/strict');
const test = require('node:test');
const { act, createElement } = require('react');
const { a, assets, fixture, finish, finishPath, message, payload } = require('../../backend/tests/metaWorkflowHarness');
const { subscriberEnv } = require('../../backend/tests/metaSubscriberFixture');
const { documentDouble, controls } = require('./metaDom.cjs');

function studioSession(t, h, actor, role) {
  const base = 'https://studio.invalid', token = 'synthetic-session';
  const user = { id: h.actorId(actor), workspace: { id: a._id, role } };
  const writes = [], reads = [];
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
      else reads.push({ path: url.slice(prefix.length), signal: init.signal });
      const reply = await h.call(url.slice(prefix.length), init.body && JSON.parse(init.body), actor);
      return Response.json(reply.body, { status: reply.status });
    },
  };
  doc.defaultView = browser;
  Object.assign(globalThis, { window: browser, document: doc, IS_REACT_ACT_ENVIRONMENT: true });
  if (h.env.STUDIO_META_ROLLOUT === 'subscribers') globalThis.location = browser.location;
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    delete globalThis.location;
  });
  const { createRoot } = require('react-dom/client');
  const MetaCommercial = require('../.vite/connect/MetaCommercial.cjs').default;
  const root = createRoot(host);
  return { host, root, reads, writes, view: createElement(MetaCommercial, { user, base, token, role }) };
}

async function subscriberSession(t) {
  assert.ok(globalThis[Symbol.for('sx.connect.fixture')], 'Use ./connect-offline');
  const h = fixture(subscriberEnv({ STUDIO_META_SEND_ENABLED: 'true' }));
  const lease = await h.begin();
  const result = await h.call(finishPath, finish(lease.state, {
    phoneNumberId: assets.phoneNumberId, portfolioId: assets.portfolioId,
  }));
  assert.equal(result.body.state, 'active');
  t.mock.timers.enable({ apis: ['setInterval'] });
  const tick = () => act(async () => t.mock.timers.tick(15000));
  const visible = show => act(async () => {
    document.hidden = !show;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  return { h, tick, visible, ...studioSession(t, h, 2, 'admin') };
}

test('subscriber inbox refreshes incoming chats and status receipts without replacing an edited draft or sending twice', async t => {
  const { h, tick, visible, host, root, view, reads, writes } = await subscriberSession(t);
  const { all, button, fire, click } = controls(host);
  const inbound = async (body, id) => assert.equal((await h.post(payload([message(body, id)]))).status, 200);
  try {
    await act(async () => root.render(view));
    assert.match(host.textContent, /No conversations yet/);
    await visible(false);
    await inbound('Wedding dates', 'wamid.first');
    await tick();
    assert.deepEqual(reads.map(r => r.path), ['/connection', '/inbox']);
    await visible(true);
    await click(/Wedding dates/);
    const [editor] = all('TEXTAREA');
    const edit = value => act(async () => { editor.value = value; fire(editor, 'input'); });
    await edit('Checking availability');
    await inbound('Our venue changed', 'wamid.next');
    window.navigator = { onLine: false };
    await tick();
    assert.equal(reads.length, 3);
    window.navigator.onLine = true;
    await tick();
    assert.equal(all('TEXTAREA')[0], editor);
    assert.equal(editor.value, 'Checking availability');
    assert.match(host.textContent, /Review and edit your reply/);
    assert.notEqual(button('Send reply').getAttribute('disabled'), null);
    assert.deepEqual(writes, []);
    await edit('Checking the new venue');
    h.changes.now += 1000;
    const sending = Promise.withResolvers();
    h.changes.onCall = path => path === 'messages' && sending.promise;
    const beforeSend = reads.length;
    await click('Send reply');
    await tick();
    assert.equal(reads.length, beforeSend);
    assert.equal(writes.length, 1);
    await act(async () => sending.resolve());
    assert.match(all('ARTICLE').at(-1).textContent, /Accepted by WhatsApp/);
    await edit('A second draft');
    const delivered = payload([{ field: 'messages', value: {
      messaging_product: 'whatsapp', metadata: { phone_number_id: assets.phoneNumberId },
      statuses: [{ id: 'wamid.sent', status: 'delivered', recipient_id: '12025550100',
        timestamp: String(h.changes.now / 1000) }],
    } }]);
    assert.equal((await h.post(delivered)).status, 200);
    await tick();
    assert.match(all('ARTICLE').at(-1).textContent, /Delivered/);
    assert.equal(all('TEXTAREA')[0].value, 'A second draft');
    assert.equal(writes.length, 1);
    h.workspaces[0].subscriptionStatus = 'expired';
    await tick();
    assert.doesNotMatch(host.textContent, /Wedding dates|Checking the new venue|Send reply/);
    const count = reads.length;
    await tick();
    assert.equal(reads.length, count);
    await click('Refresh status');
    assert.match(host.textContent, /Renew your studio subscription/);
    await tick();
    assert.equal(reads.length, count + 1);
    assert.equal(writes.length, 1);
  } finally {
    await act(async () => root.unmount());
  }
});

test('subscriber background reads never overlap or overwrite a newer snapshot, and a replaced sender pauses the inbox', async t => {
  const { h, tick, visible, host, root, view, reads, writes } = await subscriberSession(t);
  const { click } = controls(host);
  const request = h.call;
  let pending, changed = false;
  h.call = async (...args) => {
    const result = await request(...args);
    if (args[0] === '/inbox') {
      if (pending) await pending.promise;
      if (changed) result.body.connectionRevision = 'e'.repeat(64);
    }
    return result;
  };
  try {
    await act(async () => root.render(view));
    pending = Promise.withResolvers();
    await tick();
    await tick();
    assert.equal(reads.length, 3);
    const delayed = reads.at(-1);
    await visible(false);
    assert.equal(delayed.signal.aborted, true);
    await visible(true);
    const resumed = reads.at(-1);
    assert.equal(reads.length, 4);
    assert.equal((await h.post(payload([message('Latest enquiry')]))).status, 200);
    const release = pending.resolve;
    pending = null;
    await click('Refresh');
    assert.equal(resumed.signal.aborted, true);
    await act(async () => release());
    assert.match(host.textContent, /Latest enquiry/);
    changed = true;
    await tick();
    assert.match(host.textContent, /connection changed/);
    assert.doesNotMatch(host.textContent, /Latest enquiry/);
    await tick();
    assert.equal(reads.length, 6);
    assert.deepEqual(writes, []);
  } finally {
    pending?.resolve();
    await act(async () => root.unmount());
  }
  await visible(true);
  await tick();
  assert.equal(reads.length, 6);
});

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

test('ReactDOM and Express link the selected WhatsApp record without forwarding its content', async t => {
  assert.ok(globalThis[Symbol.for('sx.connect.fixture')], 'Use ./connect-offline');
  const h = fixture();
  const f = require('../../backend/tests/metaAssetFixture').assetFixture(h);
  await h.connect();
  const statement = 'Yes, please contact me here on WhatsApp when our wedding gallery is ready for viewing.';
  assert.equal((await h.post(payload([message(statement)]))).status, 200);
  const inbound = (await h.call('/inbox')).body.threads[0].messages[0];
  const { host, root, view, writes } = studioSession(t, h, 2, 'admin');
  try {
    const { all, fire, click } = controls(host);
    const select = (label, value) => act(async () => {
      const target = all('SELECT').find(el => el.getAttribute('aria-label') === label);
      target.value = value;
      fire(target, 'change');
    });
    await act(async () => root.render(view));
    await click(/Yes, please contact me/);
    await click('Template');
    await select('Approved template', '0');
    await act(async () => {
      const parameter = all('INPUT').find(el => el.type === 'text' || el.getAttribute('type') === 'text');
      parameter.value = 'Summer';
      fire(parameter, 'input');
    });
    await select('Opt-in source', 'whatsapp');
    await select('Update type', 'gallery');
    await select('Opt-in message', inbound.id);
    assert.equal(all('P').find(p => p.getAttribute('aria-label') === 'Selected opt-in message').textContent, statement);
    await act(async () => {
      const confirm = all('INPUT').find(el => el.type === 'checkbox' || el.getAttribute('type') === 'checkbox');
      confirm.checked = true;
      fire(confirm, 'click');
    });
    h.changes.now += 1000;
    await click('Send template');
    assert.equal(writes.length, 1);
    assert.equal(f.sent.length, 1);
    assert.equal(f.sent[0].template.name, 'gallery_ready');
    assert.doesNotMatch(JSON.stringify(f.sent[0]), /opt-in|consent|evidence|wedding gallery/);
    const stored = h.stores[a._id].Message.find(m => m.direction === 'out');
    assert.equal(stored.actorId, h.actorId(2));
    assert.equal(stored.consentMessageId, inbound.id);
    assert.equal(stored.consentObtainedAt, inbound.at);
    assert.equal(stored.consentPurpose, 'gallery');
    assert.equal(stored.status, 'accepted');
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
    messages: [{ id: 'b'.repeat(64), direction: 'in', attachment: true, kind: 'document', at: Date.now() },
      { id: 'c'.repeat(64), direction: 'in', origin: 'live', kind: 'text', status: 'received',
        text: 'Please send appointment reminders here.', at: Date.now() - 60000 }],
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
    const select = (name, value) => change(all('SELECT').find(el => el.getAttribute('aria-label') === name),
      { value }, 'change');
    assert.notEqual(field('checkbox').getAttribute('disabled'), null);
    await select('Opt-in source', 'booking_form');
    await select('Update type', 'booking');
    await change(field('datetime-local'), { value: '2199-01-01T10:00' });
    assert.notEqual(field('checkbox').getAttribute('disabled'), null);
    assert.match(host.textContent, /Use a past time/);
    const localTime = '2025-01-01T10:00';
    await change(field('datetime-local'), { value: localTime });
    await change(field('checkbox'), { checked: true }, 'click');
    assert.equal(button('Send template').getAttribute('disabled'), null);
    await select('Update type', 'appointment');
    assert.notEqual(button('Send template').getAttribute('disabled'), null);
    await change(field('checkbox'), { checked: true }, 'click');
    assert.equal(button('Send template').getAttribute('disabled'), null);
    await change(field('text'), { value: 'Tuesday' });
    assert.notEqual(button('Send template').getAttribute('disabled'), null);
    await change(field('checkbox'), { checked: true }, 'click');
    await click('Send template');
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[1].template, { ...entry, parameters: ['Tuesday'], consent: true,
      evidence: { source: 'booking_form', purpose: 'appointment', obtainedAt: new Date(localTime).getTime() } });
    assert.ok(sent[1].requestId);
    assert.notEqual(sent[1].requestId, sent[0].requestId);

    await click('Template');
    await change(all('SELECT')[0], { value: '0' }, 'change');
    await change(field('text'), { value: 'Wednesday' });
    assert.notEqual(field('checkbox').getAttribute('disabled'), null);
    await select('Opt-in source', 'whatsapp');
    await select('Update type', 'appointment');
    assert.equal(field('datetime-local'), undefined);
    assert.notEqual(field('checkbox').getAttribute('disabled'), null);
    await select('Opt-in message', row.messages[1].id);
    await change(field('checkbox'), { checked: true }, 'click');
    assert.equal(button('Send template').getAttribute('disabled'), null);
    await select('Opt-in source', 'client_portal');
    assert.notEqual(field('checkbox').getAttribute('disabled'), null);
    await select('Opt-in source', 'whatsapp');
    assert.notEqual(field('checkbox').getAttribute('disabled'), null);
    await select('Opt-in message', row.messages[1].id);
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
