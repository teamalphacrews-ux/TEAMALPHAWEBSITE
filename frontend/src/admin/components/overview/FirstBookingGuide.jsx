import { ArrowRight, ArrowUpRight, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import './firstBookingGuide.css';

const steps = [
  ['/admin/crm?new=1', 'Add an enquiry', 'Save the date and client details.'],
  ['/admin/quotations?new=1', 'Prepare a quote', 'Choose coverage and set a price.'],
  ['/admin/calendar?new=1', 'Schedule a shoot', 'Reserve the confirmed time.'],
];

export default function FirstBookingGuide({ dismiss }) {
  return <section className="sx-desk-card sx-first-booking" aria-labelledby="first-booking-title">
    <div className="sx-first-heading">
      <h2 id="first-booking-title">Your first booking</h2>
      <button type="button" aria-label="Dismiss first booking guide" onClick={dismiss}><X size={18} aria-hidden="true" /></button>
    </div>
    <ol>
      {steps.map(([path, title, detail], i) => <li key={path}>
        <Link to={path}>
          <span className="sx-first-number" aria-hidden="true">{i + 1}</span>
          <span><strong>{title}</strong><small>{detail}</small></span>
          <ArrowRight size={17} aria-hidden="true" />
        </Link>
      </li>)}
    </ol>
    <a href="/#product-demo" target="_blank" rel="noopener noreferrer">
      Explore a sample wedding <ArrowUpRight size={15} aria-hidden="true" />
    </a>
  </section>;
}
