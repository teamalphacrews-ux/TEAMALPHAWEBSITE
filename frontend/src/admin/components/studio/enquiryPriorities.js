import { deadlineDay, studioDayKey } from '../../../utils/studioTime.js';
import { enquiryFollowUp } from '../../../utils/enquiryWorkflow.js';

const dayNumber = day => Date.parse(day + 'T00:00:00Z') / 86400000;
const byDay = (a, b) => (a || '9999-12-31').localeCompare(b || '9999-12-31');

// Every reason comes from an enquiry the viewer already has permission to see.
// A date match is a prompt to check staffing, never a booking decision.
export function enquiryPriorities(filtered, all, today, timezone) {
  const booked = new Set(all.filter(lead => lead.status === 'Converted')
    .map(lead => deadlineDay(lead.eventDate, timezone)).filter(Boolean));
  const day = dayNumber(today);
  return filtered.map(lead => {
    const follow = enquiryFollowUp(lead, today, timezone);
    const opened = studioDayKey(lead.createdAt, timezone);
    const event = deadlineDay(lead.eventDate, timezone);
    const until = dayNumber(event) - day;
    const open = !['Converted', 'Archived'].includes(lead.status);
    const overlap = open && until >= 0 && booked.has(event);
    const make = (rank, reason, target) => ({ lead, rank, reason, target, opened, overlap });
    if (!open) return make(6, lead.status === 'Converted' ? 'Booked' : 'Archived');
    if (follow.timing === 'overdue') {
      const days = day - dayNumber(follow.day);
      return make(0, 'Follow-up overdue by ' + days + (days === 1 ? ' day' : ' days'), follow.day);
    }
    if (follow.timing === 'today') return make(1, 'Follow up today', event);
    if (until >= 0 && until <= 7) return make(2, until === 0 ? 'Shoot requested for today' :
      until === 1 ? 'Shoot requested for tomorrow' : 'Shoot requested in ' + until + ' days', event);
    if (!lead.status || lead.status === 'New') return make(3, 'New enquiry · Review request', opened);
    if (!follow.day) return make(4, 'No follow-up scheduled', event);
    return make(5, 'Follow-up scheduled', follow.day);
  }).sort((a, b) => a.rank - b.rank || byDay(a.target, b.target) ||
    byDay(a.opened, b.opened) || String(a.lead._id).localeCompare(String(b.lead._id)));
}
