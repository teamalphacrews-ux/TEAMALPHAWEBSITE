import test from 'node:test';
import assert from 'node:assert/strict';
import { canWriteWorkspaceModule } from '../src/utils/workspaceActions.js';
import { permittedModules, hasFullModuleAccess, hasModuleAccess, canAccessStudioPath, moduleForStudioPath, canEditTeamMember, STUDIO_MODULE_IDS } from '../src/utils/moduleAccess.js';
const member = (moduleAccess, id = 'member') => ({ _id: id, role: 'admin', moduleAccess });
test('legacy administrators and studio owners keep workspace access', () => {
  assert.equal(hasFullModuleAccess(member(null)), true);
  assert.equal(hasModuleAccess({ ...member([]), studioOwner: true }, 'finance'), true);
  assert.equal(hasModuleAccess(null, 'finance'), false);
});
test('team chat is a separate workspace grant from client support, team management and projects', () => {
  const user = {
    ...member(['teamChat']), workspaceRole: 'staff', accountId: 'me',
    workspace: { id: 'studio', state: 'active', subscriptionStatus: 'active' },
  };
  assert.equal(moduleForStudioPath('/admin/team-chat/?room=general'), 'teamChat');
  assert.equal(canAccessStudioPath(user, '/admin/team-chat/?room=general'), true);
  assert.equal(canWriteWorkspaceModule(user, 'teamChat'), true);
  assert.equal(canWriteWorkspaceModule({ ...user, frozen: true }, 'teamChat'), false);
  assert.equal(canWriteWorkspaceModule({ ...user, workspace: { ...user.workspace, subscriptionStatus: 'expired' } }, 'teamChat'), false);
  for (const path of ['/admin/chats', '/admin/users', '/admin/studio-projects', '/admin/team-chat/nested']) {
    assert.equal(canAccessStudioPath(user, path), false, path);
  }
  for (const outside of [member(null), { ...user, moduleAccess: ['support', 'team', 'projects'] },
    { ...user, role: 'client' }, { ...user, isPreview: true }, { ...user, accountId: undefined }]) {
    assert.equal(canAccessStudioPath(outside, '/admin/team-chat'), false);
    assert.equal(canWriteWorkspaceModule(outside, 'teamChat'), false);
  }
  assert.equal(permittedModules(member(null)).includes('teamChat'), false);
  assert.deepEqual(permittedModules(user), ['teamChat']);
});

test('assigned invoice access does not grant finance or quotations', () => {
  const user = member(['invoices']);
  assert.equal(canAccessStudioPath(user, '/admin/invoices/new?contact=123'), true);
  assert.equal(canAccessStudioPath(user, '/admin/invoices/123'), true);
  assert.equal(canAccessStudioPath(user, '/admin/finance?view=invoices'), false);
  assert.equal(canAccessStudioPath(user, '/quote-preview/123'), false);
});
test('unknown and nested direct routes fail closed while landing remains available', () => {
  const user = member([]);
  assert.equal(canAccessStudioPath(user, '/admin'), true);
  assert.equal(canAccessStudioPath(user, '/admin/contacts/123'), false);
  assert.equal(canAccessStudioPath(user, '/admin/unknown'), false);
  assert.equal(canAccessStudioPath(user, '/admin/finance-other'), false);
  assert.equal(moduleForStudioPath('/admin/studio-projects/123?tab=payments'), 'projects');
});
test('restricted all-modules accounts retain aggregate restriction', () => {
  assert.equal(hasFullModuleAccess(member(STUDIO_MODULE_IDS)), false);
  assert.equal(hasModuleAccess(member(STUDIO_MODULE_IDS), 'finance'), true);
});
test('team managers cannot edit themselves, the owner or members beyond own grant', () => {
  const manager = member(['team', 'projects'], 'manager');
  assert.equal(canEditTeamMember(manager, member(['projects'])), true);
  assert.equal(canEditTeamMember(manager, member(['finance'])), false);
  assert.equal(canEditTeamMember(manager, member(null)), false);
  assert.equal(canEditTeamMember(manager, member(['team'], 'manager')), false);
  assert.equal(canEditTeamMember(member(null, 'admin'), { ...member(null), studioOwner: true }), false);
});

test('account access does not grant permission to edit studio settings', () => {
  const user = { ...member([]), workspace: { id: 'studio' }, accountId: 'self' };
  assert.equal(canAccessStudioPath(user, '/admin/account'), true);
  assert.equal(canAccessStudioPath(user, '/admin/settings?section=account'), false);
  assert.equal(canAccessStudioPath(user, '/admin/account/other'), false);
  assert.equal(canAccessStudioPath({ ...user, isPreview: true }, '/admin/account'), false);
  assert.equal(canAccessStudioPath(member(null), '/admin/account'), false);
});
