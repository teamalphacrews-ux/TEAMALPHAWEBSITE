import test from 'node:test';
import assert from 'node:assert/strict';
import { memberHues } from '../src/admin/components/teamChat/chatColors.js';

test('a full studio gets distinct group colours, even when names match', () => {
  const members = Array.from({ length: 20 }, (_, i) => ({
    id: i.toString(16).padStart(24, '0'), name: 'Alex Sharma',
  }));
  const colors = memberHues(members);
  assert.equal(colors.size, members.length);
  assert.equal(new Set(colors.values()).size, members.length);
  for (const color of colors.values()) assert.ok(color >= 0 && color < 360);
});

test('colours follow member IDs across different directory orders, name changes and new arrivals', () => {
  const members = [{ id: '02', name: 'Sana' }, { id: '01', name: 'Nina' }];
  const original = memberHues(members);
  const changed = memberHues([{ id: '03', name: 'Priya' }, members[1], { ...members[0], name: 'Sam' }]);
  assert.equal(changed.get('01'), original.get('01'));
  assert.equal(changed.get('02'), original.get('02'));
  assert.equal(members[0].id, '02');
});
