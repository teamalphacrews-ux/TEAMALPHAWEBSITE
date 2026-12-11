import { useState } from 'react';
import { Camera, ChevronDown, UserRound, UsersRound } from 'lucide-react';
import './productAudience.css';
import ProductFullPhoneCapture from './ProductFullPhoneCapture';
import ProductWorkspaceMockup from './ProductWorkspaceMockup';
import { hasOriginalPhoneCaptures, useChapterPhoneCapture } from './productPhoneCaptures';

const audiences = [
  {
    id: 'solo', label: 'Just me', caption: 'Independent photographer', icon: UserRound,
    title: 'You make the photographs.\nGive the rest a home.',
    copy: 'You are the photographer, the sales team and the person chasing payments. Keep the business organised without needing a studio manager.',
    cases: [
      { title: 'Never lose the next conversation.', pain: 'Enquiries buried in chats and notes.', benefit: 'Keep the brief, quote and next follow-up together, so you know who needs a reply.', type: 'enquiries', outcome: 'Pick up where you left off — even after a full day behind the camera.' },
      { title: 'Know what is still owed.', pain: 'Invoices in one place. Payments in another.', benefit: 'See issued invoices, scheduled milestones and recorded receipts with the project.', type: 'money', outcome: 'See the outstanding amount before you send the next payment reminder.' },
      { title: 'Give every client a clear update.', pain: 'The same “any update?” message, again.', benefit: 'One private smart link holds their accepted quote, invoice, payment schedule and delivery progress.', type: 'delivery', outcome: 'Keep clients informed while you concentrate on making their photographs.' },
    ],
  },
  {
    id: 'team', label: 'My growing team', caption: 'You + a trusted crew', icon: UsersRound,
    title: 'Great people.\nA shared way of working.',
    copy: 'Bring your photographers, filmmakers and editors into the same project. Less repeating the brief. Clearer responsibilities from shoot to delivery.',
    cases: [
      { title: 'Put names against the work.', pain: 'Assignments scattered across group chats.', benefit: 'Assign crew to the project and keep the event date, venue and responsibilities together.', type: 'crew', outcome: 'Your crew can see the project context, with each person’s role clearly recorded.' },
      { title: 'Make the handover clear.', pain: 'The shoot is finished. Who takes it next?', benefit: 'Track each deliverable through post-production, with an assigned person and a visible stage.', type: 'pipeline', outcome: 'Know who is working on the photographs, film or album before a deadline slips.' },
      { title: 'Keep one version of the plan.', pain: 'Different people giving different updates.', benefit: 'Keep quotes, invoices and project progress together; share approved information through the client link.', type: 'delivery', outcome: 'Your team has the context. Your client has a considered place to follow the work.' },
    ],
  },
  {
    id: 'studio', label: 'A bigger studio', caption: 'Several crews. Many projects.', icon: Camera,
    title: 'More projects.\nThe same clear picture.',
    copy: 'When several weddings and deliveries overlap, memory is not a workflow. Give your team a shared place to see ownership, progress and outstanding work.',
    cases: [
      { title: 'See who is doing what.', pain: 'Multiple projects. Unclear ownership.', benefit: 'Keep crew assignments and event details with each project, alongside your studio calendar.', type: 'crew', outcome: 'Review your teams and upcoming events together before you plan the next assignment.' },
      { title: 'Find the work that needs attention.', pain: 'An album or edit disappears between teams.', benefit: 'Use project stages and assigned deliverables to follow photos, films and albums through production.', type: 'pipeline', outcome: 'Focus the next team conversation on the work that is waiting, rather than collecting updates.' },
      { title: 'Keep the business in focus.', pain: 'More bookings do not always mean more cash.', benefit: 'Review payment milestones, overdue balances and recorded expenses across the studio.', type: 'money', outcome: 'Separate what is booked, what has been received and what still needs collecting.' },
    ],
  },
];

