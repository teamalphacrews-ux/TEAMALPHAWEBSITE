import { hasFeature } from "../../saas/planAccess.js";
import RecordArchiveDialog from '../components/operations/RecordArchiveDialog';
import WorkspaceMotionTitle from '../components/common/WorkspaceMotionTitle';
import { useAuth } from '../../context/AuthContext';
import { hasModuleAccess, hasFullModuleAccess } from '../../utils/moduleAccess';
import WeddingPlannerReview from '../components/projects/WeddingPlannerReview';
import CrewBriefControl from '../components/projects/CrewBriefControl';
import { canWriteWorkspaceModule, canDeleteWorkspaceModule } from '../../utils/workspaceActions';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../saas/release';
import StudioSelect from '../components/common/StudioSelect';
import { useId, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowUpRight,
  CalendarDays,
  ClipboardList,
  FileSignature,
  FileText,
  Mail,
  MapPin,
  Pencil,
  ReceiptText,
  Trash2,
  Users,
} from "lucide-react";
import toast from "react-hot-toast";
import {
  useWorkspaceData,
  workspaceRequest,
  recordError,
} from "../components/operations/workspaceData";
import { OperationsLoading, OperationsModal } from "../components/operations/OperationsUI";
import {
  WorkspaceError,
  WorkspaceEmpty,
} from "../components/operations/WorkspaceUI";
import {
  ProjectForm,
  ContactCreateMenu,
  ContactDocumentForm,
  ReferenceSection,
} from "../components/contacts/ContactWorkflowUI";
import {
  ContactDocuments,
  ContactPaymentSummary,
  ContactPayments,
  ContactSessions,
  ContactConversations,
} from "../components/contacts/ContactRelatedTables";
import "./referenceContacts.css";
import "./projectContactRefinement.css";
import "./studioCommercialProjects.css";
import "./studioRecordDesk.css";
import SectionSelectionIndicator from "./SectionSelectionIndicator";
import { useSectionArrival } from "./useSectionArrival";
import { projectChecklistSummary } from "../components/projects/projectReadiness";
import { WorkspaceActionMenu } from "../components/operations/WorkspaceActionMenu";
import {ProjectOverview,ProjectOperations} from '../components/projects/ProjectOperations';
import ProjectDeleteDialog from "../components/projects/ProjectDeleteDialog";
import {useOfflineDraft,OfflineDraftStatus} from '../../offline/OfflineDrafts';
import {useStudioPreferences} from '../components/common/StudioPreferences';
import {useStudioIdentity} from '../../utils/studioIdentity';
import {formatWorkspaceDate} from '../../utils/workspaceLocale';
import { emailHref, phoneHref } from '../../utils/projectWorkspace';
import { contactDisplayName } from '../components/contacts/contactDirectoryData';
import './projectDetailRefined.css';

const PROJECT_STATUSES = ['Inquiry', 'Booked', 'Completed', 'Archived'];

function projectDirectoryPath(search) {
  const params = new URLSearchParams(typeof search === 'string' && search.startsWith('?') ? search : '');
  params.delete('new');
  params.delete('contact');
  const query = params.toString();
  return '/admin/studio-projects' + (query ? '?' + query : '');
}

function projectContact(value) {
  if (typeof value === 'string') return { _id: value };
  return value && typeof value === 'object' ? value : {};
}

