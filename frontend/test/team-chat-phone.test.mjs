import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { createContext, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { chatLink } from '../src/admin/components/teamChat/chatLink.js';

// Render the actual header and buttons without mounting media or a workspace.
const require = createRequire(import.meta.url);
function component(name, imports = {}) {
  const source = readFileSync(new URL('../src/admin/components/teamChat/' + name + '.jsx', import.meta.url), 'utf8');
  const { code } = transformSync(source, { loader: 'jsx', jsx: 'automatic', format: 'cjs' });
  const module = { exports: {} };
  runInNewContext(code, { module, navigator: {}, require: key => imports[key] || (key.startsWith('.') ? {} : require(key)) });
  return module.exports;
}
const group = component('GroupCallPanel');
function callControls(focused) {
  return component('Calls', {
    './GroupCallPanel': group,
    './chatAlertContext': { ChatAlertContext: createContext(null) },
    '../../focus/focusSession': { useFocusActive: () => focused },
    '../operations/OperationsUI': { OperationsModal: ({ title }) => title },
  });
}
const calls = callControls(false);
const { RoomHeader } = component('ChatControls', { './Calls': calls, './ChatDialogs': { Avatar: () => null } });
const dm = { key: 'dm_42', kind: 'dm', title: 'Jamie' };
const channel = { key: 'general', kind: 'channel', title: 'General', memberIds: ['1', '42'] };
function header(room, props = {}) {
  return renderToStaticMarkup(createElement(RoomHeader, {
    view: { room, rooms: [room] }, writable: true, phone: true, ...props,
  }));
}

test('phone actions follow the visual order and keep secondary tools off the conversation', () => {
  for (const [room, first, second] of [[dm, 'Video call', 'Voice call'], [channel, 'Group video call', 'Group voice call']]) {
    const html = header(room);
    const labels = [...html.matchAll(/<button[^>]*?aria-label="([^"]+)"/g)].map(match => match[1]);
    assert.deepEqual(labels, ['All conversations', 'Conversation options', first, second]);
    assert.match(html, /aria-describedby="tc-room-title"/);
    assert.ok(html.includes(room.title));
    assert.doesNotMatch(html, /Schedule meeting|Search messages/);
  }
  const desktop = header(dm, { phone: false });
  assert.match(desktop, /Search messages/);
  assert.match(desktop, /Schedule meeting/);
});

test('read-only conversations cannot place calls and a live group has one join control', () => {
  const room = { ...channel, groupCall: { kind: 'video', count: 2, limit: 12 } };
  assert.match(header(room), /Join group call/);
  assert.doesNotMatch(header(room), /Group (video|voice) call/);
  assert.match(header({ ...room, groupCall: { ...room.groupCall, count: 12 } }), /Group call full/);
  for (const space of [room, dm, channel]) {
    assert.doesNotMatch(header(space, { writable: false }), /tc-call-buttons|Join group call/);
  }
});

test('focus silences incoming invitations without disabling manual calls or changing the invitation', () => {
  const call = Object.freeze({ incoming: true, phase: 'ringing', id: 'c1', peer: { id: '42', name: 'Jamie' }, kind: 'voice' });
  const view = { call, room: dm, me: '1', members: [] };
  const render = focused => renderToStaticMarkup(createElement(callControls(focused).CallControls, { view, writable: true, phone: true }));
  assert.match(render(false), /Voice call from Jamie/);
  const quiet = render(true);
  assert.doesNotMatch(quiet, /Voice call from Jamie/);
  assert.match(quiet, /aria-label="Voice call"/);
  assert.match(render(false), /Voice call from Jamie/);
});

test('cards only accept standalone HTTPS links and show the actual destination host', () => {
  const href = 'https://studioxos.com/guides/schedule';
  assert.deepEqual(chatLink(href), { href, host: 'studioxos.com', studio: true });
  assert.equal(chatLink('https://studioxos.com.example.test/').studio, false);
  assert.equal(chatLink('https://example.test/photo?preview=1').host, 'example.test');
  for (const text of ['http://example.test', 'https://', 'https://someone@example.test/', 'https://example.test next',
    'javascript:alert(1)', 'Location · https://maps.google.com/?q=12.34567,23.45678']) assert.equal(chatLink(text), null);
});