const audienceScreens = {
  enquiries: { view: 'enquiries', phone: 'overview', theme: 'light', caption: 'Enquiries in the studio overview', sampleCaption: 'Enquiries and upcoming follow-ups' },
  money: { view: 'finance', phone: 'finance', theme: 'light', caption: 'Booking payments and balances in Finance' },
  delivery: { view: 'client-smart-link', phone: 'client-link', theme: 'dark', caption: 'Quotation, invoice and updates in Client Smart Link', sampleCaption: 'Client Smart Link project overview' },
  crew: { view: 'crew', phone: 'project', theme: 'light', caption: 'Assigned crew in the project overview', sampleCaption: 'Crew assignments for upcoming shoots' },
  pipeline: { view: 'production', phone: 'production', theme: 'dark', caption: 'Production task board and upcoming deadlines' },
};

export function AudienceCapture({ type, capture }) {
  if (capture) return <ProductFullPhoneCapture capture={capture} />;
  return <ProductWorkspaceMockup view={audienceScreens[type]?.view} className="sos-chapter-preview" />;
}

export default function ProductAudience() {
  const [active, setActive] = useState(0);
  const [selectedCase, setSelectedCase] = useState(0);
  const audience = audiences[active];
  const useCase = audience.cases[selectedCase];
  const screen = audienceScreens[useCase.type];
  const capture = useChapterPhoneCapture(screen.phone, screen.view, screen.theme, screen.sampleCaption || screen.caption);
  const selectAudience = index => {
    if (index === active) return;
    setActive(index);
    setSelectedCase(0);
  };
  const onTabKey = event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const direction = event.key === 'ArrowRight' ? 1 : -1;
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? audiences.length - 1
      : (active + direction + audiences.length) % audiences.length;
    selectAudience(target);
    event.currentTarget.querySelectorAll('[role="tab"]')[target]?.focus();
  };

  return (
    <section className="sos-audience sos-container" id="for-photographers" aria-labelledby="sos-audience-heading">
      <header className="sos-audience-heading">
        <h2 id="sos-audience-heading">Built around <br /><span>your team.</span></h2>
        <p>For photographers working solo or across several crews. Keep the business organised from the first enquiry to final delivery.</p>
      </header>
      <div className="sos-audience-tabs" role="tablist" aria-label="Find your photography workflow" onKeyDown={onTabKey}>
        {audiences.map((item, index) => (
          <button
            type="button"
            key={item.id}
            role="tab"
            id={'audience-tab-' + item.id}
            aria-selected={active === index}
            aria-controls="sos-audience-panel"
            tabIndex={active === index ? 0 : -1}
            onClick={() => selectAudience(index)}
          >
            <span className="sos-audience-tab-icon"><item.icon size={20} aria-hidden="true" /></span>
            <span><strong>{item.label}</strong><small>{item.caption}</small></span>
          </button>
        ))}
      </div>
      <div
        className={'sos-audience-panel audience-' + audience.id}
        id="sos-audience-panel"
        role="tabpanel"
        tabIndex={0}
        aria-labelledby={'audience-tab-' + audience.id}
      >
        <div className="sos-audience-story">
          <h3>{audience.title.split('\n').map((line, index) => <span key={line}>{index > 0 && <br />}{line}</span>)}</h3>
          <p>{audience.copy}</p>
          <div className="sos-audience-cases" aria-label="Explore the benefits">
            {audience.cases.map((item, index) => {
              const selected = selectedCase === index;
              const detailId = 'audience-case-' + audience.id + '-' + index;
              const buttonId = detailId + '-trigger';
              return (
                <div key={item.title} className="sos-audience-case">
                  <h4>
                    <button
                      type="button"
                      id={buttonId}
                      className={selected ? 'is-active' : ''}
                      aria-expanded={selected}
                      aria-controls={detailId}
                      onClick={() => setSelectedCase(index)}
                    >
                      <span>{item.title}</span>
                      <ChevronDown size={18} aria-hidden="true" />
                    </button>
                  </h4>
                  <div className="sos-audience-case-details" id={detailId} aria-labelledby={buttonId} hidden={!selected}>
                    <small>{item.pain}</small>
                    <p>{item.benefit}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <figure className="sos-audience-stage">
          <div key={audience.id + '-' + selectedCase} className="sos-audience-scene">
            <AudienceCapture type={useCase.type} capture={capture} />
          </div>
          <figcaption className="sos-audience-preview-caption">
            {capture ? <p>{hasOriginalPhoneCaptures ? screen.caption : capture.alt}</p> : <><span>Sample preview</span><p>{useCase.outcome}</p></>}
          </figcaption>
        </figure>
      </div>
    </section>
  );
}
