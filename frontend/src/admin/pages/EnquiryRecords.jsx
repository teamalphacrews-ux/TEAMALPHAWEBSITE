import { useLayoutEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion as Motion, useIsPresent } from 'framer-motion';
import { Archive, ArrowUpRight, CalendarDays, Ellipsis, Plus, RefreshCw, Trash2, Users } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { hasModuleAccess } from '../../utils/moduleAccess';
import { quotationStatus } from '../../utils/quotationStatus';
import { enquiryProjectId, enquiryProjectDestination, enquiryQuoteId, enquiryQuoteDestination, enquiryRemovalAction } from '../../utils/enquiryWorkflow';
import { WorkspaceActionMenu } from '../components/operations/WorkspaceActionMenu';
import { displayDate, initials, LEAD_STATUSES, leadAttributionLabel, leadStatusLabel, money, statusClass } from '../components/studio/leadUtils';
import './enquiryRecords.css';

const dueDateFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function EnquiryIdentity({ lead, onSelect, showContact = false }) {
  const name = lead.name || 'Unnamed client';
  return <button type="button" className="enquiry-open" aria-label={`Open ${name}`} onClick={() => onSelect(lead)}>
    <span className="enquiry-initials" aria-hidden="true">{initials(name)}</span>
    <span className="enquiry-identity-copy">
      <span className="enquiry-name">{name}<ArrowUpRight size={14} aria-hidden="true" /></span>
      {showContact && (lead.email || lead.phone) && <small>{lead.email || lead.phone}</small>}
    </span>
  </button>;
}

function EnquiryRowActions({ lead, onDelete }) {
  const wrapper = useRef(null);
  const removalHadFocus = useRef(false);
  const action = enquiryRemovalAction(lead);
  useLayoutEffect(() => {
    if (!action && removalHadFocus.current && document.hasFocus() && document.activeElement === document.body) {
      wrapper.current?.closest('[data-enquiry-id]')?.querySelector('.enquiry-open')?.focus({ preventScroll: true });
    }
    removalHadFocus.current = false;
  }, [action]);
  if (!onDelete) return null;
  const archive = action === 'archive';
  const Icon = archive ? Archive : Trash2;
  return <div className="enquiry-secondary" ref={wrapper}>{action && <WorkspaceActionMenu
    className="enquiry-more" ariaLabel={`Actions for ${lead.name}`} label={<Ellipsis size={18} aria-hidden="true" />} hideChevron
  >
    <button type="button" aria-haspopup="dialog" className={archive ? undefined : 'danger'} data-action={action}
      onClick={() => { removalHadFocus.current = true; onDelete(lead); }}>
      <Icon size={16} aria-hidden="true" />{archive ? 'Archive enquiry' : 'Delete enquiry'}
    </button>
  </WorkspaceActionMenu>}</div>;
}

function ProjectCell({ lead }) {
  const { user } = useAuth();
  const project = enquiryProjectId(lead);
  const name = lead.projectName || lead.eventType || 'To be confirmed';
  return <div className="enquiry-project">
    <strong>{project && hasModuleAccess(user, 'projects')
      ? <Link to={enquiryProjectDestination(project)}><span>{name}</span><ArrowUpRight size={12} aria-hidden="true" /></Link> : name}</strong>
    <small>{lead.projectName && lead.eventType && lead.eventType !== lead.projectName ? lead.eventType + ' · ' : ''}{displayDate(lead.eventDate, 'Date to be confirmed')}</small>
    {leadAttributionLabel(lead) && <small>{leadAttributionLabel(lead)}</small>}
  </div>;
}

function QuoteState({ lead }) {
  const { user } = useAuth();
  if (!enquiryQuoteId(lead) || !hasModuleAccess(user, 'quotations')) return null;
  const savedQuote = lead.quotationId && typeof lead.quotationId === 'object' ? lead.quotationId : {};
  const quote = { ...savedQuote, status: savedQuote.status || lead.quotationStatus || 'Draft' };
  const knownValidity = quote.expiryEnabled === false || quote.validUntil || quote.expiresAt || !['Draft', 'Sent', 'Open'].includes(quote.status);
  return <Link className="enquiry-quote" to={enquiryQuoteDestination({ lead })} title={lead.quotationNumber || 'Open quotation'}>
    {knownValidity ? 'Quote ' + quotationStatus(quote).toLowerCase() : 'View quote'}<ArrowUpRight size={12} aria-hidden="true" />
  </Link>;
}

function FollowUp({ day, timing }) {
  if (!day) return <span className="enquiry-unscheduled">Not scheduled</span>;
  return <span className="enquiry-due" data-timing={timing}>
    <time dateTime={day}><CalendarDays size={13} aria-hidden="true" />{dueDateFormat.format(new Date(day + 'T12:00:00Z'))}</time>
    {(timing === 'overdue' || timing === 'today') && <small>{timing === 'today' ? 'Due today' : 'Overdue'}</small>}
  </span>;
}

