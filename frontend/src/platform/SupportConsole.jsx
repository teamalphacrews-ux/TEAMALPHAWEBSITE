import { createElement, useState } from 'react';
import { BookOpen, ChartNoAxesCombined, Inbox, RefreshCw } from 'lucide-react';
import PlatformSupport from './PlatformSupport';
import TicketInbox from './TicketInbox';
import ArticleDesk from './ArticleDesk';
import { useSupportData } from './useSupportData';
import { LoadState } from './SupportControls';
import { ratio } from './supportConsoleData';
import './supportConsole.css';

const tabs = [
  ['inbox', 'Inbox', Inbox], ['articles', 'Articles', BookOpen], ['metrics', 'Metrics', ChartNoAxesCombined],
];

function SupportMetrics({ request, refresh }) {
  const result = useSupportData(request, '/help/metrics', refresh);
  if (!result.data) return <LoadState result={result}/>;
  const d = result.data;
  const rows = [
    ['Verified fixes', d.verified],
    ['User confirmations', d.confirmed],
    ['Abandoned chats', d.abandoned],
    ['Failed repairs', d.failedRepairs],
    ['Repeat issues', d.repeat],
    ['Urgent sessions', d.urgent],
    ['Eligible for escalation', d.escalated],
    ['Tickets submitted', d.tickets],
    ['Average time to eligibility', d.escalated && Number.isFinite(d.meanEscalationSeconds) ? Math.round(d.meanEscalationSeconds) + ' sec' : '—'],
  ];
  return <section className="panel psMeasure">
    <h2>Last 30 days</h2>
    <div className="psRates">
      <div>Routine issues resolved<strong>{ratio(d.resolved, d.routine)}</strong>
        <small>{d.resolved} of {d.routine} routine sessions</small></div>
      <div>Positive feedback<strong>{ratio(d.satisfactionPositive, d.satisfactionTotal)}</strong>
        <small>{d.satisfactionPositive} of {d.satisfactionTotal} ratings</small></div>
    </div>
    <p>Each routine session with a verified fix or user confirmation and no submitted ticket counts once. Unresolved and abandoned routine sessions stay in the total.</p>
    <dl>{rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
  </section>;
}

function Desk({ request, refresh, onChanged }) {
  const [tab, setTab] = useState('inbox');
  const Current = { inbox: TicketInbox, articles: ArticleDesk, metrics: SupportMetrics }[tab];
  return <div className="platformSupport psConsole">
    <div className="between psTabs">
      <div className="switch" role="group" aria-label="Support sections">
        {tabs.map(([key, label, Icon]) => <button key={key} onClick={() => setTab(key)} aria-pressed={key === tab}>
          {createElement(Icon, { size: 16, "aria-hidden": true })}{label}
        </button>)}
      </div>
      <button className="icon" onClick={onChanged} aria-label="Refresh support"><RefreshCw size={17}/></button>
    </div>
    <Current request={request} refresh={refresh} onChanged={onChanged}/>
  </div>;
}

function SupportGate(props) {
  const result = useSupportData(props.request, '/help/config');
  if (!result.data) return <LoadState result={result}/>;
  return result.data.enabled === true ? <Desk {...props}/> : <PlatformSupport {...props}/>;
}

export default function SupportConsole(props) {
  return props.section === 'tickets' ? <SupportGate {...props}/> : <PlatformSupport {...props}/>;
}
