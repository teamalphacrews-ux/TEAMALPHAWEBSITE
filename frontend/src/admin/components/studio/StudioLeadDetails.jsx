import { PlanLock } from "../../../saas/PlanLock";
import { hasFeature } from "../../../saas/planAccess.js";
import { newRecordCreationKey } from "../../../utils/recordCreationKey.js";
import { useAuth } from '../../../context/AuthContext';
import { hasModuleAccess } from '../../../utils/moduleAccess';
import StudioSelect from "../common/StudioSelect";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import axios from "axios";
import toast from "react-hot-toast";
import { X, CalendarDays, MapPin, Mail, Phone, ArrowUpRight, Pencil, Check, Plus, Archive, Trash2, Circle, CheckCircle2, Users, Wallet, FolderOpen, FileText, Loader2 } from "lucide-react";
import { SalesOwner } from './EnquirySales';
import StudioLeadForm from "./StudioLeadForm";
import StudioButton from '../common/StudioButton';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';
import { formatStudioDate, studioDayKey } from '../../../utils/studioTime';
import { useStudioPreferences } from '../common/StudioPreferences';
import { canWriteWorkspaceModule } from '../../../utils/workspaceActions';
import { enquiryFollowUp, enquiryNextStep, enquiryProjectId, enquiryQuoteId, enquiryRemovalAction } from '../../../utils/enquiryWorkflow';
import useStudioDialog from "./useStudioDialog";
import { applyProductionTaskUpdate } from '../../utils/productionTaskUpdate';
import { studioApi, studioAuth, initials, statusClass, leadStatusLabel, displayDate, dateInput, money, paidAmount, remainingAmount, populatedTasks, mergeLead } from "./leadUtils";

import './enquiryDetail.css';

