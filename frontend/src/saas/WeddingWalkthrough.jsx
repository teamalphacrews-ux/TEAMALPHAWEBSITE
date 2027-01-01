import { useLayoutEffect, useReducer, useRef } from 'react';
import { ArrowLeft, ArrowRight, Check, RotateCcw, X } from 'lucide-react';
import { clientDate } from '../utils/clientProjectData';
import { sampleQuote, sampleSummary, services } from './clientPhoneSample';
import { albumItem, changeWedding, firstStep, portraits, weddingSummary } from './weddingSample';
import './weddingWalkthrough.css';

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const amount = paise => money.format(paise / 100);
const steps = ['Enquiry', 'Booking', 'Payment', 'Delivery'];
const screens = {
  enquiry: {
    step: 0, title: 'What would you quote?',
    copy: '“We’d love photos and a film of our wedding. How much would it cost to add an album?”',
    action: 'Share sample quote', next: 'quote',
  },
  quote: {
    step: 1, title: 'Review the quote as the couple',
    copy: 'Anika and Rohan open ' + sampleQuote.documentNumber + ' on their Smart Link. Accept the package to see what changes in the studio.',
    action: 'Accept sample quote', next: 'draft',
  },
  draft: {
    step: 2, title: 'Wedding booked',
    copy: 'Acceptance created draft invoice ' + sampleSummary.invoice.number + '. Review the instalments before the couple can see them.',
    action: 'Issue sample invoice', next: 'issued',
  },
  issued: {
    step: 2, title: 'Record the booking advance',
    copy: 'The couple can now see their invoice. The full amount stays outstanding until you confirm their transfer.',
    action: 'Record payment', next: 'received',
  },
  received: {
    step: 3, title: 'Share the first portraits',
    copy: 'The studio has received the advance. After the wedding, publish the finished portraits while the team edits the film.',
    action: 'Publish sample portraits', next: 'published',
  },
  published: {
    step: 3, title: 'The couple’s Smart Link',
    copy: 'Anika and Rohan can now see their first portraits, the amount they’ve paid and their next instalment.',
    action: 'Start over', next: 'reset',
  },
};

function SampleRows({ state, change }) {
  const { phase, album } = state;
  const { items, total, schedule, paid, balance, delivered } = weddingSummary(state);
  const packageRows = phase === 'enquiry' || phase === 'quote';
  const showDelivery = phase === 'received' || delivered;
  return <div className="ws-rows">
    {packageRows ? (phase === 'enquiry' ? services : items).map(item => {
      const [name, value] = item;
      return phase === 'enquiry' && item === albumItem
        ? <label key={name}>
          <input type="checkbox" checked={album} onChange={() => change('album')}/>{name}
          <strong>{!album && '+'}{amount(value * 100)}</strong>
        </label>
        : <div key={name}><span>{name}</span><strong>{amount(value * 100)}</strong></div>;
    }) : showDelivery ? <>
      <div><span>{portraits.title}</span><strong>{delivered ? 'Delivered' : 'Ready'}</strong></div>
      <div><span>Advance received</span><strong>{amount(paid)}</strong></div>
      <div><span>Next instalment<small>{clientDate(schedule[1].dueDate)}</small></span><strong>{amount(schedule[1].amount)}</strong></div>
    </> : schedule.map(({ label, amount: value, dueDate }) =>
      <div key={label}><span>{label}<small>{clientDate(dueDate)}</small></span><strong>{amount(value)}</strong></div>)}
    <div className="ws-total" aria-live="polite" aria-atomic="true">
      <span>{packageRows ? 'Quote total' : phase === 'draft' ? 'Invoice total' : 'Balance due'}</span>
      <strong>{amount(packageRows ? total : balance)}</strong>
    </div>
  </div>;
}

export default function WeddingWalkthrough({ close }) {
  const [state, change] = useReducer(changeWedding, firstStep);
  const root = useRef(null);
  const title = useRef(null);
  const screen = screens[state.phase];
  useLayoutEffect(() => {
    title.current.focus({ preventScroll: true });
    root.current.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [state.phase]);

  return <section className="ws-sample" ref={root} id="sample-wedding" aria-label="Sample wedding walkthrough">
    <header>
      <strong>{sampleQuote.clientName} <span>Sample wedding</span></strong>
      <button type="button" onClick={close} aria-label="Close sample wedding"><X size={20} aria-hidden="true"/></button>
    </header>
    <ol aria-label="Booking progress">{steps.map((step, index) =>
      <li key={step} aria-current={screen.step === index ? 'step' : undefined} data-done={index < screen.step}>
        {index < screen.step && <Check size={15} aria-hidden="true"/>}{step}
      </li>)}</ol>
    <div className="ws-body">
      <div className="ws-copy">
        <h3 ref={title} tabIndex={-1}>{screen.title}</h3>
        <p>{screen.copy}</p>
      </div>
      <SampleRows state={state} change={change}/>
    </div>
    <footer>
      <span>Practice only. Nothing is sent or charged.</span>
      <div>
        {state.phase !== 'enquiry' && <button type="button" onClick={() => change('back')}>
          <ArrowLeft aria-hidden="true" size={17}/>Back
        </button>}
        <button className="ws-action" type="button" onClick={() => change(screen.next)}>
          {screen.action}{state.phase === 'published' ? <RotateCcw size={17} aria-hidden="true"/> : <ArrowRight size={17} aria-hidden="true"/>}
        </button>
      </div>
    </footer>
  </section>;
}
