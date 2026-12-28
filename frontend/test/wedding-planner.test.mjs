import test from 'node:test';
import assert from 'node:assert/strict';
import { chronological, conflicts, weddingCalendar } from '../src/utils/weddingPlanner.js';

test('chronological schedule flags a next-day overlap without marking adjacent sessions', () => {
  const evening = {date:'2027-04-02',start:'19:00',end:'00:15',overnight:true};
  const early = {date:'2027-04-03',start:'00:05',end:'00:10'};
  const morning = {date:'2027-04-03',start:'00:15',end:'01:30'};
  const sorted = chronological([morning,evening,early]);
  assert.deepEqual(sorted,[evening,early,morning]);
  assert.deepEqual([...conflicts(sorted)],[0,1]);
  assert.deepEqual([...conflicts([evening,morning])],[]);
});

test('ICS includes only the approved public schedule, folds UTF-8, and escapes fields', () => {
  const event = {
    title:'Wedding; 1, 2\\3', venue:'Orchid Hall\r\nBEGIN:VALARM\n' + 'क'.repeat(130),
    shots:'No photos of guests',key:'a'.repeat(32),
    startAt:'2027-04-03T04:30:00Z', endAt:'2027-04-03T06:30:00Z',
  };
  assert.throws(() => weddingCalendar({confirmed:[],proposal:[event]}));
  const calendar = weddingCalendar({approvedAt:'2027-03-01T10:20:30Z',approvedRevision:4,
    confirmed:[event], proposal:[{title:'Not approved'}]});
  const lines = calendar.split('\r\n');
  assert.ok(lines.every(row => Buffer.byteLength(row) <= 75));
  assert.ok(!lines.includes('BEGIN:VALARM'));
  assert.ok(lines.includes('UID:' + event.key + '@studioxos.com') && lines.includes('SEQUENCE:4'));
  assert.ok(lines.includes('DTSTART:20270403T043000Z') && lines.includes('DTEND:20270403T063000Z'));
  assert.ok(lines.includes('SUMMARY:Wedding\\; 1\\, 2\\\\3'));
  assert.ok(calendar.replaceAll('\r\n ','').includes('LOCATION:Orchid Hall\\nBEGIN:VALARM\\n' + 'क'.repeat(130)));
  assert.ok(!calendar.includes('No photos') && !calendar.includes('Not approved'));
});
