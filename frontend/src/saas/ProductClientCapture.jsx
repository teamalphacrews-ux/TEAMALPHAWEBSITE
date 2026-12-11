import { useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, BookOpen, Check, ChevronDown, Clapperboard, CreditCard, FileText, Moon, ReceiptText, Sun } from 'lucide-react';
import ProductPhonePreview from './ProductPhonePreview';
import ProductFullPhoneCapture from './ProductFullPhoneCapture';
import { hasOriginalPhoneCaptures, originalPhoneCapture, samplePhoneCapture } from './productPhoneCaptures';
import useProductPhoneWidth from './useProductPhoneWidth';
import { PRODUCT_BRAND } from './productBrandAssets';
import './productClientCapture.css';

const views = [
  { id: 'overview', label: 'Overview', caption: 'The client opens one private link for their quotation, invoice, payments and production updates.' },
  { id: 'quote', label: 'Quotation', caption: 'Clients review the proposal and see what was included when they accepted.' },
  { id: 'invoice', label: 'Invoice', caption: 'An invoice appears here once your studio reviews and issues it.' },
  { id: 'payments', label: 'Payments', caption: 'Your studio shares payment instructions and confirms receipts.' },
  { id: 'production', label: 'Production', caption: 'Clients see the progress and delivery details your studio chooses to publish.' },
];
const clientDestinations = [
  { id: 'quote', icon: FileText, title: 'Quotation', detail: 'Accepted' },
  { id: 'invoice', icon: ReceiptText, title: 'Invoice', detail: 'Issued' },
  { id: 'payments', icon: CreditCard, title: 'Payments', detail: 'Next instalment' },
  { id: 'production', icon: Clapperboard, title: 'Production', detail: 'In progress' },
];
const paymentMilestones = [
  ['Booking', '₹84,000', 'Received'],
  ['Before the event', '₹1,12,000', '4 Dec 2026'],
  ['Final delivery', '₹84,000', '3 Jan 2027'],
];

function ClientOverview({ onChoose }) {
  return <>
    <div className="sos-smart-demo-cover" aria-hidden="true" />
    <header className="sos-sample-heading"><h4>Anika &amp; Rohan</h4><p>Your wedding collection</p></header>
    <div className="sos-smart-demo-destinations">
      {clientDestinations.map(item => <button key={item.id} type="button" onClick={() => onChoose(item.id)}>
        <item.icon size={17} aria-hidden="true" />
        <span><strong>{item.title}</strong><small>{item.detail}</small></span>
      </button>)}
    </div>
  </>;
}

function ClientQuote() {
  return <>
    <header className="sos-sample-heading"><span className="sos-sample-tag is-confirmed"><Check size={14} aria-hidden="true" />Accepted</span><h4>Your wedding collection</h4><p>DEMO-Q-2026-001</p></header>
    <dl className="sos-sample-rows">
      <div><dt>Wedding photography</dt><dd>₹1,60,000</dd></div>
      <div><dt>Cinematic wedding film</dt><dd>₹1,00,000</dd></div>
      <div><dt>Fine art album</dt><dd>₹20,000</dd></div>
      <div className="sos-sample-total"><dt>Quote total</dt><dd>₹2,80,000</dd></div>
    </dl>
  </>;
}

function ClientInvoice() {
  return <>
    <header className="sos-sample-heading"><span className="sos-sample-tag">Issued</span><h4>Wedding invoice</h4><p>DEMO-INV-2026-001</p></header>
    <dl className="sos-sample-rows">
      <div><dt>Invoice total</dt><dd>₹2,80,000</dd></div>
      <div><dt>Booking payment received</dt><dd>₹84,000</dd></div>
      <div className="sos-sample-total"><dt>Balance due</dt><dd>₹1,96,000</dd></div>
    </dl>
    <div className="sos-sample-callout"><CreditCard size={18} aria-hidden="true" /><span><strong>Next instalment · ₹1,12,000</strong><small>Due 4 Dec 2026</small></span></div>
  </>;
}

