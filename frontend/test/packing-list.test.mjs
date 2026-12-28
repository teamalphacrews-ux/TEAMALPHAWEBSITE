import test from 'node:test';
import assert from 'node:assert/strict';
import {
  packingScope, loadPackingList, storePackingList, starterKit, editPackingList, itemLimit,
} from '../src/admin/components/projects/packingListData.js';

const user = { id: 'me', workspace: { id: 'studio', planId: 'studio' }, moduleAccess: ['calendar'] };

test('only eligible calendar users have a scoped packing list, isolated across studios, users, events and restores', () => {
  const key = packingScope(user, 'today');
  assert.ok(key);
  const different = [
    packingScope(user, 'tomorrow'), packingScope({ ...user, id: 'other' }, 'today'),
    packingScope({ ...user, workspaceDataVersion: 2 }, 'today'),
    packingScope({ ...user, workspace: { id: 'other', planId: 'scale' } }, 'today'),
  ];
  assert.equal(new Set([key, ...different]).size, 5);
  assert.equal(packingScope({ ...user, workspace: { id: 'studio', planId: 'starter' } }, 'today'), '');
  assert.equal(packingScope({ ...user, moduleAccess: ['production'] }, 'today'), '');
  assert.equal(packingScope({ ...user, workspace: null, accountId: 'a' }, 'today'), '');
  assert.equal(packingScope({ ...user, id: '' }, 'today'), '');
  assert.equal(packingScope(user, 'x:y'), '');
});

test('gear edits, duplicate checks and resets are independent from project tasks', () => {
  const base = starterKit();
  const added = editPackingList(base, 'add', null, '  Camera   bag ');
  const packed = editPackingList(added, 'toggle', added.length - 1);
  assert.equal(packed.at(-1).packed, true);
  assert.equal(added.at(-1).packed, false);
  assert.equal(packed.at(-1).title, 'Camera bag');
  assert.throws(() => editPackingList(packed, 'add', null, 'CAMERA BAG'));
  assert.throws(() => editPackingList(packed, 'rename', 0, ' '));
  assert.throws(() => editPackingList(packed, 'remove', 999));
  assert.throws(() => editPackingList(Array(itemLimit).fill(base[0]), 'add', null, 'Spare'));
  assert.deepEqual(editPackingList(packed, 'reset'), added);
  const revised = editPackingList(packed, 'rename', added.length - 1, 'Travel case');
  assert.equal(revised.at(-1).packed, false);
  assert.deepEqual(editPackingList(revised, 'remove', added.length - 1), base);
  assert.deepEqual(editPackingList(revised, 'restore'), starterKit());
});

test('only item labels and checks persist and denied or corrupt device storage falls back in memory', () => {
  const data = new Map();
  const storage = () => ({ getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) });
  const denied = () => { throw new Error('Access denied'); };
  const key = packingScope(user, 'today');
  const items = [{ title: 'Lenses', packed: true, client: 'Should never persist', eventId: 'hidden' }];
  assert.ok(storePackingList(key, items, storage));
  assert.deepEqual(JSON.parse(data.get(key)), [{ title: 'Lenses', packed: true }]);
  assert.deepEqual(loadPackingList(key, storage).items, [{ title: 'Lenses', packed: true }]);
  assert.deepEqual(loadPackingList(packingScope(user, 'tomorrow'), storage).items, starterKit());
  assert.equal(storePackingList('', items, storage), false);
  assert.equal(storePackingList(key, items, denied), false);
  assert.equal(loadPackingList(key, denied).temporary, true);
  for (const value of ['broken', '{}', '[null]', '[{"title":"Kit","packed":"yes"}]']) {
    data.set(key, value);
    assert.deepEqual(loadPackingList(key, storage), { temporary: true, items: starterKit() });
  }
});
