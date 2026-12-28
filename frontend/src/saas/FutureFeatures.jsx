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
  ['Workflows', 'Open the project brief', '#tour-project', Workflow],
  ['Integrations', 'Check available connections', '#integrations', Blocks],
  ['Settings', 'Set your studio defaults', '#tour-settings', SlidersHorizontal],
];

export function FutureControl() {
  return <FutureChapter
    id="control" number="07" label="Personalisation"
    title={['Put today’s work', 'within reach.']}
    description={['Move your schedule above pending edits, put enquiries first or hide sections you rarely use.', 'Each team member can choose their own layout.']}
    footer="Your personal layout leaves the rest of the team’s workspace unchanged."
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
  ['01', 'Choose the details', 'Use only what the reply needs', Search],
  ['02', 'Draft a response', 'Ask for a brief, friendly follow-up', NotebookPen],
  ['03', 'Review before sharing', 'Check the dates, fees and recipient', ShieldCheck],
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
    id="intelligence" number="08" label="AI drafting on Pro" flipped
    title={['Find the words.', 'Keep your voice.']}
    description={['Draft replies with ChatGPT or Claude when your studio has API access.', 'Check the details and adjust the wording before sharing it with a client.']}
    footer="Pro includes drafting tools. Provider setup is required and API usage may cost extra."
  >
    <div className="xf-intelligence">
      <Orbit/>
      <strong className="xf-title">Draft a client reply</strong>
      <ol className="xf-steps" role="list" aria-label="Draft and review">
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
    id="team-chat" number="04" label="Team chat"
    title={['Keep the brief', 'with the crew.']}
    description={['Share family group shots with your second shooter and the ceremony timeline with your filmmaker.', 'Assign edits and review feedback in the same project chat.']}
    footer="Team access starts with Plus. Pro lets owners choose which modules each member can use."
    action={<a className="fx-text-link" href="#tour-team-chat">Explore Team Chat <ArrowUpRight size={17}/></a>}
  >
    <WorkspaceSpotlight screen="team-chat" pageMode={pageMode}/>
  </FutureChapter>;
}
