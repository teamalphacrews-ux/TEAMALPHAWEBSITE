import WorkspaceMotionTitle from '../components/common/WorkspaceMotionTitle';
import { useAuth } from '../../context/AuthContext';
import { hasModuleAccess } from '../../utils/moduleAccess';
import { canDeleteWorkspaceModule } from '../../utils/workspaceActions';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../saas/release';
import StudioSelect from '../components/common/StudioSelect';
import { useEffect, useId, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowUpRight,
  CalendarDays,
  ClipboardList,
  FileSignature,
  FileText,
  Mail,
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
import ProjectDeleteDialog, { ProjectDeleteButton } from "../components/projects/ProjectDeleteDialog";
import {useOfflineDraft,OfflineDraftStatus} from '../../offline/OfflineDrafts';
import {useStudioPreferences} from '../components/common/StudioPreferences';
import {useStudioIdentity} from '../../utils/studioIdentity';
import {formatWorkspaceDate} from '../../utils/workspaceLocale';
const PHONE_PROJECT_LAYOUT = "(max-width: 768px)";

export default function StudioProjectDetail(){const {id}=useParams();return <StudioProjectWorkspace key={id} id={id}/>;}
function StudioProjectWorkspace({id}){
 const { user } = useAuth();
 const [phone, setPhone] = useState(() => window.matchMedia(PHONE_PROJECT_LAYOUT).matches);
 useEffect(() => {
   const media = window.matchMedia(PHONE_PROJECT_LAYOUT);
   const update = () => setPhone(media.matches);
   media.addEventListener('change', update);
   return () => media.removeEventListener('change', update);
 }, []);
 const canDelete = IS_COMMERCIAL_DEPLOYMENT && canDeleteWorkspaceModule(user, 'projects');
 const navigate=useNavigate(),[sectionParams,setSectionParams]=useSearchParams();
 const tabs=[['overview','Overview'], ...(hasModuleAccess(user,'quotations') || hasModuleAccess(user,'invoices') || hasModuleAccess(user,'contacts') ? [['documents','Documents']] : []), ...(hasModuleAccess(user,'finance') && hasModuleAccess(user,'invoices') ? [['payments','Payments']] : []), ...(hasModuleAccess(user,'crew') ? [['crew','Crew']] : []), ...(hasModuleAccess(user,'production') ? [['delivery','Delivery']] : [])];
 const tab=tabs.some(([value])=>value===sectionParams.get('tab'))?sectionParams.get('tab'):'overview';
 const setTab=value=>setSectionParams(previous=>{const next=new URLSearchParams(previous);if(value==='overview')next.delete('tab');else next.set('tab',value);return next;},{replace:true});
 const panelRef = useRef(null);
 useSectionArrival(panelRef, tabs.findIndex(([value]) => value === tab), '[role="tabpanel"]:not([hidden])');
 const tabsId=useId();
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
  const { data, loading, error, reload } = useWorkspaceData([
      "/api/studio-projects/" + id,
      hasModuleAccess(user, 'contacts') ? '/api/contacts' : null,
    ]),
    [detail, contacts = []] = data;
  const [editing, setEditing] = useState(false),
    [deleting, setDeleting] = useState(false),
    [document, setDocument] = useState(null),
    [note, setNote] = useState(""),
    [busy, setBusy] = useState(false),
    [noteError, setNoteError] = useState("");
  const noteDraft=useOfflineDraft({kind:'project-note',recordId:id,value:{body:note},dirty:Boolean(note.trim()),onRestore:value=>setNote(value.body||'')});
  if (!detail?.project || String(detail.project._id) !== id)
    return (
      <div className="reference-workspace project-contact-workspace">
        <Link to="/admin/studio-projects" className="reference-back">
          <ArrowLeft size={17} />
          Projects
        </Link>
        <WorkspaceError error={error} retry={reload} />
        <WorkspaceEmpty
          loading={loading || (!!detail && !error)}
          title="Project unavailable"
          description="Choose another project or try loading again."
        />
      </div>
    );
  const {
      project,
      quotations = [],
      invoices = [],
      sessions = [],
      documents = [],
    } = detail,
    contact = project.contactId || { _id: '', firstName: 'Client', lastName: '' };
  if (!contact)
    return (
      <WorkspaceError
        error="The primary client could not be found for this project."
        retry={reload}
      />
    );
  const clientName = [contact.firstName, contact.lastName].filter(Boolean).join(' ');
  const query = new URLSearchParams({
      contact: contact._id,
      project: id,
    }).toString(),
    hasDocuments =
      quotations.length +
        invoices.length +
        documents.filter((item) => item.type !== "Message").length >
      0;
  const openDocument = (typeOrRecord) =>
    setDocument(
      typeof typeOrRecord === "string"
        ? { type: typeOrRecord }
        : { type: typeOrRecord.type, record: typeOrRecord },
    );
  const setStatus = async (status) => {
    setBusy(true);
    try {
      await workspaceRequest("patch", "/api/studio-projects/" + id, { status });
      reload();
    } catch (err) {
      toast.error(recordError(err));
    } finally {
      setBusy(false);
    }
  };
  const addNote = async (event) => {
    event.preventDefault();
    if (!note.trim() || busy) return;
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
  const actionModules = { Invoice: 'invoices', Contract: 'contacts', Questionnaire: 'contacts', Quote: 'quotations' };
  const actions = [
    {
      label: "Invoice",
      description: "Prepare an invoice and payment schedule.",
      icon: ReceiptText,
      action: () => navigate("/admin/invoices/new?" + query),
    },
    {
      label: "Contract",
      description: "Prepare your client contract.",
      icon: FileSignature,
      action: () => openDocument("Contract"),
    },
    {
      label: "Questionnaire",
      description: "Learn about your client needs.",
      icon: ClipboardList,
      action: () => openDocument("Questionnaire"),
    },
    {
      label: "Quote",
      description: "Prepare a quote for your client to review.",
      icon: FileText,
      action: () => navigate("/admin/quotations?" + query),
    },
  ];
  return (
    <div className={'reference-workspace project-hub project-contact-workspace project-contact-detail' + (IS_COMMERCIAL_DEPLOYMENT ? ' sx-project-detail' : '')}>
      {IS_COMMERCIAL_DEPLOYMENT && <Link className="record-detail-back" to="/admin/studio-projects"><ArrowLeft size={15} />Project slate</Link>}
      <div className="reference-heading">
        {!IS_COMMERCIAL_DEPLOYMENT && <Link
          to={hasModuleAccess(user, 'contacts') && contact._id ? `/admin/contacts/${contact._id}` : '/admin/studio-projects'}
          className="reference-back"
          aria-label={hasModuleAccess(user, 'contacts') && contact._id ? "Back to client" : "Back to projects"}
        >
          <ArrowLeft size={18} />
        </Link>}
        {IS_COMMERCIAL_DEPLOYMENT ? <div className="sx-project-identity"><span className="record-category">{clientName && hasModuleAccess(user, 'contacts') && contact._id && <><Link to={'/admin/contacts/' + contact._id}>{clientName}</Link> · </>}{project.type || 'Project'}</span><WorkspaceMotionTitle>{project.name}</WorkspaceMotionTitle><p>{project.description || [project.startDate && recordDate(project.startDate), project.location].filter(Boolean).join(' · ')}</p></div> : <WorkspaceMotionTitle>{project.name}</WorkspaceMotionTitle>}
        <div className="project-hub-header-actions"><StudioSelect
          aria-label="Project status"
          className={`reference-status-select ${project.status.toLowerCase()}`}
          value={project.status}
          disabled={busy}
          onChange={(event) => setStatus(event.target.value)}
        >
          {["Inquiry", "Booked", "Completed", "Archived"].map((status) => (
            <option key={status}>{status}</option>
          ))}
        </StudioSelect>
        <div className="reference-heading-spacer" />
        <WorkspaceActionMenu label={IS_COMMERCIAL_DEPLOYMENT ? "Actions" : "Project actions"} ariaLabel="Project actions" triggerVariant={IS_COMMERCIAL_DEPLOYMENT && phone ? "outline" : "ghost"}>
            <button onClick={() => setEditing(true)}>Edit project</button>
            <button
              onClick={() => {
                if (
                  window.confirm(
                    "Archive this project? Documents and notes will be kept.",
                  )
                )
                  setStatus("Archived");
              }}
            >
              Archive project
            </button>
            {canDelete && phone && <button className="sx-project-menu-delete" aria-haspopup="dialog" disabled={busy} onClick={() => setDeleting(true)}>
              <Trash2 size={16} aria-hidden="true" />Delete project
            </button>}
        </WorkspaceActionMenu>
        <ContactCreateMenu
          contact={contact}
          projectId={id}
          onDocument={openDocument}
        />
        {canDelete && !phone && <ProjectDeleteButton project={project} iconOnly={false} disabled={busy} onDelete={() => setDeleting(true)} />}
        </div>
      </div>
      <WorkspaceError error={error} retry={reload} />
      <div data-section-selector={IS_COMMERCIAL_DEPLOYMENT ? "line" : undefined} className="project-hub-tabs project-contact-detail-tabs" style={{ '--project-contact-tab-count': tabs.length }} role="tablist" aria-label="Project sections" onKeyDown={navigateTabs}>{tabs.map(([value,label])=><button type="button" key={value} role="tab" id={`${tabsId}-tab-${value}`} aria-controls={`${tabsId}-panel-${value}`} aria-selected={tab===value} tabIndex={tab===value?0:-1} onClick={()=>setTab(value)}>{label}</button>)}{IS_COMMERCIAL_DEPLOYMENT && <SectionSelectionIndicator selection={tab} />}</div>
      {IS_COMMERCIAL_DEPLOYMENT && tab === 'overview' && <ProjectSummary detail={detail} user={user} onTab={setTab} />}
      <div ref={panelRef} className={'reference-detail-grid project'+(tab==='overview'?'':' project-hub-wide')}>
        <div style={{ minWidth: 0 }}>
          {tabs.map(([value])=><div key={value} role="tabpanel" id={`${tabsId}-panel-${value}`} aria-labelledby={`${tabsId}-tab-${value}`} data-project-section={value} hidden={tab!==value} tabIndex={0}>{tab===value&&<>
          {tab==='overview'&&<ProjectOverview detail={detail} onTab={setTab} refreshing={loading} loadError={error}/>}
          {tab==='documents'&&<ReferenceSection title="Documents">
            {hasDocuments && (
              <ContactDocuments
                quotations={quotations}
                invoices={invoices}
                documents={documents}
                onDraft={openDocument}
              />
            )}
            <p className="reference-group-label">Create a document</p>
            <div className="reference-action-list">
              {actions.filter(option => hasModuleAccess(user, actionModules[option.label])).map((option) => {
                const Icon = option.icon;
                return (
                  <button key={option.label} onClick={option.action}>
                    <span className="reference-action-icon">
                      <Icon size={27} strokeWidth={1.2} />
                    </span>
                    <span>
                      <strong>{option.label}</strong>
                      <small>{option.description}</small>
                    </span>
                  </button>
                );
              })}
            </div>
            {hasModuleAccess(user,'calendar') && <><p className="reference-group-label">Schedule sessions</p>
            <div className="reference-action-list">
              <button onClick={() => navigate("/admin/calendar?" + query)}>
                <span className="reference-action-icon">
                  <CalendarDays size={27} strokeWidth={1.2} />
                </span>
                <span>
                  <strong>Session</strong>
                  <small>Schedule a session with your client.</small>
                </span>
              </button>
            </div>
            {sessions.length > 0 && <ContactSessions sessions={sessions} />}</>}
            {hasModuleAccess(user,'contacts') && <><p className="reference-group-label">Conversations</p>
            <div className="reference-action-list">
              <button onClick={() => openDocument("Message")}>
                <span className="reference-action-icon">
                  <Mail size={27} strokeWidth={1.2} />
                </span>
                <span>
                  <strong>Conversations</strong>
                  <small>Write a new message draft to your client.</small>
                </span>
              </button>
            </div>
            {documents.some((item) => item.type === "Message") && (
              <ContactConversations
                documents={documents}
                onDraft={openDocument}
              />
            )}</>}
          </ReferenceSection>}
          {tab==='payments'&&<ReferenceSection title="Payments">
            <ContactPaymentSummary invoices={invoices}/><ContactPayments invoices={invoices}/>
          </ReferenceSection>}
          {['crew','delivery'].includes(tab)&&<ProjectOperations key={id+tab} projectId={id} production={detail.production} mode={tab} onSaved={reload}/>}

          </>}</div>)}
        </div>
        {tab==='overview'&&<aside className={IS_COMMERCIAL_DEPLOYMENT ? 'sx-project-reference-rail' : undefined}>
          <ReferenceSection title="Project details">
            <button
              className="reference-info-edit reference-icon-button"
              aria-label="Edit project details"
              onClick={() => setEditing(true)}
            >
              <Pencil size={17} />
            </button>
            <dl className="reference-details">
              <dt>Primary client</dt>
              <dd>
                <Link
                  to={hasModuleAccess(user, 'contacts') && contact._id ? `/admin/contacts/${contact._id}` : '/admin/studio-projects'}
                  className="reference-green-link"
                >
                  {contact.firstName} {contact.lastName}
                </Link>
                <span className="reference-address-line">{contact.email}</span>
                <span className="reference-address-line">{contact.phone}</span>
              </dd>
              <dt>Other clients</dt>
              <dd>
                {project.additionalClients?.length
                  ? project.additionalClients.map((client) => (
                      <Link
                        className="reference-green-link reference-address-line"
                        key={client._id}
                        to={hasModuleAccess(user, 'contacts') ? `/admin/contacts/${client._id}` : '/admin/studio-projects'}
                      >
                        {client.firstName} {client.lastName}
                      </Link>
                    ))
                  : "—"}
              </dd>
              <dt>Project type</dt>
              <dd>{project.type}</dd>
              <dt>Project date</dt>
              <dd>
                {project.startDate ? recordDate(project.startDate) : "To be confirmed"}
                {project.endDate && " — " + recordDate(project.endDate)}
              </dd>
              <dt>Location</dt>
              <dd>{project.location || "—"}</dd>
              <dt>Description</dt>
              <dd className="reference-note-text">
                {project.description || "—"}
              </dd>
            </dl>
          </ReferenceSection>
          {IS_COMMERCIAL_DEPLOYMENT && hasModuleAccess(user, 'crew') && <ReferenceSection title="Assigned team">
            {(detail.production?.crew || []).length ? <ul className="sx-project-team-list">{detail.production.crew.map(person => <li key={person._id || person.name}><span className="sx-project-team-avatar" aria-hidden="true">{(person.name || 'Crew').split(/\s+/).map(part => part[0]).slice(0,2).join('').toUpperCase()}</span><span><strong>{person.name}</strong><small>{person.specialty || 'Assigned crew'}{person.unresolved ? ' · Details need review' : ''}</small></span></li>)}</ul> : <p className="studio-muted">No crew members assigned yet.</p>}
            <button type="button" className="studio-button sx-project-team-action" onClick={() => setTab('crew')}><Users size={16} aria-hidden="true" />Manage assigned team</button>
          </ReferenceSection>}
          <ReferenceSection title="Notes">
            <form onSubmit={addNote}><OfflineDraftStatus draft={noteDraft}/>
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
            </form>
            <div className="reference-project-notes">
              {[...(project.notes || [])].reverse().map((item, index) => (
                <div key={item._id || index}>
                  <p>{item.body}</p>
                  <small>{recordDate(item.createdAt)}</small>
                </div>
              ))}
            </div>
          </ReferenceSection>
        </aside>}
      </div>
      {deleting && <ProjectDeleteDialog
        project={project}
        onClose={() => setDeleting(false)}
        onDeleted={() => navigate('/admin/studio-projects', { replace: true })}
      />}
      {editing && (
        <ProjectForm
          project={project}
          contact={contact}
          contacts={contacts}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            reload();
          }}
        />
      )}
      {document && (
        <ContactDocumentForm
          {...document}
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


function ProjectSummary({ detail, user, onTab }) {
  const checklist = projectChecklistSummary(detail.production?.tasks);
  const facts = [];
  if (hasModuleAccess(user, 'production')) facts.push({ label: checklist.label, value: checklist.value, tab: 'delivery' });
  if (hasModuleAccess(user, 'crew')) facts.push({ label: 'Assigned crew', value: detail.production?.crew?.length || 0, tab: 'crew' });
  if (hasModuleAccess(user, 'quotations') || hasModuleAccess(user, 'invoices')) {
    const quotes = hasModuleAccess(user, 'quotations') ? detail.quotations?.length || 0 : 0;
    const invoices = hasModuleAccess(user, 'invoices') ? detail.invoices?.length || 0 : 0;
    facts.push({ label: 'Quotes & invoices', value: quotes + invoices, tab: 'documents' });
  }
  facts.push({ label: 'Status', value: detail.project.status || 'Inquiry' });
  return <dl className="record-project-summary" aria-label="Project summary">{facts.map(fact =>
    <div key={fact.label}><dt>{fact.label}</dt><dd>{fact.tab
      ? <button type="button" onClick={() => onTab(fact.tab)} aria-label={fact.label + ': ' + fact.value}>{fact.value}<ArrowUpRight aria-hidden="true" size={15} /></button>
      : fact.value}</dd></div>)}</dl>;
}
