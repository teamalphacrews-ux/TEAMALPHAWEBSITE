import test from 'node:test';
import assert from 'node:assert/strict';
import policy from '../../backend/saas/entitlements.js';
import { STUDIO_PLANS } from '../src/saas/signupIntent.js';
import { canInvite, hasFeature, planFeatures, recordLimit, templateLimit, pathFeature, upgradePlan } from '../src/saas/planAccess.js';

test('the offline pricing and lock rules match the server for all paid and trial levels', () => {
  assert.deepEqual(Object.keys(planFeatures).sort(), Object.keys(policy.requirements).sort());
  for (const { id: planId } of STUDIO_PLANS) {
    const workspace = { planId };
    for (const feature of Object.keys(planFeatures)) {
      assert.equal(hasFeature(workspace, feature), policy.hasFeature(workspace, feature));
      if (!hasFeature(workspace, feature)) assert.equal(upgradePlan(workspace, feature), policy.requirements[feature]);
    }
    const limits = policy.entitlements(planId);
    assert.equal(recordLimit(workspace), limits.recordLimit ?? Infinity);
    assert.equal(templateLimit(workspace), limits.templateLimit ?? Infinity);
  }
  assert.equal(hasFeature(null, 'team'), true);
  assert.equal(hasFeature({}, 'team'), false);
  assert.equal(hasFeature({ planId: 'scale' }, 'unknown'), false);
});

test('upgrade suggestions after a downgrade allow the next creation', () => {
  const starter = { planId: 'starter' };
  for (const [key, threshold] of [['records', 60], ['quoteTemplates', 10], ['productionTemplates', 10]]) {
    assert.equal(upgradePlan(starter, key, threshold - 1), 'studio');
    assert.equal(upgradePlan(starter, key, threshold), 'scale');
    assert.equal(upgradePlan({ planId: 'studio' }, key, threshold), 'scale');
  }
  assert.equal(pathFeature('/admin/crew/'), 'crew');
  assert.equal(pathFeature('/admin/SHOOT-day?day=now'), 'shootDay');
  assert.equal(pathFeature('/admin/activity-log'), 'activityHistory');
  assert.equal(pathFeature('/admin/contacts'), undefined);
});

test('the opt-in catalog matches each server module and preserves automation restrictions', () => {
  for (const planId of ['free', 'starter', 'studio', 'scale']) {
    const workspace = { planId, planEdition: 'growth' };
    for (const key of ['enquiries', 'clients', 'quotations', 'projects', 'invoices']) {
      assert.equal(recordLimit(workspace, key), policy.recordLimit(workspace, key));
    }
    assert.equal(canInvite(workspace), planId !== 'free');
    assert.equal(hasFeature(workspace, 'team'), policy.hasFeature(workspace, 'team'));
  }
  assert.equal(canInvite({ planId: 'starter' }), false);
  assert.equal(upgradePlan({ planId: 'free', planEdition: 'growth' }, 'records', 60, 'enquiries'), 'starter');
  assert.equal(upgradePlan({ planId: 'starter', planEdition: 'growth' }, 'records', 30, 'projects'), 'studio');
  assert.equal(upgradePlan({ planId: 'starter', planEdition: 'growth' }, 'records', 100, 'projects'), 'scale');
});