function TaskWorkspace({ lead, onChange, canCreate, canUpdate, canDelete }) {
  const tasks = populatedTasks(lead);
  const [title, setTitle] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [busy, setBusy] = useState(null);
  const [editing, setEditing] = useState(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDueDate, setEditDueDate] = useState("");
  const inFlight = useRef(false);
  const creationKey = useRef(null);
  const updateTasks = (next) => onChange({ ...lead, tasks: next });

  const add = async (event) => {
    event.preventDefault();
    if (!canCreate || !title.trim() || inFlight.current) return;
    inFlight.current = true;
    setBusy("new");
    try {
      creationKey.current ||= newRecordCreationKey();
      const response = await axios.post(`${studioApi}/api/leads/${lead._id}/tasks`, { title: title.trim(), dueDate: dueDate || null, status: "pending", creationKey: creationKey.current }, studioAuth());
      updateTasks([...tasks, response.data]);
      creationKey.current = null;
      setTitle(""); setDueDate(""); toast.success("Task added");
    } catch (err) { toast.error(err.response?.data?.error || "Couldn’t add the task"); } finally { setBusy(null); inFlight.current = false; }
  };
  const update = async (task, payload) => {
    if (!canUpdate || inFlight.current) return;
    inFlight.current = true;
    setBusy(task._id);
    try {
      const response = await axios.patch(`${studioApi}/api/tasks/${task._id}`, payload, studioAuth());
      updateTasks(applyProductionTaskUpdate(tasks, response.data));
      setEditing(null);
    } catch { toast.error("Couldn’t update the task"); } finally { setBusy(null); inFlight.current = false; }
  };
  const remove = async (task) => {
    if (!canDelete || inFlight.current) return;
    if (!window.confirm(`Delete task “${task.title}”?`)) return;
    inFlight.current = true;
    setBusy(task._id);
    try { await axios.delete(`${studioApi}/api/tasks/${task._id}`, studioAuth()); updateTasks(tasks.filter((item) => item._id !== task._id)); }
    catch { toast.error("Couldn’t delete the task"); } finally { setBusy(null); inFlight.current = false; }
  };
  return <section className="studio-card studio-crm-detail-card">
    <div className="studio-crm-section-heading"><div><span className="studio-eyebrow">THE WORK AHEAD</span><h3>Project checklist</h3></div><span className="studio-badge">{tasks.filter((task) => task.status !== "completed").length} open</span></div>
    {canCreate && <form className="studio-crm-task-form" onSubmit={add}><input aria-label="New task title" className="studio-input" placeholder="Add a task for this project…" value={title} onChange={(event) => setTitle(event.target.value)} required /><label className="studio-field studio-crm-task-date"><span>Due date (optional)</span><input aria-label="Task due date" type="date" className="studio-input" value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></label><button className="studio-button primary" disabled={busy === "new"}><Plus size={16} />Add task</button></form>}
    <div className="studio-crm-task-list">{tasks.length ? tasks.map((task) => <div className={`studio-crm-task ${task.status === "completed" ? "completed" : ""}`} key={task._id}>
      {canUpdate ? <button className="studio-icon-button" aria-label={task.status === "completed" ? `Reopen ${task.title}` : `Complete ${task.title}`} disabled={busy === task._id} onClick={() => update(task, { status: task.status === "completed" ? "pending" : "completed" })}>{task.status === "completed" ? <CheckCircle2 size={20} /> : <Circle size={20} />}</button> : <span className="studio-crm-task-marker">
        {task.status === "completed" ? <CheckCircle2 size={20} aria-hidden="true" /> : <Circle size={20} aria-hidden="true" />}
        <span className="sr-only">{task.status === "completed" ? 'Completed' : 'Open'}</span>
      </span>}
      {canUpdate && editing === task._id ? <form className="studio-crm-task-edit" onSubmit={(event) => { event.preventDefault(); if (editTitle.trim()) update(task, { title: editTitle.trim(), dueDate: editDueDate || null }); }}><input aria-label="Edit task title" autoFocus required className="studio-input" value={editTitle} onChange={(event) => setEditTitle(event.target.value)} /><label className="studio-field studio-crm-task-date"><span>Due date (optional)</span><input aria-label="Edit task due date" type="date" className="studio-input" value={editDueDate} onChange={(event) => setEditDueDate(event.target.value)} /></label><button className="studio-icon-button" aria-label="Save task" disabled={busy === task._id}><Check size={17} /></button><button type="button" className="studio-icon-button" aria-label="Cancel task edit" onClick={() => setEditing(null)}><X size={17} /></button></form> : <><div className="studio-crm-task-title"><strong>{task.title}</strong>{task.dueDate && <small>Due {displayDate(task.dueDate)}</small>}</div>{canUpdate && <button className="studio-icon-button" aria-label={`Edit ${task.title}`} onClick={() => { setEditing(task._id); setEditTitle(task.title); setEditDueDate(dateInput(task.dueDate)); }}><Pencil size={15} /></button>}{canDelete && <button className="studio-icon-button" aria-label={`Delete ${task.title}`} disabled={busy === task._id} onClick={() => remove(task)}><Trash2 size={15} /></button>}</>}
    </div>) : <div className="studio-crm-inline-empty"><CheckCircle2 size={22} /><p>{canCreate ? "No tasks yet. Add the next step above." : "No tasks yet."}</p></div>}</div>
  </section>;
}

