import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { buildSync } from 'esbuild';
import { moreMenuSections } from '../src/utils/sidebarOrder.js';

function navigation(deployment) {
  const { outputFiles } = buildSync({
    entryPoints: [fileURLToPath(new URL('../src/admin/components/common/workspaceNavigation.js', import.meta.url))],
    bundle: true, write: false, format: 'cjs', external: ['lucide-react'],
    define: { 'import.meta.env': JSON.stringify({ VITE_STUDIO_DEPLOYMENT: deployment }) },
  });
  const module = { exports: {} };
  runInNewContext(outputFiles[0].text, { module, exports: module.exports, require: createRequire(import.meta.url) });
  return module.exports;
}

test('Team chat is first under Communication and appears in the dock only for eligible members', () => {
  const { commercialNavSections, workspacePageNames, workspaceMobileTabs } = navigation('commercial');
  const member = { role: 'admin', accountId: 'account', workspace: { id: 'studio' } };
  const communication = user => commercialNavSections(user, label => label)
    .find(section => section.id === 'communication')?.items || [];
  const chat = communication(member)[0];
  assert.equal(chat.path, '/admin/team-chat');
  assert.equal(chat.name, 'Team chat');
  assert.equal(workspacePageNames['team-chat'], chat.name);
  assert.ok(chat.icon);
  assert.notEqual(chat.icon, communication(member)[1].icon);
  const limited = { ...member, workspaceRole: 'staff', moduleAccess: ['teamChat'] };
  assert.deepEqual(Array.from(communication(limited), item => item.path), [chat.path]);
  assert.equal(workspaceMobileTabs(limited).some(item => item.path === chat.path), true);
  assert.deepEqual(Array.from(communication({ ...member, moduleAccess: ['support'] }), item => item.path), ['/admin/chats']);
  assert.equal(communication({ ...member, isPreview: true }).includes(chat), false);
  for (const user of [{ ...member, moduleAccess: ['calendar'] }, { ...member, isPreview: true }]) {
    const dock = workspaceMobileTabs(user);
    assert.equal(dock.some(item => item.path === chat.path || item.path === '/admin/calendar'), false);
  }
});

test('legacy navigation keeps Client support without a Team chat entry', () => {
  const { workspaceNavigationGroups, workspacePageNames, workspaceMobileTabs } = navigation('personal');
  const items = workspaceNavigationGroups.find(section => section.id === 'communication').items;
  assert.equal(items[0].name, 'Client support');
  assert.equal(items.some(item => item.path === '/admin/team-chat'), false);
  assert.equal(workspacePageNames['team-chat'], undefined);
  assert.equal(workspaceMobileTabs({ role: 'admin' }).at(-1).path, '/admin/calendar');
});

test('commercial sidebar and both phone dock layouts keep every permitted module reachable', () => {
  const { commercialNavSections, workspaceMobileTabs } = navigation('commercial');
  const owner = { role: 'admin', accountId: 'account', studioOwner: true, workspace: { id: 'studio' } };
  const sections = user => Array.from(commercialNavSections(user, label => label));
  const pages = user => sections(user)
    .flatMap(section => Array.from(section.items, item => item.path));
  const expected = [
    '/admin', '/admin/crm', '/admin/contacts', '/admin/studio-projects', '/admin/post-production', '/admin/calendar',
    '/admin/quotations', '/admin/invoices', '/admin/finance', '/admin/shoot-day', '/admin/crew',
    '/admin/team-chat', '/admin/chats', '/admin/email', '/admin/whatsapp', '/admin/data', '/admin/offline-drafts',
    '/admin/activity-log', '/admin/integrations', '/admin/users', '/admin/workspace',
  ];
  assert.deepEqual(pages(owner).sort(), expected.sort());
  const staff = { ...owner, studioOwner: false, workspaceRole: 'staff', moduleAccess: ['teamChat', 'projects'] };
  assert.deepEqual(pages(staff), ['/admin', '/admin/studio-projects', '/admin/team-chat']);
  for (const user of [owner, staff]) {
    for (const mobileTab of ['projects', 'finance']) {
      const tabs = workspaceMobileTabs(user, mobileTab);
      const dock = Array.from(tabs, item => item.path);
      const [moreMenu] = moreMenuSections(sections(user), tabs);
      const more = moreMenu?.items.flatMap(item => item.path ?? Array.from(item.items, child => child.path)) ?? [];
      assert.equal(dock.at(-1), '/admin/team-chat');
      assert.equal(dock.includes('/admin/calendar'), false);
      assert.equal(more.includes('/admin/calendar'), user === owner);
      assert.deepEqual([...dock, ...more].sort(), pages(user).sort());
    }
  }
});
