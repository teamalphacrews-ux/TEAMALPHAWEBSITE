import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { supportContext } from '../src/admin/components/common/supportContext.js';
import * as tickets from '../src/admin/components/common/supportTicket.js';
import { workspaceId } from '../src/saas/workspaceValues.js';

const require = createRequire(import.meta.url);
const compile = (file, suffix = '') => transformSync(readFileSync(new URL('../src/admin/components/common/' + file, import.meta.url), 'utf8') + suffix,
  { loader: 'jsx', jsx: 'automatic', format: 'cjs', define: { 'import.meta.env.VITE_APP_VERSION': 'undefined' } }).code;
const updates = compile('usePlatformUpdates.js');
const help = compile('PlatformHelp.jsx');
const editor = compile('SupportTickets.jsx', '\nexport default TicketEditor;');
const flush = () => new Promise(resolve => setImmediate(resolve));

function setup(source, { commercial = true, request, exportName = "default", auth } = {}) {
  const slots = [], storage = new Map(), calls = [], cleanup = [];
  let index = 0, serial = 0;
  const mocks = {
    react: {
      useState(initial) {
        const key = index++;
        if (!(key in slots)) slots[key] = typeof initial === 'function' ? initial() : initial;
        return [slots[key], next => { slots[key] = typeof next === 'function' ? next(slots[key]) : next; }];
      },
      useRef: initial => slots[index++] ??= { current: initial },
      useCallback: fn => fn,
      useEffect(fn) { if (!slots[index++]) { slots[index - 1] = true; cleanup.push(fn()); } },
    },
    'react/jsx-runtime': require('react/jsx-runtime'),
    'react-router-dom': { useLocation: () => ({ pathname: '/admin/setup' }) },
    '../../../context/AuthContext': { useAuth: () => auth },
    './supportContext': { supportContext },
    './useSupport': { SupportContext: { Provider() {} } },
    './usePlatformUpdates': user => ({ user }),
    './supportTicket': tickets,
    'lucide-react': {}, './StudioButton': { default() {} }, './platformHelp.css': {},
    '../operations/OperationsUI': { OperationsModal() {}, OperationsError() {} },
    '../../../saas/api': { workspaceId, saasRequest: async (path, options) => { calls.push({ path, ...options }); return request?.(path, options); } },
    '../../../saas/workspaceValues': { workspaceId },
    '../../../saas/release': { IS_COMMERCIAL_DEPLOYMENT: commercial },
  };
  const module = { exports: {} };
  runInNewContext(source, {
    require: key => mocks[key], module, AbortController, crypto: { randomUUID: () => 'request-' + ++serial },
    setInterval: () => 1, clearInterval() {}, setTimeout: () => 2, clearTimeout() {},
    document: { hidden: false, documentElement: { lang: 'en-IN' }, addEventListener() {}, removeEventListener() {} },
    sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
  });
  return {
    calls, storage,
    render(...args) { index = 0; return module.exports[exportName](...args); },
    close() { cleanup.forEach(fn => fn?.()); },
  };
}

test('updates run only for signed-in commercial members and never store bulletin text', async () => {
  const member = { accountId: 'member', workspace: { id: 'studio' }, workspaceRole: 'staff' };
  const personal = setup(updates, { commercial: false });
  personal.render(member, 'token');
  assert.deepEqual(personal.calls, []);
  for (const [user, token] of [[{ ...member, isPreview: true }, 'token'], [member, null], [{}, 'token']]) {
    const unscoped = setup(updates);
    assert.equal(unscoped.render(user, token).scope, '');
    assert.deepEqual(unscoped.calls, []);
  }
  const time = '2026-12-16T10:55:00Z';
  const session = setup(updates, { request: () => ({ bulletins: [{ createdAt: time, message: 'Private offer' }] }) });
  session.render(member, 'token');
  await flush();
  assert.equal(session.calls[0].path, '/help/bulletins?page=1');
  assert.equal(session.calls[0].expectedToken, 'token');
  const { hasUpdates, markRead } = session.render(member, 'token');
  assert.equal(hasUpdates, true);
  markRead(time);
  assert.equal(session.render(member, 'token').hasUpdates, false);
  assert.deepEqual([...session.storage.values()], [String(Date.parse(time))]);
  session.close();
  assert.equal(session.calls[0].signal.aborted, true);
});

