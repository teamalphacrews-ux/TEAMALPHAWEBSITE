import test from 'node:test';
import assert from 'node:assert/strict';
import { createGuideSearch } from '../src/saas/guideSearch.js';
import { DOC_CATEGORIES, guidesForDeployment } from '../src/saas/productDocsContent.js';

const search = createGuideSearch(guidesForDeployment(true), DOC_CATEGORIES);
test('a workspace question links to the relevant section of a published guide', () => {
  for (const [question, section] of [
    ['How can I organise my menu?', 'organize-menu'],
    ['Where do I move the tiles on my iPhone?', 'organize-menu'],
    ['How do I change notification sounds?', 'notification-sounds'],
    ['Where do I check my support tickets?', 'ask-support'],
    ['How do I reset my password?', 'recover-password'],
    ['Forgot password', 'recover-password'],
    ['Organize option is not working', 'organize-menu'],
    ['How do I change my theme?', 'appearance'],
    ['Where can I enter GST details?', 'identity-documents'],
    ['How can I record a booking payment?', 'booking-payment'],
  ]) {
    assert.equal(search(question)[0]?.match?.id, section, question);
  }
  assert.equal(search('reset password').some(guide => guide.slug === 'backups'), false);
  assert.ok(search('CSL').some(guide => guide.slug === 'client-smart-link'));
  assert.ok(search('invoice installments').some(guide => guide.slug === 'payment-schedules'));
});
test('guide filtering preserves categories and excludes unpublished sections', () => {
  const personal = createGuideSearch(guidesForDeployment(false), DOC_CATEGORIES);
  assert.equal(personal('organize more menu').length, 0);
  assert.equal(search('organize more menu', 'clients').length, 0);
  assert.equal(search('').length, guidesForDeployment(true).length);
  assert.equal(search('unsupportedroutename').length, 0);
});
