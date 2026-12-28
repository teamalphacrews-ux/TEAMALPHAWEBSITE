import { Cable, ChevronDown, Plus } from 'lucide-react';
import { productConnectionDetails } from './productConnectionDetails';
import './homeConnections.css';

const sharing = ['whatsapp', 'smart-link', 'delivery'];
const writing = ['email', 'chatgpt', 'claude'];
const muse = {
  id: 'muse', name: 'Meta Muse', status: 'Private connector', icon: Cable,
  copy: 'Where enabled, studio owners can create a private key for Muse. Editing needs explicit access. Each email request needs a configured studio mailbox and owner approval.',
};
const groups = [
  ['Studio operations', productConnectionDetails.filter(({ id }) => !sharing.includes(id) && !writing.includes(id))],
  ['Client sharing', productConnectionDetails.filter(({ id }) => sharing.includes(id))],
  ['Email & writing', [...productConnectionDetails.filter(({ id }) => writing.includes(id)), muse]],
];

function Connection({ service, compact }) {
  const { id, name, image, icon: Icon, status, copy } = service;
  const mark = image ? <img width="28" height="28" alt="" src={image} loading="lazy"/> :
    <Icon className="xh-service" aria-hidden="true"/>;
  return <details className="xh-icon-list" data-service={id}>
    <summary>
      {compact ? mark : <span className="fx-provider">{mark}</span>}
      <span>{name} <small>{status}</small></span>
      {compact ? <Plus size={20} aria-hidden="true"/> : <ChevronDown size={18} aria-hidden="true"/>}
    </summary>
    <p>{copy}</p>
  </details>;
}

export default function HomeConnections() {
  if (import.meta.env.VITE_STUDIO_DEPLOYMENT !== 'commercial') {
    return <section id="integrations" className="xh-soft xh-section">
      <div className="xh-wrap xh-split">
        <div>
          <h2>The tools you already use.</h2>
          <p className="xh-lead">Sync a calendar, send a client link or draft a reply. See what each connection supports.</p>
        </div>
        <div className="xh-answers">
          {productConnectionDetails.map(service => <Connection key={service.id} service={service} compact/>)}
        </div>
      </div>
    </section>;
  }

  return <section id="integrations" className="fx-connections" aria-labelledby="fx-connections-title">
    <div className="fx-frame" data-scene="">
      <header>
        <h2 className="fx-title" id="fx-connections-title"><span>The tools you</span> <span>already use.</span></h2>
        <p className="fx-description">Choose a tool to see what it does, which plan you need and where setup requires a separate account or help from your administrator.</p>
      </header>
      <div className="fx-branches" aria-hidden="true">
        <img src="/assets/studio-x-os/symbol-color-144-20261108.webp" width="48" height="48" loading="lazy" alt=""/>
      </div>
      <div className="fx-directory">
        {groups.map(([title, services]) => <div className="fx-group" key={title}>
          <h3>{title}</h3>
          {services.map(service => <Connection key={service.id} service={service}/>)}
        </div>)}
      </div>
    </div>
  </section>;
}