export default function StudioLeadDetails({ lead: initialLead, onClose, onUpdate, onRemove, onGenerateInvoice, existingInvoice, isProject = false, focusCrew = false, timezone: studioTimezone, onOpenProject, onPrepareQuote, workflowBusy = '', workflowError = '' }) {
  const { user } = useAuth();
  const canUpdate = !IS_COMMERCIAL_DEPLOYMENT || canWriteWorkspaceModule(user, 'enquiries');
  const canUpdateTasks = !IS_COMMERCIAL_DEPLOYMENT || canWriteWorkspaceModule(user, 'production');
  const canDeleteTasks = canUpdateTasks && (!IS_COMMERCIAL_DEPLOYMENT || (user?.workspaceRole || user?.workspace?.role) !== 'staff');
  const canCreateInvoice = !IS_COMMERCIAL_DEPLOYMENT || canWriteWorkspaceModule(user, 'invoices');
  const finance = hasModuleAccess(user, 'finance'), production = hasModuleAccess(user, 'production'), galleries = hasModuleAccess(user, 'galleries'), canCrew = hasModuleAccess(user, 'crew') && hasFeature(user?.workspace, 'crew');
  const [lead, setLead] = useState(initialLead);
  const [tab, setTab] = useState("overview");
  const [permission, setPermission] = useState('');
  const [editing, setEditing] = useState(false);
  const [photographers, setPhotographers] = useState([]);
  const [crew, setCrew] = useState("");
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const dialogRef = useStudioDialog(onClose, { canClose: !saving && !workflowBusy });
  const bodyRef = useRef(null);
  const tasksTab = useRef(null);
  const crewHeading = useRef(null);
  useEffect(() => {
    if (!focusCrew || !crewHeading.current) return;
    crewHeading.current.focus({ preventScroll: true });
    crewHeading.current.scrollIntoView({ block: "center", behavior: "instant" });
  }, [focusCrew]);
  const [notes, setNotes] = useState(initialLead.notes || "");
  const followUpField = useRef(null);
  const { preferences } = useStudioPreferences();
  const timezone = studioTimezone || (preferences.timezone === 'studio' ? user?.workspace?.timezone : preferences.timezone);
  const today = studioDayKey(new Date(), timezone);
  const scheduledDay = enquiryFollowUp(lead, today, timezone).day;
  const [followUpDraft, setFollowUp] = useState(null);
  const followUp = followUpDraft ?? (scheduledDay || '');
  const [showFollowUp, setShowFollowUp] = useState(false);
  useEffect(() => {
    if (showFollowUp) followUpField.current?.focus();
  }, [showFollowUp]);
  const [deliveryPasswordChanged, setDeliveryPasswordChanged] = useState(false);
  const [delivery, setDelivery] = useState({ cloudLink: initialLead.cloudLink || "", cloudPassword: initialLead.cloudPassword || "" });

  useEffect(() => {
    if (!canCrew) return;
    axios.get(`${studioApi}/api/photographers`, studioAuth()).then(({ data }) => setPhotographers(Array.isArray(data) ? data : [])).catch(() => {});
  }, [canCrew]);

  const sync = (updated) => {
    const next = mergeLead(lead, updated);
    if (lead.phone !== next.phone || lead.email !== next.email) setPermission('');
    setLead(next); onUpdate(next);
  };
  const patch = async (payload, success) => {
    if (!canUpdate || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    try {
      const { data } = await axios.patch(`${studioApi}/api/leads/${lead._id}`, payload, studioAuth());
      sync(data);
      if (success) toast.success(success);
    } catch { toast.error("Couldn’t save these changes. Please try again."); } finally { setSaving(false); inFlight.current = false; }
  };
  const addCrew = (event) => { event.preventDefault(); if (!crew || (lead.people || []).includes(crew)) return; patch({ people: [...(lead.people || []), crew] }, "Crew member assigned"); setCrew(""); };
  const tasks = populatedTasks(lead);
  const completed = tasks.filter((task) => task.status === "completed").length;
  const progress = tasks.length ? Math.round(completed / tasks.length * 100) : 0;
  const safeCloudLink = /^https?:\/\//i.test(lead.cloudLink || "") ? lead.cloudLink : null;

  const removalAction = onRemove ? enquiryRemovalAction(lead) : '';
  const removalLabel = removalAction === 'archive' ? 'Archive enquiry' : 'Delete enquiry';
  const guided = IS_COMMERCIAL_DEPLOYMENT && !isProject;
  const canCreateProject = canUpdate && (!guided || canWriteWorkspaceModule(user, 'projects'));
  const canProject = Boolean(onOpenProject) && hasModuleAccess(user, 'projects') &&
    (!guided || enquiryProjectId(lead) || canCreateProject);
  const canQuote = Boolean(onPrepareQuote) && hasModuleAccess(user, 'quotations') &&
    (guided ? enquiryQuoteId(lead) || (canCreateProject && canWriteWorkspaceModule(user, 'quotations')) : hasModuleAccess(user, 'projects'));
  const next = guided ? enquiryNextStep(lead, {
    canProject, canQuote, canUpdate, today, timezone,
  }) : null;
  const tabs = [
    { id: "overview", title: "Overview" },
    { id: "tasks", title: tasks.length ? `Tasks · ${tasks.length}` : "Tasks", visible: production },
    { id: "delivery", title: "Delivery", visible: galleries },
  ].filter(item => item.visible !== false);
  const changeTab = (id) => {
    if (id === tab) return;
    setTab(id);
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  };
  const followUpIsNext = next?.action === 'followup';
  const followUpLabel = scheduledDay ? formatStudioDate(scheduledDay, {}, 'UTC') : 'No follow-up scheduled';
  const followUpForm = canUpdate && <form className="enquiry-detail-followup-form" onSubmit={event => {
    event.preventDefault();
    const updateStatus = followUp && !['Converted', 'Archived'].includes(lead.status);
    patch({ followUpDate: followUp || null, ...(updateStatus ? { status: 'Follow-up' } : {}) }, followUp ? 'Follow-up scheduled' : 'Follow-up cleared');
  }}>
    <input ref={followUpField} id="enquiry-detail-followup-date" aria-label="Next follow-up date" type="date" className="studio-input"
      value={followUp} onChange={event => setFollowUp(event.target.value)} />
    <div className="studio-crm-card-footer">
      <button className="studio-button small" disabled={saving}>Save follow-up</button>
      {lead.followUpDate && <button type="button" className="studio-crm-text-link" disabled={saving}
        onClick={() => { setFollowUp(''); patch({ followUpDate: null }, 'Follow-up completed'); }}>Mark complete</button>}
    </div>
  </form>;
  const followUpCard = <section className="studio-card studio-crm-detail-card studio-crm-followup">
    <div className="studio-crm-section-heading"><h3>Next follow-up</h3></div>
    <p className="studio-crm-followup-date">{followUpLabel}</p>
    {followUpForm}
  </section>;
  async function stopWhatsApp() {
    if (saving || !canUpdate) return;
    setSaving(true);
    try {
      const result = await axios.post(studioApi + '/api/leads/' + lead._id + '/stop-whatsapp', {}, studioAuth());
      sync({ ...lead, whatsappRevokedAt: result.data.whatsappRevokedAt });
      toast.success('WhatsApp reminders stopped');
    } catch { toast.error('Could not stop reminders. Try again.'); }
    finally { setSaving(false); }
  }
  async function recordPermission() {
    if (saving || !permission) return;
    setSaving(true);
    try {
      const result = await axios.post(studioApi + '/api/leads/' + lead._id + '/whatsapp-permission',
        { source: permission, confirmed: true, phone: lead.phone, email: lead.email, whatsappScope: 'booking-v3' }, studioAuth());
      sync({ ...lead, ...result.data });
      setPermission('');
      toast.success('WhatsApp permission recorded');
    } catch (e) { toast.error(e.response?.data?.error || 'Could not record permission. Try again.'); }
    finally { setSaving(false); }
  }
  const owner = IS_COMMERCIAL_DEPLOYMENT && (user?.workspaceRole || user?.workspace?.role) === 'owner' && !user?.isPreview;
  const canRecord = owner && canUpdate && lead.status !== 'Archived' && !lead.whatsappRevokedAt && !lead.whatsappBookingAt;
  const formDetails = (lead.source || lead.whatsappConsentAt || canRecord) && <div className="studio-crm-brief">
    {lead.source && <><small>ENQUIRY SOURCE</small><p>{lead.source}{lead.enquiryBudget && ' · Budget ' + lead.enquiryBudget}</p></>}
    {lead.whatsappConsentAt && (lead.whatsappRevokedAt ? <p>WhatsApp messages stopped</p> :
      <><p>{lead.whatsappBookingAt ? 'WhatsApp booking and event permission recorded' : lead.whatsappUpdatesAt ? 'WhatsApp updates exclude booking links and event reminders' : 'WhatsApp confirmations and payment reminders only'}</p>
        {canUpdate && <button type="button" className="studio-button small" onClick={stopWhatsApp} disabled={saving}>Stop WhatsApp reminders</button>}</>)}
    {canRecord && <details className="sx-wa-permission">
      <summary>Record WhatsApp permission</summary>
      <p>Only confirm if this client requested WhatsApp updates and reminders for quotes, booking links, upcoming events, invoices, payments and deliveries at {lead.phone || 'their phone number'}. Save the number with its country code first.</p>
      <label>Permission received
        <select className="studio-input" value={permission} onChange={e => setPermission(e.target.value)}>
          <option value="">Choose how</option><option value="written">In writing</option><option value="inPerson">In person</option>
        </select>
      </label>
      <button type="button" className="studio-button small" disabled={saving || !permission || !lead.phone?.trim().startsWith('+')} onClick={recordPermission}>
        Confirm client permission
      </button>
    </details>}
  </div>;
  const occasionCard = <section className="studio-card studio-crm-detail-card studio-crm-occasion"><div className="studio-crm-section-heading"><div><h3>{lead.eventType || "Event details"}</h3></div>{hasModuleAccess(user, 'calendar') && <Link className="studio-icon-button" to="/admin/calendar" aria-label="Open calendar"><ArrowUpRight size={18} /></Link>}</div><div className="studio-crm-facts"><div><CalendarDays size={18} /><span><small>EVENT DATE</small><strong>{displayDate(lead.eventDate)}{lead.eventTime && ` · ${lead.eventTime}`}</strong></span></div><div><MapPin size={18} /><span><small>VENUE</small><strong>{lead.eventLocation || "Venue to be confirmed"}</strong></span></div><div><Mail size={18} /><span><small>EMAIL ADDRESS</small>{lead.email ? <a href={`mailto:${lead.email}`}>{lead.email}</a> : <strong>Not provided</strong>}</span></div><div><Phone size={18} /><span><small>PHONE NUMBER</small>{lead.phone ? <a href={`tel:${lead.phone.replace(/[^0-9+]/g, "")}`}>{lead.phone}</a> : <strong>Not provided</strong>}</span></div></div>{formDetails}
    {canUpdate && IS_COMMERCIAL_DEPLOYMENT && !user?.isPreview && hasFeature(user?.workspace, 'team') &&
      !['Converted','Archived'].includes(lead.status) && <SalesOwner lead={lead} update={sync} />}{lead.remarks && <div className="studio-crm-brief"><small>CREATIVE BRIEF</small><p>{lead.remarks}</p></div>}</section>;
  const crewCard = !canCrew && hasModuleAccess(user, 'crew') ? <PlanLock feature="crew">Assign crew</PlanLock> : canCrew && <section className="studio-card studio-crm-detail-card studio-crm-assigned-crew"><div className="studio-crm-section-heading"><div><h3 ref={crewHeading} tabIndex={-1}>Assigned crew</h3></div><Users size={19} /></div><div className="studio-crm-crew-list">{(lead.people || []).length ? lead.people.map((name) => <div key={name} className="studio-crm-crew-member"><span className="studio-crm-avatar">{initials(name)}</span><strong>{name}</strong>{canUpdate && <button className="studio-icon-button" aria-label={`Remove ${name} from crew`} disabled={saving} onClick={() => { if (window.confirm(`Remove ${name} from this project?`)) patch({ people: lead.people.filter((person) => person !== name) }, "Crew updated"); }}><X size={15} /></button>}</div>) : <p className="studio-muted">Assign the right people when the project is ready.</p>}</div>{canUpdate && <form onSubmit={addCrew} className="studio-crm-assign"><StudioSelect title="Select a crew member" aria-label="Select a crew member" className="studio-input" value={crew} onChange={(event) => setCrew(event.target.value)} required><option value="">Select a crew member</option>{photographers.filter((person) => !(lead.people || []).includes(person.name)).map((person) => <option key={person._id} value={person.name}>{person.name}</option>)}</StudioSelect><StudioButton type="submit" variant="primary" icon={Plus} disabled={!crew || saving}>Assign</StudioButton></form>}</section>;
  const notesCard = <section className="studio-card studio-crm-detail-card studio-crm-notes"><div className="studio-crm-section-heading"><div><h3>Studio notes</h3></div></div>{canUpdate ? <form onSubmit={(event) => { event.preventDefault(); patch({ notes }, "Notes saved"); }}><textarea aria-label="Internal studio notes" rows={4} className="studio-input" value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Decisions, preferences and details to remember…" /><div className="studio-crm-card-footer"><button className="studio-button small" disabled={saving || notes === (lead.notes || "")}>Save notes</button></div></form> : <p className="studio-muted studio-crm-read-only-note">{lead.notes || "No studio notes yet."}</p>}</section>;
  const paymentCard = finance && <section className="studio-card studio-crm-detail-card studio-crm-payment"><div className="studio-crm-section-heading"><div><span className="studio-eyebrow">PROJECT FINANCES</span><h3>Payment summary</h3></div><Wallet size={19} /></div><span className={`studio-badge studio-crm-badge ${statusClass(lead.paymentStatus)}`}>{lead.paymentStatus || "Unpaid"}</span><div className="studio-crm-payment-value">{money(lead.totalAmount)}<small>PROJECT VALUE</small></div><dl><div><dt>Received</dt><dd>{money(paidAmount(lead))}</dd></div><div><dt>Balance due</dt><dd>{money(remainingAmount(lead))}</dd></div></dl><div className="studio-crm-payment-progress"><span style={{ width: `${Number(lead.totalAmount) > 0 ? Math.min(100, paidAmount(lead) / Number(lead.totalAmount) * 100) : 0}%` }} /></div>{onGenerateInvoice && hasModuleAccess(user, 'invoices') && (existingInvoice || canCreateInvoice) && <button className="studio-button studio-crm-full-button" onClick={() => onGenerateInvoice(lead)}><FileText size={16} />{existingInvoice ? "View invoice" : "Create invoice"}<ArrowUpRight size={15} /></button>}<Link className="studio-crm-text-link" to="/admin/finance">Open finance <ArrowUpRight size={14} /></Link></section>;
  const checklistCard = production && <section className="studio-card studio-crm-detail-card studio-crm-workflow">{!isProject && <h3>Task progress</h3>}<div className="studio-crm-workflow-number">{completed}<small> / {tasks.length} tasks</small></div><div className="studio-crm-payment-progress"><span style={{ width: `${progress}%` }} /></div><button type="button" className="studio-crm-text-link" onClick={() => { changeTab("tasks"); tasksTab.current?.focus({ preventScroll: true }); }}>Manage checklist <ArrowUpRight size={14} /></button></section>;
  return createPortal(<div className={"studio-modal-overlay studio-crm-overlay" + (!isProject ? " studio-crm-enquiry-overlay" : "")} onMouseDown={(event) => { if (event.target === event.currentTarget && !saving && !workflowBusy) onClose(); }}>
    <section ref={dialogRef} id={isProject ? undefined : "studio-enquiry-detail"} tabIndex={-1} className={`studio-modal studio-crm-detail ${!isProject ? "studio-crm-enquiry-detail" : ""}`} role="dialog" aria-modal="true" aria-labelledby="studio-lead-detail-title">
      <header className="studio-crm-detail-header">
        <div className="studio-crm-detail-identity">
          <span className="studio-crm-avatar large" aria-hidden="true">{initials(lead.name)}</span>
          <div>
            {isProject && <span className="studio-eyebrow">PROJECT WORKSPACE</span>}
            <h2 id="studio-lead-detail-title">{lead.name}</h2>
            <span className={`studio-badge studio-crm-badge ${statusClass(lead.status)}`}>{leadStatusLabel(lead.status)}</span>
          </div>
        </div>
        <div className={isProject ? "studio-crm-detail-actions" : "studio-crm-enquiry-actions"}>
          {canUpdate && <button type="button" className="studio-button small studio-crm-edit-details" aria-label="Edit details" title="Edit details" disabled={saving || Boolean(workflowBusy)} onClick={() => setEditing(true)}><Pencil size={16} aria-hidden="true" /><span>Edit details</span></button>}
          {removalAction && <StudioButton type="button" size="sm" variant={removalAction === 'archive' ? 'outline' : 'destructive'}
            className="studio-crm-detail-remove" icon={removalAction === 'archive' ? Archive : Trash2} aria-label={removalLabel}
            title={removalLabel} disabled={saving || Boolean(workflowBusy)} onClick={() => onRemove(lead)}>
            <span className="studio-crm-detail-remove-label">{removalLabel}</span>
          </StudioButton>}
          <button type="button" className="studio-icon-button studio-crm-close-details" aria-label="Close details" disabled={saving || Boolean(workflowBusy)} onClick={onClose}><X size={20} aria-hidden="true" /></button>
        </div>
      </header>
      <div className="studio-tabs studio-crm-detail-tabs" role="group" aria-label={isProject ? "Project views" : "Enquiry views"}>
        {tabs.map(item => <button key={item.id} ref={item.id === "tasks" ? tasksTab : undefined} type="button" className={tab === item.id ? "active" : ""} aria-pressed={tab === item.id} onClick={() => changeTab(item.id)}>{item.title}</button>)}
      </div>
      <div ref={bodyRef} className="studio-crm-detail-body">
        {(guided ? tab === "overview" : Boolean(onOpenProject || onPrepareQuote)) && <section className="studio-card studio-crm-next-steps" aria-label="Enquiry next steps">
          <div><h3>{guided ? 'Next step' : 'Continue this enquiry'}</h3>
            <p className="studio-muted">{guided ? next.description : 'Keep the client, project and quotation connected.'}
              {followUpIsNext && scheduledDay && <> <time dateTime={scheduledDay}>{followUpLabel}</time></>}
            </p>
          </div>
          <div className="studio-crm-workflow-actions">
            {followUpIsNext && <StudioButton variant="primary" icon={CalendarDays} disabled={saving || Boolean(workflowBusy)}
              aria-expanded={showFollowUp} aria-controls="enquiry-detail-followup-editor" onClick={() => setShowFollowUp(!showFollowUp)}>{next.label}</StudioButton>}
            {canProject && (!guided || lead.status !== 'Archived' || enquiryProjectId(lead)) && <StudioButton type="button" variant={next?.action === 'project' ? 'primary' : 'secondary'} icon={FolderOpen} loading={workflowBusy === 'project'} disabled={saving || Boolean(workflowBusy) || (lead.status === 'Archived' && !enquiryProjectId(lead))} loadingLabel="Preparing linked project" onClick={() => onOpenProject(lead)}>{enquiryProjectId(lead) ? 'Open project' : 'Create project'}</StudioButton>}
            {canQuote && (!guided || lead.status !== 'Archived' || enquiryQuoteId(lead)) && <StudioButton type="button" variant={!guided || next.action === 'quote' ? 'primary' : 'secondary'} icon={FileText} loading={workflowBusy === 'quote'} disabled={saving || Boolean(workflowBusy) || (lead.status === 'Archived' && !enquiryQuoteId(lead))} loadingLabel="Preparing linked quotation" onClick={() => onPrepareQuote(lead)}>{enquiryQuoteId(lead) ? 'View quotation' : 'Create quotation'}</StudioButton>}
          </div>
          {followUpIsNext && <div id="enquiry-detail-followup-editor" className="enquiry-detail-followup-editor" hidden={!showFollowUp}>
            <label className="enquiry-detail-followup-caption" htmlFor="enquiry-detail-followup-date">Next follow-up date</label>
            {followUpForm}
          </div>}
          {workflowError && <p className="studio-error" role="alert">{workflowError}</p>}
        </section>}
        {tab === 'overview' && (isProject ? <div className="studio-crm-detail-grid">
          <div className="studio-crm-detail-stack">{occasionCard}{crewCard}{notesCard}</div>
          <div className="studio-crm-detail-stack">{paymentCard}{followUpCard}{checklistCard}</div>
        </div> : <div className="enquiry-detail-overview">
          {occasionCard}
          {(finance || production) && <div className="studio-crm-detail-stack enquiry-detail-summary">{paymentCard}{checklistCard}</div>}
          <div className="studio-crm-detail-stack enquiry-detail-operations">{!followUpIsNext && followUpCard}{crewCard}{notesCard}</div>
        </div>)}
        {production && tab === "tasks" && <TaskWorkspace lead={lead} canCreate={canUpdate && canUpdateTasks} canUpdate={canUpdateTasks} canDelete={canDeleteTasks} onChange={(next) => { setLead(next); onUpdate(next); }} />}
        {galleries && tab === "delivery" && <div className="studio-crm-detail-grid"><section className="studio-card studio-crm-detail-card"><div className="studio-crm-section-heading"><div><span className="studio-eyebrow">THE FINISHED STORY</span><h3>Cloud delivery</h3></div><FolderOpen size={20} /></div>{canUpdate && <><p className="studio-muted studio-crm-delivery-help">Keep the delivery folder details with this project.</p><form onSubmit={(event) => { event.preventDefault(); patch({cloudLink: delivery.cloudLink, ...(deliveryPasswordChanged ? {cloudPassword: delivery.cloudPassword} : {})}, "Delivery access saved"); }}><label className="studio-field studio-crm-wide-field">Cloud folder link<input type="url" className="studio-input" value={delivery.cloudLink} onChange={(event) => setDelivery({ ...delivery, cloudLink: event.target.value })} placeholder="https://" /></label><label className="studio-field studio-crm-wide-field">Cloud folder password<input className="studio-input" value={delivery.cloudPassword} onChange={(event) => (setDeliveryPasswordChanged(true), setDelivery({ ...delivery, cloudPassword: event.target.value }))} autoComplete="off" /></label><div className="studio-crm-card-footer"><button className="studio-button primary" disabled={saving}>{saving && <Loader2 size={15} className="studio-crm-spin" />}Save delivery access</button></div></form></>}</section><div className="studio-crm-detail-stack">{safeCloudLink ? <a className="studio-card studio-crm-destination" href={safeCloudLink} target="_blank" rel="noreferrer"><span className="studio-crm-destination-icon"><FolderOpen size={23} /></span><div><h3>Open cloud folder</h3><p>View the delivery folder for this client.</p></div><ArrowUpRight size={19} /></a> : <div className="studio-card studio-crm-detail-card"><FolderOpen size={24} /><h3>Cloud folder pending</h3><p className="studio-muted">Add a folder link when the deliverables are ready.</p></div>}</div></div>}
      </div>
      {canUpdate && editing && <StudioLeadForm timezone={timezone} initialData={lead} onClose={() => setEditing(false)} onSaved={(next) => { sync(next); setNotes(next.notes || ""); setFollowUp(null); setDeliveryPasswordChanged(false); setDelivery({ cloudLink: next.cloudLink || "", cloudPassword: next.cloudPassword || "" }); }} />}
    </section>
  </div>, document.body);
}
