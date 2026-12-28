import test from 'node:test';
import assert from 'node:assert/strict';
import { shootBrief } from '../src/utils/clientShootBrief.js';

test('one shoot brief fits the support message limit and keeps its details readable', () => {
  assert.equal(shootBrief({event:' Sangeet ', date:'2028-02-29', venue:'Ballroom',
    map:'https://maps.app.goo.gl/example', notes:'Group portrait'}), [
    'Shoot details · Sangeet','Date · 2028-02-29','Venue and timing · Ballroom',
    'Map · https://maps.app.goo.gl/example','Shot list and requests · Group portrait',
  ].join('\n'));
  const url = 'https://example.test/'.padEnd(400,'x');
  assert.ok(shootBrief({event:'x'.repeat(80), date:'2028-02-29', venue:'x'.repeat(160), map:url,
    contact:'x'.repeat(100), moodboard:url, notes:'x'.repeat(600)}).length <= 2000);
});
test('reject empty, impossible dates, unsafe links and embedded credentials', () => {
  for (const details of [{},{event:''},{date:'2028-02-30'},{map:'javascript:alert(1)'},
    {moodboard:'https://user:pw@example.test'},{map:'https://example.test/\nextra'}])
    assert.throws(() => shootBrief({event:'Test', ...details}));
});
