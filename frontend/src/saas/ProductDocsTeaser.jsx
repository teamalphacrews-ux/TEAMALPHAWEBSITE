import { ArrowUpRight, ArrowRight } from 'lucide-react';
import { PRODUCT_SCREENSHOTS } from './productScreenshotCatalog';
import './productDocsTeaser.css';

const learningPaths = [
  { slug: 'getting-started', screenshot: 'overview', label: 'For your studio', title: 'Set up your studio', summary: 'Add your first client and project.' },
  { slug: 'quotations', screenshot: 'quote-editor', label: 'For bookings', title: 'Prepare a quotation', summary: 'Build, review and share a quote.' },
  { slug: 'client-guide', screenshot: 'client-smart-link', label: 'For your clients', title: 'Use the client link', summary: 'Find project updates and payments.' },
];

export default function ProductDocsTeaser() {
  return <section className="sos-docs-entry" id="docs" aria-labelledby="sos-docs-heading">
    <div className="sos-container">
      <div className="sos-docs-intro">
        <h2 id="sos-docs-heading">Know your workspace.<br /><em>Make it your own.</em></h2>
        <div><p>Step-by-step guides for the people behind the studio and the clients they work with.</p><a href="/studio-os/docs">Explore the Docs<ArrowUpRight size={18} aria-hidden="true" /></a></div>
      </div>
      <div className="sos-docs-paths">
        {learningPaths.map(path => {
          const screen = PRODUCT_SCREENSHOTS[path.screenshot];
          return <a key={path.slug} href={'/studio-os/docs/' + path.slug} className="sos-docs-path">
            <div className="sos-docs-path-image">
              <picture>
                <source media="(max-width: 600px)" srcSet={screen.light.mobile2x} width={screen.mobileWidth} height={screen.mobileHeight} />
                <img src={screen.light.desktop} srcSet={screen.light.desktop + ' 1440w, ' + screen.light.desktop2x + ' 2880w'}
                  sizes="(max-width: 760px) 92vw, (max-width: 1440px) 31vw, 420px" width={screen.width} height={screen.height}
                  alt={screen.description} loading="lazy" decoding="async" />
              </picture>
            </div>
            <span className="sos-docs-path-audience">{path.label}</span>
            <h3>{path.title}<ArrowRight size={20} aria-hidden="true" /></h3>
            <p>{path.summary}</p>
          </a>;
        })}
      </div>
      <p className="sos-docs-image-note">Screen previews use fictional records.</p>
    </div>
  </section>;
}
