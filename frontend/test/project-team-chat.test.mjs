import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import * as workspaceValues from '../src/saas/workspaceValues.js';
import * as permissions from '../src/utils/moduleAccess.js';
import * as actions from '../src/utils/workspaceActions.js';

const source = readFileSync(new URL('../src/admin/components/projects/ProjectTeamChat.jsx', import.meta.url), 'utf8');
const { code } = transformSync(source, { loader: 'jsx', jsx: 'automatic', format: 'cjs' });
const staff = { id: 'member', role: 'admin', workspaceRole: 'staff', moduleAccess: ['projects', 'teamChat'],
  workspace: { id: 'studio', state: 'active', subscriptionStatus: 'active' } };
const id = 'b'.repeat(24);

function render({ user = staff, project = { _id: id }, commercial = true, summary, error } = {}) {
  const paths = [];
  const imports = {
    'react/jsx-runtime': jsx,
    'react-router-dom': { Link: ({ to, children }) => jsx.jsx('a', { href: to, children }) },
    'lucide-react': { MessagesSquare: () => null, ArrowUpRight: () => null },
    '../../../saas/release': { IS_COMMERCIAL_DEPLOYMENT: commercial },
    '../../../saas/workspaceValues': workspaceValues,
    '../../../utils/moduleAccess': permissions,
    '../../../utils/workspaceActions': actions,
    '../operations/workspaceData': {
      useWorkspaceData: requested => { paths.push(...requested); return { data: [summary], error }; },
    },
  };
  const module = { exports: {} };
  runInNewContext(code, { module, require: key => imports[key] });
  const html = renderToStaticMarkup(jsx.jsx(module.exports.default, { user, project }));
  return { html, paths };
}

test('project chat reads no assignments without both permissions and a valid active workspace', () => {
  for (const options of [
    { commercial: false }, { project: { _id: id, status: 'Archived' } }, { project: { _id: '../sensitive' } },
    ...[{ workspace: null }, { role: 'client' }, { frozen: true }, { isPreview: true },
      { workspace: { ...staff.workspace, subscriptionStatus: 'expired' } },
      { moduleAccess: ['projects'] }, { moduleAccess: ['teamChat'] }, { moduleAccess: [] }]
      .map(overrides => ({ user: { ...staff, ...overrides } })),
  ]) assert.deepEqual(render(options), { html: '', paths: [] });
});

test('the project link scopes assignments to the current project and only offers assignment to eligible members', () => {
  const summary = { assignees: [{ name: 'Sam' }, { name: 'Riya' }, { name: 'Bob' }], canAssign: false };
  const { paths, html } = render({ summary });
  assert.deepEqual(paths, ['/api/team-chat/projects/' + id]);
  assert.ok(html.includes('/admin/team-chat?project=' + id));
  assert.match(html, /Assigned to Sam, Riya and 1 more/);
  assert.doesNotMatch(render({ summary, error: 'private' }).html, /Sam|private/);
  assert.doesNotMatch(render({ summary: { assignees: [], canAssign: false } }).html, /Assign this project/);
  assert.match(render({ summary: { assignees: [], canAssign: true } }).html, /Assign this project/);
});
