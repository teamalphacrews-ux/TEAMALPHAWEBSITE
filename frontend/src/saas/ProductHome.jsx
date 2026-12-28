import { PlanName } from './PlanEmblem';
import { PlanHighlights } from './PlanHighlights';
import { createElement, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, BookOpen, FileText, Link2, Plus } from 'lucide-react';
import { workflowLinks } from './workflowLinks';
import { PRODUCT_METADATA } from './releaseConfig';
import { PRODUCT_HELP_LINKS } from './productLinks';
import Connections from './HomeConnections';
import { STUDIO_PLANS, planAllowance, signupHref } from './signupIntent';
import { planPrice } from './workspaceValues';
import './homeEditorial.css';
import { HomeBrand, HomeHero, HomeNav } from './HomeOpening';
import { ClientGallery, WorkspaceGallery } from './HomeGallery';
import HomeMobile from './HomeMobile';
import HomeShowreel from './HomeShowreel';
import './visionWebsite.css';
import './visionProduct.css';
import { FutureDesign } from './DesignPreview';
import { FutureHero, FutureFinance, FutureClose } from './FutureHome';
import { FutureControl, FutureIntelligence, FutureTeam } from './FutureFeatures';
import useHomeMotion from './useHomeMotion';

const commercial = import.meta.env.VITE_STUDIO_DEPLOYMENT === 'commercial';

const guides = [
  ['getting-started', BookOpen, 'Set up your studio', 'Add your first client and project.'],
  ['quotations', FileText, 'Prepare a quotation', 'Build, preview and share a quote.'],
  ['client-smart-link', Link2, 'Share a Client Smart Link', 'Choose what clients see and share their link.'],
];

const questions = [
  ...(import.meta.env.VITE_STUDIO_DEPLOYMENT === 'commercial' ? [
    ['Can couples send an enquiry from my website?', 'Share your published enquiry form as a link. Confirmations need a configured sender. WhatsApp messages also require the client to opt in.'],
    ['Can I automate WhatsApp updates for couples?', <>Yes. With <a href="/studio-os/docs/whatsapp">WhatsApp Business setup and client opt-in</a>, share quotes and invoices, confirm recorded payments and follow up on album approvals. Quote and payment reminders need Plus or Pro. Approved templates are required and provider fees may apply.</>],
    ['Can a client sign the contract online?', 'After a client accepts a linked quote, publish your terms on the Smart Link. Anyone with the link can read them. Signing requires a code sent to the linked client email through your configured studio mailbox.'],
    ['How do I manage a wedding booking?', <>Start with the <a href="/photography-crm">photography CRM</a> to save the enquiry and brief. Prepare a <a href="/photography-quotations-invoices">quotation and invoice</a>, then <a href="/photography-workflow">schedule the shoot and track delivery</a>.</>],
  ] : []),
  ['Can I start using Studio X OS today?', 'Use your Google account to create a studio and start a 14-day Starter trial. Existing members can still sign in with their password.'],
  ['Does my client need an account?', <>No. Clients can <a href="/studio-os/docs/client-guide">open their project with a Smart Link</a> without signing in. Share the link only with the intended client.</>],
  ['What happens when a client accepts a quote?', <>An accepted quote can generate a draft invoice. Your team <a href="/studio-os/docs/invoices">reviews and issues the invoice</a> before it appears on the same Smart Link.</>],
  ['Can I use Studio X OS on my phone?', 'Yes. Open it in your phone’s browser. Dedicated iOS and Android apps are planned.'],
  ['Can my team work together?', 'Plus and Pro support team members. On Pro, the owner can choose which parts of the workspace each member can access.'],
  ['How do user and device limits work?', 'The owner and each active team member count as users. A pending invitation reserves a seat. The whole studio shares the device limit. Each signed-in browser profile counts as one device, even on the same computer. Sign out to free a device slot.'],
  ['Can I keep my WhatsApp Business number?', 'Yes. Manual sharing opens your existing WhatsApp app. Your number stays with you, and conversations do not sync automatically.'],
  ['How do client payments work?', <>Your studio sets the <a href="/studio-os/docs/payment-schedules">payment schedule</a> and provides UPI or bank details. Your team verifies transfers before confirming receipts. Client payments are separate from your Studio X OS subscription.</>],
  ['What data is shown in the tour?', 'The screenshots show the real Studio X OS interface with fictional projects, contacts and payment records from a sample studio.'],
];

function Plans() {
  return <section className="xh-wrap xh-section" id="plans">
    <div className="xh-plan-heading" id="availability">
      <h2>Choose a monthly plan.</h2>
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
      <h2>Price your next wedding.</h2>
      <p className="xh-lead">Estimate your margin after second shooters, travel, editing and album printing. Explore our photography studio management software with a sample wedding booking.</p>
    </div>
    <nav aria-label="Photography studio examples">
      <a href="/photography-pricing-calculator">Calculate your package price and profit margin<ArrowUpRight size={19} aria-hidden="true" /></a>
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
  const home = useRef(null);
  const [pageMode, setPageMode] = useState(commercial ? 'vision' : undefined);
  // A tour preview can be changed independently. Choosing a site theme
  // brings all the previews back into sync without losing the selected screen.
  const [previewMode, setPreviewMode] = useState(pageMode || 'light');
  const [designMode, setDesignMode] = useState(pageMode);
  const [clientMode, setClientMode] = useState(pageMode);
  const applyAppearance = useCallback(mode => {
    setPageMode(mode);
    setPreviewMode(mode);
    setDesignMode(mode);
    setClientMode(mode);
  }, []);
  useHomeMotion(home);
  useEffect(() => {
    const original = document.title;
    document.title = PRODUCT_METADATA.title;
    return () => { document.title = original; };
  }, []);
  return <div className={commercial ? 'xh fx-home' : 'xh'} ref={commercial ? home : null} data-vision-public={commercial ? 'home' : undefined}>
    <HomeNav onPublicMode={applyAppearance}/>
    <main id="sos-main" tabIndex={-1}>
      {commercial ? <FutureHero pageMode={pageMode}/> : <HomeHero/>}
      <WorkspaceGallery mode={previewMode} onModeChange={setPreviewMode}/>
      {commercial && <><ClientGallery pageMode={clientMode} onModeChange={setClientMode}/><HomeShowreel/></>}
      <HomeMobile pageMode={pageMode}/>
      {commercial ? <>
        <FutureTeam pageMode={pageMode}/>
        <FutureFinance pageMode={pageMode}/>
        <FutureDesign mode={designMode} onModeChange={setDesignMode}/>
        <FutureControl/>
        <FutureIntelligence/>
      </> : <ClientGallery pageMode={clientMode} onModeChange={setClientMode}/>}
      <Connections/>
      <Plans/>
      {commercial && <Examples/>}
      <Guides/>
      <Questions/>
      {commercial ? <FutureClose/> : <section id="start" className="xh-close xh-section xh-wrap">
        <img src="/assets/studio-x-os/symbol-color-144-20261108.webp" width="84" height="84" loading="lazy" alt=""/>
        <h2>Studio X OS</h2>
        <a className="xh-btn xh-big" href="/signup">Create a studio <ArrowUpRight size={18}/></a>
      </section>}
    </main>
    <Footer/>
  </div>;
}
