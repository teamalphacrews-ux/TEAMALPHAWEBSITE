import test from 'node:test';
import assert from 'node:assert/strict';
import { applyProductionTaskUpdate } from '../src/admin/utils/productionTaskUpdate.js';

test('stage and completion responses preserve populated project and crew labels when IDs still match', () => {
  const lead = { _id: 'a', name: 'Client A' };
  const assignee = { _id: 'b', name: 'Crew B' };
  const task = { _id: '1', title: 'Deliver photos', lead, assignee };
  const [completed] = applyProductionTaskUpdate([task], { _id: '1', status: 'completed', lead: 'a', assignee: 'b' });
  assert.equal(completed.lead, lead);
  assert.equal(completed.assignee, assignee);
  assert.equal(applyProductionTaskUpdate([completed], { _id: '1', assignee: 'c' })[0].assignee, 'c');
  assert.equal(applyProductionTaskUpdate([completed], { _id: '1', assignee: null })[0].assignee, null);
  assert.equal(applyProductionTaskUpdate([completed], { _id: '1', status: 'pending' })[0].assignee, assignee);
});

test('replaying completion over a refreshed list adds each generated task once', () => {
  const lead = { _id: 'a', name: 'Client A' };
  const source = { _id: '1', lead, status: 'pending' };
  const generated = { _id: '2', lead: 'a', status: 'pending' };
  const patch = { _id: '1', lead: 'a', status: 'completed', deliveryTasks: [generated, generated] };
  const once = applyProductionTaskUpdate([source], patch);
  assert.deepEqual(once.map(task => task._id), ['2', '1']);
  assert.equal(once[0].lead, lead);
  assert.deepEqual(applyProductionTaskUpdate(once, patch), once);
});
