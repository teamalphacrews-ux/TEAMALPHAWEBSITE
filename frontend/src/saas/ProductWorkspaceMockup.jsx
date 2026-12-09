import { createElement } from 'react';
import { ArrowDownLeft, ArrowUpRight, CalendarDays, Camera, CircleCheck, Clapperboard, FileText, Folder, LayoutGrid, ListTodo, Search, UsersRound, Wallet } from 'lucide-react';
import ProductDeviceMockup from './ProductDeviceMockup';
import { PRODUCT_BRAND } from './productBrandAssets';
import './productWorkspaceMockup.css';

const destinations = [
  ['Overview', LayoutGrid], ['Enquiries', ArrowDownLeft], ['Projects', Folder],
  ['Tasks', ListTodo], ['Calendar', CalendarDays], ['Finance', Wallet],
];

const mockups = {
  overview: {
    title: 'Overview', heading: 'Good morning, Studio', subtitle: 'Here’s what’s happening at Luma Studio.',
    metrics: [['Projects', '3'], ['Open tasks', '4'], ['Sessions this week', '2']],
    label: 'Where the work stands',
    records: [
      ['Confirm the shoot timeline', 'Anika & Rohan · Wedding', 'In progress'],
      ['Share engagement collection', 'Meera & Arjun', 'To do'],
      ['Review the wedding film', 'Anika & Rohan · Wedding', 'In review'],
    ],
    aside: ['Coming up', 'Wedding ceremony', 'Sunday · 9:30 AM', 'Sample Garden, Bengaluru'],
  },
  finance: {
    title: 'Finance', heading: 'Finance', subtitle: 'Bookings, payments and studio transactions.',
    metrics: [['Booking receipts', '₹84,000'], ['Upcoming balance', '₹1,96,000'], ['Due now', '₹0']],
    label: 'Upcoming payments',
    records: [
      ['Before the wedding', 'Anika & Rohan · 4 December', 'Upcoming', '₹1,12,000'],
      ['Final delivery', 'Anika & Rohan · 2 January', 'Upcoming', '₹84,000'],
    ],
    aside: ['Ledger', 'Booking payment received', 'Anika & Rohan', '₹84,000'],
  },
  production: {
    title: 'Production', nav: 'Tasks', heading: 'Production tasks', subtitle: 'Follow every edit through to delivery.',
    metrics: [['In progress', '2'], ['In review', '1'], ['Delivered', '1']], label: 'Anika & Rohan · Wedding',
    records: [
      ['Wedding photographs', 'Isha Rao · Photo selection', 'In review'],
      ['Cinematic wedding film', 'Dev Shah · Film edit', 'In progress'],
      ['Fine art album', 'Mira Sen · Design', 'Delivered'],
    ],
    aside: ['Next milestone', 'Photo selection', 'Delivery checklist', 'Assigned to Isha Rao'],
  },
  enquiries: {
    title: 'Enquiries', heading: 'Enquiries', subtitle: 'Keep the next conversation in sight.', label: 'Client enquiries',
    records: [
      ['Nila & Vihaan', 'Pre-wedding · 5 January', 'New'],
      ['Meera & Arjun', 'Engagement · Bengaluru', 'Quote sent'],
      ['Anika & Rohan', 'Wedding · 6 December', 'Booked'],
    ],
    aside: ['Next follow-up', 'Nila & Vihaan', 'Confirm venue and coverage', 'Today'],
  },
  project: {
    title: 'Projects', heading: 'Anika & Rohan · Wedding', subtitle: '6 December · Sample Garden, Bengaluru', label: 'Project activity',
    records: [
      ['Shoot schedule', 'Ceremony · Sunday at 9:30 AM', 'Confirmed'],
      ['Wedding collection', 'Quotation · Client document', 'Accepted'],
      ['Assigned crew', 'Isha Rao and Dev Shah', '2 people'],
    ],
    aside: ['Next step', 'Confirm the timeline', 'Delivery checklist', 'Due tomorrow'],
  },
  calendar: {
    title: 'Calendar', heading: 'December schedule', subtitle: 'Shoots and studio appointments.', label: 'Upcoming sessions',
    records: [
      ['Wedding ceremony', 'Sunday 6 December · 9:30 AM', 'Confirmed'],
      ['Couple portraits', 'Monday 7 December · 4:00 PM', 'Confirmed'],
      ['Album consultation', 'Friday 11 December · 3:00 PM', 'Upcoming'],
    ],
  },
  crew: {
    title: 'Crew', nav: 'Projects', heading: 'Crew assignments', subtitle: 'Anika & Rohan · Wedding', label: 'Assigned to this project',
    records: [
      ['Isha Rao', 'Lead photographer', 'Confirmed'],
      ['Dev Shah', 'Cinematographer', 'Confirmed'],
      ['Mira Sen', 'Album designer', 'In progress'],
    ],
  },
  team: {
    title: 'Team', heading: 'Team & access', subtitle: 'Luma Studio', label: 'Studio members',
    records: [
      ['Studio Owner', 'Workspace and billing access', 'Owner'],
      ['Isha Rao', 'Studio operations', 'Administrator'],
      ['Dev Shah', 'Production assignments', 'Staff'],
    ],
  },
  'studio-brand': {
    title: 'Settings', heading: 'Brand & documents', subtitle: 'Shared with your studio', label: 'Document identity',
    records: [
      ['Studio logo', 'Luma Studio', 'Configured'],
      ['Document typography', 'Modern', 'Selected'],
      ['Document accent', 'Amber', 'Selected'],
    ],
    aside: ['Design preview', 'Luma Studio', 'Wedding collection', 'Quotation'],
  },
  settings: {
    title: 'Settings', heading: 'Settings', subtitle: 'Your preferences and studio defaults.', label: 'Settings directory',
    records: [
      ['My workspace', 'Appearance, text size and layout', 'Personal'],
      ['Studio profile', 'Business identity and contact details', 'Studio'],
      ['Quote presets', 'Item requirements and deliverables', 'Workflow'],
    ],
  },
  'quote-editor': {
    title: 'Quotations', nav: 'Projects', heading: 'Your wedding collection', subtitle: 'Anika & Rohan · Wedding', label: 'Quote items',
    records: [
      ['Wedding photography', 'Candid and traditional coverage', '', '₹1,60,000'],
      ['Cinematic wedding film', 'Cinematography and highlights', '', '₹1,00,000'],
      ['Fine art album', 'One handcrafted album', '', '₹20,000'],
    ],
    aside: ['Quote total', '₹2,80,000', 'Draft', 'Review before sharing'],
  },
  invoice: {
    title: 'Invoices', nav: 'Finance', heading: 'Wedding invoice', subtitle: 'Anika & Rohan · Wedding', label: 'Payment schedule',
    records: [
      ['Booking', 'Payment recorded', 'Paid', '₹84,000'],
      ['Before the wedding', 'Due 4 December', 'Upcoming', '₹1,12,000'],
      ['Final delivery', 'Due 2 January', 'Upcoming', '₹84,000'],
    ],
    aside: ['Balance due', '₹1,96,000', 'Part paid', 'Issued invoice'],
  },
  'client-smart-link': {
    title: 'Client smart link', client: true, heading: 'Anika & Rohan', subtitle: 'Wedding · 6 December · Bengaluru', label: 'Your project',
    records: [
      ['Your wedding collection', 'Quotation', 'Accepted'],
      ['Wedding invoice', 'Payment schedule', 'Part paid'],
      ['Wedding photographs', 'Production update', 'In review'],
    ],
  },
  'client-quote': {
    title: 'Client quotation', client: true, heading: 'Your wedding collection', subtitle: 'Prepared for Anika & Rohan',
    label: 'Included in your collection', status: 'Accepted', total: ['Collection total', '₹2,80,000'],
    records: [
      ['Wedding photography', 'Candid and traditional coverage', '', '₹1,60,000'],
      ['Cinematic wedding film', 'Cinematography and highlights', '', '₹1,00,000'],
      ['Fine art album', 'One handcrafted album', '', '₹20,000'],
    ],
  },
  'client-payments': {
    title: 'Client invoice', client: true, heading: 'Your wedding invoice', subtitle: 'Anika & Rohan · Invoice DEMO-INV-2026-001',
    label: 'Payment schedule', status: 'Part paid', total: ['Balance due', '₹1,96,000'],
    records: [
      ['Booking', 'Payment recorded', 'Paid', '₹84,000'],
      ['Before the wedding', 'Due 4 December', 'Upcoming', '₹1,12,000'],
      ['Final delivery', 'Due 2 January', 'Upcoming', '₹84,000'],
    ],
  },
};

