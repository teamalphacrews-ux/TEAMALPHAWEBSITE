import { VisionAppearance } from './VisionAppearance';
import { useEffect } from 'react';
import { ArrowDown, ArrowRight, ArrowUpRight, Mail, MapPin, Phone } from 'lucide-react';
import { HomeBrand } from './HomeOpening';
import { PRODUCT_HELP_LINKS, PRODUCT_SUPPORT } from './productLinks';
import { productPolicies } from './productPolicies';
import './homeEditorial.css';
import './productHelp.css';
import './visionWebsite.css';
import './visionProduct.css';

const supportTopics = [
  {
    title: 'Sign in to your studio',
    text: 'If you joined with Google, choose Continue with Google and select the email you used to join. If you use a password, you can reset it by email.',
    href: '/studio-os/forgot-password',
    action: 'Reset your password',
  },
  {
    title: 'Find a project or invoice',
    text: 'Check that you’re in the right studio, then clear the search and filters. If a teammate can see the record and you can’t, ask the owner to check your access.',
    href: '/studio-os/docs/troubleshooting',
    action: 'Troubleshoot workspace access',
  },
  {
    title: 'Open a Client Smart Link',
    text: 'Use the private link your photographer sent you. Open Invoice to review an issued invoice or Post-production for delivery updates. Ask your photographer about a payment or folder access.',
    href: '/studio-os/docs/client-guide',
    action: 'Read the client guide',
  },
  {
    title: 'Check your plan and billing',
    text: 'Open Workspace & plan, then Subscription to check your plan and monthly usage. The studio owner manages plan changes. For a billing question, include the charge date and amount in your email.',
    href: '/studio-os/docs/team-access#plan',
    action: 'Review subscription limits',
  },
];

function Support() {
  const { email, phone, phoneLabel, office, street, city } = PRODUCT_SUPPORT;
  return <main className="xh-wrap xh-contact">
    <div className="xh-contact-intro">
      <h1>Studio X OS support</h1>
      <p>Email or call us for help with your workspace. Tell us your studio name, which screen you’re on and what you’d like to do.</p>
      <p>Keep passwords, sign-in codes and private client files out of your message.</p>
      <a className="xh-help-link" href="#topics">Find help by topic <ArrowDown size={17} aria-hidden="true" /></a>
    </div>
    <address aria-label="Studio X OS support">
      <a href={'mailto:' + email}>
        <Mail aria-hidden="true" />
        <span><small>Email</small>{email}</span>
        <ArrowUpRight size={19} aria-hidden="true" />
      </a>
      <a href={'tel:' + phone}>
        <Phone aria-hidden="true" />
        <span><small>Phone</small>{phoneLabel}</span>
        <ArrowUpRight size={19} aria-hidden="true" />
      </a>
      <div>
        <MapPin aria-hidden="true" />
        <span><small>Office address</small>{office}<span className="xh-office-lines">{street}<br />{city}</span></span>
      </div>
    </address>
    <section className="xh-support-topics" aria-labelledby="topics">
      <header>
        <h2 id="topics" tabIndex={-1}>Help by topic</h2>
        <a className="xh-help-link" href="/studio-os/docs">Browse all guides <ArrowRight size={17} aria-hidden="true" /></a>
      </header>
      <div>
        {supportTopics.map(({ title, text, href, action }) => <section key={href}>
          <h3>{title}</h3>
          <p>{text}</p>
          <a className="xh-help-link" href={href}>{action} <ArrowRight size={17} aria-hidden="true" /></a>
        </section>)}
      </div>
    </section>
  </main>;
}

function Policy({ policy }) {
  return <main className="xh-wrap xh-policy">
    <div className="xh-policy-heading">
      <h1>{policy.title}</h1>
      <p>Last updated {policy.updated}</p>
      <nav aria-label="On this page">
        {policy.sections.map(({ id, title }) => <a key={id} href={'#' + id}>{title}</a>)}
        <a href="#contact">Contact us</a>
      </nav>
    </div>
    <article>
      <p>{policy.intro}</p>
      {policy.sections.map(({ id, title, paragraphs }) => <section key={id} aria-labelledby={id}>
        <h2 id={id} tabIndex={-1}>{title}</h2>
        {paragraphs.map(text => <p key={text}>{text}</p>)}
      </section>)}
      <section aria-labelledby="contact">
        <h2 id="contact" tabIndex={-1}>Contact us</h2>
        <p>Email <a href={'mailto:' + PRODUCT_SUPPORT.email}>{PRODUCT_SUPPORT.email}</a> or call <a href={'tel:' + PRODUCT_SUPPORT.phone}>{PRODUCT_SUPPORT.phoneLabel}</a>.</p>
        <a className="xh-help-link" href={PRODUCT_HELP_LINKS.support}>View contact details <ArrowRight size={17} aria-hidden="true" /></a>
      </section>
    </article>
  </main>;
}

export default function ProductHelpPage({ page, homeHref = '/studio-os' }) {
  const policy = productPolicies[page];
  useEffect(() => {
    const previous = document.title;
    document.title = (policy?.title ?? PRODUCT_SUPPORT.title) + ' · Studio X OS';
    // Deep links can arrive before the lazy-loaded section exists.
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
    return () => { document.title = previous; };
  }, [policy]);

  return <div className="xh xh-help" data-vision-public={import.meta.env.VITE_STUDIO_DEPLOYMENT === 'commercial' ? 'help' : undefined}>
    <header className="xh-head xh-wrap">
      <HomeBrand href={homeHref} />
      {import.meta.env.VITE_STUDIO_DEPLOYMENT === 'commercial' && <VisionAppearance />}
      <a className="xh-btn" href="/studio-os/login">Sign in <ArrowUpRight size={16} aria-hidden="true" /></a>
    </header>
    {policy ? <Policy policy={policy} /> : <Support />}
    <footer className="xh-wrap xh-foot">
      <a className="xh-brand" href={homeHref}>Studio X OS</a>
      <nav aria-label="Legal and support">
        <a href={PRODUCT_HELP_LINKS.privacy} aria-current={page === 'privacy' ? 'page' : undefined}>Privacy</a>
        <a href={PRODUCT_HELP_LINKS.terms} aria-current={page === 'terms' ? 'page' : undefined}>Terms</a>
        <a href={PRODUCT_HELP_LINKS.support} aria-current={page === 'support' ? 'page' : undefined}>Contact support</a>
      </nav>
    </footer>
  </div>;
}
