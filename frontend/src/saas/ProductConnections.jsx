import { PRODUCT_BRAND } from './productBrandAssets';
import { productConnectionDetails } from './productConnectionDetails';
import './productConnections.css';

const diagramConnections = productConnectionDetails.filter(item => item.position);

export function ProductConnectionArt({ item }) {
  const { image, icon: Icon } = item;
  return <span className="sos-connection-art" aria-hidden="true">
    {image ? <img src={image} alt="" width="32" height="32" loading="lazy" decoding="async" /> : <Icon size={27} strokeWidth={1.5} />}
  </span>;
}

export default function ProductConnections() {
  return <figure className="sos-connections sos-connections-expanded" data-motion-unit="connections" aria-labelledby="sos-connections-caption">
    <div className="sos-connections-map">
      <svg className="sos-connections-lines" viewBox="0 0 1000 500" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <g fill="none" stroke="currentColor" strokeWidth="1.25">
          <path pathLength="1" d="M500 250C500 152 125 240 125 91" />
          <path pathLength="1" d="M500 250C500 165 375 200 375 91" />
          <path pathLength="1" d="M500 250C500 165 625 200 625 91" />
          <path pathLength="1" d="M500 250C500 152 875 240 875 91" />
          <path pathLength="1" d="M500 250C500 330 180 290 180 402" />
          <path pathLength="1" d="M500 250V402" />
          <path pathLength="1" d="M500 250C500 330 820 290 820 402" />
        </g>
      </svg>
      <div className="sos-connections-core"><img src={PRODUCT_BRAND.symbolWhite} alt="Studio X OS" width="512" height="512" loading="lazy" decoding="async" /></div>
      <ul className="sos-connections-list" aria-label="Studio X OS tools and connections">
        {diagramConnections.map(item => {
          const [x, y] = item.position;
          return <li className={`sos-connection-node connection-${item.id}`} key={item.id}
            data-placement={y === 0 ? 'top' : 'bottom'} style={{ '--connection-x': `${x}%`, '--connection-y': `${y}%` }}>
            <ProductConnectionArt item={item} />
            <span className="sos-connection-copy"><strong>{item.name}</strong><small>{item.status}</small></span>
          </li>;
        })}
      </ul>
    </div>
    <figcaption id="sos-connections-caption">Available workflows and planned connections</figcaption>
  </figure>;
}
