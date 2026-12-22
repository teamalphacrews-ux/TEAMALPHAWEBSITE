import { PlanName } from './PlanEmblem';
import { PlanHighlights } from './PlanHighlights';
import { createElement, useEffect } from 'react';
import { ArrowUpRight, BookOpen, FileText, Link2, Plus } from 'lucide-react';
import { workflowLinks } from './workflowLinks';
import { PRODUCT_METADATA } from './releaseConfig';
import { PRODUCT_HELP_LINKS } from './productLinks';
import { productConnectionDetails } from './productConnectionDetails';
import { STUDIO_PLANS, planAllowance, signupHref } from './signupIntent';
import { planPrice } from './workspaceValues';
import './homeEditorial.css';
import { HomeBrand, HomeHero, HomeNav } from './HomeOpening';
import { ClientGallery, WorkspaceGallery } from './HomeGallery';
import HomeMobile from './HomeMobile';

const guides = [
  ['getting-started', BookOpen, 'Set up your studio', 'Add your first client and project.'],
  ['quotations', FileText, 'Prepare a quotation', 'Build, preview and share a quote.'],
  ['client-smart-link', Link2, 'Share a Client Smart Link', 'Choose what clients see and share their link.'],
];

const questions = [
  ...(import.meta.env.VITE_STUDIO_DEPLOYMENT === 'commercial' ? [
    ['How do I manage a wedding booking?', <>Start with the <a href="/photography-crm">photography CRM</a> to save the enquiry and brief. Prepare a <a href="/photography-quotations-invoices">quotation and invoice</a>, then <a href="/photography-workflow">schedule the shoot and track delivery</a>.</>],
  ] : []),
  ['Can I start using Studio X OS today?', 'Use your Google account to create a studio and start a 14-day Starter trial. Existing members can still sign in with their password.'],
  ['Does my client need an account?', <>No. Clients can <a href="/studio-os/docs/client-guide">open their project with a Smart Link</a> without signing in. Share the link only with the intended client.</>],
  ['What happens when a client accepts a quote?', <>An accepted quote can generate a draft invoice. Your team <a href="/studio-os/docs/invoices">reviews and issues the invoice</a> before it appears on the same Smart Link.</>],
  ['Can I use Studio X OS on my phone?', 'Yes. Open it in your phone’s browser. Dedicated iOS and Android apps are planned.'],
  ['Can my team work together?', 'Each studio has a separate workspace with owner, administrator and staff roles. The owner can choose which parts of the workspace each person can access.'],
  ['How do user and device limits work?', 'The owner and each active team member count as users. A pending invitation reserves a seat. The whole studio shares the device limit. Each signed-in browser profile counts as one device, even on the same computer. Sign out to free a device slot.'],
  ['Can I keep my WhatsApp Business number?', 'Yes. Manual sharing opens your existing WhatsApp app. Your number stays with you, and conversations do not sync automatically.'],
  ['How do client payments work?', <>Your studio sets the <a href="/studio-os/docs/payment-schedules">payment schedule</a> and provides UPI or bank details. Your team verifies transfers before confirming receipts. Client payments are separate from your Studio X OS subscription.</>],
  ['What data is shown in the tour?', 'The screenshots show the real Studio X OS interface with fictional projects, contacts and payment records from a sample studio.'],
];

function Connections() {
  return <section id="integrations" className="xh-soft xh-section">
    <div className="xh-wrap xh-split">
      <div>
        <h2>The tools you already use.</h2>
        <p className="xh-lead">Sync a calendar, send a client link or draft a reply. See what each connection supports.</p>
      </div>
      <div className="xh-answers">
        {productConnectionDetails.map(({ id, image, icon: Icon, name, status, copy }) =>
          <details key={id} className="xh-icon-list">
            <summary>{image ? <img width="28" height="28" alt="" src={image} loading="lazy"/> : createElement(Icon, {className: 'xh-service', 'aria-hidden': true})}
              <span>{name} <small>{status}</small></span><Plus size={20} aria-hidden="true" /></summary>
            <p>{copy}</p>
          </details>)}
      </div>
    </div>
  </section>;
}

