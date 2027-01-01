import { internationalWhatsAppPhone } from '../../../utils/whatsappData.js';

const normalized = value => String(value || '').trim().toLowerCase();

export function crewPermission(member, form, role, selection) {
  const saved = !!member?.whatsappAssignmentConsentAt && !member.whatsappAssignmentRevokedAt;
  const samePerson = saved && normalized(member.name) === normalized(form.name) &&
    normalized(member.email) === normalized(form.email) &&
    internationalWhatsAppPhone(member.phone) === internationalWhatsAppPhone(form.phone);
  const eligible = form.status === 'Active' && !!internationalWhatsAppPhone(form.phone);
  const granted = eligible && samePerson;
  const canGrant = role === 'owner';
  const canRevoke = canGrant || role === 'admin';
  const checked = selection === undefined ? granted : selection === true && eligible && (canGrant || granted);
  const patch = {};
  if (canGrant && checked && !granted) patch.whatsappAssignmentConsent = true;
  if (canRevoke && saved && !checked) patch.whatsappAssignmentConsent = false;
  return { visible: canGrant || (canRevoke && saved), checked, eligible, editable: eligible && (canGrant || granted), saved, patch };
}
