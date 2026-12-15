import { createElement, useEffect, useState } from 'react';
import { ArrowUpRight, BookOpen, FileText, Link2, Plus } from 'lucide-react';
import { PRODUCT_METADATA } from './releaseConfig';
import { PRODUCT_HELP_LINKS } from './productLinks';
import { PRODUCT_BRAND } from './productBrandAssets';
import { productConnectionDetails } from './productConnectionDetails';
import { signupHref } from './signupIntent';
import './homeEditorial.css';
import { HomeBrand, HomeHero, HomeNav } from './HomeOpening';
import { ClientGallery, WorkspaceGallery } from './HomeGallery';
import HomeMobile from './HomeMobile';

const plans = [
  ['Starter', 5, 'For a photographer and a small crew.'],
  ['Studio', 15, 'For a studio with a regular team.'],
  ['Scale', 50, 'For studios managing several crews.'],
];

const guides = [
  ['getting-started', BookOpen, 'Set up your studio', 'Add your first client and project.'],
  ['quotations', FileText, 'Prepare a quotation', 'Build, preview and share a quote.'],
  ['client-guide', Link2, 'Use a Client Smart Link', 'Find project updates and payment details.'],
];

const questions = [
  ['Can I start using Studio X OS today?', 'Use your Google account to create a studio and start a 14-day Starter trial. Existing members can still sign in with their password.'],
  ['Does my client need an account?', 'No. The Smart Link opens their project without a client login. Keep the link private and share it only with the intended client.'],
  ['What happens when a client accepts a quote?', 'An accepted quote can generate a draft invoice. Your team reviews and issues it before the invoice and payment schedule appear on the same Smart Link.'],
  ['Can I use Studio X OS on my phone?', 'Yes. Open it in your phone’s browser. Dedicated iOS and Android apps are planned.'],
  ['Can my team work together?', 'Each studio has a separate workspace with owner, administrator and staff roles. The owner can choose which parts of the workspace each person can access.'],
  ['Can I keep my WhatsApp Business number?', 'Yes. Manual sharing opens your existing WhatsApp app. Your number stays with you, and conversations do not sync automatically.'],
  ['How do client payments work?', 'Clients can use the UPI and bank instructions your studio provides. Your team confirms receipts. Client payments are separate from your Studio X OS subscription.'],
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
  const [selected, setSelected] = useState(0);
  return <section className="xh-wrap xh-section" id="plans">
    <div className="xh-plan-heading" id="availability">
      <h2>How big is your team?</h2>
      <p className="xh-lead">Every plan covers enquiries, projects, quotes, invoices, scheduling and delivery. Choose the space your crew needs.</p>
    </div>
    <div className="xh-steps xh-plan-switch" role="group" aria-label="Compare plans">
      {plans.map(([name], i) => <button aria-pressed={i === selected} key={name} onClick={() => setSelected(i)}>{name}</button>)}
    </div>
    <div className="xh-plans">
      {plans.map(([name, count, description], i) =>
        <article key={name} data-current={i === selected}>
          <h3>{name}</h3>
          <p>{description}</p>
          <p className="xh-count">Up to <strong>{count}</strong> members</p>
          <a className="xh-inline" href={signupHref(name.toLowerCase())}>Choose {name} <ArrowUpRight size={17}/></a>
        </article>)}
    </div>
    <p className="xh-ready">All new studios get a 14-day Starter trial for up to five members. We’ll save your plan preference and announce monthly pricing in INR later.</p>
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
      <a href="https://teamalpha.photography/">Team Alpha</a>
      <a href={PRODUCT_HELP_LINKS.privacy}>Privacy</a>
      <a href={PRODUCT_HELP_LINKS.terms}>Terms</a>
      <a href={PRODUCT_HELP_LINKS.support}>Support</a>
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
      <Guides/>
      <Questions/>
      <section id="start" className="xh-close xh-section xh-wrap">
        <img src={PRODUCT_BRAND.symbol} width="84" height="84" loading="lazy" alt=""/>
        <h2>Studio X OS</h2>
        <a className="xh-btn xh-big" href="/signup">Create a studio <ArrowUpRight size={18}/></a>
      </section>
    </main>
    <Footer/>
  </div>;
}