function Plans() {
  return <section className="xh-wrap xh-section" id="plans">
    <div className="xh-plan-heading" id="availability">
      <h2>Plans for your studio.</h2>
      <p className="xh-lead">Enquiries, clients, projects, quotations and invoices each have their own monthly allowance. Counts reset on the first of each month. Your records stay available.</p>
    </div>
    <div className="xh-plans">
      {STUDIO_PLANS.map(plan =>
        <article key={plan.id} className={plan.id === 'studio' ? 'xh-recommended' : undefined}>
          <header>
            <h3><PlanName planId={plan.id} name={plan.name} /></h3>
            {plan.id === 'studio' && <span className="xh-pick">Recommended</span>}
          </header>
          <p className="xh-price"><strong>{planPrice(plan)}</strong> per month</p>
          <p className="xh-allowance">{planAllowance(plan)}</p>
          <PlanHighlights planId={plan.id} />
          <a className="xh-inline" aria-label={'Choose ' + plan.name} href={signupHref(plan.id)}>
            <span>Choose</span><ArrowUpRight size={18} aria-hidden="true"/>
          </a>
        </article>)}
    </div>
    <p className="xh-ready">Every new studio starts with a free 14-day Starter trial for 1 user on 1 device. No payment details required.</p>
  </section>;
}

function Examples() {
  return <section className="xh-wrap xh-split xh-examples">
    <div>
      <h2>One booking, step by step.</h2>
      <p className="xh-lead">See how our photography studio management software helps you follow up with a couple, price their wedding and get the team ready for the shoot.</p>
    </div>
    <nav aria-label="Photography studio examples">
      {Object.values(workflowLinks).map(({ path, title }) =>
        <a key={path} href={path}>{title}<ArrowUpRight size={19} aria-hidden="true" /></a>)}
    </nav>
  </section>;
}

function Guides() {
  return <nav className="xh-wrap xh-docs" id="docs" aria-label="Studio X OS guides">
    {guides.map(([slug, Icon, title, text]) => <a key={slug} href={'/studio-os/docs/' + slug}>
      {createElement(Icon, {size: 26})}<strong>{title}<ArrowUpRight size={17}/></strong><span>{text}</span>
    </a>)}
  </nav>;
}

function Questions() {
  return <section className="xh-soft xh-section" id="questions">
    <div className="xh-wrap xh-split">
      <div><h2>Questions?</h2><a className="xh-inline" href="/studio-os/docs">Browse all guides <ArrowUpRight size={17}/></a></div>
      <div className="xh-answers">{questions.map(([question, answer]) => <details key={question}>
        <summary><span>{question}</span><Plus aria-hidden="true" size={20}/></summary><p>{answer}</p>
      </details>)}</div>
    </div>
  </section>;
}

function Footer() {
  return <footer className="xh-wrap xh-foot">
    <HomeBrand/>
    <nav aria-label="Help and policies">
      <a href={PRODUCT_HELP_LINKS.privacy}>Privacy</a>
      <a href={PRODUCT_HELP_LINKS.terms}>Terms</a>
      <a href={PRODUCT_HELP_LINKS.support}>Contact support</a>
      <a href="/studio-os/login">Sign in</a>
    </nav>
  </footer>;
}

export default function ProductHome() {
  useEffect(() => {
    const original = document.title;
    document.title = PRODUCT_METADATA.title;
    return () => { document.title = original; };
  }, []);
  return <div className="xh">
    <HomeNav/>
    <main id="sos-main" tabIndex={-1}>
      <HomeHero/>
      <WorkspaceGallery/>
      <HomeMobile/>
      <ClientGallery/>
      <Connections/>
      <Plans/>
      {import.meta.env.VITE_STUDIO_DEPLOYMENT === 'commercial' && <Examples/>}
      <Guides/>
      <Questions/>
      <section id="start" className="xh-close xh-section xh-wrap">
        <img src="/assets/studio-x-os/symbol-color-144-20261108.webp" width="84" height="84" loading="lazy" alt=""/>
        <h2>Studio X OS</h2>
        <a className="xh-btn xh-big" href="/signup">Create a studio <ArrowUpRight size={18}/></a>
      </section>
    </main>
    <Footer/>
  </div>;
}
