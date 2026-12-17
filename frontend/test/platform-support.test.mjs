import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import { webcrypto } from 'node:crypto';

const require = createRequire(import.meta.url);
const code = transformSync(readFileSync(new URL('../src/platform/PlatformSupport.jsx', import.meta.url), 'utf8'),
  { loader: 'jsx', jsx: 'automatic', format: 'cjs' }).code;
const tick = () => new Promise(resolve => setImmediate(resolve));
const event = value => ({ target: { value }, preventDefault() {} });

function find(tree, match) {
  if (!tree?.props) return;
  if (match(tree)) return tree;
  for (const child of [tree.props.children].flat(Infinity)) {
    const found = find(child, match);
    if (found) return found;
  }
}
const button = (tree, label) => find(tree, node => node.type === 'button'
  && (node.props['aria-label'] === label || [node.props.children].flat().includes(label)));
const field = (tree, type) => find(tree, node => node.type === type).props;

// Exercise the actual list and modal handlers with an isolated request function.
function mount(section, respond) {
  const requests = [], changes = [], hooks = {};
  const mocks = {
    react: hooks, 'react/jsx-runtime': require('react/jsx-runtime'),
    'lucide-react': require('lucide-react'), './platformSupport.css': {},
  };
  const module = { exports: {} };
  runInNewContext(code, { module, require: id => mocks[id], AbortController, crypto: webcrypto });
  const component = module.exports.default({
    section, request: async (path, options) => {
      requests.push({ path, ...options });
      return respond(path, options);
    },
    onChanged: () => changes.push(true),
  });
  function render(element) {
    const slots = [];
    return () => {
      let i = 0;
      hooks.useState = initial => {
        const k = i++;
        if (!(k in slots)) slots[k] = initial;
        return [slots[k], value => { slots[k] = value; }];
      };
      hooks.useRef = value => slots[i++] ??= { current: value };
      hooks.useEffect = (effect, deps) => {
        const k = i++;
        if (slots[k] && deps.every((dep, index) => slots[k].deps[index] === dep)) return;
        slots[k]?.cleanup?.();
        slots[k] = { deps, cleanup: effect() };
      };
      return element.type(element.props);
    };
  }
  const list = render(component);
  list();
  const detail = () => render(find(list(), node => node.props.item && node.props.onSuccess));
  return { list, detail, requests, changes };
}

test('operators can reply to open tickets once and filter resolved tickets', async () => {
  const ticket = { id: 't1', subject: 'Upload', description: 'Need help', status: 'open', prioritySupport: true, createdAt: new Date() };
  const app = mount('tickets', path => path.startsWith('/help/tickets?')
    ? { tickets: [ticket], total: 1, pageSize: 10 } : { ticket });
  await tick();
  assert.equal(app.requests[0].path, '/help/tickets?status=open&page=1');
  const badge = tree => find(tree, node => node.type.name === 'PriorityBadge')?.type();
  assert.equal(badge(app.list()).props.children, 'Pro priority support');
  find(app.list(), node => node.props.className === 'psRecord').props.onClick();
  const detail = app.detail();
  assert.equal(badge(detail()).props.children, 'Pro priority support');
  assert.equal(button(detail(), 'Reply and resolve').props.disabled, true);
  field(detail(), 'textarea').onChange(event(' Done '));
  const resolve = button(detail(), 'Reply and resolve').props.onClick;
  resolve(); resolve();
  await tick();
  assert.equal(app.requests.length, 2);
  assert.equal(app.requests[1].path, '/help/tickets/t1/resolve');
  assert.equal(app.requests[1].body.reply, 'Done');
  assert.equal(app.changes.length, 1);
  button(app.list(), 'Resolved').props.onClick();
  app.list();
  assert.equal(app.requests.at(-1).path, '/help/tickets?status=resolved&page=1');
});

test('offer review is separate from publication and a retry reuses the original request ID', async () => {
  let retry = false;
  const app = mount('updates', (path, options) => {
    if (!options.method) return { bulletins: [], total: 0, pageSize: 10 };
    if (!retry) { retry = true; throw Error('Check your connection.'); }
    return { bulletin: { id: 'u1' } };
  });
  await tick();
  button(app.list(), 'New update').props.onClick();
  const detail = app.detail();
  field(detail(), 'select').onChange(event('offer'));
  field(detail(), 'input').onChange(event(' Winter offer '));
  field(detail(), 'textarea').onChange(event(' Book now '));
  const changeExpiry = value => find(detail(), node => node.props.type === 'datetime-local').props.onChange(event(value));
  changeExpiry('2000-01-01T00:00');
  field(detail(), 'form').onSubmit(event());
  assert.match(find(detail(), node => node.props.role === 'alert').props.children, /future/);
  changeExpiry('');
  field(detail(), 'form').onSubmit(event());
  assert.equal(app.requests.length, 1);
  assert.equal(detail().props.title, 'Publish to all users?');
  button(detail(), 'Publish to all users').props.onClick();
  await tick();
  assert.equal(app.changes.length, 0);
  assert.equal(find(detail(), node => node.props.role === 'alert').props.children, 'Check your connection.');
  button(detail(), 'Edit').props.onClick();
  field(detail(), 'form').onSubmit(event());
  button(detail(), 'Publish to all users').props.onClick();
  await tick();
  assert.equal(app.changes.length, 1);
  const [first, second] = app.requests.slice(1);
  assert.equal(first.path, '/help/bulletins');
  assert.equal(first.method, 'POST');
  assert.match(first.body.requestId, /^[a-f0-9-]{36}$/);
  assert.deepEqual({ ...first.body }, { requestId: first.body.requestId, kind: 'offer', title: 'Winter offer', message: 'Book now' });
  assert.deepEqual(second.body, first.body);
});

test('only published updates can be withdrawn', async () => {
  for (const attrs of [{ withdrawnAt: new Date() }, { expiresAt: '2000-01-01T00:00:00Z' }, {}]) {
    const app = mount('updates', () => ({
      bulletins: [{ id: 'b1', kind: 'announcement', title: 'Maintenance', message: 'Tonight', createdAt: new Date(), ...attrs }],
      total: 1, pageSize: 10,
    }));
    await tick();
    find(app.list(), node => node.props.className === 'psRecord').props.onClick();
    const action = button(app.detail()(), 'Withdraw update');
    if (attrs.expiresAt || attrs.withdrawnAt) assert.equal(action, undefined);
    else {
      action.props.onClick();
      await tick();
      assert.equal(app.requests[1].path, '/help/bulletins/b1/withdraw');
      assert.equal(app.requests[1].method, 'POST');
    }
  }
});

test('failed ticket loads can be retried and stale replies never replace a newer filter', async () => {
  let late;
  let count = 0;
  const app = mount('tickets', () => {
    count++;
    if (count === 1) throw Error('Offline');
    if (count > 2) return { tickets: [], pageSize: 10, total: 0 };
    return new Promise(resolve => { late = resolve; });
  });
  await tick();
  assert.ok(find(app.list(), node => node.props.role === 'alert'));
  button(app.list(), 'Try again').props.onClick();
  app.list();
  button(app.list(), 'Resolved').props.onClick();
  app.list();
  await tick();
  assert.equal(app.requests[1].signal.aborted, true);
  late({ tickets: [{ id: 'late', status: 'open', subject: 'Late response' }], pageSize: 10, total: 1 });
  await tick();
  assert.equal(find(app.list(), node => node.props.className === 'psRecord'), undefined);
  assert.equal(find(app.list(), node => node.type === 'h2').props.children, 'No resolved tickets');
});
