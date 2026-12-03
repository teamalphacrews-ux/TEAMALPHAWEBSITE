import { enquiryFollowUp } from '../../../utils/enquiryWorkflow.js';
import { LEAD_STATUSES, matchesLead, matchesLeadStage } from './leadUtils.js';

export const registerStages = ['All', 'Active', 'Attention', ...LEAD_STATUSES];

function compareDates(first, second, direction = 1) {
  const a = Date.parse(first), b = Date.parse(second);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Number(Number.isFinite(b)) - Number(Number.isFinite(a));
  return direction * (a - b);
}

export function buildEnquiryRegister(leads, { query = '', status = 'All', sort = 'newest', today, timezone } = {}) {
  const search = query.trim().toLowerCase();
  const stageCounts = Object.fromEntries(registerStages.map(stage => [stage, 0]));
  stageCounts.All = leads.length;
  const followUps = new Map();
  const filtered = [];
  let openValue = 0;

  for (const lead of leads) {
    const followUp = enquiryFollowUp(lead, today, timezone);
    followUps.set(lead, followUp);
    const stage = lead.status || 'New';
    const active = matchesLeadStage(lead, 'Active');
    const attention = active && (stage === 'New' || followUp.timing === 'overdue' || followUp.timing === 'today');
    if (LEAD_STATUSES.includes(stage)) stageCounts[stage]++;
    if (attention) stageCounts.Attention++;
    if (active) {
      stageCounts.Active++;
      openValue += Number(lead.totalAmount) || 0;
    }
    if (status === 'Attention' ? !attention : !matchesLeadStage(lead, status)) continue;
    if (!search || matchesLead(lead, search) || [lead.projectName, lead.quotationNumber].some(value => String(value || '').toLowerCase().includes(search))) {
      filtered.push(lead);
    }
  }

  const followUpFor = lead => followUps.get(lead);
  filtered.sort((a, b) => {
    if (sort === 'followup') {
      const first = followUpFor(a), second = followUpFor(b);
      const hasFirst = Boolean(first.day) && first.timing !== 'inactive';
      const hasSecond = Boolean(second.day) && second.timing !== 'inactive';
      if (!hasFirst || !hasSecond) return Number(hasSecond) - Number(hasFirst);
      return first.day.localeCompare(second.day);
    }
    if (sort === 'name') return (a.name || '').localeCompare(b.name || '');
    if (sort === 'value') return (Number(b.totalAmount) || 0) - (Number(a.totalAmount) || 0);
    if (sort === 'event') return compareDates(a.eventDate, b.eventDate);
    return compareDates(a.createdAt, b.createdAt, sort === 'oldest' ? 1 : -1);
  });
  return { filtered, stageCounts, openValue, followUpFor };
}
