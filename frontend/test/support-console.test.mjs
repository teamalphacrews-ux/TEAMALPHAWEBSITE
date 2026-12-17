import test from 'node:test';
import assert from 'node:assert/strict';
import { articleDraft, ratio, readAttachment, ticketChanges } from '../src/platform/supportConsoleData.js';

const ticket = { assigned: false, status: 'open', priority: 'normal' };
const draft = { assignment: 'unassigned', priority: 'normal', status: 'open', mode: 'reply', reply: '', note: '' };

test('private notes can assign and prioritize without sending a hidden reply, attachment or status', () => {
  const note = {
    ...draft, mode: 'note', priority: 'urgent', assignment: 'mine', status: 'resolved',
    reply: 'Public reply', attachment: { name: 'details.txt' }, note: '  Staff only  ',
  };
  assert.deepEqual(ticketChanges(ticket, note), { note: 'Staff only', assigned: true, priority: 'urgent' });
  assert.equal(ticketChanges(ticket, { ...note, note: '  ' }), null);
});

test('reply and ticket updates never forward private notes', () => {
  assert.equal(ticketChanges(ticket, draft), null);
  const action = { ...draft, note: 'Secret draft', status: 'in_progress' };
  assert.deepEqual(ticketChanges(ticket, action), { status: 'in_progress' });
  for (const status of ['closed', 'resolved']) {
    assert.equal(ticketChanges(ticket, { ...action, status }), null);
    assert.deepEqual(ticketChanges(ticket, { ...action, status, reply: ' Fixed ' }), { status, reply: 'Fixed' });
  }
  assert.deepEqual(ticketChanges({ ...ticket, assigned: true }, draft), { assigned: false });
});

test('a text attachment must be valid, bounded and accompanied by a reply', async () => {
  const attachment = await readAttachment(new File(['Any details'], 'client-name.txt', { type: 'text/plain' }));
  assert.deepEqual(attachment, { name: 'details.txt', type: 'text/plain', text: 'Any details' });
  assert.equal(ticketChanges(ticket, { ...draft, attachment }), null);
  assert.deepEqual(ticketChanges(ticket, { ...draft, attachment, reply: 'See attached' }),
    { attachments: [attachment], reply: 'See attached' });
  for (const file of [
    new File(['HTML'], 'test.html'), new File(['x'], 'test.txt', { type: 'image/png' }),
    new File(['<script>unsafe</script>'], 'test.txt'), new File(['data:image/png;base64,123'], 'test.txt'),
    new File([Uint8Array.of(255)], 'test.txt'), new File(['x'.repeat(8193)], 'test.txt'),
  ]) await assert.rejects(readAttachment(file), /plain text|UTF-8/);
});

test('edited drafts preserve revision and send only authoring fields', () => {
  const article = {
    id: 'a', revision: 2, module: 'calendar', title: ' Check dates ', answer: 'Open Calendar.',
    source: 'Calendar guide', status: 'published', checks: 'Check the date.\n\n Check the time. ',
    count: 10, notes: ['Sensitive data'],
  };
  assert.deepEqual(articleDraft(article), {
    id: 'a', revision: 2, module: 'calendar', title: 'Check dates', answer: 'Open Calendar.',
    source: 'Calendar guide', checks: ['Check the date.', 'Check the time.'],
  });
  for (const checks of ['', 'ab', 'x'.repeat(241), 'One\nTwo\nThree\nFour\nFive\nSix']) {
    assert.throws(() => articleDraft({ ...article, checks }), /checks/);
  }
});

test('support rates distinguish empty samples from zero successful sessions', () => {
  assert.equal(ratio(0, 0), '—');
  assert.equal(ratio(0, 2), '0%');
  assert.equal(ratio(2, 3), '66.7%');
});
