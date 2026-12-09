import { ArrowUpRight, ChevronDown } from 'lucide-react';
import ProductConnections, { ProductConnectionArt } from './ProductConnections';
import { productConnectionDetails } from './productConnectionDetails';
import './productIntegrations.css';

export default function ProductIntegrations() {
  return (
    <section className="sos-integrations-section" id="integrations" aria-labelledby="sos-integrations-title">
      <div className="sos-container">
        <div className="sos-section-heading sos-integrations-heading">
          <h2 id="sos-integrations-title">Powerful AI integrations &amp; tools.</h2>
          <div className="sos-integrations-intro">
            <p>Sync your calendar, share client links and keep delivery close to each project.</p>
            <p className="sos-ai-availability">Draft with ChatGPT or Claude. The studio owner connects the studio’s own API account.</p>
          </div>
        </div>

        <div className="sos-mobile-availability">
          <p>Android &amp; iOS apps are coming soon.</p>
          <a className="sos-feature-link" href="#on-the-go">See the mobile browser demo<ArrowUpRight size={18} aria-hidden="true" /></a>
        </div>

        <ProductConnections />
        <dl className="sos-connection-details" aria-label="Connection availability and limits">
          {productConnectionDetails.filter(({ id }) => !['chatgpt', 'claude', 'smart-link'].includes(id)).map(item => (
            <div key={item.id}>
              <dt>{item.name}<span>{item.status}</span></dt>
              <dd>{item.copy}</dd>
            </div>
          ))}
        </dl>

        <ul className="sos-integrations-directory" aria-label="Connections and availability" role="list">
          {productConnectionDetails.map(item => (
            <li key={item.id}>
              <details>
                <summary>
                  <ProductConnectionArt item={item} />
                  <span className="sos-integrations-directory-label"><strong>{item.name}</strong><small>{item.status}</small></span>
                  <ChevronDown className="sos-integrations-chevron" size={17} aria-hidden="true" />
                </summary>
                <p>{item.copy}</p>
              </details>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
