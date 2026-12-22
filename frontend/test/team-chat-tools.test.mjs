import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import { transformSync } from 'esbuild';

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('../src/admin/components/teamChat/MessageTools.jsx', import.meta.url), 'utf8');
const { code } = transformSync(source, { loader: 'jsx', jsx: 'automatic', format: 'cjs' });

// Exercise the same handlers across renders without a browser, workspace or network.
function tools() {
  const state = [];
  let index;
  const imports = {
    'react/jsx-runtime': jsx,
    react: {
      useId: () => 'test-id',
      useState: initial => {
        const i = index++;
        state[i] ??= initial;
        return [state[i], next => { state[i] = next; }];
      },
      useRef: current => state[index++] ??= { current },
      lazy: () => 'lazy-picker', Suspense: 'suspense',
    },
    'lucide-react': require('lucide-react'),
    '../common/StudioPreferences': { useStudioPreferences: () => ({ resolvedTheme: 'dark' }) },
    '../common/StudioButton': 'studio-button',
    '../operations/OperationsUI': { OperationsModal: 'studio-dialog' },
    './chatData': { failureText: () => 'Please try again.' },
    './messageTools.css': {},
  };
  const module = { exports: {} };
  runInNewContext(code, {
    module, URL, require: key => imports[key], requestAnimationFrame: () => {},
    FormData: class { constructor(data) { return data; } },
  });
  return (name, props) => {
    index = 0;
    return module.exports[name](props);
  };
}

const children = node => [node?.props?.children].flat(Infinity).filter(it => it?.props);
const all = node => [node, ...children(node).flatMap(all)];
const byType = (node, type) => all(node).filter(it => it.type === type);
const label = (node, value) => all(node).find(it => it.props?.children === value);
const draw = text => renderToStaticMarkup(tools()('MessageText', { text }));

test('message formatting preserves line breaks, literal code, unmatched punctuation and filenames', () => {
  const html = draw('*Review* _now_ ~old~\n`*not bold* https://example.test` raw_file_name *unfinished');
  assert.match(html, /<strong>Review<\/strong> <em>now<\/em> <s>old<\/s>\n/);
  assert.match(html, /<code>\*not bold\* https:\/\/example.test<\/code> raw_file_name \*unfinished/);
  assert.match(draw('*Review _before_ Friday*'), /<strong>Review <em>before<\/em> Friday<\/strong>/);
});

test('only safe HTTPS URLs are clickable and user HTML stays literal', () => {
  const html = draw('<img src=x onerror=alert(1)> https://example.test/a_b_c?x=1&y=2 ' +
    'http://example.test javascript:alert(1) https://you:password@example.test https://bad\\@other.test https://:');
  assert.equal((html.match(/<a /g) || []).length, 1);
  assert.match(html, /href="https:\/\/example.test\/a_b_c\?x=1&amp;y=2" target="_blank" rel="noopener noreferrer"/);
  assert.match(html, /&lt;img/);
  assert.doesNotMatch(html, /<img/);
});

test('short emoji-only messages support flags, keycaps, skin tones and joined emoji', () => {
  for (const text of ['❤️', '👋🏽', '👩🏽‍💻 🇮🇳 1️⃣', '👨‍👩‍👧‍👦']) assert.match(draw(text), /tc-emoji-text/);
  for (const text of ['12', 'OK 👍', '🎉'.repeat(7), ' ']) assert.doesNotMatch(draw(text), /tc-emoji-text/);
});

test('the picker uses native glyphs, leaves the dialog open and inserts each selection', () => {
  const picked = [];
  const dialog = tools()('EmojiDialog', { onPick: value => picked.push(value), onClose: () => picked.push('done') });
  const [picker] = byType(dialog, 'lazy-picker');
  assert.equal(picker.props.theme, 'dark');
  assert.equal(picker.props.emojiStyle, 'native');
  assert.equal(picker.props.getEmojiUrl('1f44d'), '');
  assert.equal(picker.props.skinTonesDisabled, false);
  assert.equal(picker.props.autoFocusSearch, false);
  picker.props.onEmojiClick({ emoji: '👍🏿' });
  picker.props.onEmojiClick({ emoji: '🌈' });
  assert.deepEqual(picked, ['👍🏿', '🌈']);
  dialog.props.footer.props.onClick();
  assert.equal(picked.at(-1), 'done');
});

function submit(dialog, question, options, multiple = false) {
  const currentTarget = { get: () => question, getAll: () => options, has: () => multiple };
  return byType(dialog, 'form')[0].props.onSubmit({ currentTarget, preventDefault() {} });
}

