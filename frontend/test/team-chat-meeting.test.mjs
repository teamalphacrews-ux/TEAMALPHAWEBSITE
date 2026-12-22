import test from 'node:test';
import assert from 'node:assert/strict';
import { conversationPeers } from '../src/admin/components/teamChat/conversationPeers.js';
import { calendarFile, localTimeValue, meetingDestination, meetingLink, prepareMeeting } from '../src/admin/components/teamChat/meetingCalendar.js';

const now = Date.parse('2026-03-01T08:30Z');
const start = localTimeValue(new Date(now + 3600000));
const form = { title: '  Planning  ', start, link: '', duration: '60' };

test('task tags and meeting invitees stay inside the selected conversation', () => {
  const members = [
    { id: 'me', name: 'Asha', canProject: true },
    { id: '1', name: 'Priya', canProject: true },
    { id: '2', name: 'Mira', canProject: false },
  ];
  const peers = room => conversationPeers({ room, me: 'me', members }).map(person => person.id);
  assert.deepEqual(peers({ kind: 'dm', key: 'dm_2' }), ['2']);
  assert.deepEqual(peers({ kind: 'dm', key: 'dm_missing' }), []);
  assert.deepEqual(peers({ kind: 'channel', memberIds: ['me', '2', 'missing'] }), ['2']);
  assert.deepEqual(peers({ kind: 'channel', memberIds: ['me', '1', '2'] }), ['2', '1']);
  assert.deepEqual(peers({ kind: 'project' }), ['1']);
  assert.deepEqual(peers({ kind: 'channel' }), []);
  assert.deepEqual(peers(null), []);
});

test('a direct invitation is always addressed to the current peer', () => {
  const room = { kind: 'dm', key: 'dm_mira' };
  const peers = [{ id: 'mira' }, { id: 'priya' }];
  assert.equal(meetingDestination(room, peers, 'group'), 'dm_mira');
  assert.equal(meetingDestination(room, peers, 'person', 'priya'), 'dm_mira');
  assert.equal(meetingDestination(room, [{ id: 'priya' }], 'person', 'priya'), null);
});

test('group and project invitations use either the original room or a single private conversation', () => {
  const peers = [{ id: 'mira' }, { id: 'priya' }];
  for (const room of [{ kind: 'channel', key: 'general' }, { kind: 'project', key: 'project_42' }]) {
    assert.equal(meetingDestination(room, peers, 'group'), room.key);
    assert.equal(meetingDestination(room, peers, 'person', 'priya'), 'dm_priya');
    assert.equal(meetingDestination(room, peers, 'person', ''), null);
    assert.equal(meetingDestination(room, peers.slice(0, 1), 'person', 'priya'), null);
    assert.equal(meetingDestination(room, peers, 'unexpected', 'mira'), null);
  }
});

test('the device date and time are converted to a precise UTC instant with an optional HTTPS URL', () => {
  const expected = { text: 'Planning', meeting: { start: '2026-03-01T09:30:00.000Z', minutes: 60 } };
  assert.deepEqual(prepareMeeting(form, now), expected);
  expected.meeting.url = 'https://meet.example.test/room?key=1';
  assert.deepEqual(prepareMeeting({ ...form, link: '  ' + expected.meeting.url + ' ' }, now), expected);
});

test('meeting validation rejects malformed, past and out-of-range local dates, titles, durations and links', () => {
  for (const change of [
    { title: '  ' }, { title: 'x'.repeat(141) }, { start: '2026-02-30T11:00' },
    { start: '' }, { start: localTimeValue(new Date(now)) }, { start: '2028-03-01T10:00' },
    { duration: '4' }, { duration: '481' }, { duration: '6.2' }, { duration: 'nan' },
    { link: 'https://developer:secret@example.test' }, { link: 'https://example.test/' + 'x'.repeat(500) },
    { link: 'http://example.test' }, { link: 'javascript:alert(1)' },
  ]) assert.ok(prepareMeeting({ ...form, ...change }, now).error);
  assert.equal(meetingLink('https://example.test/\r\nX-ATTACH:data'), '');
  assert.equal(meetingLink('https://example.test\\@other.test'), '');
});

test('calendar entries have private scope, fixed UTC endpoints, safe text, a stable UID and UTF-8 line wrapping', () => {
  const message = {
    id: 'post-012345', text: 'Travel, review; \\test\r\nATTENDEE:ops ' + '📷'.repeat(25),
    meeting: { start: '2027-01-31T23:30:00.000Z', minutes: 40, url: 'https://meet.example.test/room' },
  };
  const ics = calendarFile(message);
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  for (const line of ics.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75);
  const lines = ics.replaceAll('\r\n ', '').split('\r\n');
  assert.ok(lines.includes('DTSTART:20270131T233000Z'));
  assert.ok(lines.includes('DTEND:20270201T001000Z'));
  assert.ok(lines.includes('UID:post-012345@studioxos.com'));
  assert.ok(lines.includes('URL:' + message.meeting.url));
  assert.ok(lines.includes('CLASS:PRIVATE'));
  assert.ok(lines.includes('SUMMARY:Travel\\, review\\; \\\\test\\nATTENDEE:ops ' + '📷'.repeat(25)));
  assert.equal(lines.some(line => line.startsWith('ATTENDEE')), false);
  assert.equal(calendarFile({ ...message, meeting: { ...message.meeting, cancelled: true } }), '');
});