function EnquiryRow({ lead, finance, onSelect, onDelete, followUp, reducedMotion }) {
  const rowRef = useRef(null);
  const focusWithin = useRef(false);
  const isPresent = useIsPresent();
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (isPresent || !row || !focusWithin.current || !document.hasFocus()) return;
    if (document.activeElement !== document.body && !row.contains(document.activeElement)) return;
    const rows = [...row.parentElement.querySelectorAll('[data-enquiry-id]')];
    const index = rows.indexOf(row);
    const next = [...rows.slice(index + 1), ...rows.slice(0, index).reverse()].find(item => item.dataset.exiting !== 'true');
    const toolbar = row.closest('.studio-enquiries-page')?.querySelector('.studio-crm-toolbar');
    const target = next?.querySelector('.enquiry-open') || toolbar?.querySelector('button:not(:disabled),input');
    target?.focus({ preventScroll: true });
  }, [isPresent]);
  return <Motion.tr ref={rowRef} role="row" className="studio-crm-clickable-row" data-enquiry-id={lead._id} data-exiting={!isPresent || undefined}
    layout={reducedMotion ? false : 'position'} initial={false} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
    transition={{ duration: reducedMotion ? 0 : .15 }} inert={!isPresent || undefined}
    onFocusCapture={() => { focusWithin.current = true; }}
    onBlurCapture={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) focusWithin.current = false; }}
    onClick={event => {
      if (isPresent && event.currentTarget.contains(event.target) && !event.target.closest('button,a')) onSelect(lead);
    }}>
    <td role="cell" className="enquiry-client-cell"><EnquiryIdentity lead={lead} onSelect={onSelect} showContact /></td>
    <td role="cell" className="enquiry-project-cell" data-label="Project & date"><ProjectCell lead={lead} /></td>
    <td role="cell" className="enquiry-stage-cell" data-label="Stage">
      <span className={`studio-badge studio-crm-badge ${statusClass(lead.status)}`}>{leadStatusLabel(lead.status)}</span>
      <QuoteState lead={lead} />
    </td>
    {finance && <td role="cell" className="enquiry-value-cell" data-label="Project value"><strong>{money(lead.totalAmount)}</strong><small>{lead.paymentStatus || 'Unpaid'}</small></td>}
    <td role="cell" className="enquiry-followup-cell" data-label="Follow-up"><FollowUp {...followUp} /></td>
    {onDelete && <td role="cell" className="enquiry-menu-cell"><EnquiryRowActions lead={lead} onDelete={onDelete} /></td>}
  </Motion.tr>;
}

export function EnquiryList({ leads, finance, followUpFor, onSelect, onDelete, reducedMotion }) {
  return <div className="studio-crm-table-scroll enquiry-record-list"><table role="table" aria-label="Enquiries" className="enquiry-record-table">
    <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Client</th><th scope="col" role="columnheader">Project & date</th><th scope="col" role="columnheader">Stage</th>
      {finance && <th scope="col" role="columnheader" className="enquiry-value-cell">Project value</th>}<th scope="col" role="columnheader">Follow-up</th>
      {onDelete && <th scope="col" role="columnheader" className="enquiry-menu-cell"><span className="studio-crm-sr-only">Actions</span></th>}
    </tr></thead><tbody role="rowgroup"><AnimatePresence initial={false}>{leads.map(lead => <EnquiryRow key={lead._id} lead={lead} finance={finance} onSelect={onSelect} onDelete={onDelete} reducedMotion={reducedMotion} followUp={followUpFor(lead)} />)}</AnimatePresence></tbody>
  </table></div>;
}

export function EnquiryResultsState({ loading, hasLeads, onClear, onCreate }) {
  return <div className="studio-empty enquiry-results-state" role="status">
    {loading ? <><RefreshCw size={22} className="studio-crm-spin" aria-hidden="true" /><h3>Loading enquiries…</h3></> : <>
      <Users size={24} aria-hidden="true" /><h3>{hasLeads ? 'No matching enquiries' : 'No enquiries yet'}</h3>
      {hasLeads ? <button type="button" className="studio-button" onClick={onClear}>Clear filters</button>
        : onCreate && <button type="button" className="studio-button primary" onClick={onCreate}><Plus size={16} />Add an enquiry</button>}
    </>}
  </div>;
}

export function EnquiryPipeline({ leads, finance, onSelect, onDelete, followUpFor }) {
  const lanes = new Map(LEAD_STATUSES.map(stage => [stage, []]));
  for (const lead of leads) {
    const stage = lead.status || 'New';
    if (!lanes.has(stage)) lanes.set(stage, []);
    lanes.get(stage).push(lead);
  }
  return <div className="record-pipeline enquiry-board" role="group" aria-label="Enquiries by stage">{[...lanes].filter(([, rows]) => rows.length).map(([stage, rows]) =>
    <section className="record-enquiry-lane enquiry-lane" key={stage} aria-label={leadStatusLabel(stage)}>
      <h2>{leadStatusLabel(stage)}<span>{rows.length}</span></h2><div className="enquiry-lane-records">
        {rows.map((lead, index) => <article className="enquiry-board-card" key={lead._id} data-enquiry-id={lead._id} style={{ '--record-order': Math.min(index, 10) }}>
          <header><EnquiryIdentity lead={lead} onSelect={onSelect} /><EnquiryRowActions lead={lead} onDelete={onDelete} /></header>
          <div className="enquiry-board-project"><ProjectCell lead={lead} /><QuoteState lead={lead} /></div>
          <dl>{finance && <div><dt>Project value</dt><dd className="enquiry-amount">{money(lead.totalAmount)}</dd></div>}
            <div><dt>Follow-up</dt><dd><FollowUp {...followUpFor(lead)} /></dd></div>
          </dl>
        </article>)}
      </div>
    </section>)}</div>;
}
