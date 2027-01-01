import { PlanName } from './PlanEmblem';
import { PlanHighlights } from './PlanHighlights';
import { createElement, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, BookOpen, FileText, Link2, Plus } from 'lucide-react';
import { workflowLinks } from './workflowLinks';
import { PRODUCT_METADATA } from './releaseConfig';
import { PRODUCT_HELP_LINKS } from './productLinks';
import Connections from './HomeConnections';
import StudioStories from './StudioStories';
import { EXPANDED_PLANS, STUDIO_PLANS, planAllowance, signupHref } from './signupIntent';
import { recordLimit } from './planAccess';
import { publicSignupMode } from './publicAuthConfig';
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

const questions = freeAvailable => [
  ...(import.meta.env.VITE_STUDIO_DEPLOYMENT === 'commercial' ? [
    ['Can couples send an enquiry from my website?', 'Share your published enquiry form as a link. Confirmations need a configured sender. WhatsApp messages also require the client to opt in.'],
    ['Can I automate WhatsApp updates for couples?', <>Yes. Choose from 14 WhatsApp automations across enquiries, bookings, payments, crew assignments and delivery. With <a href="/studio-os/docs/whatsapp">WhatsApp Business setup and client opt-in</a>, send quotes and invoices, confirm recorded payments and follow up on album approvals. Team alerts require separate permission. Reminders and crew assignments need Plus or Pro. Approved templates are required and provider fees may apply.</>],
    ['Can a client sign the contract online?', 'After a client accepts a linked quote, publish your terms on the Smart Link. Anyone with the link can read them. Clients confirm the terms with a code sent to their linked email. Studios with WhatsApp verification configured can require a WhatsApp code instead.'],
    ['Can couples choose their favourite photos?', 'Yes. Add up to 24 preview images from your delivery website to a shared photo task. Couples can select favourites in their Smart Link and review a message with those choices before sending it to you.'],
    ['What did each wedding earn?', 'In Pro, open Finance and choose Profitability. Compare billed work, money received and recorded costs for each project. Check missing costs before relying on the margin.'],
    ['How do I manage a wedding booking?', <>Start with the <a href="/photography-crm">photography CRM</a> to save the enquiry and brief. Prepare a <a href="/photography-quotations-invoices">quotation and invoice</a>, then <a href="/photography-workflow">schedule the shoot and track delivery</a>.</>],
  ] : []),
  ['Can I start using Studio X OS today?', freeAvailable
    ? 'Choose Studio X Free for one user with no expiry, or start a 14-day Starter trial. Complete verification and any required approval before creating your studio.'
    : 'The 14-day Starter trial starts when you create your studio. Signup availability and approval requirements are shown during registration.'],
  ['Does my client need an account?', <>No. Clients can <a href="/studio-os/docs/client-guide">open their project with a Smart Link</a> without signing in. Share the link only with the intended client.</>],
  ['What happens when a client accepts a quote?', <>An accepted quote can generate a draft invoice. Your team <a href="/studio-os/docs/invoices">reviews and issues the invoice</a> before it appears on the same Smart Link.</>],
  ['Can I use Studio X OS on my phone?', 'Yes. Open it in your phone’s browser. Dedicated iOS and Android apps are planned.'],
  ['Can my team work together?', freeAvailable
    ? 'Free is for one person. Studios that start on Free can upgrade to Starter for two users, Plus for ten or Pro for thirty. Trial and existing studios can check their own limits in Plan & subscription.'
    : 'Plus and Pro support team members. On Pro, the owner can choose which parts of the workspace each member can access.'],
  ['How do user and device limits work?', 'The owner and each active team member count as users. A pending invitation reserves a seat. The whole studio shares the device limit. Each signed-in browser profile counts as one device, even on the same computer. Sign out to free a device slot.'],
  ['Can I keep my WhatsApp Business number?', 'Yes. Manual sharing opens your existing WhatsApp app. Your number stays with you, and conversations do not sync automatically.'],
  ['How do client payments work?', <>Your studio sets the <a href="/studio-os/docs/payment-schedules">payment schedule</a> and provides UPI or bank details. Your team verifies transfers before confirming receipts. Client payments are separate from your Studio X OS subscription.</>],
  ['What data is shown in the tour?', 'The screenshots show the real Studio X OS interface with fictional projects, contacts and payment records from a sample studio.'],
];

