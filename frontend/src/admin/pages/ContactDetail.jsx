import RecordArchiveDialog from '../components/operations/RecordArchiveDialog';
import WorkspaceMotionTitle from '../components/common/WorkspaceMotionTitle';
import { useAuth } from '../../context/AuthContext';
import { canDeleteWorkspaceModule, canWriteWorkspaceModule } from '../../utils/workspaceActions';
import { hasModuleAccess } from '../../utils/moduleAccess';
import { useId, useState } from "react";
import { IS_COMMERCIAL_DEPLOYMENT } from '../../saas/release';
import { ContactDeleteDialog } from '../components/contacts/ContactRecordActions';
import { clientNextAction } from '../components/contacts/clientNextAction';
import { contactDirectoryType, contactDisplayName } from '../components/contacts/contactDirectoryData';
import { emailHref, phoneHref } from '../../utils/projectWorkspace';
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { Archive, ArchiveRestore, ArrowLeft, ArrowRight, Mail, Pencil, Phone, Trash2 } from "lucide-react";
import StudioSelect from "../components/common/StudioSelect";
import toast from "react-hot-toast";
import {
  useWorkspaceData,
  workspaceRequest,
  recordDate,
  recordError,
} from "../components/operations/workspaceData";
import {
  WorkspaceError,
  WorkspaceEmpty,
} from "../components/operations/WorkspaceUI";
import {
  ContactForm,
  ProjectForm,
  ContactCreateMenu,
  ContactDocumentForm,
  ContactNote,
  ReferenceSection,
} from "../components/contacts/ContactWorkflowUI";
import {
  ContactDocuments,
  ContactPayments,
  ContactPaymentSummary,
  ContactSessions,
  ContactConversations,
} from "../components/contacts/ContactRelatedTables";
import "./referenceContacts.css";
import "./projectContactRefinement.css";
import "./studioRecordDesk.css";
import "./contactDetailRefined.css";
import { WorkspaceActionMenu } from "../components/operations/WorkspaceActionMenu";
export default function ContactDetail() {
  const { id } = useParams();
  return <ContactRecord key={id} id={id} />;
}
function ContactRecord({ id }) {
  const { user } = useAuth();
  const tabs = ['Overview', 'Documents', ...(hasModuleAccess(user, 'finance') && hasModuleAccess(user, 'invoices') ? ['Payments'] : []), ...(hasModuleAccess(user, 'calendar') ? ['Sessions'] : [])];
  const navigate = useNavigate();
  const { state } = useLocation();
  const directorySearch = state?.contactDirectorySearch;
  const query = typeof directorySearch === 'string' && directorySearch.startsWith('?')
    ? new URLSearchParams(directorySearch).toString()
    : '';
  const directory = '/admin/contacts' + (query ? '?' + query : '');
  const canEditContact = !IS_COMMERCIAL_DEPLOYMENT || canWriteWorkspaceModule(user, 'contacts');
  const canDeleteContact = IS_COMMERCIAL_DEPLOYMENT && canDeleteWorkspaceModule(user, 'contacts');
  const canStartProject = hasModuleAccess(user, 'projects') && (!IS_COMMERCIAL_DEPLOYMENT || canWriteWorkspaceModule(user, 'projects'));
  const canSchedule = !IS_COMMERCIAL_DEPLOYMENT || canWriteWorkspaceModule(user, 'calendar');
  const { data, loading, error, reload } = useWorkspaceData([
      "/api/contacts/" + id,
      canStartProject ? "/api/contacts" : null,
    ]),
    [detail, contacts = []] = data;
  const [requestedTab, setTab] = useState("Overview"),
    [editing, setEditing] = useState(false),
    [deleting, setDeleting] = useState(false),
    [confirmArchive, setConfirmArchive] = useState(false),
    [newProject, setNewProject] = useState(false),
    [document, setDocument] = useState(null),
    [busy, setBusy] = useState(false);
  const tab = tabs.includes(requestedTab) ? requestedTab : 'Overview';
  const tabsId = useId();
  const navigateTabs = event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const buttons = [...event.currentTarget.querySelectorAll('[role="tab"]')];
    const index = buttons.indexOf(event.target);
    if (index < 0) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next].click();
    buttons[next].focus();
  };
  if (!detail || String(detail.contact?._id) !== id)
    return (
      <div className="reference-workspace project-contact-workspace">
        <Link to={directory} className="reference-back">
          <ArrowLeft size={17} />
          Contacts
        </Link>
        {error && !loading ? <WorkspaceError error={error} retry={reload} /> : (
          <WorkspaceEmpty loading={loading} title="Contact unavailable" description="Choose another contact or reload this record.">
            <button type="button" className="studio-button" onClick={reload}>Reload contact</button>
          </WorkspaceEmpty>
        )}
      </div>
    );
  const {
    contact,
    projects = [],
    quotations = [],
    invoices = [],
    sessions = [],
    documents = [],
  } = detail;
  const nextAction = IS_COMMERCIAL_DEPLOYMENT && !loading && !error ? clientNextAction(user, detail) : null;
  const name = contactDisplayName(contact);
  const type = contactDirectoryType(contact);
  const methods = [
    { label: 'Email', value: contact.email, href: emailHref(contact.email), icon: <Mail size={15} aria-hidden="true" /> },
    { label: 'Phone', value: contact.phone, href: phoneHref(contact.phone), icon: <Phone size={15} aria-hidden="true" /> },
  ].filter(method => method.value);
  const address = [
      contact.addressLine1,
      contact.addressLine2,
      [contact.city, contact.state, contact.postalCode]
        .filter(Boolean)
        .join(", "),
      contact.country,
    ].filter(Boolean);
  const openDocument = (typeOrRecord) =>
    setDocument(
      typeof typeOrRecord === "string"
        ? { type: typeOrRecord }
        : { type: typeOrRecord.type, record: typeOrRecord },
    );
  const changeType = async (contactType) => {
    if (!canEditContact || busy || contactType === type) return;
    setBusy(true);
    try {
      await workspaceRequest("patch", "/api/contacts/" + id, { contactType });
      await reload();
    } catch (err) {
      toast.error(recordError(err));
    } finally {
      setBusy(false);
    }
  };
  const archive = async () => {
    if (!canEditContact || busy) return;
    const archived = !contact.archived;
    setBusy(true);
    try {
      await workspaceRequest("patch", "/api/contacts/" + id, { archived });
      toast.success(archived ? "Contact archived" : "Contact restored");
      if (archived) navigate(directory);
      else await reload();
    } catch (err) {
      toast.error(recordError(err));
    } finally {
      setConfirmArchive(false);
      setBusy(false);
    }
  };
  return (
    <div className="reference-workspace contact-record-detail contact-detail-workspace project-contact-workspace project-contact-detail">
      <header className="reference-heading reference-contact-heading">
        <Link to={directory} className="reference-back" aria-label="Back to contacts" title="Back to contacts">
          <ArrowLeft size={18} aria-hidden="true" />
        </Link>
        <div className="reference-contact-title">
          <div className="contact-record-name">
            <WorkspaceMotionTitle>{name}</WorkspaceMotionTitle>
            <span className={`reference-status ${type.toLowerCase()}`}>{type}</span>
            {contact.archived && <span className="reference-status neutral">Archived</span>}
          </div>
          {methods.length > 0 && <div className="contact-record-methods">
            {methods.map(({ label, value, href, icon }) => {
              const content = <>{icon}<span>{value}</span></>;
              return href ? <a key={label} href={href}>{content}</a> : <span key={label}>{content}</span>;
            })}
          </div>}
        </div>
        <div className="reference-contact-actions">
          {(canEditContact || canDeleteContact) && <WorkspaceActionMenu label="Contact actions" disabled={busy}>
            {canEditContact && <button type="button" aria-haspopup="dialog" onClick={() => setEditing(true)}><Pencil size={16} aria-hidden="true" />Edit contact</button>}
            {canEditContact && <button type="button" aria-haspopup="dialog" onClick={() => setConfirmArchive(true)}>
              {contact.archived ? <ArchiveRestore size={16} aria-hidden="true" /> : <Archive size={16} aria-hidden="true" />}
              {contact.archived ? 'Restore contact' : 'Archive contact'}
            </button>}
            {canDeleteContact && <button type="button" className="danger" aria-haspopup="dialog" onClick={() => setDeleting(true)}>
              <Trash2 size={16} aria-hidden="true" />Delete contact
            </button>}
          </WorkspaceActionMenu>}
          {!contact.archived && <ContactCreateMenu
            contact={contact}
            onProject={canStartProject ? () => setNewProject(true) : undefined}
            onDocument={openDocument}
          />}
        </div>
      </header>
      <WorkspaceError error={error} retry={reload} />
      <div className="reference-tabs project-contact-detail-tabs" style={{ '--project-contact-tab-count': tabs.length }} role="tablist" aria-label="Contact sections" onKeyDown={navigateTabs}>
        {tabs.map((label) => (
          <button
            className={label === tab ? "active" : ""}
            type="button"
            role="tab"
            id={`${tabsId}-tab-${label}`}
            aria-controls={`${tabsId}-panel-${label}`}
            aria-selected={label === tab}
            tabIndex={label === tab ? 0 : -1}
            key={label}
            onClick={() => setTab(label)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="reference-detail-grid">
        <div className="contact-section-panels">
          <div role="tabpanel" id={`${tabsId}-panel-Overview`} aria-labelledby={`${tabsId}-tab-Overview`} hidden={tab !== 'Overview'} tabIndex={0}>{tab === "Overview" && (
            <>
              {nextAction && <section className="sx-client-next" aria-label="Next step for this client">
                <div><h2>Next step</h2><p>{nextAction.message}</p></div>
                {nextAction.to ? <Link className="studio-button" to={nextAction.to}>{nextAction.label}<ArrowRight size={16} aria-hidden="true" /></Link> :
                  nextAction.label && <button type="button" className="studio-button" onClick={() => setNewProject(true)}>{nextAction.label}<ArrowRight size={16} aria-hidden="true" /></button>}
              </section>}
              {hasModuleAccess(user, 'projects') && <ReferenceSection
                title="Projects"
                actionLabel="Add project"
                action={!canStartProject || (IS_COMMERCIAL_DEPLOYMENT && contact.archived) ? undefined : () => setNewProject(true)}
              >
                {projects.length ? (
                  <div className="reference-list">
                    {projects.map((project) => (
                      <Link
                        key={project._id}
                        to={`/admin/studio-projects/${project._id}`}
                        className="reference-list-row"
                      >
                        <span>
                          <strong>{project.name}</strong>
                          <small>
                            {project.type && `${project.type} · `}
                            {project.startDate
                              ? recordDate(project.startDate)
                              : "Date to be confirmed"}
                          </small>
                        </span>
                        <span
                          className={`reference-status ${(project.status || '').toLowerCase()}`}
                        >
                          {project.status || "Status not set"}
                        </span>
                      </Link>
                    ))}
                  </div>
                ) : (
                  <p className="reference-empty">
                    No projects linked to this contact.
                  </p>
                )}
              </ReferenceSection>}
              <ReferenceSection
                title="Recent conversations"
                actionLabel="Create message draft"
                action={canEditContact ? () => openDocument("Message") : undefined}
              >
                <ContactConversations
                  documents={documents}
                  onDraft={openDocument}
                />
              </ReferenceSection>

            </>
          )}</div>
          <div role="tabpanel" id={`${tabsId}-panel-Documents`} aria-labelledby={`${tabsId}-tab-Documents`} hidden={tab !== 'Documents'} tabIndex={0}>{tab === "Documents" && (
            <ReferenceSection title="Documents">
              <ContactDocuments
                fitContactPanel={IS_COMMERCIAL_DEPLOYMENT}
                quotations={quotations}
                invoices={invoices}
                documents={documents}
                onDraft={openDocument}
              />
            </ReferenceSection>
          )}</div>
          {tabs.includes('Payments') && <div role="tabpanel" id={`${tabsId}-panel-Payments`} aria-labelledby={`${tabsId}-tab-Payments`} hidden={tab !== 'Payments'} tabIndex={0}>{tab === "Payments" && (
            <ReferenceSection title="Payments">
              <ContactPaymentSummary invoices={invoices} />
              <ContactPayments invoices={invoices} fitContactPanel={IS_COMMERCIAL_DEPLOYMENT} />
            </ReferenceSection>
          )}</div>}
          {tabs.includes('Sessions') && <div role="tabpanel" id={`${tabsId}-panel-Sessions`} aria-labelledby={`${tabsId}-tab-Sessions`} hidden={tab !== 'Sessions'} tabIndex={0}>{tab === "Sessions" && (
            <ReferenceSection
              title="Sessions"
              actionLabel="Schedule a session"
              action={canSchedule ? () => navigate(`/admin/calendar?contact=${id}`) : undefined}
            >
              <ContactSessions sessions={sessions} />
            </ReferenceSection>
          )}</div>}
        </div>
        <aside className="reference-contact-sidebar" aria-label="Contact information">
          <ReferenceSection title="Contact details" headingAction={canEditContact && (
            <button type="button" className="reference-section-control reference-icon-button" aria-label="Edit contact info" onClick={() => setEditing(true)}>
              <Pencil size={17} aria-hidden="true" />
            </button>
          )}>
            <dl className="reference-details">
              {canEditContact && <>
                <dt><label htmlFor="contact-record-type">Type</label></dt>
                <dd>
                  <StudioSelect id="contact-record-type" className="reference-status-select" aria-label="Contact type"
                    disabled={busy} value={type} onChange={event => changeType(event.target.value)}>
                    {['Client', 'Lead', 'Other'].map(option => <option key={option}>{option}</option>)}
                  </StudioSelect>
                </dd>
              </>}
              {contact.company && <><dt>Company</dt><dd>{contact.company}</dd></>}
              {address.length > 0 && <><dt>Address</dt>
                <dd>{address.map((line, index) => <span className="reference-address-line" key={index}>{line}</span>)}</dd>
              </>}
            </dl>
            {!contact.company && !address.length && <p className="reference-empty">No company or address recorded.</p>}
            {methods.length === 0 && <p className="reference-empty">No email or phone recorded.</p>}
            <div className="contact-note-section">
              <h3>Note</h3>
              {canEditContact ? <ContactNote
                note={contact.note}
                onSave={async (note) => {
                  await workspaceRequest("patch", "/api/contacts/" + id, { note });
                  await reload();
                }}
              /> : contact.note || 'No note added.'}
            </div>
          </ReferenceSection>
        </aside>
      </div>
      {confirmArchive && canEditContact && <RecordArchiveDialog
        kind="contact"
        label={name}
        retention="Their documents and projects will be kept."
        restore={contact.archived}
        busy={busy}
        onClose={() => setConfirmArchive(false)}
        onConfirm={archive}
      />}
      {deleting && canDeleteContact && <ContactDeleteDialog
        contact={contact}
        onClose={() => setDeleting(false)}
        onDeleted={() => navigate(directory, { replace: true })}
      />}
      {editing && canEditContact && (
        <ContactForm
          record={contact}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            reload();
          }}
        />
      )}
      {newProject && canStartProject && (
        <ProjectForm
          contact={contact}
          contacts={contacts}
          onClose={() => setNewProject(false)}
          onSaved={(project) =>
            navigate(`/admin/studio-projects/${project._id}`)
          }
        />
      )}
      {document && (
        <ContactDocumentForm
          {...document}
          readOnly={!canEditContact}
          contact={contact}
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