function ClientPayments() {
  return <>
    <header className="sos-sample-heading"><h4>Payment schedule</h4><p>Anika &amp; Rohan</p></header>
    <dl className="sos-sample-rows">{paymentMilestones.map(([name, amount, detail]) => <div key={name}><dt>{name}<small>{detail}</small></dt><dd>{amount}</dd></div>)}</dl>
    <p className="sos-sample-note">Payment instructions appear once your studio adds its bank or UPI details.</p>
  </>;
}

function ClientProduction() {
  return <>
    <header className="sos-sample-heading"><h4>Production progress</h4><p>Updates from Luma Studio</p></header>
    <dl className="sos-sample-rows">
      <div><dt>Wedding photographs</dt><dd>In review</dd></div>
      <div><dt>Cinematic wedding film</dt><dd>Editing</dd></div>
      <div><dt>Album design</dt><dd>Delivered</dd></div>
    </dl>
    <p className="sos-sample-note">Your studio shares galleries and delivery links as each collection is ready.</p>
  </>;
}

const screens = { overview: ClientOverview, quote: ClientQuote, invoice: ClientInvoice, payments: ClientPayments, production: ClientProduction };

const originalViews = [
  { id: 'client-link', label: 'Overview' },
  { id: 'client-details', label: 'Details' },
];

function matchingOriginalCapture(screen, theme) {
  const capture = originalPhoneCapture(screen, theme);
  return capture?.theme === theme ? capture : null;
}

function OriginalClientCapture() {
  const [view, setView] = useState('client-link');
  const [theme, setTheme] = useState('dark');
  const availableViews = originalViews.filter(item => ['light', 'dark'].some(value => matchingOriginalCapture(item.id, value)));
  const currentView = availableViews.find(item => item.id === view) || availableViews[0];
  const availableThemes = currentView ? ['light', 'dark'].filter(value => matchingOriginalCapture(currentView.id, value)) : [];
  const currentTheme = availableThemes.includes(theme) ? theme : availableThemes[0];
  const capture = currentView && matchingOriginalCapture(currentView.id, currentTheme);

  function moveTab(event) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = availableViews.indexOf(currentView);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? availableViews.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : availableViews.length - 1)) % availableViews.length;
    setView(availableViews[next].id);
    event.currentTarget.querySelectorAll('[role="tab"]')[next]?.focus();
  }

  if (!capture) return <InteractiveClientCapture />;

  return <div className="sos-smart-demo sos-smart-demo-original" data-motion-unit="client-preview" data-capture-source="original">
    <div className="sos-smart-demo-controls">
      <div className="sos-smart-demo-tabs" role="tablist" aria-label="Client Smart Link views" onKeyDown={moveTab}>
        {availableViews.map(item => <button key={item.id} type="button" role="tab" id={'original-client-tab-' + item.id}
          aria-selected={currentView.id === item.id} tabIndex={currentView.id === item.id ? 0 : -1}
          aria-controls="original-client-capture-panel" onClick={() => setView(item.id)}>{item.label}</button>)}
      </div>
      <label className="sos-smart-demo-select">
        <select aria-label="Client Smart Link view" aria-controls="original-client-capture-panel" value={currentView.id} onChange={event => setView(event.target.value)}>
          {availableViews.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <ChevronDown size={16} aria-hidden="true" />
      </label>
      {availableThemes.length > 1 ? <div className="sos-smart-demo-themes" role="group" aria-label="Client preview appearance">
        {availableThemes.map(value => <button key={value} type="button" aria-pressed={currentTheme === value} onClick={() => setTheme(value)}>
          {value === 'dark' ? <Moon size={14} aria-hidden="true" /> : <Sun size={14} aria-hidden="true" />}{value === 'dark' ? 'Dark' : 'Day'}
        </button>)}
      </div> : <span className="sos-smart-demo-fixed-theme">{currentTheme === 'dark' ? 'Dark capture' : 'Day capture'}</span>}
    </div>
    <div id="original-client-capture-panel" className="sos-smart-demo-panel" role="tabpanel" tabIndex={0} aria-labelledby={'original-client-tab-' + currentView.id}>
      <ProductFullPhoneCapture capture={capture} />
    </div>
    <div className="sos-smart-demo-caption">
      <p aria-live="polite">{currentView.label} · Original iPhone screenshot</p>
    </div>
    <a className="sos-smart-demo-guide" href="/studio-os/docs/client-guide"><BookOpen size={16} aria-hidden="true" />Read the client guide<ArrowUpRight size={15} aria-hidden="true" /></a>
  </div>;
}

