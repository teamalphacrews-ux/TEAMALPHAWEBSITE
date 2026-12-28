import { newRecordCreationKey } from "../../../utils/recordCreationKey.js";
import { useAuth } from '../../../context/AuthContext';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';
import { canWriteWorkspaceModule } from '../../../utils/workspaceActions';
import ContractDialog from './ContractDialog';
import { hasModuleAccess, hasFullModuleAccess } from '../../../utils/moduleAccess';
import { useEffect, useId, useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import {
  CalendarDays,
  ChevronDown,
  ClipboardList,
  FileSignature,
  FileText,
  Folder,
  Mail,
  Plus,
  ReceiptText,
} from "lucide-react";
import toast from "react-hot-toast";
import {
  WorkspaceDialog,
  WorkspaceField,
  WorkspaceError,
} from "../operations/WorkspaceUI";
import { workspaceRequest, recordError } from "../operations/workspaceData";
import "../../pages/referenceContacts.css";
import { contactCountries } from "./countries";
import { contactDirectoryType, contactDisplayName } from "./contactDirectoryData";
import "./contactForm.css";
import "./projectForm.css";
import { focusInlineError } from "../common/fieldValidation";
import { WorkspaceActionMenu } from "../operations/WorkspaceActionMenu";

function ContactTextField({ field, label, form, change, type = "text", wide, required, pattern, autoComplete, maxLength }) {
  const id = useId();
  const [error, setError] = useState("");
  const Control = type === "textarea" ? "textarea" : "input";
  const message = control => {
    if (control.validity.valueMissing) return `Enter the contact’s ${label.toLowerCase()}.`;
    if (field === "firstName" && control.validity.patternMismatch) return "Enter a first name.";
    if (field === "email" && !control.validity.valid) return "Enter an email address such as name@example.com.";
    return control.validationMessage;
  };
  return (
    <div className={"studio-field" + (wide ? " workspace-wide" : "")}>
      <label htmlFor={id}>{label}{required && <span aria-hidden="true"> *</span>}</label>
      <Control id={id} name={field} className="studio-input" type={type === "textarea" ? undefined : type}
        required={required} pattern={pattern} autoComplete={autoComplete} maxLength={maxLength}
        value={form[field] ?? ""} aria-invalid={error ? true : undefined} aria-describedby={error ? id + "-error" : undefined}
        onInvalid={event => { setError(message(event.currentTarget)); focusInlineError(event); }}
        onChange={event => {
          change(field, event.currentTarget.value);
          if (error) setError(message(event.currentTarget));
        }}
      />
      {error && <small className="contact-form-error" id={id + "-error"}>{error}</small>}
    </div>
  );
}

export function ContactForm({ record, onClose, onSaved, title, submitLabel }) {
  const writing = useRef(false);
  const [form, setForm] = useState(() => ({
    lastName: "",
    company: "",
    email: "",
    phone: "",
    addressLine1: "",
    addressLine2: "",
    city: "",
    state: "",
    postalCode: "",
    country: "",
    note: "",
    ...record,
    contactType: contactDirectoryType(record || {}),
    firstName: record?.firstName || (!record?.lastName && (record?.name || record?.fullName)) || "",
    ...(record ? {} : { creationKey: newRecordCreationKey() }),
  }));
  const additionalId = useId();
  const feedback = useRef(null);
  const [additional, setAdditional] = useState(() =>
    ["addressLine1", "addressLine2", "city", "state", "postalCode", "country", "note"].some(key => String(record?.[key] ?? "").trim()),
  ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    if (error) feedback.current?.focus();
  }, [error]);
  const change = (name, value) =>
    setForm((current) => ({ ...current, [name]: value }));
  const save = async (event) => {
    event.preventDefault();
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      const value = await workspaceRequest(
        record ? "patch" : "post",
        "/api/contacts" + (record ? "/" + record._id : ""),
        form,
      );
      toast.success(record ? "Contact updated" : "Contact added");
      onSaved(value);
    } catch (err) {
      setError(recordError(err));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };
  const inputs = { form, change };
  return (
    <WorkspaceDialog
      title={title || (record ? "Edit contact" : "Add contact")}
      onClose={onClose}
      onSubmit={save}
      busy={busy}
      submitLabel={submitLabel || (record ? "Save contact" : "Add contact")}
    >
      <fieldset disabled={busy} className="contact-form-fields workspace-wide">
        <legend className="sr-only">Contact details</legend>
        <ContactTextField {...inputs} field="firstName" label="First name" autoComplete="given-name" maxLength={100} pattern={String.raw`.*\S.*`} required />
        <ContactTextField {...inputs} field="lastName" label="Last name" autoComplete="family-name" maxLength={100} />
        <ContactTextField {...inputs} field="email" label="Email" type="email" autoComplete="email" maxLength={254} pattern={String.raw`[^\s@]+@[^\s@]+\.[^\s@]+`} required />
        <ContactTextField {...inputs} field="phone" label="Phone" type="tel" autoComplete="tel" maxLength={60} />
        <WorkspaceField label="Contact type" name="contactType" value={form.contactType} onChange={change} options={["Client", "Lead", "Other"]} />
        <ContactTextField {...inputs} field="company" label="Company" autoComplete="organization" maxLength={200} />
        <button type="button" className="contact-form-disclosure" aria-expanded={additional} aria-controls={additionalId}
          onClick={() => setAdditional(open => !open)}>
          Address and notes <ChevronDown size={16} aria-hidden="true" />
        </button>
        <div className="contact-form-additional" id={additionalId} hidden={!additional}>
          <ContactTextField {...inputs} field="addressLine1" label="Address line 1" autoComplete="address-line1" maxLength={250} wide />
          <ContactTextField {...inputs} field="addressLine2" label="Address line 2" autoComplete="address-line2" maxLength={250} wide />
          <ContactTextField {...inputs} field="city" label="City" autoComplete="address-level2" maxLength={100} />
          <ContactTextField {...inputs} field="state" label="State / Province" autoComplete="address-level1" maxLength={100} />
          <ContactTextField {...inputs} field="postalCode" label="ZIP / Postal code" autoComplete="postal-code" maxLength={30} />
          <WorkspaceField label="Country" name="country" value={form.country} onChange={change}
            options={[
              { value: "", label: "Select a country" },
              ...contactCountries,
              ...(form.country && !contactCountries.includes(form.country) ? [form.country] : []),
            ]}
          />
          <ContactTextField {...inputs} field="note" label="Note" type="textarea" maxLength={5000} wide />
        </div>
      </fieldset>
      {error && <div className="workspace-wide" tabIndex={-1} ref={feedback}><WorkspaceError error={error} /></div>}
    </WorkspaceDialog>
  );
}
export function ProjectForm({
  contact,
  project,
  contacts = [],
  onClose,
  onSaved,
}) {
  const writing = useRef(false);
  const [form, setForm] = useState(() => ({
    contactId: contact?._id || "",
    name: contact ? `${contact.firstName || contactDisplayName(contact)}'s Project` : "",
    type: "Wedding",
    status: "Inquiry",
    startDate: "",
    endDate: "",
    location: "",
    description: "",
    additionalClients: [],
    ...project,
    ...(project
      ? {
          contactId: project.contactId?._id || project.contactId,
          startDate: project.startDate?.slice(0, 10) || "",
          endDate: project.endDate?.slice(0, 10) || "",
          additionalClients: (project.additionalClients || []).filter(Boolean).map(item => item._id || item),
        }
      : { creationKey: newRecordCreationKey() }),
  }));
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [nameChecked, setNameChecked] = useState(false);
  const nameErrorId = useId();
  const dateErrorId = useId();
  const feedback = useRef(null);
  useEffect(() => {
    if (error) feedback.current?.focus();
  }, [error]);
  const nameError = nameChecked && !form.name?.trim();
  const invalidRange = Boolean(form.startDate && form.endDate && form.endDate < form.startDate);
  const types = ["Wedding", "Engagement", "Pre-Wedding", "Family", "Maternity", "Newborn", "Portrait", "Commercial", "Other"];
  if (form.type && !types.includes(form.type)) types.push(form.type);

  // Keep the current client selectable even when the directory omits that record.
  const clients = new Map(contacts.map(item => [item._id, contactDisplayName(item)]));
  const linkedClient = contact?._id ? contact : project?.contactId;
  const linkedId = linkedClient?._id || linkedClient;
  if (linkedId && !clients.has(linkedId)) {
    const label = typeof linkedClient === "object" ? contactDisplayName(linkedClient) : "Current client";
    clients.set(linkedId, label);
  }
  const clientOptions = Array.from(clients, ([value, label]) => ({ value, label }));
  const additionalClients = clientOptions.filter(client => client.value !== form.contactId);
  const change = (name, value) =>
    setForm((current) => ({
      ...current,
      [name]: value,
      ...(name === "contactId"
        ? {
            additionalClients: current.additionalClients.filter(
              (id) => id !== value,
            ),
          }
        : {}),
    }));
  const save = async (event) => {
    event.preventDefault();
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      const value = await workspaceRequest(
        project ? "patch" : "post",
        "/api/studio-projects" + (project ? "/" + project._id : ""),
        form,
      );
      toast.success(project ? "Project updated" : "Project created");
      onSaved(value);
    } catch (err) {
      setError(recordError(err));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };
  return (
    <WorkspaceDialog
      title={project ? "Edit project details" : "Create a new project"}
      onClose={onClose}
      onSubmit={save}
      busy={busy}
      submitLabel={project ? "Save project" : "Create project"}
    >
      <fieldset className="project-form-fields workspace-wide" disabled={busy}>
        <legend className="sr-only">Project details</legend>
        <label className="studio-field workspace-wide">
          <span>Project name <span aria-hidden="true">*</span></span>
          <input className="studio-input" name="name" required maxLength={200} pattern={String.raw`.*\S.*`}
            value={form.name ?? ""} onChange={event => change("name", event.currentTarget.value)}
            onInvalid={event => { setNameChecked(true); focusInlineError(event); }} aria-invalid={nameError || undefined}
            aria-describedby={nameError ? nameErrorId : undefined} />
          {nameError && <small className="project-form-error" id={nameErrorId}>Enter a project name.</small>}
        </label>
        <WorkspaceField label="Project type" name="type" value={form.type} onChange={change} options={types} />
        <WorkspaceField label="Status" name="status" value={form.status} onChange={change}
          options={["Inquiry", "Booked", "Completed", "Archived"]} />
      </fieldset>
      <fieldset className="project-form-fields workspace-wide" disabled={busy}>
        <legend>Clients</legend>
        <WorkspaceField label="Primary client" name="contactId" value={form.contactId} onChange={change}
          options={[{ value: "", label: "Choose a client" }, ...clientOptions]}
          required wide />
        {additionalClients.length > 0 && (
          <fieldset className="project-form-clients workspace-wide">
            <legend>Additional clients</legend>
            <div className="project-form-client-list">
              {additionalClients.map(({ value: id, label }) => (
                <label key={id}>
                  <input type="checkbox" checked={form.additionalClients.includes(id)}
                    onChange={event => change("additionalClients", event.target.checked
                      ? [...form.additionalClients, id] : form.additionalClients.filter(value => value !== id))} />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
        )}
      </fieldset>
      <fieldset className="project-form-fields workspace-wide" disabled={busy}>
        <legend>Schedule and location</legend>
        <WorkspaceField label="Project date" name="startDate" type="date" value={form.startDate} onChange={change} />
        <label className="studio-field">
          <span>End date</span>
          <input className="studio-input" type="date" name="endDate" min={form.startDate || undefined}
            value={form.endDate} onChange={event => change("endDate", event.currentTarget.value)}
            aria-invalid={invalidRange || undefined} aria-describedby={invalidRange ? dateErrorId : undefined} />
          {invalidRange && <small className="project-form-error" id={dateErrorId}>Choose the project date or a later day.</small>}
        </label>
        <label className="studio-field workspace-wide">
          <span>Location</span>
          <input className="studio-input" name="location" maxLength={300} value={form.location ?? ""}
            onChange={event => change("location", event.currentTarget.value)} />
        </label>
        <label className="studio-field workspace-wide">
          <span>Description</span>
          <textarea className="studio-input" name="description" maxLength={5000} value={form.description ?? ""}
            onChange={event => change("description", event.currentTarget.value)} />
        </label>
      </fieldset>
      {error && <div className="workspace-wide" tabIndex={-1} ref={feedback}><WorkspaceError error={error} /></div>}
    </WorkspaceDialog>
  );
}
export function ContactDocumentForm({
  type,
  contact,
  projectId,
  record,
  quotations = [],
  readOnly = false,
  onClose,
  onSaved,
}) {
  const { user } = useAuth();
  const [form, setForm] = useState({
      title: record?.title || `${type} for ${contact.firstName}`,
      content: record?.content || "",
    }),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const change = (name, value) =>
    setForm((current) => ({ ...current, [name]: value }));
  const save = async (event) => {
    event.preventDefault();
    if (busy || readOnly) return;
    setBusy(true);
    setError("");
    try {
      await workspaceRequest(
        record ? "patch" : "post",
        "/api/contact-documents" + (record ? "/" + record._id : ""),
        {
          ...form,
          type,
          contactId: contact._id,
          studioProjectId: projectId || record?.studioProjectId || "",
        },
      );
      toast.success(`${type} draft saved`);
      onSaved();
    } catch (err) {
      setError(recordError(err));
    } finally {
      setBusy(false);
    }
  };
  const manage = !!projectId && !readOnly && hasFullModuleAccess(user) && canWriteWorkspaceModule(user, 'contacts');
  if (type === 'Contract' && (record?.agreement || (manage && (!record || record.contactId === contact._id)))) {
    return <ContractDialog {...{ record, projectId, quotations, contact, manage, onClose, onSaved }} />;
  }
  if (readOnly) return (
    <WorkspaceDialog title={form.title} onClose={onClose} onSubmit={event => event.preventDefault()}
      footer={<button type="button" className="studio-button" onClick={onClose}>Close</button>}>
      <p className="reference-note-text workspace-wide">{form.content || 'No content yet.'}</p>
    </WorkspaceDialog>
  );
  return (
    <WorkspaceDialog
      title={`${record ? "Edit" : "Create"} ${type.toLowerCase()} draft`}
      onClose={onClose}
      onSubmit={save}
      busy={busy}
      error={error}
      submitLabel="Save draft"
    >
      <WorkspaceField
        label={type === "Message" ? "Subject" : "Title"}
        name="title"
        value={form.title}
        onChange={change}
        required
        wide
      />
      <WorkspaceField
        label={
          type === "Questionnaire"
            ? "Questions (one per line)"
            : type === "Message"
              ? "Message"
              : "Contract text"
        }
        name="content"
        value={form.content}
        onChange={change}
        type="textarea"
        wide
      />
      <p className="reference-help workspace-wide">
        Saved as an internal draft.{" "}
        {type === "Message"
          ? "This does not send a message to the client."
          : type === "Contract"
            ? "A studio administrator can publish a contract from the project’s Documents tab."
            : "Client responses and document delivery are not enabled for this draft."}
      </p>
    </WorkspaceDialog>
  );
}
export function ContactCreateMenu({
  contact,
  projectId,
  onProject,
  onDocument,
}) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const optionModules = { Project: 'projects', Invoice: 'invoices', Contract: 'contacts', Questionnaire: 'contacts', Quote: 'quotations', Session: 'calendar', Message: 'contacts' };
  const query = new URLSearchParams({
    contact: contact._id,
    ...(projectId ? { project: projectId } : {}),
  }).toString();
  const options = [
    { name: "Project", icon: Folder, action: onProject, dialog: true },
    {
      name: "Invoice",
      icon: ReceiptText,
      action: () => navigate("/admin/invoices/new?" + query),
    },
    {
      name: "Contract",
      icon: FileSignature,
      dialog: true,
      action: () => onDocument("Contract"),
    },
    {
      name: "Questionnaire",
      icon: ClipboardList,
      dialog: true,
      action: () => onDocument("Questionnaire"),
    },
    {
      name: "Quote",
      icon: FileText,
      action: () => navigate("/admin/quotations?" + query),
    },
    {
      name: "Session",
      icon: CalendarDays,
      action: () => navigate("/admin/calendar?" + query),
    },
    { name: "Message", icon: Mail, action: () => onDocument("Message"), dialog: true },
  ];
  const available = options.filter(({ name, action }) => action && (IS_COMMERCIAL_DEPLOYMENT
    ? canWriteWorkspaceModule(user, optionModules[name])
    : hasModuleAccess(user, optionModules[name])));
  if (!available.length) return null;
  return (
    <WorkspaceActionMenu label="Create new" className="reference-create-menu" primary>
      {available.map(option => {
        const Icon = option.icon;
        return <button key={option.name} aria-haspopup={option.dialog ? "dialog" : undefined} onClick={option.action}><Icon size={16} aria-hidden="true" />{option.name}</button>;
      })}
    </WorkspaceActionMenu>
  );
}

export function ContactNote({ note, onSave }) {
  const trigger = useRef(null);
  const finish = () => {
    setEditing(false);
    requestAnimationFrame(() => trigger.current?.focus());
  };
  const [editing, setEditing] = useState(false),
    [value, setValue] = useState(note || ""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await onSave(value);
      finish();
    } catch (err) {
      setError(recordError(err));
    } finally {
      setBusy(false);
    }
  };
  return editing ? (
    <div className="reference-note-editor">
      <textarea
        aria-label="Contact note"
        autoFocus
        value={value}
        maxLength={5000}
        onChange={(event) => setValue(event.target.value)}
      />
      <WorkspaceError error={error} />
      <div>
        <button
          type="button"
          className="studio-button"
          disabled={busy}
          onClick={finish}
        >
          Cancel
        </button>
        <button
          type="button"
          className="studio-button primary"
          disabled={busy}
          onClick={save}
        >
          {busy ? "Saving…" : "Save note"}
        </button>
      </div>
    </div>
  ) : (
    <div>
      {note && <p className="reference-note-text">{note}</p>}
      <button
        type="button"
        className="studio-button"
        ref={trigger}
        onClick={() => {
          setValue(note || "");
          setEditing(true);
        }}
      >
        {note ? "Edit note" : "Add note"}
      </button>
    </div>
  );
}
export function ReferenceSection({ title, action, actionLabel, headingAction, children }) {
  return (
    <section className="reference-section">
      <div className="reference-section-heading">
        <h2>{title}</h2>
        {headingAction || (action && (
          <button
            type="button"
            className="reference-icon-button reference-section-control"
            aria-label={actionLabel || `Add ${title.toLowerCase()}`}
            onClick={action}
          >
            <Plus size={17} aria-hidden="true" />
          </button>
        ))}
      </div>
      {children}
    </section>
  );
}
