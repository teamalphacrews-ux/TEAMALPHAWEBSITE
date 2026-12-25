import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import * as muse from '../src/admin/components/integrations/museConnector.js';
import * as context from '../src/native/nativeCapabilities.js';

const specUrl = 'https://api.example.test/api/muse/v1/openapi.json';
const downloadUrl = 'https://api.example.test/api/muse/v1/studio-x-os.json';
const owner = { id: 'user', workspace: { id: 'studio', role: 'owner' }, workspaceRole: 'owner' };
const auth = { token: 'test-session', user: owner };
const now = Date.now(), expiresAt = new Date(now + 900000).toISOString();
const connection = { mode: 'send', last4: 'test', expiresAt, lastUsedAt: null };
const summary = { documentId: 'doc-1', number: 'Q-1', recipient: 'client@example.test', sender: 'studio@example.test',
  amount: 12345.67, currency: 'INR', terms: 'Due in 7 days', subject: 'Your studio quote', message: 'Please review your quote.' };
const request = { id: 'request-1', tool: 'send_quote', status: 'pending', createdAt: new Date(now).toISOString(), expiresAt, summary };
const empty = { specUrl, connection: null, requests: [], emailReady: false };

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('../src/admin/components/integrations/MuseConnection.jsx', import.meta.url), 'utf8');
const { code } = transformSync(source, { loader: 'jsx', jsx: 'automatic', format: 'cjs' });

function find(node, predicate) {
  if (!node?.props) return;
  if (predicate(node.props)) return node.props;
  for (const item of [node.props.children, node.props.footer].flat(Infinity)) {
    const found = find(item, predicate);
    if (found) return found;
  }
}

// Local hook fixtures keep UI actions and API payloads testable without a browser or credentials.
async function mount({ session = auth, commercial = true, replies = [empty] } = {}) {
  const calls = [], copies = [], states = [];
  let index = 0, first = true;
  const deps = {
    react: {
      useState(initial) {
        const key = index++;
        if (!(key in states)) states[key] = typeof initial === 'function' ? initial() : initial;
        return [states[key], value => { states[key] = value; }];
      },
      useRef: current => deps.react.useState({ current })[0],
      useCallback: callback => callback,
      useEffect: fn => { if (first) fn(); },
    },
    'react/jsx-runtime': require('react/jsx-runtime'), 'lucide-react': require('lucide-react'),
    '../../../native/nativeCapabilities': context, '../../../context/AuthContext': { useAuth: () => session },
    '../../../saas/release': { IS_COMMERCIAL_DEPLOYMENT: commercial }, '../../../utils/apiConfig': '',
    './museConnector': muse, '../common/StudioButton': 'button', '../operations/OperationsUI': { OperationsModal: 'dialog' },
    axios: async options => {
      calls.push(options);
      const data = replies.shift();
      if (data instanceof Error) throw data;
      return { data };
    },
  };
  const module = {};
  runInNewContext(code, { module, require: name => deps[name], AbortController, navigator: { clipboard: { writeText: text => copies.push(text) } } });
  const root = module.exports.default();
  if (!root) return null;
  const render = () => {
    index = 0;
    const tree = root.type(root.props);
    first = false;
    return tree;
  };
  function child(predicate) {
    const item = render().props.children.find(item => item && predicate(item.props));
    if (!item) return;
    return item.type(item.props);
  }
  render();
  await new Promise(resolve => setImmediate(resolve));
  return { calls, copies, render, child, dialog: () => child(props => props?.onClose) };
}
const button = (tree, label) => find(tree, props => props.children === label || props.label === label);

test('only verified commercial owners see Muse', async () => {
  assert.equal((await mount()).render().props.id, 'muse');
  assert.equal(await mount({ commercial: false }), null);
  for (const session of [
    { ...auth, loading: true }, { ...auth, sessionError: 'offline' }, { ...auth, token: '' },
    ...[{ isPreview: true }, { workspace: null }, { workspaceRole: 'admin' }, { workspace: { id: 'studio', role: 'staff' } }]
      .map(changes => ({ ...auth, user: { ...owner, ...changes } })),
  ]) assert.equal(await mount({ session }), null);
});