test('issue reports require input, reject double clicks and reuse the request ID after a lost response', async () => {
  const session = setup(help, { request: async () => {
    if (session.calls.length === 1) throw new Error('Connection interrupted');
    return { ticket: { id: 'ticket' } };
  } });
  const dialog = () => session.render({ initialSection: 'report', token: 'studio token' });
  const form = () => dialog().props.children.at(-1);
  const submit = () => form().props.onSubmit({ preventDefault() {} });
  const edit = (name, value) => form().props.children[0].props.children[1].props.onChange({ target: { name, value } });
  edit('subject', '    ');
  edit('description', '  Repro steps  ');
  await submit();
  assert.equal(session.calls.length, 0);
  edit('subject', '  Incorrect date  ');
  await Promise.all([submit(), submit()]);
  assert.equal(session.calls.length, 1);
  assert.equal(form().props.children[0].props.children[1].props.value, '  Incorrect date  ');
  await submit();
  assert.equal(session.calls.length, 2);
  for (const call of session.calls) {
    assert.equal(call.method, 'POST');
    assert.equal(call.path, '/help/tickets');
    assert.equal(call.expectedToken, 'studio token');
    assert.deepEqual({ ...call.body }, { subject: 'Incorrect date', description: 'Repro steps', requestId: 'request-1' });
  }
  assert.equal(dialog().props.children.at(-1).props.section, 'tickets');
  session.close();
});

test('support context only includes approved record references and machine codes', () => {
  const id = 'abc012345678901234567890';
  assert.deepEqual(supportContext('/admin/invoices/' + id, {
    code: 'invoice_edit_conflict', requestId: 'trace_38', fromError: true, details: 'raw invoice data',
  }, '1.2.3'), { module: 'invoices', code: 'invoice_edit_conflict', requestId: 'trace_38', recordId: id, fromError: true, version: '1.2.3' });
  assert.deepEqual(supportContext('/admin/quotations', { recordId: id }), { module: 'quotes', recordId: id });
  assert.deepEqual(supportContext('/admin/invoices/new', { code: 'pay_private', requestId: 'bad value' }), { module: 'invoices' });
  assert.deepEqual(supportContext('/admin/unknown/' + id, { code: 'x'.repeat(65), requestId: 'eyJsecret' }), { module: 'overview' });
  assert.deepEqual(supportContext('/admin/team-chat', { recordId: id, message: 'private' }), { module: 'team-chat' });
  assert.deepEqual(supportContext('/admin/chats/customer-link', { recordId: 'https://host.test/token' }), { module: 'support' });
});

test('signed-in setup opens contextual support only when enabled and skips workspace update polling', async () => {
  const provider = compile('SupportProvider.jsx');
  const auth = { token: 'member token', user: { accountId: 'staff', workspaceRole: 'staff', workspace: { id: 'studio' } } };
  for (const enabled of [false, true]) {
    const session = setup(provider, { auth, request: () => ({ enabled }) });
    const render = () => session.render({ setupTheme: 'dark' }).props.children;
    render();
    await flush();
    assert.equal(session.calls[0].path, '/help/config');
    assert.equal(session.calls[0].expectedToken, auth.token);
    const help = render()[0].props.value;
    assert.equal(help.enabled, enabled);
    assert.equal(help.updates.user, null);
    help.open();
    const panel = render()[1];
    assert.equal(Boolean(panel), enabled);
    if (enabled) {
      assert.equal(panel.props.setupTheme, 'dark');
      assert.deepEqual({ ...panel.props.context }, { module: 'setup', language: 'en' });
    }
    session.close();
  }
});

test('member ticket previews omit chat history and private attachment names, reject unsafe files', async () => {
  const fields = tickets.previewFields({ subject: 'Topic', description: 'Issue', history: ['private'], priority: 'urgent', steps: 'A'.repeat(1001) });
  assert.equal(fields.subject, 'Topic');
  assert.equal(fields.steps.length, 1000);
  assert.equal('history' in fields, false);
  assert.equal('priority' in fields, false);
  const file = (data, type = 'text/plain') => new File([data], 'client-name.txt', { type });
  assert.deepEqual(await tickets.readEvidence(file('Details')), { name: 'details.txt', type: 'text/plain', text: 'Details' });
  for (const unsafe of [file('x'.repeat(8193)), file('  '), file('<script>'), file('x', 'image/png'), file(Uint8Array.of(0xff, 0xff)), file('x\0y')]) {
    await assert.rejects(tickets.readEvidence(unsafe));
  }
});

