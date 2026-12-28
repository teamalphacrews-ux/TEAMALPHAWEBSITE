import { ArrowDown, ArrowUpRight, Play } from 'lucide-react';
import { useId } from 'react';
import { WorkspaceSpotlight } from './HomeGallery';
import FutureChapter from './FutureChapter';
import HeroStudioPreview from './HeroStudioPreview';
import { STUDIO_PLANS } from './signupIntent';
import { planPrice } from './workspaceValues';
import './futureHome.css';
import './futureStudio.css';

// A family of gently converging curves. The whole ribbon moves as one
// composited layer, with no canvas redraw or continuous animation loop.
function Aurora() {
  const id = useId();
  return <div className="fx-aurora" aria-hidden="true">
    <svg viewBox="0 0 1500 850" preserveAspectRatio="none">
      <defs>
        <linearGradient id={id} x2="1" y2=".12">
          <stop stopColor="#3282ff"/><stop offset=".24" stopColor="#7d62ff"/>
          <stop offset=".52" stopColor="#2c8aff"/><stop offset=".82" stopColor="#77bfff"/><stop offset="1" stopColor="#714cff"/>
        </linearGradient>
      </defs>
      <g stroke={'url(#' + id + ')'} fill="none">
        {Array.from({ length: 32 }, (_, i) =>
          <path key={i} opacity={.47 - i * .013} strokeWidth={i === 0 ? 2 : .9}
            d={`M-10 ${605 + i * 6} C380 ${850 - i * 7} 590 ${740 + i * 1.6} 832 ${477 + i * 6} S1215 ${147 - i * 7} 1530 ${202 - i * 5}`} />)}
      </g>
    </svg>
  </div>;
}

export function FutureHero({ pageMode = 'vision' }) {
  return <section className="fx-intro" id="workspace" aria-labelledby="xh-title" data-scene="hero">
    <Aurora />
    <div className="fx-frame">
      <div className="fx-hero-copy">
        <div className="fx-kicker">From enquiry to final album.</div>
        <h1 id="xh-title" className="fx-title"><span>Studio software</span> <span>for pro wedding</span> <span>photographers.</span></h1>
        <p className="fx-description">Quote multi-day weddings, assign second shooters and track instalments. Give each couple one link to review invoices and approve album layouts.</p>
        <div className="fx-hero-actions">
          <a href="/signup" className="fx-cta">Start free trial <ArrowUpRight size={18} aria-hidden="true"/></a>
          <a href="#product-demo" className="xh-showreel-link">Take the tour <ArrowDown size={17} aria-hidden="true"/></a>
        </div>
        <p className="fx-trial">14 days free · No card needed · <a href="#plans">From {planPrice(STUDIO_PLANS[0])}/month</a></p>
      </div>
      <div className="fx-stage"><HeroStudioPreview pageMode={pageMode} /></div>
    </div>
    <div className="fx-frame fx-signature">
      <a href="#showreel"><Play size={13} fill="currentColor" aria-hidden="true" /> Watch the film <span>60 sec</span></a>
      <a href="#smart-link">See the client view <ArrowDown size={15} aria-hidden="true"/></a>
    </div>
  </section>;
}

export function FutureFinance({ pageMode }) {
  return <FutureChapter id="financial-intelligence" number="05" label="Finance" flipped
    title={['See what’s paid.', 'Chase what’s due.']}
    description={['Match verified deposits to your bookings and invoices before you follow up.', 'Use the cash ledger to track expenses, from camera rentals to album printing.']}
    footer="On Pro, review six months of cash flow and expenses by category."
    action={<a className="fx-text-link" href="#tour-finance">Explore finance <ArrowUpRight size={17}/></a>}>
    <WorkspaceSpotlight screen="finance" pageMode={pageMode}/>
  </FutureChapter>;
}

export function FutureClose() {
  return <section id="start" className="fx-ending" aria-labelledby="fx-ending-title" data-scene="">
    <Aurora />
    <div className="fx-frame fx-centered">
      <div className="fx-kicker">Start your 14-day trial</div>
      <h2 className="fx-title" id="fx-ending-title"><span>Start with your</span> <span>next wedding.</span></h2>
      <p className="fx-description">Build a branded quote for the ceremony, reception and album. Share it with the couple when you’re ready.</p>
      <a className="fx-cta" href="/signup">Start free trial <ArrowUpRight size={18} aria-hidden="true"/></a>
      <p className="fx-disclosure">No card needed. The Starter trial includes one user on one device.</p>
    </div>
  </section>;
}