test('only a canonical HTTPS specification can supply the setup prompt and JSON download', async () => {
  assert.equal(muse.connectorDownloadUrl(specUrl), downloadUrl);
  for (const invalid of [null, specUrl + '?key=secret', specUrl + '#secret', specUrl.replace('https:', 'http:'),
    specUrl.replace('api.example', 'user:password@api.example'), specUrl + '/extra', 'javascript:alert(1)',
    specUrl.replace('/api/', '/internal/../api/'), downloadUrl, '/api/muse/v1/openapi.json']) {
    assert.equal(muse.setupPrompt(invalid), '');
    assert.equal(muse.connectorDownloadUrl(invalid), '');
  }
  const ui = await mount({ replies: [{ ...empty, specUrl: specUrl + '?key=secret', downloadUrl }] });
  assert.equal(button(ui.render(), 'Set up Muse'), undefined);
  assert.equal(find(ui.render(), props => props.download), undefined);
  assert.equal(JSON.stringify(ui.render()).includes('key=secret'), false);
});

test('setup offers a private connector and public JSON, defaults to read only and limits email access', async () => {
  const key = 'fake-one-time-key-test';
  const ui = await mount({ replies: [{ ...empty, downloadUrl: 'https://other.example.test/file' },
    { ...empty, connection: { ...connection, mode: 'read' }, key }, empty] });
  assert.equal(button(ui.render(), 'Copy test prompt'), undefined);
  button(ui.render(), 'Set up Muse').onClick();
  const dialog = ui.dialog();
  assert.equal(find(dialog, props => props.value === 'read').checked, true);
  assert.equal(find(dialog, props => props.value === 'send').disabled, true);
  const prompt = find(dialog, props => props.label === 'Copy setup prompt').text;
  assert.equal(prompt, muse.setupPrompt(specUrl));
  assert.match(prompt, /private Custom Connector named Studio X OS/);
  assert.ok(prompt.includes(specUrl) && prompt.includes('bearer authentication') && prompt.includes('Secure Credentials Store'));
  assert.match(prompt, /call only check_connection with \{\}/);
  assert.match(prompt, /Do not access client data/);
  assert.ok(!prompt.includes(auth.token) && !prompt.includes(key));
  assert.equal(find(dialog, props => props.download === 'studio-x-os.json').href, downloadUrl);
  assert.ok(find(dialog, props => props.href === 'https://muse.ai/' && props.rel === 'noopener noreferrer'));
  await button(dialog, 'Create key').onClick();
  assert.equal(ui.calls[1].method, 'post');
  assert.deepEqual({ ...ui.calls[1].data }, { mode: 'read' });
  assert.equal(find(ui.dialog(), props => props.label === 'Copy key').text, key);
  button(ui.dialog(), 'Done').onClick();
  assert.equal(JSON.stringify(ui.render()).includes(key), false);
  assert.ok(find(ui.render(), props => props.children === 'Key created · Not verified'));
  button(ui.render(), 'Revoke').onClick();
  await button(ui.render(), 'Revoke key').onClick();
  assert.equal(ui.calls[2].method, 'delete');
  assert.ok(button(ui.render(), 'Set up Muse'));
  assert.equal(button(ui.render(), 'Copy test prompt'), undefined);
});

test('the check guide uses a data-free prompt and refreshes confirmation from the server', async () => {
  const verifiedAt = new Date(now).toISOString();
  const issued = { ...connection, mode: 'read', lastUsedAt: verifiedAt };
  const verified = { ...issued, verifiedAt };
  const ui = await mount({ replies: [
    { ...empty, connection: issued },
    { ...empty, connection: verified },
    { ...empty, connection: { ...issued, last4: 'new1', lastUsedAt: null }, key: 'new-key-new1' },
  ] });
  const guide = () => find(ui.render(), props => props.className === 'muse-check');
  const badge = () => find(ui.render(), props => props.role === 'status').children;
  assert.equal(badge(), 'Key created · Not verified');
  assert.equal(guide().open, true);
  assert.ok(find(ui.render(), props => props.children === 'Check connection'));
  assert.ok(find(ui.render(), props => props.href === 'https://muse.ai/' && props.rel === 'noopener noreferrer'));
  const prompt = button(ui.render(), 'Copy test prompt').text;
  assert.match(prompt, /Studio X OS connector, call only check_connection with \{\}/);
  assert.match(prompt, /Do not access client data or make changes/);
  assert.ok(!prompt.includes(auth.token) && !prompt.includes(specUrl) && !prompt.includes(connection.last4));
  await button(ui.render(), 'Refresh status').onClick();
  assert.deepEqual(ui.calls.map(({ method, url }) => [method, url]), [
    ['get', '/api/integrations/muse'], ['get', '/api/integrations/muse'],
  ]);
  assert.equal(badge(), 'Connection verified');
  assert.ok(find(ui.render(), props => props.dateTime === verifiedAt));
  assert.equal(guide().open, false);
  button(ui.render(), 'Manage key').onClick();
  assert.equal(find(ui.dialog(), props => props.download === 'studio-x-os.json').href, downloadUrl);
  await button(ui.dialog(), 'Replace key').onClick();
  button(ui.dialog(), 'Done').onClick();
  assert.equal(badge(), 'Key created · Not verified');
  assert.equal(guide().open, true);
  assert.equal(find(ui.render(), props => props.dateTime === verifiedAt), undefined);
});