test('creating a ticket requires explicit trusted activation, keeps edits on failure and deduplicates retries', async () => {
  const session = setup(editor, { request: () => {
    if (session.calls.length === 1) throw new Error('Connection dropped after storage');
    return { ticket: { id: 'existing', number: 'SX-1' }, existing: true };
  } });
  const saved = [];
  const draft = { issueId: 'issue', previewToken: 'proof', subject: 'Original', description: '  Description  ', history: ['private'] };
  const form = () => session.render({ token: 'studio token', draft, action: 'submit', setBusy() {}, onSaved: (...args) => saved.push(args) });
  const submit = isTrusted => form().props.children.at(-1).props.children.at(-1).props.onClick({ isTrusted });
  form().props.children[0][0].props.children[1].props.onChange({ target: { value: 'Reviewed' } });
  await submit(false);
  assert.equal(session.calls.length, 0);
  await Promise.all([submit(true), submit(true)]);
  assert.equal(session.calls.length, 1);
  assert.equal(saved.length, 0);
  assert.equal(form().props.children[0][0].props.children[1].props.value, 'Reviewed');
  await submit(true);
  assert.deepEqual(session.calls[0].body, session.calls[1].body);
  const call = session.calls[0];
  assert.equal(call.path, '/help/tickets');
  assert.equal(call.method, 'POST');
  assert.equal(call.submitTicket, true);
  assert.equal(call.expectedToken, 'studio token');
  assert.equal(call.body.requestId, 'request-1');
  assert.equal(call.body.issueId, 'issue');
  assert.equal(call.body.previewToken, 'proof');
  assert.equal(call.body.subject, 'Reviewed');
  assert.equal(call.body.description, 'Description');
  assert.equal('history' in call.body, false);
  assert.deepEqual(saved, [[{ id: 'existing', number: 'SX-1' }, true]]);
});

test('expired ticket previews retain edits and evidence, require a new submit or open an existing ticket', async () => {
  for (const existing of [false, true]) {
    let draft = { issueId: 'issue', previewToken: 'old', subject: 'Original', description: 'Body' };
    const opened = [], saved = [];
    const session = setup(editor, { request: (path, { body }) => {
      if (path.endsWith('/preview')) return existing ? { ticketId: 'known' } : { ...draft, subject: 'Server title', previewToken: 'new' };
      if (body.previewToken === 'old') throw Object.assign(new Error('Expired'), { status: 409 });
      return { ticket: { id: 'new ticket' } };
    } });
    const form = () => session.render({ token: 'member token', draft, action: 'submit', setBusy() {},
      onSaved: ticket => saved.push(ticket.id), onExisting: id => opened.push(id), onRefresh: data => { draft = data; } }).props.children;
    const submit = () => form().at(-1).props.children.at(-1).props.onClick({ isTrusted: true });
    form()[0][0].props.children[1].props.onChange({ target: { value: 'Reviewed title' } });
    await form()[2].props.children[0].props.onChange({ target: { files: [new File(['Notes'], 'notes.txt', { type: 'text/plain' })] } });
    await submit();
    await submit();
    assert.equal(session.calls.length, 1);
    const refresh = form()[4].props.children[1].props.onClick;
    await refresh({ isTrusted: true });
    assert.equal(session.calls.length, 2);
    assert.equal(session.calls[1].path, '/help/issues/issue/preview');
    assert.equal(session.calls[1].method, 'POST');
    assert.equal(session.calls[1].submitTicket, undefined);
    assert.deepEqual(Object.keys(session.calls[1].body), []);
    assert.deepEqual(saved, []);
    assert.deepEqual(opened, existing ? ['known'] : []);
    if (!existing) {
      await submit();
      assert.equal(session.calls[2].body.subject, 'Reviewed title');
      assert.equal(session.calls[2].body.previewToken, 'new');
      assert.equal(session.calls[2].body.attachments[0].text, 'Notes');
      assert.deepEqual(saved, ['new ticket']);
    }
    session.close();
  }
});

test('support updates have an independent read marker scoped to account and studio', async () => {
  const member = { accountId: 'member', workspace: { id: 'studio' } };
  const time = '2026-12-17T10:55:00Z';
  const session = setup(updates, { request: () => ({ bulletins: [], ticketUpdateAt: time }) });
  session.render(member, 'token');
  await flush();
  const state = session.render(member, 'token');
  assert.equal(state.hasTicketUpdates, true);
  assert.equal(state.hasUpdates, false);
  assert.equal(session.render({ ...member, workspace: { id: 'other' } }, 'other').hasTicketUpdates, false);
  state.markTicketsRead(time);
  assert.equal(session.render(member, 'token').hasTicketUpdates, false);
  assert.deepEqual([...session.storage.entries()], [['studio-updates/member/studio/tickets', String(Date.parse(time))]]);
  session.close();
});

test('loading or resuming a conversation never sends a request body with GET', async () => {
  const session = setup(compile('SupportChat.jsx', '\nexport { send };'), { exportName: 'send' });
  await session.render('member token', 'issues?module=calendar', null);
  await session.render('member token', 'issues/one', null);
  assert.equal(session.calls.length, 2);
  for (const call of session.calls) {
    assert.equal(call.method, 'GET');
    assert.equal(call.body, undefined);
    assert.equal(call.expectedToken, 'member token');
  }
});
