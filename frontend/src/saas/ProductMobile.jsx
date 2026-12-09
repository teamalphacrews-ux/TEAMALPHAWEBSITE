import { useState } from 'react';
import { ArrowUpRight, Banknote, CalendarDays, Check, CheckCheck, FileText, Link2, MapPin, Plus, Wallet } from 'lucide-react';
import ProductPhonePreview from './ProductPhonePreview';
import ProductMobileGallery from './ProductMobileGallery';
import { mobileStages } from './productMobileStages';
import { hasOriginalPhoneCaptures } from './productPhoneCaptures';
import useProductPhoneWidth from './useProductPhoneWidth';
import './productMobile.css';

const paymentSchedule = [
  ['On booking', '₹45,000'],
  ['Before the wedding', '₹90,000'],
  ['On final delivery', '₹45,000'],
];

function PhoneProject() {
  return <>
    <header className="sos-sample-heading"><h4>New project</h4><p>Wedding photography</p></header>
    <dl className="sos-sample-fields">
      <div><dt>Client</dt><dd>Anika &amp; Rohan</dd></div>
      <div><dt><CalendarDays size={14} aria-hidden="true" />Event date</dt><dd>8 Nov 2026</dd></div>
      <div><dt><MapPin size={14} aria-hidden="true" />City</dt><dd>Bengaluru</dd></div>
      <div><dt>Venue</dt><dd>Sample Garden</dd></div>
      <div><dt>Next follow-up</dt><dd>Discuss the collection<small>Tomorrow, 10:00 AM</small></dd></div>
    </dl>
    <span className="sos-sample-action"><Plus size={17} aria-hidden="true" />Create project</span>
  </>;
}

function PhoneQuote() {
  return <>
    <header className="sos-sample-heading">
      <span className="sos-sample-tag">Draft quote</span>
      <h4>The wedding collection</h4><p>Prepared for Anika &amp; Rohan</p>
    </header>
    <div className="sos-sample-callout"><FileText size={18} aria-hidden="true" /><span><strong>Wedding essentials</strong><small>Saved collection</small></span></div>
    <dl className="sos-sample-rows">
      <div><dt>Wedding coverage<small>Two events</small></dt><dd>₹1,60,000</dd></div>
      <div><dt>Album collection<small>One signature album</small></dt><dd>₹30,000</dd></div>
      <div><dt>Collection discount</dt><dd>−₹10,000</dd></div>
      <div className="sos-sample-total"><dt>Total</dt><dd>₹1,80,000</dd></div>
    </dl>
    <span className="sos-sample-action"><Link2 size={16} aria-hidden="true" />Share quote link</span>
  </>;
}

function PhoneInvoice() {
  return <>
    <header className="sos-sample-heading">
      <span className="sos-sample-tag">Draft invoice</span>
      <h4>Review invoice</h4><p>Anika &amp; Rohan · DEMO-001</p>
    </header>
    <div className="sos-sample-callout"><CheckCheck size={18} aria-hidden="true" /><span><strong>Quote accepted</strong><small>Next step is studio review</small></span></div>
    <dl className="sos-sample-rows">
      {paymentSchedule.map(([label, amount]) => <div key={label}><dt>{label}</dt><dd>{amount}</dd></div>)}
      <div className="sos-sample-total"><dt>Invoice total</dt><dd>₹1,80,000</dd></div>
    </dl>
    <span className="sos-sample-action"><Check size={17} aria-hidden="true" />Review &amp; issue invoice</span>
  </>;
}

function PhonePayment() {
  return <>
    <header className="sos-sample-heading">
      <span className="sos-sample-tag"><Link2 size={14} aria-hidden="true" />Client Smart Link</span>
      <h4>Booking payment</h4><p>Anika &amp; Rohan</p>
    </header>
    <div className="sos-sample-amount"><strong>₹45,000</strong><small>of ₹1,80,000 project total</small></div>
    <ul className="sos-sample-icon-list">
      <li><Wallet size={19} aria-hidden="true" /><span><strong>Pay by UPI</strong><small>Studio-provided UPI details</small></span></li>
      <li><Banknote size={19} aria-hidden="true" /><span><strong>Bank transfer</strong><small>Studio-provided account details</small></span></li>
    </ul>
    <p className="sos-sample-note">Your studio confirms the receipt and updates the balance.</p>
  </>;
}

const screens = { create: PhoneProject, quote: PhoneQuote, invoice: PhoneInvoice, collect: PhonePayment };

export default function ProductMobile() {
  const phone = useProductPhoneWidth();
  const [active, setActive] = useState('create');
  const stage = mobileStages.find(item => item.id === active);
  const Screen = screens[active];

  function moveTab(event) {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const current = mobileStages.findIndex(item => item.id === active);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? mobileStages.length - 1 : (current + (['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : mobileStages.length - 1)) % mobileStages.length;
    setActive(mobileStages[next].id);
    event.currentTarget.querySelectorAll('[role="tab"]')[next]?.focus();
  }

  if (phone || hasOriginalPhoneCaptures) return <ProductMobileGallery />;

  return <section className="sos-mobile-section" id="on-the-go" aria-labelledby="sos-mobile-title">
    <div className="sos-container sos-mobile-layout">
      <div className="sos-mobile-copy">
        <h2 id="sos-mobile-title">Create. Quote. Invoice. <span>Collect.</span> On the go.</h2>
        <p>Your business doesn’t pause when you leave the desk. Move the next project forward from your mobile browser, whether you work solo or lead a crew.</p>
      </div>
      <div className="sos-mobile-tabs" role="tablist" aria-label="Explore the mobile studio workflow" onKeyDown={moveTab}>
        {mobileStages.map(item => <button type="button" key={item.id} role="tab" id={'sos-mobile-tab-' + item.id} tabIndex={active === item.id ? 0 : -1} aria-selected={active === item.id} aria-controls="sos-mobile-panel" onClick={() => setActive(item.id)}>
          <item.icon size={17} aria-hidden="true" /><span>{item.label}</span>
        </button>)}
      </div>
      <div className="sos-mobile-selection-summary" id="sos-mobile-selection-summary">
        <p>{stage.moment}</p>
        <h3>{stage.title}</h3>
      </div>
      <div data-motion-unit="mobile-device" className="sos-mobile-stage" id="sos-mobile-panel" role="tabpanel" tabIndex={0} aria-labelledby={'sos-mobile-tab-' + active} aria-describedby="sos-mobile-selection-summary">
        <ProductPhonePreview key={active} title={active === 'collect' ? 'Client Smart Link' : 'Studio X OS'}><Screen /></ProductPhonePreview>
        <p className="sos-mobile-preview-label">Sample workflow · Mobile browser</p>
      </div>
      <div className="sos-mobile-benefit">
        <p>{stage.copy}</p>
        <a className="sos-text-link" href="#smart-link">See the client side<ArrowUpRight size={16} aria-hidden="true" /></a>
      </div>
    </div>
  </section>;
}