export default function StudioProjectDetail(){const {id}=useParams();return <StudioProjectWorkspace key={id} id={id}/>;}
function StudioProjectWorkspace({id}){
 const { user } = useAuth();
 const canWrite = module => IS_COMMERCIAL_DEPLOYMENT ? canWriteWorkspaceModule(user, module) : hasModuleAccess(user, module);
 const canEditProject = canWrite('projects');
 const canEditDocument = canWrite('contacts');
 const canViewContacts = hasModuleAccess(user, 'contacts');
 const location = useLocation();
 const directory = projectDirectoryPath(location.state?.projectDirectorySearch);
 const canDelete = IS_COMMERCIAL_DEPLOYMENT && canDeleteWorkspaceModule(user, 'projects');
 const navigate=useNavigate(),[sectionParams,setSectionParams]=useSearchParams();
 const tabs=[['overview','Overview'], ...(hasModuleAccess(user,'quotations') || hasModuleAccess(user,'invoices') || hasModuleAccess(user,'contacts') ? [['documents','Documents']] : []), ...(hasModuleAccess(user,'finance') && hasModuleAccess(user,'invoices') ? [['payments','Payments']] : []), ...(hasModuleAccess(user,'crew') ? [['crew','Crew']] : []), ...(hasModuleAccess(user,'production') ? [['delivery','Delivery']] : [])];
 const tab=tabs.some(([value])=>value===sectionParams.get('tab'))?sectionParams.get('tab'):'overview';
 const setTab=value=>setSectionParams(previous=>{const next=new URLSearchParams(previous);if(value==='overview')next.delete('tab');else next.set('tab',value);return next;},{replace:true,state:location.state});
 const panelRef = useRef(null);
 const actionsRef = useRef(null);
 const editTriggerRef = useRef(null);
 const projectActionsTrigger = () => actionsRef.current?.querySelector('button[aria-label="Project actions"]');
 const returnFocus = trigger => requestAnimationFrame(() => trigger?.isConnected && trigger.focus({ preventScroll: true }));
 useSectionArrival(panelRef, tabs.findIndex(([value]) => value === tab), '[role="tabpanel"]:not([hidden])');
 const tabsId=useId();
 const tabsRef = useRef(null);
 const openSection = value => {
   setTab(value);
   tabsRef.current?.querySelector('[data-project-tab="' + value + '"]')?.focus();
 };
 const navigateTabs=event=>{
   if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
   const buttons=[...event.currentTarget.querySelectorAll('[role="tab"]')],index=buttons.indexOf(event.target);
   if(index<0)return;
   event.preventDefault();
   const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(event.key==='ArrowRight'?1:-1)+buttons.length)%buttons.length;
   buttons[next].click();buttons[next].focus();
 };
 const {preferences}=useStudioPreferences(),{identity}=useStudioIdentity();
 const recordDate=value=>formatWorkspaceDate(value,preferences,identity?.timezone);
  const { data: [detail], loading, error, reload } = useWorkspaceData(['/api/studio-projects/' + id]);
  const [editing, setEditing] = useState(false),
    [deleting, setDeleting] = useState(false),
    [confirmArchive, setConfirmArchive] = useState(false),
    [document, setDocument] = useState(null),
    [note, setNote] = useState(""),
    [busy, setBusy] = useState(false),
    [noteError, setNoteError] = useState("");
  const noteDraft=useOfflineDraft({kind:'project-note',recordId:id,value:{body:note},dirty:Boolean(note.trim()),onRestore:value=>setNote(value.body||'')});
  if (!detail?.project || String(detail.project._id) !== id)
    return (
      <div className="reference-workspace project-contact-workspace">
        <Link to={directory} className="reference-back">
          <ArrowLeft size={17} />
          Projects
        </Link>
        <WorkspaceError error={error} retry={reload} />
        {!error && <WorkspaceEmpty
          loading={loading}
          title="Project unavailable"
          description="Choose another project or try loading again."
        />}
      </div>
    );
  const {
      project,
      quotations = [],
      invoices = [],
      sessions = [],
      documents = [],
    } = detail;
  const contact = projectContact(project.contactId);
  const clientName = canViewContacts && contact._id ? contactDisplayName(contact) : '';
  const hasClient = Boolean(contact._id);
  const plannerQuotes = IS_COMMERCIAL_DEPLOYMENT && canEditProject && hasFullModuleAccess(user) && hasClient
    ? quotations.filter(q => q.status === 'Accepted' && q.contactId === contact._id) : [];
  const additionalClients = canViewContacts && Array.isArray(project.additionalClients)
    ? project.additionalClients.map(projectContact).filter(client => client._id) : [];
  const query = new URLSearchParams({ project: id, ...(hasClient ? { contact: contact._id } : {}) }).toString();
  const storedStatus = typeof project.status === 'string' ? project.status.trim() : '';
  const status = PROJECT_STATUSES.find(value => value.toLowerCase() === storedStatus.toLowerCase()) || storedStatus || 'Inquiry';
  const openDocument = typeOrRecord => {
    if (typeof typeOrRecord === 'string' && (!canEditDocument || !hasClient)) return;
    setDocument(typeof typeOrRecord === 'string' ? { type: typeOrRecord } : { type: typeOrRecord.type, record: typeOrRecord });
  };
  const setStatus = async (nextStatus) => {
    if (!canEditProject || busy || nextStatus === status) return;
    if (nextStatus === 'Archived' && !confirmArchive) {
      setConfirmArchive(true);
      return;
    }
    setBusy(true);
    try {
      await workspaceRequest("patch", "/api/studio-projects/" + id, { status: nextStatus });
      if (nextStatus === 'Archived') navigate(directory, { replace: true });
      else reload();
    } catch (err) {
      toast.error(recordError(err));
    } finally {
      setConfirmArchive(false);
      setBusy(false);
    }
  };
  const addNote = async (event) => {
    event.preventDefault();
    if (!canEditProject || !note.trim() || busy) return;
    if(noteDraft.candidate){setNoteError('Restore or discard the local draft before submitting.');return;}
    if(!navigator.onLine){const kept=await noteDraft.saveNow();if(kept)toast.success('Saved on this device. Reconnect and submit the note.');else setNoteError('The note could not be saved locally. Keep this page open.');return;}
    setBusy(true);
    setNoteError("");
    try {
      await workspaceRequest("post", `/api/studio-projects/${id}/notes`, {
        body: note,
      });
      await noteDraft.clear().catch(()=>toast('The note was saved. Review local drafts before resubmitting.'));
      setNote("");
      reload();
    } catch (err) {
      if(!err.response||err.response.status>=500)await noteDraft.markUncertain();
      setNoteError(recordError(err));
    } finally {
      setBusy(false);
    }
  };
  const documentActions = hasClient ? [
    { label: 'Quote', module: 'quotations', icon: FileText, action: () => navigate('/admin/quotations?' + query) },
    { label: 'Invoice', module: 'invoices', icon: ReceiptText, action: () => navigate('/admin/invoices/new?' + query) },
    { label: 'Contract', module: 'contacts', icon: FileSignature, action: () => openDocument('Contract') },
    { label: 'Questionnaire', module: 'contacts', icon: ClipboardList, action: () => openDocument('Questionnaire') },
  ].filter(option => canWrite(option.module)) : [];
  const canSchedule = hasClient && canWrite('calendar');
  const canDraftMessage = hasClient && canEditDocument;
  const projectDate = project.startDate && recordDate(project.startDate);
  const notes = Array.isArray(project.notes) ? project.notes : [];
  const label = project.name || 'Untitled project';
  const titleIncludesClientAndType = clientName && project.type && label === clientName + ' · ' + project.type;
  const editProject = trigger => {
    editTriggerRef.current = trigger;
    setEditing(true);
  };
  const closeEditor = () => {
    setEditing(false);
    returnFocus(editTriggerRef.current);
  };
  return (
    <div className={'reference-workspace project-hub project-contact-workspace project-contact-detail project-record-detail' + (IS_COMMERCIAL_DEPLOYMENT ? ' sx-project-detail' : '')}>
      <header className="project-profile-heading">
        <Link className="project-profile-back" aria-label="Back to projects" to={directory}><ArrowLeft size={15} aria-hidden="true" />Projects</Link>
        <div className="project-profile-heading-row">
          <div className="project-profile-identity">
            <div className="project-profile-title">
              <WorkspaceMotionTitle>{label}</WorkspaceMotionTitle>
              {canEditProject ? <StudioSelect aria-label="Project status" className="project-profile-status" value={status} disabled={busy} onChange={event => setStatus(event.target.value)}>
                {!PROJECT_STATUSES.includes(status) && <option>{status}</option>}
                {PROJECT_STATUSES.map(value => <option key={value}>{value}</option>)}
              </StudioSelect> : <span className="reference-status">{status}</span>}
            </div>
            <div className="project-profile-meta">
              {clientName && !titleIncludesClientAndType && <Link to={'/admin/contacts/' + contact._id}>{clientName}</Link>}
              {project.type && !titleIncludesClientAndType && <span>{project.type}</span>}
              {projectDate && <span><CalendarDays size={14} aria-hidden="true"/>{projectDate}</span>}
              {project.location && <span><MapPin size={14} aria-hidden="true"/>{project.location}</span>}
            </div>
          </div>
          <div className="project-profile-actions" ref={actionsRef}>
            {canEditProject && <WorkspaceActionMenu label="Actions" ariaLabel="Project actions" triggerVariant="outline" disabled={busy}>
              <button aria-haspopup="dialog" onClick={() => editProject(projectActionsTrigger())}>Edit project</button>
              {status !== 'Archived' && <button type="button" aria-haspopup="dialog" onClick={() => setConfirmArchive(true)}>Archive project</button>}
              {canDelete && <button className="sx-project-menu-delete" aria-haspopup="dialog" onClick={() => setDeleting(true)}>
                <Trash2 size={16} aria-hidden="true" />Delete project
              </button>}
            </WorkspaceActionMenu>}
            {hasClient && <ContactCreateMenu contact={contact} projectId={id} onDocument={openDocument} />}
          </div>
        </div>
      </header>
      <WorkspaceError error={error} retry={reload} />
      <div ref={tabsRef} data-wrap-sections={IS_COMMERCIAL_DEPLOYMENT ? "" : undefined} data-section-selector={IS_COMMERCIAL_DEPLOYMENT ? "line" : undefined} className="project-hub-tabs project-contact-detail-tabs" style={{ '--project-contact-tab-count': tabs.length }} role="tablist" aria-label="Project sections" onKeyDown={navigateTabs}>{tabs.map(([value,label])=><button type="button" key={value} role="tab" data-project-tab={value} id={`${tabsId}-tab-${value}`} aria-controls={`${tabsId}-panel-${value}`} aria-selected={tab===value} tabIndex={tab===value?0:-1} onClick={()=>setTab(value)}>{label}</button>)}{IS_COMMERCIAL_DEPLOYMENT && <SectionSelectionIndicator selection={tab} />}</div>
      {IS_COMMERCIAL_DEPLOYMENT && tab === 'overview' && <ProjectSummary detail={detail} user={user} onTab={openSection} />}
      <div ref={panelRef} className={'reference-detail-grid project'+(tab==='overview'?'':' project-hub-wide')}>
        <div style={{ minWidth: 0 }}>
          {tabs.map(([value])=><div key={value} role="tabpanel" id={`${tabsId}-panel-${value}`} aria-labelledby={`${tabsId}-tab-${value}`} data-project-section={value} hidden={tab!==value} tabIndex={0}>{tab===value&&<>
          {tab==='overview'&&<ProjectOverview detail={detail} onTab={openSection} refreshing={loading} loadError={error}/>}
          {tab==='documents'&&<div className="project-profile-document-stack">
            <ReferenceSection title="Documents">
              <ContactDocuments quotations={quotations} invoices={invoices} documents={documents} onDraft={openDocument} />
              {documentActions.length > 0 && <div className="project-profile-document-actions" aria-label="Create a document" role="group">
                {documentActions.map(option => {
                  const Icon = option.icon;
                  return <button type="button" key={option.label} className="studio-button" onClick={option.action}>
                    <Icon size={16} aria-hidden="true" />{'New ' + option.label.toLowerCase()}
                  </button>;
                })}
              </div>}
            </ReferenceSection>
            {status === 'Booked' && plannerQuotes.length > 0 && <ReferenceSection title="Wedding planner">
              <WeddingPlannerReview project={project} quotes={plannerQuotes} pending={detail.plannerReviewIds} onDecision={reload}/>
            </ReferenceSection>}
            {hasModuleAccess(user,'calendar') && (canSchedule || sessions.length > 0) && <ReferenceSection title="Sessions"
              headingAction={canSchedule && <button className="studio-button" onClick={() => navigate('/admin/calendar?' + query)}><CalendarDays size={16} aria-hidden="true" />Schedule session</button>}>
              <ContactSessions sessions={sessions} />
            </ReferenceSection>}
            {canViewContacts && (canDraftMessage || documents.some(item => item.type === 'Message')) && <ReferenceSection title="Conversations"
              headingAction={canDraftMessage && <button className="studio-button" aria-haspopup="dialog" onClick={() => openDocument('Message')}><Mail size={16} aria-hidden="true" />Draft message</button>}>
              <ContactConversations documents={documents} onDraft={openDocument}/>
            </ReferenceSection>}
          </div>}
          {tab==='payments'&&<ReferenceSection title="Payments">
            <ContactPaymentSummary invoices={invoices}/><ContactPayments invoices={invoices}/>
          </ReferenceSection>}
          {IS_COMMERCIAL_DEPLOYMENT && tab === 'crew' && status === 'Booked' && canEditProject &&
            hasFullModuleAccess(user) && hasFeature(user?.workspace,'crew') &&
            <CrewBriefControl project={project} sessions={sessions}/>}
          {['crew','delivery'].includes(tab)&&<ProjectOperations key={id+tab} projectId={id} projectStatus={status} production={detail.production} mode={tab} onSaved={reload}/>}

          </>}</div>)}
        </div>
        {tab==='overview'&&<aside className={IS_COMMERCIAL_DEPLOYMENT ? 'sx-project-reference-rail' : undefined}>
          <ReferenceSection title="Project details" headingAction={canEditProject && <button type="button" className="reference-icon-button reference-section-control"
            aria-label="Edit project details" aria-haspopup="dialog" onClick={event => editProject(event.currentTarget)}><Pencil size={17} aria-hidden="true"/></button>}>
            <dl className="reference-details project-profile-facts">
              {canViewContacts && <><dt>Primary client</dt><dd>
                {hasClient ? <Link to={'/admin/contacts/' + contact._id}>{clientName}</Link> : 'No linked client'}
                {contact.email && <ContactMethod value={contact.email} href={emailHref(contact.email)} />}
                {contact.phone && <ContactMethod value={contact.phone} href={phoneHref(contact.phone)} />}
              </dd></>}
              {additionalClients.length > 0 && <><dt>Other clients</dt><dd>{additionalClients.map(client =>
                <Link className="reference-address-line" key={client._id} to={'/admin/contacts/' + client._id}>{contactDisplayName(client)}</Link>)}</dd></>}
              {project.type && <><dt>Project type</dt><dd>{project.type}</dd></>}
              <dt>Project date</dt><dd>{projectDate || 'To be confirmed'}{project.endDate && ' — ' + recordDate(project.endDate)}</dd>
              {project.location && <><dt>Location</dt><dd>{project.location}</dd></>}
              {project.description && <><dt>Description</dt><dd className="reference-note-text">{project.description}</dd></>}
            </dl>
          </ReferenceSection>
          {IS_COMMERCIAL_DEPLOYMENT && hasModuleAccess(user, 'crew') && hasFeature(user?.workspace, 'crew') && <ReferenceSection title="Assigned team">
            {(detail.production?.crew || []).length ? <ul className="sx-project-team-list">{detail.production.crew.map(person => <li key={person._id || person.name}><span className="sx-project-team-avatar" aria-hidden="true">{(person.name || 'Crew').split(/\s+/).map(part => part[0]).slice(0,2).join('').toUpperCase()}</span><span><strong>{person.name}</strong><small>{person.specialty || 'Assigned crew'}{person.unresolved ? ' · Details need review' : ''}</small></span></li>)}</ul> : <p className="studio-muted">No crew members assigned yet.</p>}
            <button type="button" className="studio-button sx-project-team-action" onClick={() => openSection('crew')}><Users size={16} aria-hidden="true" />{canEditProject && status !== 'Archived' ? 'Manage assigned team' : 'View assigned team'}</button>
          </ReferenceSection>}
          {status === 'Booked' && plannerQuotes.length > 0 && <ReferenceSection title="Wedding planner">
            <p className="studio-muted">{detail.plannerReviewIds?.length ? 'A client schedule is ready for your review.' : 'Plan events and photo priorities together on a Smart Link.'}</p>
            <button type="button" className="studio-button sx-project-team-action" onClick={() => openSection('documents')}>
              <CalendarDays size={16} aria-hidden="true"/>{detail.plannerReviewIds?.length ? 'Review schedule' : 'Manage planner'}</button>
          </ReferenceSection>}
          <ReferenceSection title="Notes">
            {canEditProject && <form onSubmit={addNote}><OfflineDraftStatus draft={noteDraft}/>
              <textarea
                className="reference-project-note"
                aria-label="New project note"
                placeholder="Write a note (only visible to your studio)"
                value={note}
                maxLength={5000}
                onChange={(event) => setNote(event.target.value)}
              />
              <WorkspaceError error={noteError} />
              <button
                className="reference-button small"
                disabled={!note.trim() || busy}
              >
                {busy ? "Saving…" : "Add note"}
              </button>
            </form>}
            {!canEditProject && !notes.length && <p className="reference-empty">No project notes yet.</p>}
            <div className="reference-project-notes">
              {[...notes].reverse().map((item, index) => (
                <div key={item._id || index}>
                  <p>{item.body}</p>
                  <small>{recordDate(item.createdAt)}</small>
                </div>
              ))}
            </div>
          </ReferenceSection>
        </aside>}
      </div>
      {canEditProject && confirmArchive && <RecordArchiveDialog
        kind="project"
        label={label}
        retention="Documents and notes will be kept."
        busy={busy}
        onClose={() => setConfirmArchive(false)}
        onConfirm={() => setStatus('Archived')}
      />}
      {canDelete && deleting && <ProjectDeleteDialog
        project={project}
        noteDraft={noteDraft}
        hasUnsavedNote={Boolean(note.trim())}
        onClose={() => { setDeleting(false); returnFocus(projectActionsTrigger()); }}
        onDeleted={() => navigate(directory, { replace: true })}
      />}
      {canEditProject && editing && (
        <ProjectEditor
          project={project}
          contact={contact}
          canViewContacts={canViewContacts}
          onClose={closeEditor}
          onSaved={updated => {
            closeEditor();
            if (updated?.status === 'Archived' && status !== 'Archived') navigate(directory, { replace: true });
            else reload();
          }}
        />
      )}
      {document && (
        <ContactDocumentForm
          {...document}
          quotations={quotations}
          readOnly={!canEditDocument || !hasClient}
          contact={contact}
          projectId={id}
          onClose={() => setDocument(null)}
          onSaved={() => {
            setDocument(null);
            reload();
          }}
        />
      )}
    </div>
  );
}


