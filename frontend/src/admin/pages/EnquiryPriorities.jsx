import { ArrowUpRight, CalendarClock } from 'lucide-react';
import { enquiryPriorities } from '../components/studio/enquiryPriorities';

export default function EnquiryPriorities({ leads, all, today, timezone, onSelect }) {
  const rows = enquiryPriorities(leads, all, today, timezone);
  return <section className="sx-enquiry-queue" aria-label="Enquiries in priority order">
    <p>Overdue follow-ups come first, then today’s calls, shoots requested within a week and new enquiries.</p>
    <ol>
      {rows.map(({ lead, rank, reason, overlap, target }) => <li key={lead._id}>
        <button type="button" onClick={() => onSelect(lead)}>
          <span><strong>{lead.name}</strong>
            <small>{[lead.eventType, lead.source].filter(Boolean).join(' · ')}</small>
          </span>
          <span>
            <span className="sx-queue-reason" data-overdue={rank === 0}>{reason}
              {rank === 5 && ' · ' + new Date(target).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}</span>
            {overlap && <small><CalendarClock size={14} aria-hidden="true"/>Another booking on this date. Check crew availability.</small>}
          </span>
          <ArrowUpRight size={17} aria-hidden="true"/>
        </button>
      </li>)}
    </ol>
  </section>;
}
