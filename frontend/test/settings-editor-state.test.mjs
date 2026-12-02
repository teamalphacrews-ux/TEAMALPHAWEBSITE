import test from 'node:test';
import assert from 'node:assert/strict';
import { settingsWithDefaults, changedSettingsSections, restoreSettingsSection } from '../src/utils/settingsEditorState.js';
import { changedQuotePresetLists, defaultQuotePresets, quotePresetListError } from '../src/utils/quotePresets.js';

test('section revert preserves other drafts and does not mutate saved nested settings', () => {
  const saved = settingsWithDefaults({ studioName: 'Team Alpha' });
  const draft = structuredClone(saved);
  draft.studioName = 'Edited studio';
  draft.billingDefaults.paymentMilestones[0].percent = 40;
  assert.deepEqual(changedSettingsSections(draft, saved), ['profile', 'billing']);
  const reverted = restoreSettingsSection(draft, saved, 'billing');
  assert.equal(reverted.studioName, 'Edited studio');
  assert.equal(reverted.billingDefaults.paymentMilestones[0].percent, 30);
  reverted.billingDefaults.paymentMilestones[0].percent = 60;
  assert.equal(saved.billingDefaults.paymentMilestones[0].percent, 30);
});
test('revert removes fields absent from the saved profile and tracks protected changes', () => {
  const saved = settingsWithDefaults({ studioName: 'Team Alpha' });
  const draft = { ...saved, gstin: 'draft', security: { ...saved.security, idleTimeoutMinutes: 10 } };
  const reverted = restoreSettingsSection(draft, saved, 'profile');
  assert.equal(Object.hasOwn(reverted, 'gstin'), false);
  assert.deepEqual(changedSettingsSections(reverted, saved), ['security']);
});
test('older saved profiles receive isolated defaults without losing saved owner permissions', () => {
  const one = settingsWithDefaults({ security: { permissions: { deletion: 'owner_only' } } });
  const two = settingsWithDefaults();
  assert.equal(one.security.permissions.deletion, 'owner_only');
  assert.equal(one.security.permissions.exports, 'all_admins');
  one.billingDefaults.paymentMilestones[0].percent = 90;
  assert.equal(two.billingDefaults.paymentMilestones[0].percent, 30);
});
test('quote preset edits retain empty lists and save only the lists that changed', () => {
  const saved = settingsWithDefaults({ quotePresets: { softCopies: [], video: ['Studio feature film'] } });
  const draft = structuredClone(saved);
  draft.quotePresets.video = [];
  assert.deepEqual(saved.quotePresets.photos, defaultQuotePresets.photos);
  assert.deepEqual(saved.quotePresets.softCopies, []);
  assert.deepEqual(changedSettingsSections(draft, saved), ['quote-presets']);
  assert.deepEqual(changedQuotePresetLists(draft.quotePresets, saved.quotePresets), { video: [] });
  assert.deepEqual(restoreSettingsSection(draft, saved, 'quote-presets').quotePresets, saved.quotePresets);
  assert.equal(quotePresetListError([]), '');
  assert.match(quotePresetListError(['Studio film', ' studio FILM ']), /unique/);
});