function ProjectEditor({project, contact, canViewContacts, onClose, onSaved}) {
  const { data: [directory], error, reload, loading } = useWorkspaceData([canViewContacts ? '/api/contacts' : null]);
  if (canViewContacts && !Array.isArray(directory)) {
    return <OperationsModal title="Edit project details" onClose={onClose}>
      {loading ? <OperationsLoading label="Loading client options…" /> : <WorkspaceError error={error || 'Client options could not be loaded.'} retry={reload} />}
    </OperationsModal>;
  }
  const clients = new Map((directory || []).map(client => [client._id, client]));
  for (const value of [contact, ...(project.additionalClients || [])]) {
    const client = projectContact(value);
    if (client._id && !clients.has(client._id)) clients.set(client._id, canViewContacts ? client : { _id: client._id });
  }
  return <ProjectForm project={project} contact={contact} contacts={[...clients.values()]} onSaved={onSaved} onClose={onClose} />;
}

function ContactMethod({value,href}) {
  return href ? <a className="reference-address-line" href={href}>{value}</a> : <span className="reference-address-line">{value}</span>;
}

function ProjectSummary({ detail, user, onTab }) {
  const checklist = projectChecklistSummary(detail.production?.tasks);
  const facts = [];
  if (hasModuleAccess(user, 'production')) facts.push({ ...checklist, tab: 'delivery', emptyChecklist: !detail.production?.tasks?.length });
  if (hasModuleAccess(user, 'crew') && hasFeature(user?.workspace, 'crew')) facts.push({ label: 'Assigned crew', value: detail.production?.crew?.length || 0, tab: 'crew' });
  if (hasModuleAccess(user, 'quotations') || hasModuleAccess(user, 'invoices')) {
    const quotes = hasModuleAccess(user, 'quotations') ? detail.quotations?.length || 0 : 0;
    const invoices = hasModuleAccess(user, 'invoices') ? detail.invoices?.length || 0 : 0;
    facts.push({ label: 'Quotes & invoices', value: quotes + invoices, tab: 'documents' });
  }
  if (!facts.length) return null;
  return <dl className="project-profile-summary" aria-label="Project summary">{facts.map(fact =>
    <div key={fact.label}><dt>{fact.label}</dt><dd>
      <button type="button" className={fact.emptyChecklist ? 'is-label' : undefined} onClick={() => onTab(fact.tab)} aria-label={fact.label + ': ' + fact.value}>
        {fact.value}<ArrowUpRight aria-hidden="true" size={15} />
      </button></dd></div>)}</dl>;
}
