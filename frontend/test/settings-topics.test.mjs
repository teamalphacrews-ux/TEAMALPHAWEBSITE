import test from 'node:test';
import assert from 'node:assert/strict';
import { findSettingsTopic } from '../src/utils/settingsTopics.js';

test('settings search opens a matching panel by label or related words', () => {
  assert.equal(findSettingsTopic('notifications', ['quiet', 'hours']), 'Quiet hours');
  assert.equal(findSettingsTopic('notifications', ['do', 'not', 'disturb']), 'Quiet hours');
  assert.equal(findSettingsTopic('billing', ['invoice', 'prefix']), 'Document references');
  assert.equal(findSettingsTopic('workspace', ['text', 'size']), 'Appearance & motion');
});

test('settings search leaves broad, unrelated and empty queries at section level', () => {
  assert.equal(findSettingsTopic('notifications', ['bell']), undefined);
  assert.equal(findSettingsTopic('profile', ['invoice', 'prefix']), undefined);
  assert.equal(findSettingsTopic('unknown', ['quiet']), undefined);
  assert.equal(findSettingsTopic('backups', []), undefined);
});
