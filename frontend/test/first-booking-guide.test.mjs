import test from 'node:test';
import assert from 'node:assert/strict';
import { firstBookingGuideKey, guideDismissed } from '../src/utils/firstBookingGuide.js';

const owner = {
  role: 'admin', workspaceRole: 'owner', accountId: 'owner-A',
  workspace: { id: 'studio-A', role: 'owner', state: 'active', subscriptionStatus: 'active', setupRequired: false },
};

test('the first booking guide belongs to one writable commercial owner and studio', () => {
  const key = firstBookingGuideKey(owner);
  assert.equal(key, 'studioxos.first-booking:studio-A:owner-A');
  assert.notEqual(firstBookingGuideKey({ ...owner, accountId: 'owner-B' }), key);
  assert.notEqual(firstBookingGuideKey({ ...owner, workspace: { ...owner.workspace, id: 'studio-B' } }), key);
  for (const patch of [null, { workspaceRole: 'admin' }, { workspaceRole: 'staff' }, { isPreview: true },
    { frozen: true }, { accountId: '' }, { workspace: null }, { moduleAccess: ['overview'] }]) {
    assert.equal(firstBookingGuideKey(patch && { ...owner, ...patch }), '');
  }
  for (const patch of [{ setupRequired: true }, { state: 'suspended' }, { subscriptionStatus: 'expired' },
    { subscriptionStatus: 'trialing', trialEndsAt: '2020-01-01' }]) {
    assert.equal(firstBookingGuideKey({ ...owner, workspace: { ...owner.workspace, ...patch } }), '');
  }
});

test('a blocked browser store does not break the dashboard', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('unavailable'); } });
    assert.equal(guideDismissed(firstBookingGuideKey(owner)), false);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else delete globalThis.localStorage;
  }
});
