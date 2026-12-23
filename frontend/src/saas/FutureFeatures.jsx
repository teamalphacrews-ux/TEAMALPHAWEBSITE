import { createElement } from 'react';
import {
  ArrowUpRight, Blocks, LayoutDashboard,
  NotebookPen, Search, ShieldCheck,
  SlidersHorizontal, Workflow,
} from 'lucide-react';
import { WorkspaceSpotlight } from './HomeGallery';
import FutureChapter from './FutureChapter';
import './futureFeatures.css';

const controls = [
  ['Dashboard', 'Arrange your workspace', '#tour-overview', LayoutDashboard],
  ['Workflows', 'Shape your operations', '#tour-project', Workflow],
  ['Integrations', 'Connect your ecosystem', '#integrations', Blocks],
  ['Settings', 'Control your experience', '#tour-settings', SlidersHorizontal],
];

export function FutureControl() {
  return <FutureChapter
    id="control" number="04" label="Absolute control"
    title={['Your studio.', 'Your universe.']}
    description={['Personalise dashboards, configure workflows and settings.', 'Make technology adapt to the way you work.']}
    footer="Limitless connectivity  /  Cutting-edge tools"
  >
    <nav className="xf-controls" aria-label="Explore studio controls">
      {controls.map(([label, detail, href, Icon]) =>
        <a className="xf-control" key={href} href={href}>
          <span className="xf-emblem" aria-hidden="true">{createElement(Icon, { strokeWidth: 1.65 })}</span>
          <span className="xf-detail"><strong>{label}</strong> <span>{detail}</span></span>
          <ArrowUpRight className="xf-arrow" size={19} aria-hidden="true"/>
        </a>
      )}
    </nav>
  </FutureChapter>;
}

const steps = [
  ['01', 'Understand', 'Review enquiries and project context', Search],
  ['02', 'Plan', 'Suggest next actions and workflows', NotebookPen],
  ['03', 'Execute', 'Run approved actions with safeguards', ShieldCheck],
];

function Circuit() {
  return <>
    <path d="M0 92H95L119 68H210L234 92H300 M64 32H150L169 51H220L240 71H300 M48 136H164L184 116H221L244 93 M124 152H192L212 132H232L246 118H300"/>
    <path className="xf-signal" d="M0 92H95L119 68H210L234 92H300 M48 136H164L184 116H221L244 93"/>
    <circle cx="95" cy="92" r="3"/><circle cx="169" cy="51" r="3"/>
    <circle cx="184" cy="116" r="3"/><circle cx="124" cy="152" r="3"/>
  </>;
}

function Orbit() {
  return <div className="xf-orbit" aria-hidden="true">
    <svg viewBox="0 0 600 184" width="600" height="184" fill="none" stroke="currentColor">
      <Circuit/>
      <g transform="translate(600 0) scale(-1 1)"><Circuit/></g>
      <g className="xf-rings">
        <circle cx="300" cy="92" r="82" strokeDasharray="1 6" strokeWidth="2"/>
        <circle cx="300" cy="92" r="71"/>
        <circle cx="300" cy="92" r="58" strokeDasharray="108 10 42 12 7 4"/>
        <circle cx="371" cy="92" r="4" fill="currentColor"/>
        <circle cx="300" cy="34" r="3" fill="currentColor"/>
      </g>
    </svg>
    <img alt="" width="72" height="72" loading="lazy" src="/assets/studio-x-os/symbol-color-144-20261108.webp"/>
  </div>;
}

export function FutureIntelligence() {
  return <FutureChapter
    id="intelligence" number="05" label="Next-generation intelligence" flipped
    title={['Beyond assistance.', 'Towards autopilot.']}
    description={['A vision for intelligent studio operations.', 'Meta and Muse AI integrations are planned capabilities.']}
    footer="AI vision  /  Approvals  /  Intelligent automation"
  >
    <div className="xf-intelligence">
      <Orbit/>
      <strong className="xf-title">Intelligent operations</strong>
      <ol className="xf-steps" role="list" aria-label="Planned workflow">
        {steps.map(([number, label, detail, Icon]) =>
          <li className="xf-step" key={number}>
            <span className="xf-number" aria-hidden="true">{number}</span>
            <span className="xf-detail"><strong>{label}</strong> <span>{detail}</span></span>
            {createElement(Icon, { size: 20, strokeWidth: 1.7, 'aria-hidden': true })}
          </li>
        )}
      </ol>
    </div>
  </FutureChapter>;
}

export function FutureTeam({ pageMode }) {
  return <FutureChapter
    id="team-chat" number="07" label="One team. One frequency."
    title={['Collaboration', 'without boundaries.']}
    description={['Team chats, tasks, meetings and video calls.', 'Keep your entire crew aligned, wherever they are.']}
    footer="Different people. One powerful ecosystem."
    action={<a className="fx-text-link" href="#tour-team-chat">Explore Team Chat <ArrowUpRight size={17}/></a>}
  >
    <WorkspaceSpotlight screen="team-chat" pageMode={pageMode}/>
  </FutureChapter>;
}