test('invalid verification and expired keys cannot appear connected', async () => {
  const stamp = new Date(now - 60000).toISOString();
  const ui = await mount({ replies: [
    { ...empty, connection: { ...connection, verifiedAt: 'invalid' } },
    { ...empty, connection: { ...connection, verifiedAt: stamp, expiresAt: stamp } },
  ] });
  assert.ok(find(ui.render(), props => props.children === 'Key created · Not verified'));
  await button(ui.render(), 'Refresh Muse').onClick();
  assert.ok(find(ui.render(), props => props.children === 'Key expired'));
  assert.equal(button(ui.render(), 'Copy test prompt'), undefined);
});

test('review requires confirmation, posts only the decision once and reloads the result', async () => {
  const ready = { specUrl, connection, requests: [request], emailReady: true };
  const ui = await mount({ replies: [ready, {}, { ...ready, requests: [{ ...request, status: 'sent' }] }] });
  const list = ui.child(props => props?.onReview);
  button(list, 'Review email').onClick();
  const dialog = ui.dialog();
  const output = JSON.stringify(dialog);
  for (const detail of [summary.recipient, summary.sender, summary.terms, summary.documentId, summary.number,
    summary.subject, summary.message, 'private document link', '12,345.67', 'INR']) assert.ok(output.includes(detail));
  assert.ok(find(dialog, props => props.href === '/admin/quotations?quote=doc-1' && props.target === '_blank'));
  const before = button(dialog, 'Approve and send');
  assert.equal(before.disabled, true);
  before.onClick();
  assert.equal(ui.calls.length, 1);
  find(dialog, props => props.type === 'checkbox').onChange({ target: { checked: true } });
  const approve = button(ui.dialog(), 'Approve and send');
  assert.equal(approve.disabled, false);
  await Promise.all([approve.onClick(), approve.onClick()]);
  assert.deepEqual(ui.calls.map(({ method, url }) => [method, url]), [
    ['get', '/api/integrations/muse'], ['post', '/api/integrations/muse/requests/request-1/approve'], ['get', '/api/integrations/muse'],
  ]);
  assert.deepEqual({ ...ui.calls[1].data }, {});
  assert.ok(find(ui.render(), props => props.children === 'Email sent.'));
});

test('lost approval response reloads history without resending, unknown delivery warns the owner', async () => {
  const ready = { specUrl, connection, requests: [request], emailReady: true };
  const ui = await mount({ replies: [ready, new Error('Timeout'), { ...ready, requests: [{ ...request, status: 'unknown' }] }] });
  button(ui.child(props => props?.onReview), 'Review email').onClick();
  find(ui.dialog(), props => props.type === 'checkbox').onChange({ target: { checked: true } });
  await button(ui.dialog(), 'Approve and send').onClick();
  assert.deepEqual(ui.calls.map(item => item.method), ['get', 'post', 'get']);
  const list = ui.child(props => props?.onReview);
  assert.ok(find(list, props => props.children === muse.deliveryWarning));
  assert.equal(button(list, 'Review email'), undefined);
});

test('a missing mail configuration allows rejection only, and expired or incomplete requests cannot be sent', async () => {
  const invoice = { ...request, tool: 'send_invoice', summary: { ...summary, message: '', subject: '' } };
  const ui = await mount({ replies: [{ ...empty, connection, requests: [invoice] }, {}, empty] });
  button(ui.child(props => props?.onReview), 'Review email').onClick();
  assert.ok(find(ui.dialog(), props => props.href === '/admin/invoices/doc-1' && props.target === '_blank'));
  assert.equal(button(ui.dialog(), 'Approve and send').disabled, true);
  await button(ui.dialog(), 'Reject').onClick();
  assert.match(ui.calls[1].url, /\/requests\/request-1\/reject$/);
  assert.equal(ui.calls[2].method, 'get');
  assert.ok(muse.canApprove({ ...request, tool: 'send_invoice' }, connection, now));
  assert.equal(muse.requestStatus(request, Date.parse(expiresAt)), 'expired');
  for (const invalid of [{ status: 'unknown' }, { status: 'processing' }, { expiresAt: null }, { summary: { ...summary, amount: null } }])
    assert.equal(muse.canApprove({ ...request, ...invalid }, connection, now), false);
  for (const invalid of [null, { ...connection, mode: 'write' }, { ...connection, expiresAt: null }])
    assert.equal(muse.canApprove(request, invalid, now), false);
});
