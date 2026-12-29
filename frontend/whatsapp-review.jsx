import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { CheckCheck, ArrowLeft, RotateCcw, ShieldCheck, MessageCircle, FileText, Ban, ArrowUpRight, Check, Clock3 } from 'lucide-react';
import MetaComposer from './src/admin/components/integrations/MetaComposer.jsx';
import { replyState } from './src/utils/metaInbox.js';
import { templatePreview } from './src/utils/metaCommercial.js';
import './whatsapp-review.css';

const template = {
  name: 'studioxos_booking_confirmation', language: 'en_US', parameters: 3,
  body: 'Your photography booking {{1}} is confirmed for {{2}} at {{3}}. Reply here if you need to change the time.',
};
const connection = { canTemplates: true, canSend: true, canMedia: false };
const example = ['QA-104', '14 January 2027', '10 am IST'];
const scenarios = [
  { name: 'Maya Rao', initials: 'MR', task: 'Reply to an enquiry', kind: 'Open',
    prompt: 'Please send my booking updates here on WhatsApp. Is my session QA-104 confirmed?',
    hint: 'Send a reply in the open conversation. Check the client preview for the matching text.' },
  { name: 'Dev Shah', initials: 'DS', task: 'Use a booking template', kind: 'Template only',
    prompt: 'Please confirm my photography booking QA-104 and send the booking time to me on WhatsApp.',
    hint: 'The reply window has closed. Select Template, choose the booking confirmation and use the sample details below.' },
  { name: 'Asha Roy', initials: 'AR', task: 'Check an opt-out', kind: 'Opted out',
    prompt: 'STOP', hint: 'This test client withdrew consent. Replies and templates are disabled for this conversation.' },
];
async function demoCatalog(path) {
  if (path !== '/templates') throw new Error('Unavailable in the reviewer site.');
  return { templates: [template] };
}

function newThread(item, index, now) {
  const expired = index === 1;
  const at = now - (expired ? 26 * 60 : 7) * 60000;
  return { id: String(index + 1).repeat(64), ...item, status: 'open', blocked: index === 2,
    version: 1, identityReview: false, windowUntil: at + 86400000,
    // Model an inbound (not imported) message for the actual opt-in picker, entirely in memory.
    messages: [{ id: String(index + 4).repeat(64), direction: 'in', kind: 'text', text: item.prompt,
      origin: 'live', status: 'received', at }] };
}
const time = at => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
function Sandbox() {
  const [now, tick] = useState(Date.now);
  const [threads, setThreads] = useState(() => scenarios.map((item, i) => newThread(item, i, now)));
  const [choice, setChoice] = useState(0);
  const [drafts, setDrafts] = useState({});
  const history = useRef(null);
  const thread = threads[choice];
  const policy = replyState(thread, now);
  const last = thread.messages.at(-1);
  const sent = last.direction === 'out';
  const [phone, togglePhone] = useState(false);
  useEffect(() => { const h = setInterval(() => tick(Date.now()), 15000); return () => clearInterval(h); }, []);
  useEffect(() => { if (history.current) history.current.scrollTop = history.current.scrollHeight; }, [last]);
  function edit(text) { setDrafts(old => ({ ...old, [choice]: { text, version: thread.version } })); }
  function submit(body) {
    if (!body || body.version !== thread.version || thread.blocked) return;
    const t = body.template;
    if (t && (t.name !== template.name || t.body !== template.body || !t.consent || !t.evidence)) return;
    const text = t ? templatePreview(t.body, t.parameters) : body.text;
    if (!text || (!t && !replyState(thread, Date.now()).allowed)) return;
    const message = { text, id: 'out-' + thread.version, direction: 'out', at: Date.now(), isTemplate: !!t };
    setThreads(old => old.map((row, i) => i === choice && row.version === body.version
      ? { ...row, version: row.version + 1, messages: [...row.messages.slice(0, 1), ...row.messages.slice(1).slice(-18), message] }
      : row));
    edit('');
  }
  const go = index => { setChoice(index); togglePhone(false); };
  return <main>
    <div className="top">
      <div className="brand"><img alt="" width="35" height="35" src="/icon.png"/> StudioXOS <span> / </span><small>App Review</small></div>
      <div className="notice"><ShieldCheck size={16}/>Simulation · Sample data only</div>
    </div>
    <header>
      <div><h1>WhatsApp Business</h1><p>Explore a studio inbox with fictional clients. Messages stay in this tab.</p></div>
      <button className="reset" onClick={() => {const start = Date.now(); tick(start); setThreads(scenarios.map((s,i)=>newThread(s,i,start)));setDrafts({});go(0);}}><RotateCcw size={15}/>Reset demo</button>
    </header>
    <section className="desk">
      <aside className="rail">
        <h2>Conversations</h2>
        <nav aria-label="Sample conversations">{threads.map((row,i) => <button key={row.name} aria-current={choice===i?'true':undefined} onClick={()=>go(i)}>
          <span className={'person clr'+i}>{row.initials}</span><span className="who"><strong>{row.name}</strong><small>{row.kind}</small></span>
        </button>)}</nav>
        <section className="help"><small>Review task {choice+1} / 3</small>
          <h3>{thread.task}</h3><p>{thread.hint}</p>
          {!thread.blocked && <details open={choice===1} key={choice}><summary>Template examples</summary>
            <ol>{example.map(x=><li key={x}>{x}</li>)}</ol>
            <p>For opt-in, select the message in this chat, choose Booking, then select the sample request.</p></details>}
        </section>
      </aside>
      <div className="chat">
        <section className="contact"><span className={'person clr'+choice}>{thread.initials}</span>
          <div><h2>{thread.name}</h2><small><Clock3 size={12}/> {policy.label}</small></div>
          <button className="mobile" onClick={()=>togglePhone(!phone)}>{phone?<ArrowLeft size={15}/>:<ArrowUpRight size={15}/>}{phone?'Inbox':'Preview'}</button>
        </section>
        <div className={phone?'folded':''}>
          <section className="history" aria-label="Demo chat history" ref={history}>
            {thread.messages.map(m=><div key={m.id} className={'bubble '+m.direction}>
              {m.isTemplate && <strong><FileText size={13}/>Booking confirmation</strong>}
              {m.text}<small>{m.direction==='in' && choice===1?'Yesterday · ':''}{time(m.at)}{m.direction==='out'&&<CheckCheck size={14}/>}</small>
            </div>)}
          </section>
          {policy.blocked ? <p className="blocked"><Ban size={17}/>This client opted out. Sending is disabled.</p> :
          <MetaComposer key={thread.id+'-'+thread.messages[0].at} api={demoCatalog} row={thread} connection={connection} locked={false} policy={policy}
            draft={drafts[choice]} edit={edit} now={now} submit={submit}/>}
        </div>
      </div>
      <aside className={'client '+(phone?'shown':'')}>
        <div className="label"><MessageCircle size={16}/>Client preview</div>
        <section className="device"><div className="ear"/><div className="studio"><span>F</span>Frame Studio</div>
          <div className="screen"><div className="msg mine">{thread.prompt}</div>
          {sent && <div className="msg theirs" key={last.id}>{last.text}</div>}</div>
          <div className="homebar"/>
        </section>
        <p role="status">{sent?<><Check size={16}/>Simulated delivery</>:thread.blocked?'Sending disabled':'Waiting for a test reply'}</p>
        <small>No WhatsApp account is connected.</small>
      </aside>
    </section>
    <footer>Review environment · Changes clear on reload. Use fictional information only.</footer>
  </main>;
}
createRoot(document.getElementById('root')).render(<Sandbox/>);