// Keep the prerendered prices and the tour available offline. Only ask for
// public registration availability as a visitor approaches the pricing section.
function useCommercialOptions() {
  const [available, setAvailable] = useState({ freeAvailable: false, stories: false });
  useEffect(() => {
    if (!commercial) return;
    const controller = new AbortController();
    let timeout;
    const check = async () => {
      timeout = setTimeout(() => controller.abort(), 15000);
      try {
        const { default: api } = await import('../utils/apiConfig');
        const response = await fetch(api + '/api/saas/config', {
          credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal,
        });
        if (!response.ok) return;
        const config = await response.json();
        if (!controller.signal.aborted) setAvailable({
          freeAvailable: config?.freePlanAvailable === true && publicSignupMode(config) !== 'closed',
          stories: config?.studioStories === true,
        });
      } catch { /* The signup page rechecks availability before creating a studio. */ }
      finally { clearTimeout(timeout); }
    };
    let observer;
    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver(entries => {
        if (!entries.some(entry => entry.isIntersecting)) return;
        observer.disconnect();
        check();
      }, { rootMargin: '480px' });
      observer.observe(document.getElementById('plans'));
    } else check();
    return () => { observer?.disconnect(); controller.abort(); clearTimeout(timeout); };
  }, []);
  return available;
}

function Plans({ freeAvailable }) {
  const [compareFree, setCompareFree] = useState(false);
  const expanded = freeAvailable && compareFree;
  const plans = expanded ? EXPANDED_PLANS.slice(1) : STUDIO_PLANS;
  const free = EXPANDED_PLANS[0];
  return <section className="xh-wrap xh-section" id="plans">
    <div className="xh-plan-heading" id="availability">
      <h2>Choose a monthly plan.</h2>
      <p className="xh-lead">Enquiries, clients, projects, quotations and invoices each have their own monthly allowance. Counts reset on the first of each month. Your records stay available.</p>
    </div>
    {freeAvailable && <>
      <article className="xh-free-option">
        <div>
          <h3><PlanName planId="free" /> · ₹0</h3>
          <p>One user on one device. Each month, create 60 enquiries, 60 contacts, 60 quotes, 20 projects and 20 invoices.</p>
          <p>Smart Links and manual messaging included. No automations, expiry or payment details.</p>
        </div>
        <a className="xh-btn" href={signupHref(free.id)}>Start on Free <ArrowUpRight size={18} aria-hidden="true" /></a>
      </article>
      <div className="xh-plan-paths" role="group" aria-label="Compare paid plans">
        <button type="button" aria-pressed={!expanded} onClick={() => setCompareFree(false)}>After a Starter trial</button>
        <button type="button" aria-pressed={expanded} onClick={() => setCompareFree(true)}>After Free</button>
      </div>
      <p className="xh-ready" aria-live="polite">{expanded
        ? 'These limits apply when you start on Free and upgrade later from Plan & subscription.'
        : 'These limits apply to studios that start with the 14-day Starter trial.'}</p>
    </>}
    <div className="xh-plans">
      {plans.map(plan => {
        const workspace = { planId: plan.id, planEdition: 'growth' };
        const limits = expanded && plan.id !== 'scale' ? {
          enquiries: recordLimit(workspace), projects: recordLimit(workspace, 'projects'), invoices: recordLimit(workspace, 'invoices'),
        } : undefined;
        return <article key={plan.id} className={plan.id === 'studio' ? 'xh-recommended' : undefined}>
          <header>
            <h3><PlanName planId={plan.id} name={plan.name} /></h3>
            {plan.id === 'studio' && <span className="xh-pick">Recommended</span>}
          </header>
          <p className="xh-price"><strong>{planPrice(plan)}</strong> per month</p>
          <p className="xh-allowance">{planAllowance(plan)}</p>
          <PlanHighlights planId={plan.id} limits={limits} />
          <a className="xh-inline" aria-label={expanded ? 'Start on Free before upgrading to ' + plan.name : 'Choose ' + plan.name}
            href={signupHref(expanded ? free.id : plan.id)}>
            <span>{expanded ? 'Start on Free' : 'Choose'}</span><ArrowUpRight size={18} aria-hidden="true"/>
          </a>
        </article>;
      })}
    </div>
    <p className="xh-ready">{expanded ? 'You can stay on Free as long as you like. Paid plans require a separate checkout.' : 'The free 14-day Starter trial includes 1 user on 1 device. No payment details required.'}</p>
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

function Questions({ freeAvailable }) {
  return <section className="xh-soft xh-section" id="questions">
    <div className="xh-wrap xh-split">
      <div><h2>Questions?</h2><a className="xh-inline" href="/studio-os/docs">Browse all guides <ArrowUpRight size={17}/></a></div>
      <div className="xh-answers">{questions(freeAvailable).map(([question, answer]) => <details key={question}>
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
  const { freeAvailable, stories } = useCommercialOptions();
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
      <Plans freeAvailable={freeAvailable}/>
      {commercial && <Examples/>}
      {commercial && stories && <StudioStories/>}
      <Guides/>
      <Questions freeAvailable={freeAvailable}/>
      {commercial ? <FutureClose/> : <section id="start" className="xh-close xh-section xh-wrap">
        <img src="/assets/studio-x-os/symbol-color-144-20261108.webp" width="84" height="84" loading="lazy" alt=""/>
        <h2>Studio X OS</h2>
        <a className="xh-btn xh-big" href="/signup">Create a studio <ArrowUpRight size={18}/></a>
      </section>}
    </main>
    <Footer/>
  </div>;
}
