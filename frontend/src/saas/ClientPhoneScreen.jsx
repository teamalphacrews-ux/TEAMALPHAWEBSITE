import { createElement, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, ChevronRight, FileText, FolderOpen, Receipt, Wallet } from 'lucide-react';
import SmartLinkGift from '../pages/SmartLinkGift';
import { SmartLinkHeader, SmartLinkOverview } from '../pages/SmartLinkOverview';
import { clientDate, clientMoney } from '../utils/clientProjectData';
import { deliveries, instalments, sampleQuote, sampleSummary, services } from './clientPhoneSample';
import appearanceStyles from './visionAppearance.css?inline';
import giftStyles from '../pages/smartLinkGift.css?inline';
import projectStyles from './clientPhoneProject.css?inline';
import demoStyles from './clientPhoneScreen.css?inline';

// Only bundled styles go into this local document. The React portal below
// owns the controls. WebKit suppresses their events in a script-disabled frame.
const phoneDocument = `<!doctype html><html lang="en"><head><title>Sample Client Smart Link</title>
  <link rel="stylesheet" href="/fonts/vision.css">
  <style>${appearanceStyles}\n${giftStyles}\n${projectStyles}\n${demoStyles}</style>
  </head><body></body></html>`;

const { quotation, invoice, production } = sampleSummary;
const details = {
  quotation: {
    label: 'Your quotation', Icon: FileText, status: 'Accepted', number: quotation.number,
    rows: services.map(([title, price]) => [title, clientMoney(price)]),
    total: ['Total', clientMoney(quotation.total)],
    next: 'invoice', action: 'View invoice',
  },
  invoice: {
    label: 'Your invoice', Icon: Receipt, status: 'Issued', number: invoice.number,
    rows: [['Invoice total', clientMoney(invoice.total)], ['Received', clientMoney(invoice.paid)]],
    total: ['Balance due', clientMoney(invoice.balance)],
    next: 'payments', action: 'View payment schedule',
  },
  payments: {
    label: 'Payments & schedule', Icon: Wallet, status: 'Scheduled',
    rows: instalments.map(item => [item.label, clientMoney(item.amountPaise / 100), clientDate(item.dueDate) + ' · ' + item.state]),
    total: ['Balance due', clientMoney(invoice.balance)],
    next: 'delivery', action: 'Check delivery updates',
  },
  delivery: {
    label: 'Post-production & delivery', Icon: FolderOpen,
    status: production.completed + ' of ' + production.total + ' complete',
    rows: deliveries.map(item => [item.title, item.stage, clientDate(item.dueDate)]),
    total: ['Progress', production.completionPercent + '%'],
    next: 'overview', action: 'Back to overview',
  },
};
const order = ['overview', ...Object.keys(details)];

function ProjectDetails({ section, onSection }) {
  if (section === 'overview') return <div className="demo-sections">
    {Object.entries(details).map(([id, { Icon, label, status }]) =>
      <button type="button" key={id} onClick={() => onSection(id)}>
        {createElement(Icon, { size: 18, 'aria-hidden': true })}
        <span>{label}<small>{status}</small></span>
        <ChevronRight size={17} aria-hidden="true"/>
      </button>)}
  </div>;

  const { label, number, status, rows, total, action, next } = details[section];
  return <>
    <button type="button" className="demo-back" onClick={() => onSection('overview')}>
      <ArrowLeft size={17} aria-hidden="true"/>Overview
    </button>
    <section className="demo-sheet">
      <small>{number && number + ' · '}{status}</small>
      <h1 tabIndex={-1}>{label}</h1>
      <p>{sampleQuote.clientName}</p>
      <dl>
        {rows.map(([title, value, note]) =>
          <div key={title}><dt>{title}{note && <small>{note}</small>}</dt><dd>{value}</dd></div>)}
        <div><dt>{total[0]}</dt><dd>{total[1]}</dd></div>
      </dl>
      <button type="button" className="sl-primary" onClick={() => onSection(next)}>
        {action}<ArrowRight size={17} aria-hidden="true"/>
      </button>
    </section>
  </>;
}

function Sample({ mode, onModeChange, section, onSection, onEnter }) {
  const root = useRef(null);
  const gesture = useRef(null);
  const previous = useRef(section);
  useLayoutEffect(() => {
    const el = root.current;
    el.scrollTop = 0;
    if (section === 'gift' && previous.current !== 'gift') {
      el.querySelector('.sl-gift-open')?.focus({ preventScroll: true });
    } else if (section !== 'gift' && el.ownerDocument.hasFocus()) {
      el.querySelector('h1')?.focus({ preventScroll: true });
    }
    previous.current = section;
  }, [section]);

  function swipe(event) {
    const start = gesture.current;
    gesture.current = null;
    if (!start || section === 'gift' || event.touches.length) return;
    const end = event.changedTouches[0];
    const dx = start.clientX - end.clientX;
    if (Math.abs(dx) > Math.max(45, 1.6 * Math.abs(start.clientY - end.clientY))) {
      onSection(order[(order.indexOf(section) + Math.sign(dx) + order.length) % order.length]);
    }
  }

  return <div ref={root} className="client-project cp-dashboard studio-client-glass studio-client-radiance"
    data-theme={mode} data-vision-mode={mode}
    onTouchStart={event => { gesture.current = event.touches.length === 1 ? event.touches[0] : null; }}
    onTouchEnd={swipe}>
    {section === 'gift' ?
      <SmartLinkGift quote={sampleQuote} storageKey={null} onEnter={onEnter}/> :
      <>
        <SmartLinkHeader studio={sampleQuote.studio} appearance={mode} onChange={onModeChange}/>
        <main className="cp-main">
          {section === 'overview' && <SmartLinkOverview quote={sampleQuote} summary={sampleSummary}
            appearance={mode} openSection={onSection} money={clientMoney}
            paymentAction="View payment schedule" onPay={() => onSection('payments')} />}
          <ProjectDetails section={section} onSection={onSection}/>
          <p className="demo-note">Sample project · Payments are disabled</p>
        </main>
      </>}
  </div>;
}

export default function ClientPhoneScreen(props) {
  const [target, setTarget] = useState(null);
  return <>
    <iframe title="Interactive Client Smart Link demo" srcDoc={phoneDocument}
      onLoad={event => setTarget(event.currentTarget.contentDocument.body)}/>
    {target && createPortal(<Sample {...props}/>, target)}
  </>;
}
