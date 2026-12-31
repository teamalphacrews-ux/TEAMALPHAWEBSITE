'use strict';
// connect-check compiles these entries locally without loading any env files.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createElement } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const MetaCommercial = require('../.vite/connect/MetaCommercial.cjs').default;
const MetaConnection = require('../.vite/connect/MetaConnection.cjs').default;

test('commercial HTML waits for a verified studio response without loading Meta or displaying a credential', () => {
  const html = renderToStaticMarkup(createElement(MetaCommercial, {
    user: { id: 'test' }, base: 'https://test.invalid', token: 'test-session-value', role: 'owner',
  }));
  assert.match(html, /Checking WhatsApp Business/);
  assert.doesNotMatch(html, /test-session-value|connect\.facebook\.net|Connected|<script/);
});

test('both the server and the workspace owner must permit account management', () => {
  const render = (owner, changes = {}) => renderToStaticMarkup(createElement(MetaConnection, {
    owner, api: assert.fail, connection: {
      enabled: true, state: 'disconnected', connected: false, canConnect: true, canManage: true, ...changes,
    },
  }));
  assert.match(render(true), /Connect with Meta/);
  assert.doesNotMatch(render(false), /Connect with Meta|>Disconnect</);
  assert.doesNotMatch(render(true, { canManage: false }), /Connect with Meta/);
  assert.doesNotMatch(render(true, { canConnect: false }), /Connect with Meta/);
  const active = { state: 'active', connected: true, canConnect: false, canSend: false, displayPhone: 'test sender',
    canDisconnect: true, disconnectRevision: '1'.repeat(64) };
  assert.match(render(true, active), />Disconnect</);
  assert.match(render(false, active), /Replies disabled/);
  assert.doesNotMatch(render(false, active), />Disconnect</);
  assert.match(render(true, { state: 'attention', canConnect: false }), /Connection needs attention/);
});

test('subscriber owners see the studio, permitted signup action or a safe explanation', () => {
  const render = (owner, changes = {}) => renderToStaticMarkup(createElement(MetaConnection, {
    studioName: 'Studio North', owner, api: assert.fail,
    connection: { subscriberMode: true, canCoexist: true, canManage: true, canConnect: true,
      canHistory: true, state: 'disconnected', connected: false, ...changes },
  }));
  const html = render(true);
  assert.match(html, /Studio North/);
  assert.match(html, /Connect with Meta/);
  assert.doesNotMatch(html, /test account|Development only|New Cloud API|Request contacts/);
  assert.doesNotMatch(render(false), /Connect with Meta|Prepare signup/);
  for (const [signupBlocker, explanation] of Object.entries({
    workspace_read_only: 'read-only', existing_channel: 'sender configured', test_run: 'test session',
    signup_disabled: 'signup is off', server_configuration: 'finish the Meta setup',
  })) {
    const result = render(true, { canConnect: false, signupBlocker });
    assert.doesNotMatch(result, /Connect with Meta|Prepare signup/);
    assert.ok(result.includes(explanation));
  }
});

test('disconnect is a separate, explicit owner permission for active or attention connections', () => {
  const render = (state, owner = true, changes = {}) => renderToStaticMarkup(createElement(MetaConnection, {
    owner, api: assert.fail, initialSetup: true, connection: {
      state, connected: state === 'active', canManage: false, canDisconnect: true, canConnect: false,
      disconnectRevision: 'a'.repeat(64), ...changes,
    },
  }));
  for (const state of ['active', 'attention']) {
    const html = render(state);
    assert.match(html, />Disconnect</);
    assert.match(html, /You can still disconnect WhatsApp/);
    assert.doesNotMatch(html, /Connect with Meta|Prepare signup|Your studio owner|a{64}/);
    assert.doesNotMatch(render(state, false), />Disconnect<|You can still disconnect/);
    for (const canDisconnect of [undefined, false, 'true']) {
      assert.doesNotMatch(render(state, true, { canManage: true, canDisconnect }), />Disconnect</);
    }
    for (const disconnectRevision of [undefined, 'A'.repeat(64), 'a'.repeat(63), ['a'.repeat(64)]]) {
      assert.doesNotMatch(render(state, true, { disconnectRevision }), />Disconnect<|You can still disconnect/);
    }
  }
  for (const state of ['pending', 'activating', 'disconnected']) {
    assert.doesNotMatch(render(state), />Disconnect<|Connect with Meta|Your studio owner/);
  }
});
