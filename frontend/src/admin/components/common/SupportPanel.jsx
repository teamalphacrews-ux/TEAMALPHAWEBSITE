import { lazy, Suspense, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, Headphones, X } from 'lucide-react';
import useMobileViewport from './useMobileViewport';
import useStudioDialog from '../studio/useStudioDialog';
import StudioButton from './StudioButton';
import StudioPortalSurface from './StudioPortalSurface';
import './supportPanel.css';

const SupportChat = lazy(() => import('./SupportChat'));
const SupportTickets = lazy(() => import('./SupportTickets').then(module => ({ default: module.SupportTickets })));
const TicketPreview = lazy(() => import('./SupportTickets').then(module => ({ default: module.TicketPreview })));
const sections = { ask: 'Ask StudioXOS', tickets: 'My tickets', articles: 'Help articles' };

// Setup has its own theme and no preference sync until the workspace is ready.
function SetupSurface(props) {
  useMobileViewport();
  return <div {...props} className="studio-setup" />;
}

export default function SupportPanel({ setupTheme, initialTab, token, context, onClose, markTicketsRead }) {
  const [tab, setTab] = useState(initialTab);
  const [chatTab, setChatTab] = useState(initialTab === 'tickets' ? null : initialTab);
  const [preview, setPreview] = useState(null);
  const [tickets, setTickets] = useState(initialTab === 'tickets' ? {} : null);
  const [submitted, setSubmitted] = useState(null);
  const [busy, setBusy] = useState(false);
  const dialog = useStudioDialog(onClose, { canClose: !busy });
  const previewRef = useRef(null);
  const ticketRef = useRef(null);

  function navigate(next) {
    if (next === 'ask' || next === 'articles') setChatTab(next);
    if (next === 'tickets' && !tickets) setTickets({});
    setTab(next);
  }
  function focusSection(ref) {
    requestAnimationFrame(() => {
      if (!ref.current || ref.current.hidden) return;
      ref.current.scrollTop = 0;
      ref.current.focus({ preventScroll: true });
    });
  }
  function showTicket(id, ticket, existing) {
    setTickets({ id, ticket, existing });
    if (ticket || existing) {
      setSubmitted({ issueId: ticket?.issueId || preview?.issueId, id });
      setPreview(null);
    }
    setTab('tickets');
    focusSection(ticketRef);
  }
  function showPreview(draft) {
    setPreview(draft);
    setTab('preview');
    focusSection(previewRef);
  }

  const Surface = setupTheme ? SetupSurface : StudioPortalSurface;
  return createPortal(<Surface id="sx-support-layer" data-studio-theme={setupTheme}>
    <section className="sx-support-panel" ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Help & Support">
      <header className="sx-support-heading">
        <Headphones size={21} aria-hidden="true" /><h2>Help &amp; Support</h2>
        <a href="/studio-os/docs" target="_blank" rel="noopener noreferrer" aria-label="Open guides in a new tab" title="Open guides in a new tab"><BookOpen size={19} aria-hidden="true" /></a>
        <StudioButton variant="icon" label="Close help" icon={X} type="button" onClick={onClose} disabled={busy} data-autofocus />
      </header>
      <div className="sx-support-sections" role="group" aria-label="Help sections">
        {Object.entries(sections).map(([key, label]) =>
          <button type="button" key={key} disabled={busy} aria-pressed={tab === key} onClick={() => navigate(key)}>{label}</button>)}
      </div>
      {preview && tab !== 'preview' && <button type="button" className="sx-support-resume" disabled={busy}
        onClick={() => showPreview(preview)}>Return to ticket preview</button>}
      {chatTab && <div className="sx-support-chat-slot" hidden={tab !== 'ask' && tab !== 'articles'}>
        <Suspense fallback={<p role="status">Opening support…</p>}>
          <SupportChat token={token} context={context} tab={chatTab} onTab={navigate} onPreview={showPreview} onTicket={showTicket} submittedTicket={submitted} />
        </Suspense>
      </div>}
      {tickets && <div hidden={tab !== 'tickets'} ref={ticketRef} tabIndex={-1} className="sx-support-scroll">
        <Suspense fallback={<p role="status">Opening your tickets…</p>}>
          <SupportTickets key={tickets.id || 'list'} token={token} initial={tickets} setBusy={setBusy}
            markTicketsRead={markTicketsRead} active={tab === 'tickets'} onSelect={showTicket} />
        </Suspense>
      </div>}
      {preview && <div hidden={tab !== 'preview'} ref={previewRef} tabIndex={-1} className="sx-support-scroll">
        <Suspense fallback={<p role="status">Opening ticket preview…</p>}>
          <TicketPreview key={preview.issueId} token={token} draft={preview} setBusy={setBusy} onSelect={showTicket} onRefresh={showPreview}
            onCancel={() => { setPreview(null); navigate('ask'); }} />
        </Suspense>
      </div>}
    </section>
  </Surface>, document.body);
}
