import test from 'node:test';
import assert from 'node:assert/strict';
import { assertStudioResetSession, canConfirmStudioReset, canDownloadStudioBackup, canResetStudioData, readStudioResetStatus, resetCompletionNotice, resetRevisionCompleted, STUDIO_RESET_CONFIRMATION, studioResetIssue, studioResetNoticeKey, verifyStudioResetResult } from '../src/utils/studioDataReset.js';
const owner = { role: 'admin', workspaceRole: 'owner', workspace: { id: 'studio-one', setupRequired: false } };
const ready = { workspaceId: 'studio-one', revision: 4, eligible: true, phase: 'idle' };
const result = { success: true, workspaceId: 'studio-one', revision: 5, phase: 'complete', setupRequired: false };

test('only the real commercial owner of an established studio can open reset', () => {
  assert.equal(canResetStudioData(owner), true);
  for (const user of [undefined, { ...owner, workspaceRole: 'admin' }, { ...owner, workspaceRole: 'staff' }, { ...owner, isPreview: true }, { ...owner, workspace: null }, { ...owner, workspace: { id: 'studio-one', setupRequired: true } }]) assert.equal(canResetStudioData(user), false);
});
test('status fails closed for another studio, unknown phase, or incomplete readiness', () => {
  assert.equal(readStudioResetStatus(ready, 'studio-one'), ready);
  for (const value of [null, {}, { ...ready, workspaceId: 'other' }, { ...ready, revision: -1 }, { ...ready, revision: 1.5 }, { ...ready, eligible: undefined }, { ...ready, phase: 'working' }]) assert.throws(() => readStudioResetStatus(value, 'studio-one'), /could not be verified/);
});
test('an uncertain reader blocks reset even if a conflicting eligibility flag is received', () => {
  const status = readStudioResetStatus({ ...ready, code: 'WORKSPACE_UNCERTAIN_READERS' }, ready.workspaceId);
  assert.equal(canConfirmStudioReset({ status, confirmation: 'RESET', busy: false }), false);
  assert.equal(canDownloadStudioBackup(status), true);
  assert.equal(canDownloadStudioBackup({ ...status, phase: 'cleanup' }), false);
  assert.equal(canDownloadStudioBackup({ ...ready, eligible: false }), false);
});
test('only known server failure codes get specific recovery advice', () => {
  const failure = { status: 503, message: 'private error' };
  assert.match(studioResetIssue({ ...failure, code: 'WORKSPACE_RESET_ASSET_CONFIGURATION_REQUIRED' }), /original upload storage/);
  assert.match(studioResetIssue({ ...failure, code: 'WORKSPACE_RESET_ASSET_UNAVAILABLE' }), /hosted uploads/);
  assert.match(studioResetIssue({ ...failure, code: 'WORKSPACE_RESET_CLEANUP_PENDING' }), /cleared/);
  assert.match(studioResetIssue({ ...failure, code: 'WORKSPACE_GATE_UNAVAILABLE' }), /safety checks/);
  assert.doesNotMatch(studioResetIssue(failure), /private error/);
});
test('confirmation is exact RESET and optional backup is not a requirement', () => {
  assert.equal(STUDIO_RESET_CONFIRMATION, 'RESET');
  const state = { status: ready, confirmation: 'RESET', busy: false };
  assert.equal(canConfirmStudioReset(state), true);
  for (const change of [{ confirmation: '' }, { confirmation: 'reset' }, { confirmation: 'RESET ' }, { confirmation: 'RESET EXTRA' }, { confirmation: 'DELETE WORKSPACE DATA' }, { busy: true }, { status: null }, { status: { ...ready, eligible: false } }]) assert.equal(canConfirmStudioReset({ ...state, ...change }), false);
});
test('success requires completed cleanup, the same studio, a new reset revision and dashboard access', () => {
  assert.equal(verifyStudioResetResult(result, ready), result);
  for (const change of [{ success: false }, { workspaceId: 'other' }, { revision: 4 }, { revision: undefined }, { phase: 'cleanup' }, { setupRequired: true }, { setupRequired: undefined }]) assert.throws(() => verifyStudioResetResult({ ...result, ...change }, ready), /did not confirm/);
});
test('interrupted cleanup can complete at its current revision without a second reset', () => {
  const interrupted = { ...ready, revision: 5, phase: 'cleanup' };
  assert.equal(verifyStudioResetResult(result, interrupted), result);
  assert.equal(resetRevisionCompleted({ ...interrupted, phase: 'complete' }, interrupted), true);
  assert.equal(resetRevisionCompleted({ ...ready, phase: 'complete' }, ready), false);
  assert.equal(resetRevisionCompleted({ ...result, workspaceId: 'other' }, interrupted), false);
});
test('session and owner access are rechecked before accepting a reset or download', () => {
  const values = new Map([['token', 'owner-token'], ['user', JSON.stringify(owner)]]), storage = { getItem: key => values.get(key) ?? null }, context = { token: 'owner-token', studioId: 'studio-one' };
  assert.doesNotThrow(() => assertStudioResetSession(context, storage)); values.set('token', 'another-token');
  assert.throws(() => assertStudioResetSession(context, storage), { code: 'WORKSPACE_RESET_CONTEXT_CHANGED' }); values.set('token', 'owner-token');
  for (const user of [{ ...owner, workspace: { id: 'other' } }, { ...owner, workspaceRole: 'admin' }, null]) { values.set('user', JSON.stringify(user)); assert.throws(() => assertStudioResetSession(context, storage), /active studio or access changed/); }
});
test('dashboard notice is scoped and excludes unrelated response data', () => {
  assert.equal(studioResetNoticeKey('studio-one'), 'studio-data-reset-complete:studio-one');
  assert.deepEqual(resetCompletionNotice({ ...result, untrackedHostedAssets: 3, privateData: 'omitted' }), { workspaceId: 'studio-one', revision: 5, untrackedHostedAssets: 3 });
  for (const count of [undefined, -2, '3', NaN]) assert.equal(resetCompletionNotice({ ...result, untrackedHostedAssets: count }).untrackedHostedAssets, 0);
});
