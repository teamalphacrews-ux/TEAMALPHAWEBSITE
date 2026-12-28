import { Clock3, MapPin, ClipboardCheck } from 'lucide-react';
import './crewCallSheet.css';

export default function CrewCallSheet({ sheet }) {
  return <article className="sx-call-sheet" aria-label="Crew call sheet">
    <header>
      <span>CREW CALL SHEET</span>
      <h1>{sheet.title}</h1>
    </header>
    <dl>
      <div><dt><Clock3 aria-hidden="true" size={18} />Call time</dt><dd>{sheet.timing}</dd></div>
      <div><dt><MapPin aria-hidden="true" size={18} />Meeting point</dt><dd>{sheet.place}</dd></div>
      <div><dt><ClipboardCheck aria-hidden="true" size={18} />Assignment</dt><dd>{sheet.duties}</dd></div>
    </dl>
    {sheet.expiresAt && <footer>Read only · Link expires {new Date(sheet.expiresAt).toLocaleString('en-IN', {
      day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short',
    })}</footer>}
  </article>;
}
