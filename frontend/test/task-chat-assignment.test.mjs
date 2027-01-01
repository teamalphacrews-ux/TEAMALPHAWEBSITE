import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as taskClientGroups from '../src/admin/utils/taskClientGroups.js';
import { applyProductionTaskUpdate } from '../src/admin/utils/productionTaskUpdate.js';
import { buildTaskRegister } from '../src/admin/utils/taskRegister.js';

const require = createRequire(import.meta.url);
const imports = {
  '../utils/taskClientGroups': taskClientGroups,
  '../components/common/StudioSelect': 'select',
  '../components/common/StudioButton': 'button',
  '../components/operations/OperationsUI': { OperationsModal: ({ children }) => children },
  '../../saas/PlanLock': { PlanLock: ({ children }) => children },
};
function page(name) {
  const source = readFileSync(new URL('../src/admin/pages/' + name + '.jsx', import.meta.url), 'utf8');
  const { code } = transformSync(source, { loader: 'jsx', jsx: 'automatic', format: 'cjs' });
  const module = { exports: {} };
  runInNewContext(code, { module, require: key => imports[key] || (key.startsWith('.') ? {} : require(key)) });
  return module.exports;
}
const TaskRecords = page('TaskRecords').default;
const { TaskEditorDialog, TaskDetailsDialog } = page('TaskDialogs');
const render = (component, props) => renderToStaticMarkup(createElement(component, props));
const crew = [{ _id: 'photo1', name: 'Crew Teammate' }];
const tagged = { _id: '1', title: 'Review footage', chatAssignment: { assigneeId: 'user1', name: 'Asha Roy', assignedBy: 'owner' } };
const other = { _id: '2', title: 'Take portraits', assignee: crew[0]._id };
const options = { today: '2026-12-22', timezone: 'Asia/Kolkata' };

test('board and list show tagged teammates independently of crew visibility', () => {
  const { taskGroups, getProject, dueFor } = buildTaskRegister([tagged, other], options);
  for (const view of ['board', 'list']) {
    for (const canCrew of [true, false]) {
      const html = render(TaskRecords, { view, groups: taskGroups, getProject, dueFor, canCrew, crew, canWrite: false });
      assert.equal(html.split('@Asha Roy').length, 2);
      assert.equal(html.includes('Crew Teammate'), canCrew);
    }
  }
});

test('tagged task details and edits show the teammate instead of a crew selector or plan lock', () => {
  const form = { title: tagged.title, lead: '', dueDate: '', deliveryType: 'Other', productionStage: 'Not started', clientVisible: false, assignee: '' };
  const editor = { task: tagged, form, leads: [], crew };
  for (const html of [
    render(TaskEditorDialog, { ...editor, canCrew: true }),
    render(TaskEditorDialog, { ...editor, crewLocked: true }),
    render(TaskDetailsDialog, { task: tagged, crewName: 'Unassigned' }),
  ]) {
    assert.match(html, /@Asha Roy/);
    assert.doesNotMatch(html, /name="assignee"|Assign crew|Assigned crew member|Unassigned/);
  }
  const regular = render(TaskEditorDialog, { ...editor, task: other, canCrew: true });
  assert.match(regular, /name="assignee"/);
  assert.match(regular, /Crew Teammate/);
});

test('a teammate tag remains searchable across edits and completion', () => {
  let tasks = [tagged, other];
  for (const update of [{ title: 'Finish review' }, { productionStage: 'Editing' }, { status: 'completed' }]) {
    tasks = applyProductionTaskUpdate(tasks, { _id: tagged._id, ...update });
    for (const query of ['@asha', 'Roy']) {
      const { filteredTasks } = buildTaskRegister(tasks, { ...options, query });
      assert.deepEqual(filteredTasks.map(task => task._id), [tagged._id]);
    }
  }
});

test('task editor keeps all project choices for creation and skips unrelated options for locked edits', () => {
  const leads = [{ _id: 'a', projectName: 'Portraits' }, { _id: 'b', projectName: 'Wedding' }];
  const form = { title: 'Edit album', lead: 'b', dueDate: '', deliveryType: 'Album', productionStage: 'Editing' };
  const create = render(TaskEditorDialog, { form, leads });
  assert.match(create, /<option value="a">Portraits<\/option>/);
  assert.match(create, /<option value="b" selected="">Wedding<\/option>/);
  assert.doesNotMatch(create, /fixed after creation/);

  const fixed = render(TaskEditorDialog, { form, task: { lead: 'b' }, projectLabel: 'Wedding', leads });
  assert.match(fixed, /name="lead"[^>]*disabled=""/);
  assert.match(fixed, /<option value="b" selected="">Wedding<\/option>/);
  assert.doesNotMatch(fixed, /Portraits/);
  assert.match(fixed, /fixed after creation/);

  const missing = render(TaskEditorDialog, { form, task: { lead: 'b' }, leads: [] });
  assert.match(missing, /<option value="b" selected="">Linked project<\/option>/);
});