const aliases = {
  tasks: 'production', delivery: 'production', 'project-detail': 'project',
  quotation: 'quote-editor', quotes: 'quote-editor',
  'invoice-editor': 'invoice', 'client-production': 'production',
};
const positive = new Set(['Accepted', 'Booked', 'Confirmed', 'Delivered', 'Paid']);

function ProductSymbol() {
  return <img src={PRODUCT_BRAND.symbol} alt="" width="24" height="24" decoding="async" />;
}

function PreviewRecords({ model }) {
  return <section className="sx-mock-records">
    <h4>{model.label}</h4>
    <ul>
      {model.records.map(([title, description, status, amount], index) => {
        const Icon = [model.title === 'Production' ? Camera : Folder, CalendarDays, model.title === 'Production' ? Clapperboard : FileText][index];
        return <li key={title}>
          <span className="sx-mock-record-icon" aria-hidden="true"><Icon /></span>
          <div><strong>{title}</strong><small>{description}</small></div>
          {(status || amount) && <span className="sx-mock-record-value">
            {amount && <strong>{amount}</strong>}
            {status && <small className="sx-mock-status" data-positive={positive.has(status)}>{status}</small>}
          </span>}
        </li>;
      })}
    </ul>
  </section>;
}

function WorkspaceScene({ model, device }) {
  const phone = device === 'phone';
  const active = model.nav || model.title;
  return <div className="sx-mock-workspace" data-layout={device}>
    {!phone && <aside className="sx-mock-rail" aria-hidden="true">
      <div><ProductSymbol /><strong>Luma Studio</strong></div>
      {destinations.map(([name, Icon]) => <span key={name} data-active={active === name}>{createElement(Icon)}{name}</span>)}
    </aside>}
    <div className="sx-mock-body">
      <div className="sx-mock-top" aria-hidden="true">
        <span><ProductSymbol /><strong>{model.title}</strong></span>
        <span><Search /><i>LS</i></span>
      </div>
      <div className="sx-mock-heading"><h3>{model.heading}</h3><p>{model.subtitle}</p></div>
      {model.metrics && <dl className="sx-mock-metrics">{model.metrics.map(([label, value]) =>
        <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
      <div className="sx-mock-content">
        <PreviewRecords model={model} />
        {model.aside && !phone && <aside className="sx-mock-note">
          <span>{model.aside[0]}<ArrowUpRight aria-hidden="true" /></span>
          <strong>{model.aside[1]}</strong><small>{model.aside[2]}</small><p>{model.aside[3]}</p>
        </aside>}
      </div>
    </div>
    {device !== 'desktop' && <div className="sx-mock-dock" aria-hidden="true">
      {[destinations[0], destinations[2], destinations[3], destinations[4]].map(([label, Icon]) =>
        <span key={label} data-active={active === label}>{createElement(Icon)}{label}</span>)}
    </div>}
  </div>;
}

function ClientScene({ model }) {
  return (
    <div className="sx-mock-client">
      <header className="sx-mock-client-header">
        <div className="sx-mock-client-identity"><ProductSymbol /><strong>Luma Studio</strong></div>
        <div className="sx-mock-heading">
          <h3>{model.heading}</h3>
          <p>{model.subtitle}</p>
          {model.status && <span className="sx-mock-document-status" data-positive={positive.has(model.status)}>{model.status}</span>}
        </div>
      </header>
      <div className="sx-mock-client-details">
        <PreviewRecords model={model} />
        {model.total && <dl className="sx-mock-client-total"><dt>{model.total[0]}</dt><dd>{model.total[1]}</dd></dl>}
      </div>
    </div>
  );
}

export default function ProductWorkspaceMockup({ view = 'overview', device = 'auto', theme = 'light', className = '', caption }) {
  const model = mockups[aliases[view] || view] || mockups.overview;
  return <figure className={'sx-workspace-mockup ' + className} data-layout={device} aria-label={model.title + ' mockup with sample data'}>
    <ProductDeviceMockup device={device} theme={theme} title={model.client ? model.title : 'Studio X OS'}>
      {model.client ? <ClientScene model={model} /> : <WorkspaceScene model={model} device={device} />}
    </ProductDeviceMockup>
    {caption && <figcaption><CircleCheck size={13} aria-hidden="true" />{caption}</figcaption>}
  </figure>;
}
