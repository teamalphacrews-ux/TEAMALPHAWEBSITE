import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { buildSync } from 'esbuild';
import { menuCards } from '../src/admin/components/common/moreMenuModel.js';
import { moreMenuSections } from '../src/utils/sidebarOrder.js';
import { resolveStudioIconKind } from '../src/admin/components/common/studioIconRegistry.js';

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

test('More, search and Organize share the phone icons and distinguish related pages', () => {
  const { commercialNavSections, workspaceMobileTabs } = navigation('commercial');
  const owner = { role: 'admin', accountId: 'account', studioOwner: true, workspace: { id: 'studio' } };
  const sections = commercialNavSections(owner, label => label, { phoneMenu: true });
  const [menu, ...groups] = moreMenuSections(sections, workspaceMobileTabs(owner));
  const pages = new Map(sections.flatMap(section => section.items).map(item => [item.path, item.icon]));
  const icon = path => {
    const component = pages.get('/admin/' + path);
    assert.ok(component, path);
    const kind = resolveStudioIconKind(component);
    return kind === 'generic' ? component : kind;
  };
  for (const card of menu.items) {
    const source = card.path ? pages.get(card.path) : sections.find(group => group.id === card.id).icon;
    assert.equal(card.icon, source);
  }
  for (const group of groups) {
    for (const page of group.items) assert.equal(page.icon, pages.get(page.path));
  }
  assert.notEqual(icon('quotations'), icon('invoices'));
  assert.notEqual(icon('shoot-day'), icon('calendar'));
  assert.notEqual(icon('crm'), icon('chats'));
  assert.notEqual(icon('finance'), resolveStudioIconKind(menu.items.find(item => item.id === 'billing').icon));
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
  const pages = user => sections(user).flatMap(section => Array.from(section.items, item => item.path));
  const phoneSections = user => commercialNavSections(user, label => label, { phoneMenu: true });
  const expected = [
    '/admin', '/admin/crm', '/admin/contacts', '/admin/studio-projects', '/admin/post-production', '/admin/calendar',
    '/admin/quotations', '/admin/invoices', '/admin/finance', '/admin/shoot-day', '/admin/crew',
    '/admin/team-chat', '/admin/chats', '/admin/email', '/admin/whatsapp', '/admin/data', '/admin/offline-drafts',
    '/admin/activity-log', '/admin/integrations', '/admin/users', '/admin/workspace',
  ];
  assert.deepEqual(pages(owner).sort(), expected.sort());
  const staff = { ...owner, studioOwner: false, workspaceRole: 'staff', moduleAccess: ['teamChat', 'projects'] };
  assert.deepEqual(pages(staff), ['/admin', '/admin/studio-projects', '/admin/team-chat']);
  const scheduler = { ...staff, moduleAccess: ['calendar'] };
  assert.deepEqual(pages(scheduler), ['/admin', '/admin/calendar', '/admin/shoot-day']);
  assert.ok(sections(owner).find(section => section.id === 'workspace').items.some(item => item.path === '/admin/calendar'));
  for (const user of [owner, staff, scheduler]) {
    for (const mobileTab of ['projects', 'finance']) {
      const tabs = workspaceMobileTabs(user, mobileTab);
      const dock = Array.from(tabs, item => item.path);
      const menu = moreMenuSections(phoneSections(user), tabs);
      const [moreMenu] = menu;
      const cards = menuCards(menu, {}, '/admin');
      assert.equal(new Set(cards.map(card => card.key)).size, cards.length);
      for (const card of cards) assert.ok(card.icon, card.key);
      const more = cards.flatMap(card => card.path ?? Array.from(card.links, child => child.path));
      assert.equal(dock.includes('/admin/team-chat'), user !== scheduler);
      assert.equal(dock.includes('/admin/calendar'), false);
      assert.equal(more.includes('/admin/calendar'), user !== staff);
      assert.deepEqual([...dock, ...more].sort(), pages(user).sort());
      if (user !== staff) {
        const operations = moreMenu.items.find(item => item.id === 'operations');
        assert.ok(operations.items.some(item => item.path === '/admin/calendar'));
        assert.ok(!moreMenu.items.some(item => item.path === '/admin/calendar'));
      }
      if (user === owner && mobileTab === 'projects') {
        assert.deepEqual(moreMenu.items.map(item => item.id ?? item.path), [
          '/admin/crm', '/admin/contacts', 'billing', 'operations', 'communication', 'studio',
        ]);
      }
    }
  }
});
