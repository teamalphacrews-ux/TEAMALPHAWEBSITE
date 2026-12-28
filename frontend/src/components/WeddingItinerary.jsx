import { Camera, CalendarDays, Clock3, MapPin, PencilLine } from 'lucide-react';
import { conflicts, downloadWeddingCalendar } from '../utils/weddingPlanner';
import './weddingItinerary.css';

const day = new Intl.DateTimeFormat('en-IN', { day:'numeric', weekday:'short', month:'short', year:'numeric', timeZone:'UTC' });
export function WeddingItinerary({ events, heading, edit }) {
  const overlap = conflicts(events);
  return <div className="sx-itinerary">
    <b className="sx-itinerary-heading">{heading}</b>
    {events.map((row,i) => <div key={row.key || i} className="sx-itinerary-entry">
      {events[i-1]?.date !== row.date && <time dateTime={row.date}>{day.format(new Date(row.date + 'T00:00:00Z'))}</time>}
      <div className="sx-itinerary-event">
        <div className="sx-itinerary-title"><b>{row.title}</b>
          {edit && <button type="button" aria-label={'Edit ' + row.title} onClick={() => edit(i)}>
            <PencilLine size={15} aria-hidden="true"/> Edit</button>}
        </div>
        <div><Clock3/><span>{row.start} – {row.end}{row.overnight ? ' (next day)' : ''}</span></div>
        <div><MapPin/><span>{row.venue}</span></div>
        {row.shots && <div><Camera/><span>{row.shots}</span></div>}
        {overlap.has(i) && <small>Overlaps another event. Check coverage with the studio.</small>}
      </div>
    </div>)}
  </div>;
}

export function ConfirmedWeddingPlan({ plan, client = false }) {
  if (!plan.confirmed.length) return null;
  return <div className="sx-wedding-confirmed">
    <WeddingItinerary events={plan.confirmed} heading="Confirmed schedule"/>
    <button type="button" className={client ? 'cp-button secondary' : 'studio-button'}
      onClick={() => downloadWeddingCalendar(plan)}><CalendarDays aria-hidden="true" size={17}/>Download calendar</button>
    <small>Import the .ics file into your calendar. It includes names of events, times and venues only. Check for duplicates when importing changes.</small>
  </div>;
}