function InteractiveClientCapture() {
  const phone = useProductPhoneWidth();
  const [view, setView] = useState('overview');
  const [theme, setTheme] = useState('dark');
  const panelRef = useRef(null);
  const currentView = views.find(item => item.id === view);
  const Screen = screens[view];

  function moveTab(event) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = views.indexOf(currentView);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? views.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : views.length - 1)) % views.length;
    setView(views[next].id);
    event.currentTarget.querySelectorAll('[role="tab"]')[next]?.focus();
  }

  function chooseInsidePhone(next) {
    setView(next);
    panelRef.current?.focus({ preventScroll: true });
  }

  return <div className="sos-smart-demo" data-motion-unit="client-preview">
    <div className="sos-smart-demo-controls">
      <div className="sos-smart-demo-tabs" role="tablist" aria-label="Client Smart Link views" onKeyDown={moveTab}>
        {views.map(item => <button key={item.id} type="button" role="tab" id={'client-demo-tab-' + item.id} aria-selected={view === item.id} tabIndex={view === item.id ? 0 : -1} aria-controls="client-capture-panel" onClick={() => setView(item.id)}>{item.label}</button>)}
      </div>
      <label className="sos-smart-demo-select">
        <select aria-label="Client Smart Link view" aria-controls="client-capture-panel" value={view} onChange={event => setView(event.target.value)}>
          {views.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <ChevronDown size={16} aria-hidden="true" />
      </label>
      <div className="sos-smart-demo-themes" role="group" aria-label="Client preview appearance">
        {['light', 'dark'].map(value => <button key={value} type="button" aria-pressed={theme === value} onClick={() => setTheme(value)}>
          {value === 'dark' ? <Moon size={14} aria-hidden="true" /> : <Sun size={14} aria-hidden="true" />}{value === 'dark' ? 'Dark' : 'Day'}
        </button>)}
      </div>
    </div>
    <div ref={panelRef} id="client-capture-panel" className="sos-smart-demo-panel" role="tabpanel" tabIndex={0} aria-labelledby={'client-demo-tab-' + view}>
      {phone ? <ProductFullPhoneCapture capture={samplePhoneCapture(
        view === 'overview' ? 'client-smart-link' : `client-smart-link-${view}`,
        theme, `Client Smart Link · ${currentView.label}`,
      )} /> : <ProductPhonePreview title="Client Smart Link" theme={theme}>
        <div className="sos-smart-demo-brand">
          <img src={PRODUCT_BRAND.symbol} width="24" height="24" alt="" loading="lazy" decoding="async" />
          <span><strong>Luma Studio</strong><small>Client Smart Link</small></span>
        </div>
        {view !== 'overview' && <button className="sos-smart-demo-back" type="button" onClick={() => chooseInsidePhone('overview')}><ArrowLeft size={15} aria-hidden="true" />Overview</button>}
        <Screen onChoose={chooseInsidePhone} />
      </ProductPhonePreview>}
    </div>
    <div className="sos-smart-demo-caption">
      <p aria-live="polite">{currentView.caption}</p>
      <span>Fictional sample project</span>
    </div>
    <a className="sos-smart-demo-guide" href="/studio-os/docs/client-guide"><BookOpen size={16} aria-hidden="true" />Read the client guide<ArrowUpRight size={15} aria-hidden="true" /></a>
  </div>;
}

export default function ProductClientCapture() {
  return hasOriginalPhoneCaptures ? <OriginalClientCapture /> : <InteractiveClientCapture />;
}
