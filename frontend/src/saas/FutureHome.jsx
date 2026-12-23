import { ArrowDown, ArrowUpRight, Play } from 'lucide-react';
import { useId } from 'react';
import { WorkspaceSpotlight } from './HomeGallery';
import FutureChapter from './FutureChapter';
import HeroStudioPreview from './HeroStudioPreview';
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
        <div className="fx-kicker">The next generation of studio technology</div>
        <h1 id="xh-title" className="fx-title"><span>Beyond Studio</span> <span>Management.</span></h1>
        <p className="fx-description">Pro-grade technology for professional wedding photography studios. <span>Intelligent by design. Powerful by nature.</span></p>
        <div className="fx-hero-actions">
          <a href="#product-demo" className="fx-cta">Explore Studio X OS <ArrowDown size={18} aria-hidden="true"/></a>
          <a href="#showreel" className="xh-showreel-link"><Play size={17} fill="currentColor" aria-hidden="true"/> Watch the film</a>
        </div>
      </div>
      <div className="fx-stage"><HeroStudioPreview pageMode={pageMode} /></div>
    </div>
    <div className="fx-frame fx-signature">
      <span>One intelligent operating system. <b>/</b> Create without limits.</span>
      <a href="#product-demo" aria-label="Scroll to workspace"><ArrowDown size={18} /></a>
    </div>
  </section>;
}

export function FutureFinance({ pageMode }) {
  return <FutureChapter id="financial-intelligence" number="08" label="Financial intelligence" flipped
    title={['Know your numbers.', 'Own your growth.']}
    description={['Payments, invoices, revenue insights and studio analytics.', 'See the bigger picture. Make smarter decisions.']}
    footer="Finance / Payments / Studio analytics"
    action={<a className="fx-text-link" href="#tour-finance">Explore finance <ArrowUpRight size={17}/></a>}>
    <WorkspaceSpotlight screen="finance" pageMode={pageMode}/>
  </FutureChapter>;
}

export function FutureClose() {
  return <section id="start" className="fx-ending" aria-labelledby="fx-ending-title" data-scene="">
    <Aurora />
    <div className="fx-frame fx-centered">
      <div className="fx-kicker">Built for the ambitious</div>
      <h2 className="fx-title" id="fx-ending-title"><span>You create extraordinary stories.</span> <span>We power everything behind them.</span></h2>
      <p className="fx-description">More than software. More than studio management.</p>
      <img alt="" src="/assets/studio-x-os/symbol-color-144-20261108.webp" width="80" height="80" loading="lazy" />
      <strong>Studio X OS</strong><small>Create without limits.</small>
      <a className="fx-cta" href="/signup">Discover Studio X OS <ArrowUpRight size={18} aria-hidden="true"/></a>
      <p className="fx-disclosure">Concept previews use sample data. Features vary by plan and availability.</p>
    </div>
  </section>;
}
