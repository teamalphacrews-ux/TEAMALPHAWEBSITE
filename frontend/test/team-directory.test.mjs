import test from 'node:test';
import assert from 'node:assert/strict';
import { directoryMatches, memberInitials, memberName, selectedMember, signedInMember } from '../src/saas/teamDirectory.js';

const owner = { id: 'owner-id', role: 'owner', firstName: 'Alex', email: 'alex@example.invalid' };
const admin = { id: 'admin-id', role: 'admin', firstName: 'Priya', lastName: 'Rao', email: 'p@example.invalid' };
const staff = { id: 'staff-id', role: 'staff', email: 'crew@example.invalid' };
const members = [owner, admin, staff];

test('self identification uses the studio role and normalized account email, not a local login ID', () => {
  assert.equal(signedInMember(members, { id: 'staff-id', email: ' P@example.invalid ' }, 'admin'), admin);
  assert.equal(signedInMember(members, { id: 'another-id' }, 'owner'), owner);
  assert.equal(signedInMember(members, { email: admin.email }, 'staff'), undefined);
  assert.equal(signedInMember(members, {}, 'staff'), undefined);
});

test('the member spotlight follows a refreshed record or falls back after a removal', () => {
  assert.equal(selectedMember(members, '', owner), admin);
  assert.equal(selectedMember(members, 'staff-id', owner), staff);
  const updated = { ...admin, role: 'staff' };
  assert.equal(selectedMember([owner, updated], 'admin-id', owner), updated);
  assert.equal(selectedMember([owner, staff], 'admin-id', owner), staff);
  assert.equal(selectedMember([owner], '', owner), owner);
  assert.equal(selectedMember([], '', undefined), undefined);
});

test('the directory combines name and email search with the selected role without mutating membership order', () => {
  assert.deepEqual(directoryMatches(members, '', '  PRIYA rAo '), [admin]);
  assert.deepEqual(directoryMatches(members, 'staff', 'CREW@'), [staff]);
  assert.deepEqual(directoryMatches(members, 'owner', 'rao'), []);
  assert.deepEqual(directoryMatches(members, '', ''), [owner, admin, staff]);
});

test('portraits use the supplied identity and tolerate missing profile fields', () => {
  assert.equal(memberInitials(admin), 'PR');
  assert.equal(memberInitials(staff), 'C');
  assert.equal(memberName(staff), staff.email);
  assert.equal(memberInitials({}), '?');
  assert.equal(memberName({}), 'Team member');
});
