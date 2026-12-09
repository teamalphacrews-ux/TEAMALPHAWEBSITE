import { ArrowRight, ArrowUpRight, BookOpen, FileText, Link2 } from 'lucide-react';
import './productDocsTeaser.css';

const guides = [
  { slug: 'getting-started', icon: BookOpen, title: 'Set up your studio', summary: 'Add your first client and project.' },
  { slug: 'quotations', icon: FileText, title: 'Prepare a quotation', summary: 'Build, preview and share a quote.' },
  { slug: 'client-guide', icon: Link2, title: 'Use the client smart link', summary: 'Find project updates and payment details.' },
];

export default function ProductDocsTeaser() {
  return (
    <section className="sos-guide-entry" id="docs" aria-labelledby="sos-docs-heading">
      <div className="sos-container">
        <div className="sos-guide-entry-heading">
          <div>
            <h2 id="sos-docs-heading">Studio X OS guides</h2>
            <p>Get started with your workspace or share a guide with a client.</p>
          </div>
          <a href="/studio-os/docs" className="sos-guide-entry-all">
            Browse all guides <ArrowUpRight size={17} aria-hidden="true" />
          </a>
        </div>
        <ul className="sos-guide-list">
          {guides.map(guide => (
            <li key={guide.slug}>
              <a href={`/studio-os/docs/${guide.slug}`} className="sos-guide-link">
                <span className="sos-guide-icon"><guide.icon size={20} aria-hidden="true" /></span>
                <div>
                  <h3>{guide.title}</h3>
                  <p>{guide.summary}</p>
                </div>
                <ArrowRight size={18} aria-hidden="true" />
              </a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