test('poll creation validates limits and duplicate choices, prevents repeated sends and closes on success', async () => {
  const render = tools(), sent = [];
  let closed = false;
  const dialog = () => render('PollDialog', { onSend: data => sent.push(data), onClose: () => { closed = true; } });
  const ten = Array.from({ length: 10 }, (_, i) => String(i));
  for (const [q, options] of [[' ', ten], ['q'.repeat(201), ten], ['Q', ['A']], ['Q', [...ten, '10']],
    ['Q', ['A', ' ']], ['Q', ['A', 'x'.repeat(101)]], ['Q', ['A', ' ａ ']]]) {
    await submit(dialog(), q, options);
    assert.equal(sent.length, 0);
    assert.equal(closed, false);
    assert.ok(all(dialog()).some(node => node.props.role === 'alert'));
  }
  const first = submit(dialog(), '  Meet? ', [' AM', 'PM  '], true);
  assert.equal(dialog().props.busy, true);
  await submit(dialog(), 'Meet?', ten);
  await first;
  assert.deepEqual(structuredClone(sent), [{ text: 'Meet?', poll: { options: ['AM', 'PM'], multiple: true } }]);
  assert.equal(closed, true);
});

test('poll editor adds and removes choices and keeps a failed poll available for retry', async () => {
  const render = tools();
  const dialog = () => render('PollDialog', {
    onSend: () => Promise.reject(new Error('network')), onClose: () => assert.fail('closed early'),
  });
  const options = () => byType(dialog(), 'input').filter(node => node.props.name === 'option');
  assert.equal(options().length, 2);
  for (let i = 2; i < 10; i++) label(dialog(), 'Add option').props.onClick();
  assert.equal(options().length, 10);
  assert.equal(label(dialog(), 'Add option'), undefined);
  byType(dialog(), 'studio-button').find(node => node.props.label === 'Remove option 3').props.onClick();
  assert.equal(options().length, 9);
  await submit(dialog(), 'Q', ['A', 'B']);
  assert.ok(label(dialog(), 'Please try again.'));
  assert.equal(dialog().props.busy, false);
});

test('poll choices use server counts and send only the selected index. Only authors can end a poll', async () => {
  const render = tools(), changes = [];
  const poll = { voters: 2, multiple: true, options: [{ text: 'AM', count: 1, mine: true }, { text: 'PM', count: 2, mine: false }] };
  const card = (own, writable, closed = false) => render('PollCard', {
    item: { text: 'When?', poll: { ...poll, closed } }, own, writable, onUpdate: data => changes.push(data),
  });
  const choices = node => byType(node, 'button').filter(it => it.props.className === 'tc-poll-choice');
  for (const node of [card(true, false), card(true, true, true)]) {
    assert.equal(label(node, 'End poll'), undefined);
    assert.ok(choices(node).every(it => it.props.disabled));
  }
  const member = card(false, true);
  assert.equal(label(member, 'End poll'), undefined);
  assert.deepEqual(choices(member).map(it => it.props['aria-pressed']), [true, false]);
  assert.deepEqual(all(member).filter(it => it.props.style).map(it => it.props.style.width), ['50%', '100%']);
  await choices(member)[0].props.onClick();
  await choices(member)[1].props.onClick();
  label(card(true, true), 'End poll').props.onClick();
  assert.ok(label(card(true, true), 'End voting for everyone?'));
  await label(card(true, true), 'End poll').props.onClick();
  assert.deepEqual(structuredClone(changes), [{ vote: 0 }, { vote: 1 }, { closed: true }]);
});

test('a failed vote releases controls for retry without changing server totals', async () => {
  const render = tools();
  let attempts = 0;
  const item = {
    text: 'Review now?', poll: { multiple: false, voters: 0, closed: false,
      options: ['Yes', 'No'].map(text => ({ text, count: 0, mine: false })) },
  };
  const card = () => render('PollCard', { item, writable: true, own: false, onUpdate: async () => {
    if (++attempts === 1) throw new Error('network');
  } });
  const first = byType(card(), 'button')[0];
  const request = first.props.onClick();
  assert.ok(byType(card(), 'button').every(it => it.props.disabled));
  await Promise.all([request, first.props.onClick()]);
  assert.equal(attempts, 1);
  assert.ok(label(card(), 'Please try again.'));
  await byType(card(), 'button')[0].props.onClick();
  assert.equal(attempts, 2);
  assert.equal(label(card(), 'Please try again.'), undefined);
  assert.ok(byType(card(), 'button').every(it => !it.props['aria-pressed']));
  assert.deepEqual(all(card()).filter(it => it.props.style).map(it => it.props.style.width), ['0%', '0%']);
});
