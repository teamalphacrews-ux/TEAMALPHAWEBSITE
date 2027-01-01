import HelpWithError from '../components/common/HelpWithError';
import { canDeleteWorkspaceModule, canWriteWorkspaceModule } from '../../utils/workspaceActions';
import RecordDeleteDialog from "../components/operations/RecordDeleteDialog";
import { draftScope } from '../../offline/draftVault';
import { invoiceEditorKey, loadInvoiceRecord } from '../components/operations/invoiceNavigation';
import { invoicePayment } from '../components/operations/invoicePayment';
import { invoiceCreationKey, invoiceEdits, rebaseInvoiceEdits } from '../components/operations/invoiceSave';
import { useAuth } from '../../context/AuthContext';
import { hasFeature } from '../../saas/planAccess';
import { PlanLock } from '../../saas/PlanLock';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../saas/release';
import DocumentNextStep from '../components/operations/DocumentNextStep';
import { documentClientContext, projectIncludesClient, invoiceNextStep } from '../components/operations/documentGuidance';
import { hasModuleAccess } from '../../utils/moduleAccess';
import StudioSelect from '../components/common/StudioSelect';
import InvoiceItemsEditor from "../components/invoices/InvoiceItemsEditor";
import StudioButton from '../components/common/StudioButton';
import DocumentSettingsPanel, { DocumentSettingsGroup } from '../components/common/DocumentSettingsPanel';
import DocumentTextarea from '../components/common/DocumentTextarea';
import DocumentDiscountType from '../components/common/DocumentDiscountType';
import useDocumentPhone from '../components/common/useDocumentPhone';
import DocumentBuilderTotals from '../components/common/DocumentBuilderTotals';
import DocumentRunningTotal from '../components/common/DocumentRunningTotal';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import useStudioDialog from '../components/studio/useStudioDialog';
import { TEAM_ALPHA_LOGO } from "../../utils/branding";
import { DEFAULT_QUOTE_WALLPAPER, defaultDocumentCover } from "../../utils/quoteWallpapers";
import { invoiceDefaults, defaultPaymentSchedule, invoiceScheduleToggle, documentCommunication, resolveStudioImage } from '../../utils/settingsDefaults';
import { API_BASE_URL } from '../../utils/apiConfig';
import { documentClientLink } from '../../utils/documentClientLink';
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
  useOutletContext,
} from "react-router-dom";
import {
  Save, Send, ShieldCheck, ReceiptText, ContactRound, CalendarClock, ChevronDown, Ellipsis, Share,
  ArrowLeft,
  Trash2,
  Plus,
  X,
  Copy,
  ExternalLink,
  Link2,
  Eye,
  Palette,
  Pencil,
} from "lucide-react";
import {
  workspaceRequest,
  recordError,
} from "../components/operations/workspaceData";
import { OperationsError, OperationsModal } from "../components/operations/OperationsUI";
import { InvoiceDocument } from "../../pages/PublicInvoice";
import usePhoneDocumentTheme from "../../pages/usePhoneDocumentTheme";
import { downloadInvoice } from "../../utils/invoiceDocument";
import "./invoiceWorkspace.css";
import "./invoiceDialogs.css";
import "./invoiceBuilderContent.css";
import "./documentWorkspaceRefinements.css";
import { WorkspaceActionMenu } from "../components/operations/WorkspaceActionMenu";
import "./studioOperations.css";
import "./invoiceWorkspaceRefinement.css";
import "./invoicePaymentPlan.css";
import { formatStudioDate } from "../../utils/studioTime";
import { documentMoney as money } from '../utils/documentMoney';
import "./documentWorkflowRepair.css";
import "./financeProductionRefinement.css";
import "./invoiceEditorPolish.css";
import "../components/common/compactDocumentHeader.css";
const addressOf = (c) =>
  [
    c?.addressLine1,
    c?.addressLine2,
    c?.city,
    c?.state,
    c?.postalCode,
    c?.country,
  ]
    .filter(Boolean)
    .join(", ");
const studioIssuer = (studio) => ({
  name: studio.legalName || studio.studioName || "Team Alpha",
  address: studio.address || "",
  email: studio.email || "",
  phone: studio.phone || "",
  website: studio.website || "",
  taxId: studio.gstin || studio.taxId || "",
  logoUrl: studio.logoUrl || TEAM_ALPHA_LOGO,
  paymentInstructions: studio.paymentInstructions || "",
  bankDetails: studio.bankDetails || "",
  upiId: studio.upiId || "",
});
const day = (v) =>
  v && Number.isFinite(+new Date(v))
    ? new Date(v).toISOString().slice(0, 10)
    : "";
const plusDays = (v, n) => (v ? day(Date.parse(v) + n * 86400000) : "");
const emptyItem = () => ({
  title: "",
  description: "",
  quantity: 1,
  unitPricePaise: 0,
});
function initial() {
  const today = day(new Date());
  return {
    clientName: "",
    clientEmail: "",
    clientPhone: "",
    clientAddress: "",
    title: "Photography & cinematography",
    leadId: "",
    issuer: null,
    contactId: "",
    studioProjectId: "",
    documentNumber: "",
    documentStatus: "Draft",
    invoiceDate: today,
    dueDate: plusDays(today, 30),
    items: [emptyItem()],
    events: [],
    discountType: "fixed",
    discountValue: 0,
    discount: 0,
    taxRateBps: 0,
    extraCharges: 0,
    advancePaid: 0,
    notes: "",
    terms: "",
    status: "Pending",
    currency: "INR",
    paymentScheduleEnabled: false,
    paymentSchedule: [],
    acceptedPaymentMethods: ["BANKING", "G-pay", "UPI"],
    paymentReminders: false,
    reminderOffsets: [-7, 0, 3, 7, 14],
    allowTip: false,
    design: {
      coverUrl: DEFAULT_QUOTE_WALLPAPER,
      accentColor: "#1f2927",
      fontFamily: "modern",
      showLogo: true,
    },
  };
}
function normalize(i) {
  const items = i.items?.length
    ? i.items
    : [
        ...(i.events || []).map((e) => ({
          title: e.eventName || "Service",
          description: [e.services, e.equipment, e.dateLocation]
            .filter(Boolean)
            .join("\n"),
          quantity: 1,
          unitPricePaise: Math.round(Number(e.price || 0) * 100),
        })),
        ...(i.deliverables?.length || i.deliverablesPrice
          ? [
              {
                title: "Deliverables",
                description: (i.deliverables || []).join("\n"),
                quantity: 1,
                unitPricePaise: Math.round(
                  Number(i.deliverablesPrice || 0) * 100,
                ),
              },
            ]
          : []),
      ];
  return {
    ...initial(),
    ...i,
    invoiceDate: day(i.invoiceDate),
    dueDate: day(i.dueDate) || plusDays(day(i.invoiceDate), 30),
    items: items.length ? items : [emptyItem()],
    events: [],
    deliverables: [],
    deliverablesPrice: 0,
    discountValue: i.discountValue ?? i.discount ?? 0,
    taxRateBps:
      i.items?.length || (i.sourceQuotation && i.taxAmount)
        ? i.taxRateBps || 0
        : 0,
    extraCharges:
      !i.items?.length && i.sourceQuotation && i.taxAmount
        ? Math.max(0, Number(i.extraCharges || 0) - Number(i.taxAmount))
        : i.extraCharges || 0,
    paymentSchedule: (i.paymentSchedule || []).map((p) => ({
      label: p.label || '',
      amountPaise: p.amountPaise,
      dueDate: day(p.dueDate),
    })),
  };
}
function Field({ label, value, onChange, type = "text", children, ...props }) {
  return (
    <label className="invoice-field">
      <span>{label}</span>
      {children ||
        (type === "textarea" ? (
          <textarea
            value={value ?? ""}
            onChange={(e) => onChange(e.target.value)}
            {...props}
          />
        ) : (
          <input
            type={type}
            value={value ?? ""}
            onChange={(e) => onChange(e.target.value)}
            {...props}
          />
        ))}
    </label>
  );
}
function Toggle({ label, checked, onChange, description }) {
  const helpId = useId();
  return (
    <div className="invoice-option">
      <strong>{label}</strong>
      <label className="invoice-toggle studio-switch-control">
        <input
          type="checkbox"
          role="switch"
          aria-label={label}
          aria-describedby={description ? helpId : undefined}
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="studio-switch-track" aria-hidden="true" />
        {checked ? "On" : "Off"}
      </label>
      {description && <small id={helpId}>{description}</small>}
    </div>
  );
}
function InvoiceCheckboxChoices({ options, selected, onToggle }) {
  return <div className="invoice-checkboxes">
    {options.map(([value, label]) => <label key={value}>
      <input type="checkbox" checked={selected.includes(value)} onChange={event => onToggle(value, event.currentTarget.checked)} />
      {label}
    </label>)}
  </div>;
}
function InvoicePreview({ invoice, onClose }) {
  const commercial = IS_COMMERCIAL_DEPLOYMENT;
  const dialogRef = useStudioDialog(onClose, { enabled: commercial });
  usePhoneDocumentTheme(commercial, 'light', '#f3f3f5');
  useLayoutEffect(() => {
    if (commercial && window.matchMedia('(max-width: 680px)').matches)
      window.scrollTo({ top: 0, behavior: 'instant' });
  }, [commercial]);
  const closeButton = (
    <button className="invoice-preview-close" type="button" onClick={onClose}>
      <X size={16} aria-hidden="true" /> Back to editor
    </button>
  );
  const preview = (
    <div className="invoice-full-preview" ref={dialogRef}
      role={commercial ? "dialog" : undefined} aria-modal={commercial || undefined}
      aria-label={commercial ? "Invoice preview" : undefined}>
      {commercial ? (
        <header className="invoice-owner-preview-bar">
          <span>Client invoice preview</span>
          {closeButton}
        </header>
      ) : closeButton}
      <InvoiceDocument invoice={invoice} preview />
    </div>
  );
  // Show the client paper outside the editor's theme and control styles.
  return commercial ? createPortal(preview, document.body) : preview;
}

export default function InvoiceWorkspace() {
  const { user } = useAuth();
  const { id } = useParams();
  const location = useLocation();
  const [promotion, setPromotion] = useState(null);
  const scope = draftScope(user);
  const canEdit = !IS_COMMERCIAL_DEPLOYMENT || canWriteWorkspaceModule(user, 'invoices');
  const key = invoiceEditorKey(scope, id, location, promotion);
  return <InvoiceEditor key={key + ':' + canEdit} id={id} user={user} scope={scope} canEdit={canEdit}
    registerSearch={location.state?.invoiceRegisterSearch} registerPages={location.state?.invoiceRegisterPages}
    financeSearch={location.state?.invoiceFinanceSearch}
    onPromote={newId => setPromotion({ scope, id: newId, key })} />;
}

function InvoiceEditor({ id, user, scope, canEdit, registerSearch, registerPages, financeSearch, onPromote }) {
  const phoneEditor = useDocumentPhone();
  const canReadContacts = hasModuleAccess(user, 'contacts');
  const canRemind = hasFeature(user?.workspace, 'paymentReminders');
  const canReadProjects = hasModuleAccess(user, 'projects');
  const canReadEnquiries = hasModuleAccess(user, 'enquiries');
  const showDeleteInvoice = id && canDeleteWorkspaceModule(user, 'invoices');
  const fromRegister = typeof registerSearch === 'string';
  const canReadFinance = hasModuleAccess(user, 'finance');
  const fromFinance = !fromRegister && canReadFinance && typeof financeSearch === 'string';
  const returnParams = new URLSearchParams(fromRegister ? registerSearch : fromFinance ? financeSearch : '');
  const retained = new URLSearchParams();
  for (const key of fromFinance ? ['view', 'search', 'type'] : ['search', 'filter', 'sort', 'cursor', 'offset', 'day', 'tz']) {
    if (returnParams.has(key)) retained.set(key, returnParams.get(key));
  }
  const sourceQuery = retained.toString();
  const returnsToFinance = !fromRegister && canReadFinance;
  const returnPath = (returnsToFinance ? '/admin/finance' : '/admin/invoices') + (sourceQuery ? '?' + sourceQuery : '');
  const returnState = fromRegister ? { invoiceRegisterPages: registerPages } : undefined;
  const returnLabel = returnsToFinance ? 'Back to finance' : 'Back to invoices';
  const invoiceSourceState = useMemo(() => fromRegister
    ? { invoiceRegisterSearch: registerSearch, invoiceRegisterPages: registerPages }
    : fromFinance ? { invoiceFinanceSearch: financeSearch } : undefined,
  [fromRegister, registerSearch, registerPages, fromFinance, financeSearch]);
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const { setIsFocusMode } = useOutletContext();
  useEffect(() => {
    setIsFocusMode(true);
    return () => setIsFocusMode(false);
  }, [setIsFocusMode]);
  const [draft, setDraft] = useState(initial),
    [context, setContext] = useState({
      contacts: [],
      projects: [],
      studio: {},
    }),
    [busy, setBusy] = useState(false),
    [loaded, setLoaded] = useState(false),
    [loadError, setLoadError] = useState(""),
    [loadAttempt, setLoadAttempt] = useState(0),
    [error, setError] = useState(""),
    [conflict, setConflict] = useState(false),
    [overlap, setOverlap] = useState(false),
    [notice, setNotice] = useState(""),
    [modal, setModal] = useState(""),
    [deleteBlock, setDeleteBlock] = useState(""),
    [actions, setActions] = useState(false),
    [link, setLink] = useState(""),
    [compose, setCompose] = useState({
      subject: "",
      message: "",
      sendCopy: true,
      scheduledAt: "",
    }),
    [saveState, setSaveState] = useState("Not saved to studio");
  const version = useRef(0),
    savedVersion = useRef(0),
    savedId = useRef(id),
    dirty = useRef(false);
  const saving = useRef(false),
    shareInput = useRef(null),
    initialized = useRef(false);
  const editBase = useRef(null);
  const creationKey = useRef(null);
  const firstCreate = useRef(null);
  const previewOrigin = useRef(null);
  const shareFromEmail = useRef(false);
  const toolbarRef = useRef(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const summaryHeading = useRef(null);
  const settingsSection = useRef(null);
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar) return;
    const editor = toolbar.parentElement;
    const updateHeight = () => editor.style.setProperty('--invoice-toolbar-height', toolbar.offsetHeight + 'px');
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(toolbar, { box: 'border-box' });
    return () => observer.disconnect();
  }, [loaded, loadError]);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!id && !canEdit) return;
    if (id && savedId.current === id && initialized.current) return;
    let active = true;
    initialized.current = false;
    setLoaded(false);
    setLoadError("");
    savedId.current = id;
    dirty.current = false;
    const paths = [
      canEdit && canReadContacts ? "/api/contacts" : null,
      canEdit && canReadProjects ? "/api/studio-projects" : null,
      "/api/studio/settings",
      canEdit ? "/api/invoices/delivery-status" : null,
    ];
    if (canEdit && search.get("lead") && canReadEnquiries) paths.push("/api/leads");
    Promise.allSettled(paths.map(path => path ? workspaceRequest("get", path) : Promise.resolve(null)))
      .then(async (result) => {
        const contacts =
            result[0].status === "fulfilled" ? result[0].value || [] : [],
          projects = result[1].status === "fulfilled" ? result[1].value || [] : [],
          studio = result[2].status === "fulfilled" ? result[2].value : {};
        let invoice = initial();
        if (id)
          invoice = normalize(
            await loadInvoiceRecord(id, workspaceRequest),
          );
        else {
          invoice = { ...invoice, ...invoiceDefaults(studio), _useDefaultPaymentSchedule: true };
          const { contact, projectId } = IS_COMMERCIAL_DEPLOYMENT
            ? documentClientContext(search, projects, contacts)
            : { contact: contacts.find(c => c._id === search.get("contact")), projectId: search.get("project") };
          if (IS_COMMERCIAL_DEPLOYMENT && !search.has("lead")) {
            if (search.get("project") && !projectId) throw new Error('The selected project is unavailable for this client.');
            if (search.get("contact") && !contact) throw new Error('The selected client could not be loaded.');
          }
          invoice.terms = studio.quotationTerms || "";
          invoice.design = {
            coverUrl: defaultDocumentCover(studio.coverImage),
            accentColor: studio.colorTheme || "#1f2927",
            fontFamily: studio.fontTheme || "modern",
            showLogo: true,
          };
          if (contact)
            invoice = {
              ...invoice,
              contactId: contact._id,
              clientName:
                `${contact.firstName} ${contact.lastName || ""}`.trim(),
              clientEmail: contact.email,
              clientPhone: contact.phone || "",
              clientAddress: addressOf(contact),
            };
          if (projectId) invoice.studioProjectId = projectId;
          const lead =
            result[4]?.status === "fulfilled"
              ? result[4].value.find((l) => l._id === search.get("lead"))
              : null;
          if (lead) {
            const contactId =
              lead.contactId?._id || lead.contactId || invoice.contactId;
            invoice = {
              ...invoice,
              leadId: lead._id,
              contactId,
              studioProjectId:
                lead.studioProjectId?._id ||
                lead.studioProjectId ||
                invoice.studioProjectId,
              clientName: lead.name,
              clientEmail: lead.email || "",
              clientPhone: lead.phone || "",
              clientAddress: addressOf(
                contacts.find((c) => c._id === contactId),
              ),
              title:
                lead.projectName ||
                (lead.eventType
                  ? lead.eventType + " photography & cinematography"
                  : invoice.title),
              advancePaid:
                lead.paymentStatus === "Paid"
                  ? Number(lead.totalAmount || 0)
                  : lead.paymentStatus === "Deposit Paid"
                    ? Math.min(
                        Number(lead.depositAmount || 0),
                        Number(lead.totalAmount || 0),
                      )
                    : 0,
              items: [
                {
                  title: lead.eventType || "Photography coverage",
                  description: [lead.eventLocation, lead.remarks]
                    .filter(Boolean)
                    .join("\n"),
                  quantity: 1,
                  unitPricePaise: Math.round(
                    Number(lead.totalAmount || 0) * 100,
                  ),
                },
              ],
            };
          } else if (search.get("lead"))
            throw new Error(
              "The linked enquiry could not be loaded. Please open it again.",
            );
        }
        invoice.issuer = { ...studioIssuer(studio), ...(invoice.issuer || {}) };
        if (active) {
          setContext({
            contacts,
            projects,
            studio,
            emailConfigured:
              result[3].status === "fulfilled" &&
              result[3].value?.emailConfigured,
          });
          setDraft(invoice);
          editBase.current = invoice;
          setLoaded(true);
          initialized.current = true;
          setSaveState(id ? "Saved to studio" : "Not saved to studio");
          savedId.current = id;
          dirty.current = false;
        }
      })
      .catch((e) => {
        if (active) {
          setLoadError(e.response?.data?.error || e.response?.data?.message || (e.isAxiosError ? 'Check your connection and try again.' : e.message) || 'Please retry.');
        }
      });
    return () => {
      active = false;
    };
  }, [id, search, loadAttempt, canEdit, canReadContacts, canReadProjects, canReadEnquiries]);
  const change = (key, value) => {
    version.current++;
    dirty.current = true;
    setSaveState("Changes not saved to studio");
    setDraft((d) => key === 'paymentScheduleEnabled' ? invoiceScheduleToggle(d, value) : ({ ...d, [key]: value, ...(key === 'paymentSchedule' ? { _useDefaultPaymentSchedule: false } : {}) }));
  };
  const changeChoice = (field, choice, checked) => {
    const values = draft[field];
    change(field, checked ? [...values, choice] : values.filter(value => value !== choice));
  };
  const subtotal = draft.items.reduce(
    (s, i) => s + Number(i.quantity || 0) * Number(i.unitPricePaise || 0),
    0,
  );
  const discount =
    draft.discountType === "percent"
      ? Math.round((subtotal * Number(draft.discountValue || 0)) / 100)
      : Math.round(Number(draft.discountValue || 0) * 100);
  const tax = Math.round(
    ((subtotal - discount) * Number(draft.taxRateBps || 0)) / 10000,
  );
  const totalPaise =
    subtotal -
    discount +
    tax +
    Math.round(Number(draft.extraCharges || 0) * 100);
  const { balancePaise, error: paymentError } = invoicePayment(draft, totalPaise);
  const paymentAlert = useRef(null);
  const showPaymentError = useCallback(() => {
    // The Actions menu or approval dialog may still be restoring focus.
    setModal(current => current === 'approve' ? '' : current);
    requestAnimationFrame(() => {
      paymentAlert.current?.focus({ preventScroll: true });
      paymentAlert.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
  }, []);
  const nextStep = IS_COMMERCIAL_DEPLOYMENT && loaded && !error && !paymentError
    ? invoiceNextStep(draft, totalPaise, !canWriteWorkspaceModule(user, 'invoices')) : null;
  const accumulated = draft.paymentSchedule
    .slice(0, -1)
    .reduce((sum, p) => sum + Number(p.amountPaise || 0), 0);
  const schedule = draft._useDefaultPaymentSchedule && draft.paymentScheduleEnabled ? defaultPaymentSchedule(context.studio, totalPaise, draft.invoiceDate, draft.dueDate) : draft.paymentSchedule.map((p, index, arr) =>
    index === arr.length - 1
      ? { ...p, amountPaise: totalPaise - accumulated, dueDate: draft.dueDate }
      : p,
  );
  // Read the existing remainder for feedback without changing amounts or save behaviour.
  const remainder = schedule.at(-1)?.amountPaise;
  const allocationWarning = draft.paymentScheduleEnabled && remainder < 0
    ? `Payments exceed the invoice by ${money(-remainder / 100)}. Reduce an earlier payment.`
    : '';
  const allocationFeedback = allocationWarning
    ? { 'aria-invalid': true, 'aria-describedby': 'invoice-allocation-warning' }
    : {};
  const current = {
    ...draft,
    paymentSchedule: schedule,
    total: totalPaise / 100,
    discount: discount / 100,
    taxAmount: tax / 100,
    studio: draft.issuer || studioIssuer(context.studio),
  };
  const invoiceTitle = id ? 'Invoice ' + (draft.documentNumber || 'INV-' + id.slice(-8).toUpperCase()) : 'New invoice';
  const issuedStatus = draft.documentStatus === 'Sent' ? 'Issued' : draft.documentStatus;
  const save = useCallback(async () => {
    if (!canEdit || !mounted.current || !initialized.current || saving.current || busy || conflict) return null;
    if (paymentError) {
      showPaymentError();
      return null;
    }
    if (savedId.current && !dirty.current) return editBase.current;
    saving.current = true;
    const v = version.current;
    setBusy(true);
    setError("");
    setSaveState("Saving to studio…");
    try {
      const existing = Boolean(savedId.current);
      const base = editBase.current;
      const changes = existing ? invoiceEdits(draft, base) : { ...draft, paymentSchedule: schedule };
      if (!canRemind) {
        delete changes.paymentReminders;
        delete changes.reminderOffsets;
      }
      if (existing && (Object.hasOwn(changes, "paymentSchedule") ||
          (changes.paymentScheduleEnabled && draft._useDefaultPaymentSchedule))) {
        changes.paymentSchedule = schedule;
      }
      if (existing && Object.hasOwn(changes, "items")) {
        Object.assign(changes, { events: [], deliverables: [], deliverablesPrice: 0 });
      }
      if (!existing) {
        creationKey.current ||= invoiceCreationKey(scope);
        firstCreate.current ||= creationKey.current.restored ? base : draft;
        changes.creationKey = creationKey.current.key;
      }
      const result = await workspaceRequest(
        existing ? "put" : "post",
        `/api/invoices${savedId.current ? `/${savedId.current}` : ""}`,
        existing ? { ...changes, editVersion: base.editVersion } : changes,
      );
      if (!mounted.current) return null;
      const latest = normalize(result);
      const sentDraft = result.creationReplayed ? firstCreate.current : draft;
      const resumedEdits = result.creationReplayed && Object.keys(invoiceEdits(draft, sentDraft)).length > 0;
      editBase.current = latest;
      savedId.current = result._id;
      savedVersion.current = v;
      const hasPendingEdits = version.current !== v || resumedEdits;
      dirty.current = hasPendingEdits;
      setSaveState(hasPendingEdits ? "Changes not saved to studio" : "Saved to studio");
      setDraft(local => ({
        ...latest,
        ...invoiceEdits(local, sentDraft),
        _useDefaultPaymentSchedule: hasPendingEdits && local._useDefaultPaymentSchedule,
      }));
      if (result.creationReplayed) {
        setNotice(resumedEdits
          ? "The earlier save created this invoice. Review and save your newer edits."
          : "The earlier save created this invoice. It has been reopened.");
      }
      if (!id) {
        onPromote(result._id);
        navigate(`/admin/invoices/${result._id}`, { replace: true, state: invoiceSourceState });
      }
      return hasPendingEdits ? null : result;
    } catch (e) {
      setError(recordError(e));
      if (e.response?.data?.code === "invoice_edit_conflict") {
        setConflict(true);
        setModal("");
      }
      setSaveState("Changes not saved to studio");
      savedVersion.current = v;
      return null;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }, [busy, canEdit, canRemind, conflict, draft, schedule, id, navigate, onPromote, scope, invoiceSourceState, paymentError, showPaymentError]);

  const reviewLatest = async (discard = false) => {
    setBusy(true);
    const checkedVersion = version.current;
    try {
      const latest = normalize(await loadInvoiceRecord(savedId.current, workspaceRequest));
      if (checkedVersion !== version.current) return;
      const { local, conflicts } = rebaseInvoiceEdits(draft, editBase.current, latest);
      if (conflicts.length && !discard) {
        setOverlap(true);
        setError("Someone changed a field you edited. Copy any edits you want to keep, then reload the saved invoice.");
        return;
      }
      const hasEdits = !discard && Object.keys(invoiceEdits({ ...latest, ...local }, latest)).length > 0;
      editBase.current = latest;
      dirty.current = hasEdits;
      savedVersion.current = checkedVersion;
      setDraft(hasEdits ? { ...latest, ...local, _useDefaultPaymentSchedule: draft._useDefaultPaymentSchedule } : latest);
      setError("");
      setConflict(false);
      setOverlap(false);
      setModal("");
      setSaveState(hasEdits ? "Changes not saved to studio" : "Saved to studio");
      setNotice(hasEdits ? "Latest invoice loaded. Review your remaining edits, then choose Save invoice." : "Latest invoice loaded.");
    } catch (e) {
      setError(recordError(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (
      !loaded ||
      !id ||
      !dirty.current ||
      paymentError ||
      conflict ||
      busy ||
      ["delete", "cancel", "send", "confirm-link", "approve"].includes(modal)
    )
      return;
    const timer = setTimeout(() => {
      if (dirty.current && version.current !== savedVersion.current) save();
    }, 1800);
    return () => clearTimeout(timer);
  }, [draft, loaded, id, busy, conflict, save, modal, paymentError]);
  const itemChange = (index, key, value) =>
    change(
      "items",
      draft.items.map((item, n) =>
        n === index ? { ...item, [key]: value } : item,
      ),
    );
  const move = (index, offset) => {
    const items = [...draft.items];
    [items[index], items[index + offset]] = [
      items[index + offset],
      items[index],
    ];
    change("items", items);
  };
  const splitSchedule = (count) => {
    const amount = Math.floor(totalPaise / count);
    change(
      "paymentSchedule",
      Array.from({ length: count }, (_, n) => ({
        amountPaise:
          n === count - 1 ? totalPaise - amount * (count - 1) : amount,
        dueDate:
          n === count - 1
            ? draft.dueDate
            : plusDays(
                draft.invoiceDate,
                Math.min(
                  n,
                  Math.max(
                    0,
                    Math.floor(
                      (Date.parse(draft.dueDate) -
                        Date.parse(draft.invoiceDate)) /
                        86400000,
                    ) - 1,
                  ),
                ),
              ),
      })),
    );
  };
  const openSend = async () => {
    const invoice = await save();
    if (!invoice) return;
    setCompose({
      ...documentCommunication(context.studio, 'invoice', invoice),
      sendCopy: true,
      scheduledAt: "",
      requestId: crypto.randomUUID(),
    });
    setModal("send");
  };
  const share = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await workspaceRequest(
        "post",
        `/api/invoices/${savedId.current}/share`,
      );
      setLink(documentClientLink(r.url, 'invoice'));
      const updated = await workspaceRequest(
        "get",
        `/api/invoices/${savedId.current}`,
      );
      setDraft((d) => ({
        ...d,
        documentStatus: "Sent",
        deliveries: updated.deliveries,
        sharedAt: updated.sharedAt,
        linkRevokedAt: updated.linkRevokedAt,
      }));
      setModal("link");
      setNotice(r.message);
    } catch (e) {
      setError(recordError(e));
    } finally {
      setBusy(false);
    }
  };
  const send = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await workspaceRequest(
        "post",
        `/api/invoices/${savedId.current}/send`,
        {
          ...compose,
          scheduledAt: compose.scheduledAt
            ? new Date(compose.scheduledAt).toISOString()
            : undefined,
        },
      );
      setNotice(r.message);
      setModal("");
      const updated = await workspaceRequest(
        "get",
        `/api/invoices/${savedId.current}`,
      );
      setDraft((d) => ({ ...d, deliveries: updated.deliveries, sharedAt: updated.sharedAt, linkRevokedAt: updated.linkRevokedAt }));
      if (!compose.scheduledAt)
        setDraft((d) => ({ ...d, documentStatus: "Sent" }));
      else
        setDraft((d) => ({
          ...d,
          scheduledDelivery: { at: r.scheduledAt, state: "scheduled" },
        }));
    } catch (e) {
      setError(recordError(e));
    } finally {
      setBusy(false);
    }
  };
  const action = async (name) => {
    setActions(false);
    if (["cancel", "delete"].includes(name)) {
      if (name === "delete") setDeleteBlock(conflict
        ? "Review the latest invoice before deleting it."
        : dirty.current || saving.current ? "Save your changes to the studio before deleting this invoice." : "");
      setModal(name);
      return;
    }
    if (name === "history") {
      setModal("history");
      return;
    }
    const invoice = await save();
    if (!invoice) return;
    setBusy(true);
    try {
      if (name === "duplicate") {
        const copy = await workspaceRequest(
          "post",
          `/api/invoices/${invoice._id}/duplicate`,
        );
        if (mounted.current) navigate(`/admin/invoices/${copy._id}`, { state: invoiceSourceState });
      }
      if (name === "revoke") {
        await workspaceRequest("delete", `/api/invoices/${invoice._id}/share`);
        setLink("");
        setDraft(previous => ({ ...previous, linkRevokedAt: new Date().toISOString() }));
        setNotice("Invoice link revoked.");
      }
      if (name === 'regenerate') {
        const result = await workspaceRequest('post', `/api/invoices/${invoice._id}/share/regenerate`, {});
        setLink(documentClientLink(result.url, 'invoice'));
        setDraft(previous => ({ ...previous, sharedAt: new Date().toISOString(), linkRevokedAt: undefined }));
        setModal('link');
        setNotice('A new link is ready with current studio visibility settings. The previous invoice link no longer works.');
      }
    } catch (e) {
      setError(recordError(e));
    } finally {
      setBusy(false);
    }
  };
  const approveInvoice = async () => {
    const invoice = await save();
    if (!invoice) return;
    setBusy(true);
    setError("");
    try {
      const issued = await workspaceRequest(
        "post",
        "/api/invoices/" + invoice._id + "/approve",
        { editVersion: invoice.editVersion },
      );
      editBase.current = normalize(issued);
      setDraft((d) => ({
        ...d,
        documentStatus: issued.documentStatus,
        approvedAt: issued.approvedAt,
        editVersion: issued.editVersion,
      }));
      setModal("");
      setNotice(
        "Invoice issued. Its payment schedule is now visible on the client's original quote link.",
      );
    } catch (e) {
      setError(recordError(e));
      if (e.response?.data?.code === "invoice_edit_conflict") {
        setConflict(true);
        setModal("");
      }
    } finally {
      setBusy(false);
    }
  };
  const cancelInvoice = async () => {
    setBusy(true);
    try {
      const cancelled = await workspaceRequest("put", `/api/invoices/${savedId.current}`, {
        status: "Cancelled",
        documentStatus: "Cancelled",
        editVersion: editBase.current.editVersion,
      });
      editBase.current = normalize(cancelled);
      setDraft((d) => ({
        ...d,
        status: "Cancelled",
        documentStatus: "Cancelled",
      }));
      setModal("");
      setNotice("Invoice cancelled. Client access is closed.");
    } catch (e) {
      setError(recordError(e));
      if (e.response?.data?.code === "invoice_edit_conflict") {
        setConflict(true);
        setModal("");
      }
    } finally {
      setBusy(false);
    }
  };
  if (!canEdit && !id) {
    return <section className="invoice-editor invoice-workspace-refined" aria-label="Create invoice">
      <div className="invoice-editor-alert" role="status">Your workspace access allows you to review saved invoices.</div>
      <Link className="studio-button" to={returnPath} state={returnState}>{returnLabel}</Link>
    </section>;
  }
  if (loadError) {
    return <section className="invoice-editor invoice-workspace-refined" aria-label="Invoice unavailable">
      <div className="invoice-editor-alert" role="alert"><strong>Couldn’t open this invoice</strong><p>{loadError}</p><HelpWithError /></div>
      <div className="invoice-toolbar-actions">
        <StudioButton variant="outline" onClick={() => { setLoadError(""); setLoadAttempt(attempt => attempt + 1); }}>Try again</StudioButton>
        <Link className="studio-button" to={returnPath} state={returnState}>{returnLabel}</Link>
      </div>
    </section>;
  }
  if (!loaded)
    return (
      <div className="invoice-editor invoice-workspace-refined">
        <p role="status">Loading invoice workspace…</p>
      </div>
    );
  if (!canEdit) {
    return <div className="invoice-editor invoice-workspace-refined document-editor-shell invoice-review-workspace">
      <header className="invoice-review-heading">
        <Link className="studio-button" to={returnPath} state={returnState}><ArrowLeft size={16} aria-hidden="true" />{returnLabel}</Link>
        <span className="invoice-review-label">Read-only</span>
      </header>
      <InvoiceDocument invoice={current} preview />
    </div>;
  }
  const confirmation = ["cancel", "confirm-link", "approve"].includes(modal);
  const editingSettings = ["business", "discount", "tax", "design"].includes(modal);
  const settingsDialogTitle = {
    business: "Business details",
    discount: "Edit discount",
    tax: "Edit tax",
    design: "Edit design",
    link: "Invoice link",
    history: "Delivery history",
    cancel: "Cancel invoice?",
    "confirm-link": "Share invoice link",
    approve: "Approve and issue invoice?",
  }[modal];
  const closeDialog = () => {
    if (busy) return;
    const returnToComposer = modal === "confirm-link" && shareFromEmail.current;
    shareFromEmail.current = false;
    if (returnToComposer) setError("");
    setModal(returnToComposer ? "send" : "");
  };
  const openShare = async () => {
    const invoice = await save();
    if (invoice) setModal("confirm-link");
  };
  const isDraft = draft.documentStatus === "Draft";
  const showDraftSave = IS_COMMERCIAL_DEPLOYMENT && isDraft;
  const issuerLogo = draft.issuer?.logoUrl || TEAM_ALPHA_LOGO;
  const usesDefaultLogo = issuerLogo === TEAM_ALPHA_LOGO && !context.studio?.logoUrl;
  const shareButton = ({ phone = false } = {}) => (
    <StudioButton type="button" className={phone ? "document-action-phone" : "document-action-desktop"}
      variant={phone || !isDraft ? "primary" : "secondary"} data-document-action="share" icon={phone ? Share : Link2}
      aria-label="Share invoice link" aria-haspopup="dialog" disabled={busy || draft.documentStatus === "Cancelled"} onClick={openShare}>
      {phone ? "Share" : "Share link"}
    </StudioButton>
  );

  const editorActions = (
    <div className="invoice-toolbar-actions document-editor-actions">
      {showDraftSave && <StudioButton type="button" className="document-action-desktop" data-document-action="save"
        variant="secondary" icon={Save} disabled={busy || Boolean(conflict)} onClick={() => save()}
        loadingLabel="Saving invoice">Save invoice</StudioButton>}
      {shareButton({ phone: true })}
      <StudioButton type="button" data-document-action="preview" icon={Eye} onClick={event => {
        if (paymentError) return showPaymentError();
        const scrollsPage = IS_COMMERCIAL_DEPLOYMENT && window.matchMedia('(max-width: 680px)').matches;
        previewOrigin.current = { trigger: event.currentTarget, scrollTop: scrollsPage ? window.scrollY : null };
        setModal("preview");
      }}>Preview</StudioButton>
      <WorkspaceActionMenu label="Actions" triggerVariant="secondary" phoneIcon={Ellipsis} phoneMenuClassName="document-phone-menu" className="invoice-menu document-actions-menu"
        menuClassName="invoice-action-dropdown" open={actions} onOpenChange={setActions} disabled={busy}
        phoneItems={isDraft && <button aria-haspopup="dialog" onClick={() => setModal("approve")}><ShieldCheck size={15} aria-hidden="true" />Approve &amp; issue</button>}>
        <>
            <button disabled={busy} onClick={() => { setActions(false); return save(); }}><Save size={15}/>Save invoice</button>
            <button disabled={busy || draft.documentStatus === "Cancelled"} onClick={() => { setActions(false); return openSend(); }}><Send size={15}/>Email invoice</button>
            <button onClick={() => action("duplicate")}>Duplicate</button>
            <button
              onClick={() => {
                setActions(false);
                if (paymentError) return showPaymentError();
                downloadInvoice(current).catch(() =>
                  setError(
                    "PDF download failed. Open Preview and use Print to save a PDF.",
                  ),
                );
              }}
            >
              Download PDF
            </button>
            <button onClick={() => action("history")} disabled={!id}>
              Delivery history
            </button>
            <button className="studio-document-destructive" onClick={() => action("revoke")} disabled={!id || !draft.sharedAt || Boolean(draft.linkRevokedAt)}>
              Revoke share link
            </button>
            <button onClick={() => action('regenerate')} disabled={draft.documentStatus !== 'Sent'}>Regenerate share link</button>
            <button className="studio-document-destructive" onClick={() => action("cancel")} disabled={!id}>
              Cancel invoice
            </button>
            {showDeleteInvoice && <button type="button" className="studio-document-destructive"
              aria-haspopup="dialog" onClick={() => action("delete")}>
              Delete invoice
            </button>}
        </>
      </WorkspaceActionMenu>
      {!showDraftSave && shareButton()}
      {isDraft && <StudioButton type="button" className="document-action-desktop" data-document-action="approve" variant="primary" icon={ShieldCheck} disabled={busy}
        aria-label="Approve and issue invoice" onClick={() => setModal("approve")}>Approve &amp; issue</StudioButton>}
      <StudioButton type="button" className="document-action-phone" data-document-action="design" icon={Palette}
        aria-haspopup="dialog" disabled={busy} onClick={() => setModal("design")}>Edit design</StudioButton>
    </div>
  );
  const editorSettings = (
    <div className={"invoice-builder-settings document-builder-settings" + (phoneEditor ? " document-editor-sidebar" : "")}
      hidden={phoneEditor && !settingsOpen} id="invoice-builder-settings" ref={settingsSection} tabIndex={-1}>
      <DocumentSettingsPanel title="Invoice settings" onReveal={() => setSettingsOpen(true)}>
        <DocumentSettingsGroup title="Dates & payments">
          <Field
            label="Issue date"
            type="date"
            value={draft.invoiceDate}
            onChange={(v) => change("invoiceDate", v)}
          />
          <div className="invoice-date-control">
            <Field
              label={
                draft.paymentScheduleEnabled
                  ? "Final payment due"
                  : "Payment due"
              }
              type="date"
              value={draft.dueDate}
              min={draft.invoiceDate}
              onChange={(v) => change("dueDate", v)}
            />
            <StudioSelect
              aria-label="Payment due preset"
              value=""
              onChange={(e) =>
                change(
                  "dueDate",
                  plusDays(draft.invoiceDate, Number(e.target.value)),
                )
              }
            >
              <option value="" disabled>
                Due date presets
              </option>
              {[
                [0, "On receipt"],
                [7, "Within 7 days"],
                [14, "Within 14 days"],
                [21, "Within 21 days"],
                [30, "Within 30 days"],
                [90, "Within 90 days"],
              ].map(([n, label]) => (
                <option key={n} value={n}>
                  {label}
                </option>
              ))}
            </StudioSelect>
          </div>
          <Toggle
            label="Use installments"
            checked={draft.paymentScheduleEnabled}
            onChange={(v) => change("paymentScheduleEnabled", v)}
            description="Collect a deposit and schedule the remaining payments."
          />
          {draft.paymentScheduleEnabled && (
            <StudioButton type="button" variant="outline" fullWidth onClick={() => document.getElementById('invoice-payment-plan-title')?.focus()}>
              Edit payment schedule
            </StudioButton>
          )}
        </DocumentSettingsGroup>
        <DocumentSettingsGroup title="Reminders">
          {!canRemind ? <PlanLock feature="paymentReminders">Payment reminders</PlanLock> : <>
          <Toggle
            label="Payment reminders"
            checked={draft.paymentReminders}
            onChange={(v) => change("paymentReminders", v)}
            description={
              IS_COMMERCIAL_DEPLOYMENT
                ? "For unpaid instalments. Email needs a configured sender. WhatsApp also needs an approved template, a linked enquiry and client opt-in."
                : context.emailConfigured
                ? "Automatically email reminders for each unpaid scheduled payment."
                : "Configure studio email to send automatic reminders."
            }
          />
          {draft.paymentReminders && (
            <details className="invoice-reminder-schedule">
              <summary>{draft.reminderOffsets.length} {draft.reminderOffsets.length === 1 ? "reminder" : "reminders"} selected<span>Edit schedule</span></summary>
              <InvoiceCheckboxChoices selected={draft.reminderOffsets}
                options={[...new Set([-7, 0, 3, 7, 14, ...draft.reminderOffsets])].sort((a, b) => a - b)
                  .map(n => [n, n === 0 ? 'On due date' : `${Math.abs(n)} days ${n < 0 ? 'before' : 'after'}`])}
                onToggle={(value, checked) => changeChoice('reminderOffsets', value, checked)} />
            </details>
          )}
          </>}
        </DocumentSettingsGroup>
        <DocumentSettingsGroup title="Payment options">
          <fieldset className="invoice-payment-methods">
            <legend>Accepted payment methods</legend>
            <InvoiceCheckboxChoices selected={draft.acceptedPaymentMethods}
              options={[['BANKING', 'Bank transfer'], ['G-pay', 'Google Pay'], ['UPI', 'UPI']]}
              onToggle={(value, checked) => changeChoice('acceptedPaymentMethods', value, checked)} />
          </fieldset>
          <Toggle
            label="Allow tips"
            checked={draft.allowTip}
            onChange={(v) => change("allowTip", v)}
            description="Let clients know optional tips can be included when arranging payment with the studio."
          />
        </DocumentSettingsGroup>
        <DocumentSettingsGroup title="Document">
          <Field
            label="Invoice number"
            value={draft.documentNumber}
            onChange={(v) => change("documentNumber", v)}
            placeholder="Generated on save"
            maxLength={60}
          />
          <dl className="invoice-rail-currency"><dt>Currency</dt><dd>INR · Indian Rupee</dd></dl>
          <StudioButton type="button" variant="outline" icon={Pencil} fullWidth onClick={() => setModal("business")}>
            Edit business details
          </StudioButton>
          <StudioButton type="button" className="document-action-desktop" variant="outline" fullWidth onClick={() => setModal("design")}>
            Edit document design
          </StudioButton>
        </DocumentSettingsGroup>
        {(draft.scheduledDelivery?.state === "scheduled" || draft.scheduledDelivery?.error) && (
          <DocumentSettingsGroup title="Scheduled email">
            {draft.scheduledDelivery?.state === "scheduled" && (
              <div className="invoice-editor-notice">
                Email scheduled for{" "}
                {new Date(draft.scheduledDelivery.at).toLocaleString()}
                <button
                  onClick={async () => {
                    try {
                      await workspaceRequest(
                        "delete",
                        `/api/invoices/${id}/scheduled-delivery`,
                      );
                      setDraft((d) => ({
                        ...d,
                        scheduledDelivery: { state: "cancelled" },
                      }));
                    } catch (e) {
                      setError(recordError(e));
                    }
                  }}
                >
                  Cancel scheduled delivery
                </button>
              </div>
            )}
            {draft.scheduledDelivery?.error && (
              <p role="alert">{draft.scheduledDelivery.error}</p>
            )}
          </DocumentSettingsGroup>
        )}
        {!IS_COMMERCIAL_DEPLOYMENT && <p className="invoice-issue-guidance">{draft.documentStatus === "Draft" ? "Review and issue this invoice before its payment schedule becomes visible to the client." : draft.documentStatus === "Sent" ? "This invoice is issued. Share its link so your client can review the payment details." : "This invoice is cancelled and client access is closed."}</p>}
      </DocumentSettingsPanel>
    </div>
  );
  const editorTools = (
    <DocumentRunningTotal
      documentName="Invoice" amount={money(totalPaise / 100)}
      summaryRef={summaryHeading} settingsRef={settingsSection}
      phone={phoneEditor} settingsOpen={settingsOpen} setSettingsOpen={setSettingsOpen}
    />
  );
  return (
    <div className="invoice-editor invoice-workspace-refined document-editor-shell invoice-polished-editor">
      <header ref={toolbarRef} className="invoice-editor-toolbar document-editor-header">
        <Link className="document-editor-back" to={returnPath} state={returnState} aria-label={returnLabel}>
          <ArrowLeft size={18} aria-hidden="true" />
        </Link>
        <div className="invoice-editor-title document-editor-identity">
          <div className="document-editor-heading">
            <h1>{invoiceTitle}</h1>
            <span className="invoice-status document-status-chip">{issuedStatus}</span>
          </div>
          <div className="document-editor-meta">
            {canReadProjects && draft.studioProjectId && (
              <Link to={`/admin/studio-projects/${draft.studioProjectId}`}>
                {context.projects.find(project => project._id === draft.studioProjectId)?.name || "Linked project"}
              </Link>
            )}
            <small className="invoice-save-feedback" role="status" aria-live="polite" data-saving={saveState === "Saving to studio…"}>{saveState}</small>
          </div>
        </div>
        {phoneEditor ? editorTools : editorActions}
      </header>
      {error && (
        <div className={conflict ? "invoice-editor-alert invoice-editor-conflict" : "invoice-editor-alert"} role="alert">
          <p>{error}</p>
          <HelpWithError code={conflict ? 'invoice_edit_conflict' : undefined} />
          {conflict && (
            <StudioButton type="button" variant="outline" size="sm" disabled={busy} onClick={() => reviewLatest(overlap)}>
              {overlap ? "Reload and discard edits" : "Review latest invoice"}
            </StudioButton>
          )}
        </div>
      )}
      {notice && (
        <div className="invoice-editor-notice" role="status">
          {notice}
          <button onClick={() => setNotice("")} aria-label="Dismiss notice">
            <X size={15} />
          </button>
        </div>
      )}
      <div className="invoice-editor-body">
        {phoneEditor && editorSettings}
        <div className="invoice-editor-content">
          {nextStep && <DocumentNextStep step={nextStep} compact focusTarget={nextStep.action && 'sx-invoice-' + nextStep.action} />}
          <section className="invoice-editor-section invoice-business invoice-issuer-panel document-editor-panel document-title-panel" aria-label="Invoice details">
            <Field label="Invoice title">
              <DocumentTextarea
                aria-label="Invoice title"
                rows={1}
                singleLine
                value={draft.title}
                onChange={title => change("title", title)}
                maxLength={300}
              />
              <Pencil className="document-title-edit" size={15} aria-hidden="true" />
            </Field>
            <div className="invoice-title-context">
              <div className="invoice-business-identity">
                {draft.design.showLogo !== false && (
                  IS_COMMERCIAL_DEPLOYMENT ? (
                    <button type="button" className="invoice-issuer-edit" aria-haspopup="dialog"
                      aria-label="Edit studio logo and details" disabled={busy} onClick={() => setModal("business")}>
                      <img src={resolveStudioImage(issuerLogo, API_BASE_URL)} alt="" />
                      <Pencil size={16} aria-hidden="true" />
                    </button>
                  ) : <img src={resolveStudioImage(issuerLogo, API_BASE_URL)} alt="" />
                )}
                <div>
                  <span className="invoice-issuer-label">Studio{IS_COMMERCIAL_DEPLOYMENT && draft.design.showLogo !== false && usesDefaultLogo && " · Default logo"}</span>
                  <h2>{draft.issuer?.name || "Team Alpha"}</h2>
                  <p>{draft.issuer?.address || "Add your studio address"}</p>
                  {(draft.issuer?.email || draft.issuer?.phone) && <p>
                    {[draft.issuer?.email, draft.issuer?.phone].filter(Boolean).join(" · ")}
                  </p>}
                  {draft.issuer?.taxId && <p>GSTIN / Tax ID: {draft.issuer.taxId}</p>}
                </div>
              </div>
              {draft.clientName && <dl className="invoice-title-client">
                <dt>Client</dt>
                <dd>{draft.clientName}</dd>
              </dl>}
            </div>
          </section>
          <InvoiceItemsEditor items={draft.items} onItemChange={itemChange} onMove={move} formatMoney={money}
            onAdd={() => change("items", [...draft.items, emptyItem()])} onItemsChange={items => change("items", items)} />
          <section className="invoice-editor-section document-editor-panel invoice-client-panel" aria-labelledby="invoice-client-title">
            <h2 id="invoice-client-title"><ContactRound className="document-section-icon" size={19} aria-hidden="true" />Client & project</h2>
            <div className="invoice-content-fields">
              <Field label="Contact">
                <StudioSelect aria-label="Contact"
                  value={draft.contactId || ""}
                  onChange={(e) => {
                    const c = context.contacts.find(
                      (x) => x._id === e.target.value,
                    );
                    if (c) {
                      version.current++;
                      dirty.current = true;
                      setDraft((d) => ({
                        ...d,
                        contactId: c._id,
                        studioProjectId: "",
                        leadId: "",
                        clientAddress: addressOf(c),
                        clientName: `${c.firstName} ${c.lastName || ""}`.trim(),
                        clientEmail: c.email,
                        clientPhone: c.phone || "",
                      }));
                    } else change("contactId", "");
                  }}
                >
                  <option value="">Enter client manually</option>
                  {context.contacts.map((c) => (
                    <option key={c._id} value={c._id}>
                      {c.firstName} {c.lastName}
                    </option>
                  ))}
                </StudioSelect>
              </Field>
              <Field label="Project">
                <StudioSelect aria-label="Project"
                  value={draft.studioProjectId || ""}
                  onChange={(e) => change("studioProjectId", e.target.value)}
                >
                  <option value="">No linked project</option>
                  {context.projects
                    .filter(
                      (p) =>
                        !draft.contactId ||
                        (IS_COMMERCIAL_DEPLOYMENT ? projectIncludesClient(p, draft.contactId) : String(p.contactId?._id || p.contactId) === draft.contactId),
                    )
                    .map((p) => (
                      <option key={p._id} value={p._id}>
                        {p.name}
                      </option>
                    ))}
                </StudioSelect>
              </Field>
              <Field
                label="Client name"
                id={IS_COMMERCIAL_DEPLOYMENT ? 'sx-invoice-client' : undefined}
                value={draft.clientName}
                onChange={(v) => change("clientName", v)}
                required
                maxLength={120}
              />
              <Field
                label="Client email"
                type="email"
                value={draft.clientEmail}
                onChange={(v) => change("clientEmail", v)}
              />
              <Field
                label="Client phone"
                type="tel"
                value={draft.clientPhone}
                onChange={(v) => change("clientPhone", v)}
              />
              <Field
                label="Billing address"
                type="textarea"
                value={draft.clientAddress}
                onChange={(v) => change("clientAddress", v)}
                rows={3}
                maxLength={4000}
              />
            </div>
          </section>
          <details className="invoice-editor-section document-editor-panel invoice-notes-panel">
            <summary><span>Notes & terms<small>Shown on the client’s invoice</small></span><ChevronDown size={18} aria-hidden="true" /></summary>
            <div className="invoice-content-fields">
              <Field
                label="Notes"
                type="textarea"
                value={draft.notes}
                onChange={(v) => change("notes", v)}
                rows={3}
                maxLength={12000}
              />
              <Field
                label="Terms"
                type="textarea"
                value={draft.terms}
                onChange={(v) => change("terms", v)}
                rows={3}
                maxLength={12000}
              />
            </div>
          </details>
          {draft.paymentScheduleEnabled && (
            <section className="invoice-editor-section invoice-payment-plan document-editor-panel" aria-labelledby="invoice-payment-plan-title">
              <h2 id="invoice-payment-plan-title" tabIndex={-1}><CalendarClock className="document-section-icon" size={19} aria-hidden="true" />Payment schedule</h2>
              {allocationWarning && (
                <p className="invoice-allocation-warning" id="invoice-allocation-warning" role="alert">
                  {allocationWarning}
                </p>
              )}
              <div className="invoice-schedule">
                {!schedule.length && <p role="status">Enter an item price and choose a due date after the invoice date to prepare installments.</p>}
                {schedule.map((payment, index) => {
                  const number = index + 1;
                  const final = index === schedule.length - 1;
                  const percent = totalPaise ? ((payment.amountPaise / totalPaise) * 100).toFixed(2) : "0.00";
                  const updatePayment = changes => change("paymentSchedule", schedule.map((row, position) => (
                    position === index ? { ...row, ...changes } : row
                  )));
                  return (
                    <article className="invoice-installment-card" key={index} aria-label={`Payment ${number} of ${schedule.length}`}>
                      <header className="invoice-installment-heading">
                        <div className="invoice-installment-title">
                          <strong>{payment.label || `Payment ${number}`}</strong>
                          <small>{final ? "Remaining balance" : `${number} of ${schedule.length}`}</small>
                        </div>
                        {!final && <StudioButton type="button" variant="icon" icon={X}
                          label={`Remove payment ${number}`}
                          disabled={schedule.length <= 2}
                          onClick={() => change("paymentSchedule", schedule.filter((_, position) => position !== index))} />}
                      </header>
                      {final ? (
                        <dl className="invoice-installment-facts">
                          <div>
                            <dt>Amount</dt>
                            <dd>
                              <strong>{money(payment.amountPaise / 100)}</strong>
                              <small>{percent}% of invoice</small>
                              {allocationWarning && <small className="invoice-allocation-warning">Payments exceed the invoice total.</small>}
                            </dd>
                          </div>
                          <div>
                            <dt>Final due date</dt>
                            <dd><strong>{payment.dueDate ? formatStudioDate(payment.dueDate, {}, "UTC") : "Set a final due date"}</strong>
                              {payment.dueDate && <small>Matches the invoice due date</small>}
                            </dd>
                          </div>
                        </dl>
                      ) : (
                        <div className="invoice-installment-controls">
                          <label className="invoice-installment-field"><span>Amount (₹)</span>
                            <input {...allocationFeedback} aria-label={`Payment ${number} amount`} type="number" inputMode="decimal" min="0.01" step="0.01"
                              value={payment.amountPaise / 100}
                              onChange={event => updatePayment({ amountPaise: Math.round(Number(event.target.value) * 100) })} />
                          </label>
                          <label className="invoice-installment-field"><span>Percentage (%)</span>
                            <input {...allocationFeedback} aria-label={`Payment ${number} percent`} type="number" inputMode="decimal" min="0.01" max="99.99" step="0.01"
                              value={Number(percent)}
                              onChange={event => updatePayment({ amountPaise: Math.round((totalPaise * Number(event.target.value)) / 100) })} />
                          </label>
                          <label className="invoice-installment-field invoice-installment-date-field"><span>Due date</span>
                            <input aria-label={`Payment ${number} due date`} type="date"
                              min={draft.invoiceDate} max={plusDays(draft.dueDate, -1)} value={payment.dueDate || ""}
                              onChange={event => updatePayment({ dueDate: event.target.value })} />
                          </label>
                          <label className="invoice-installment-field invoice-installment-date-field"><span>Quick date</span>
                            <StudioSelect aria-label={`Payment ${number} due preset`} value=""
                              onChange={event => updatePayment({ dueDate: plusDays(draft.invoiceDate, Number(event.target.value)) })}>
                              <option value="" disabled>Choose</option>
                              {[[0, "On receipt"], [7, "Within 7 days"], [14, "Within 14 days"], [21, "Within 21 days"], [30, "Within 30 days"], [90, "Within 90 days"]].map(([offset, label]) => (
                                <option key={offset} value={offset}>{label}</option>
                              ))}
                            </StudioSelect>
                          </label>
                        </div>
                      )}
                    </article>
                  );
                })}
                {schedule.length > 0 && <div className="invoice-installment-footer">
                  <p id="invoice-installment-help">The final payment covers the remaining balance. Adding a payment splits the total equally across all installments.</p>
                  <StudioButton type="button" variant="outline" icon={Plus} aria-describedby="invoice-installment-help"
                    onClick={() => splitSchedule(schedule.length + 1)}
                    disabled={schedule.length < 2 || schedule.length >= 20 || totalPaise <= 0}>Add another payment</StudioButton>
                </div>}
              </div>
            </section>
          )}
          <section className="invoice-editor-section document-editor-panel invoice-payment-record">
            <h2><ReceiptText className="document-section-icon" size={19} aria-hidden="true" />Payment record</h2>
            <div className="invoice-fields">
              <Field label="Payment status">
                <StudioSelect aria-label="Payment status"
                  value={draft.status}
                  onChange={(e) => change("status", e.target.value)}
                >
                  {["Pending", "Paid", "Cancelled"].map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </StudioSelect>
              </Field>
              <Field
                label="Payments received (₹)"
                id={IS_COMMERCIAL_DEPLOYMENT ? 'sx-invoice-balance' : undefined}
                type="number"
                min="0"
                max={totalPaise / 100}
                step="0.01"
                inputMode="decimal"
                aria-invalid={paymentError ? true : undefined}
                aria-describedby={paymentError ? 'invoice-payment-warning' : undefined}
                value={draft.advancePaid}
                onChange={(v) => change("advancePaid", Number(v))}
              />
              <Field
                label="Extra charges (₹)"
                type="number"
                min="0"
                step="0.01"
                value={draft.extraCharges}
                onChange={(v) => change("extraCharges", Number(v))}
              />
            </div>
            {paymentError && <p className="invoice-allocation-warning" id="invoice-payment-warning"
              role="alert" tabIndex={-1} ref={paymentAlert}>{paymentError}</p>}
          </section>
        </div>
        <aside className="invoice-editor-settings document-editor-sidebar" aria-label={phoneEditor ? "Invoice summary" : "Invoice summary and settings"}>
          <section className="document-builder-summary" aria-labelledby="invoice-summary-heading">
            <h2 id="invoice-summary-heading" ref={summaryHeading} tabIndex={-1}><ReceiptText className="document-section-icon" size={19} aria-hidden="true" />Invoice summary</h2>
            <DocumentBuilderTotals
              documentName="Invoice" formatMoney={money}
              subtotal={subtotal} discount={discount} tax={tax} taxRateBps={draft.taxRateBps} total={totalPaise}
              onDiscount={() => setModal("discount")}
              onTax={() => setModal("tax")}
            />
            <div className="invoice-builder-balance">
              <span>Balance due</span>
              <strong>{draft.documentStatus === 'Cancelled' || balancePaise === null ? '—' : money(balancePaise / 100)}</strong>
            </div>
            {showDraftSave && !phoneEditor && <div className="invoice-builder-sharing">
              <h3>Client access</h3>
              {shareButton()}
            </div>}
          </section>
          {!phoneEditor && editorSettings}
        </aside>
      </div>
      {phoneEditor ? <footer className="document-editor-dock" aria-label="Invoice actions">{editorActions}</footer> : editorTools}
      {modal === "preview" && (
        <InvoicePreview invoice={current} onClose={() => {
          const origin = previewOrigin.current;
          previewOrigin.current = null;
          setModal("");
          if (origin) requestAnimationFrame(() => {
            if (origin.scrollTop !== null) window.scrollTo({ top: origin.scrollTop, behavior: 'instant' });
            if (origin.trigger?.isConnected) origin.trigger.focus({ preventScroll: true });
          });
        }} />
      )}
      {modal === "delete" && showDeleteInvoice && (
        <RecordDeleteDialog kind="invoice" record={draft} label={invoiceTitle} blocked={deleteBlock}
          onClose={() => setModal("")}
          onDeleted={() => navigate(returnPath, { state: returnState, replace: true })} />
      )}
      {settingsDialogTitle && (
        <OperationsModal
          key={modal}
          className={'invoice-record-dialog invoice-record-dialog--' + modal +
            (["discount", "tax"].includes(modal) ? ' document-adjustment-dialog' : '')}
          title={settingsDialogTitle}
          onClose={closeDialog}
          busy={busy}
          footer={<>
            <StudioButton type="button" variant={editingSettings ? 'primary' : 'secondary'} onClick={closeDialog} disabled={busy}>
              {editingSettings ? "Done" : modal === "cancel" ? "Keep invoice" : confirmation ? "Cancel" : "Close"}
            </StudioButton>
            {modal === "cancel" && (
              <StudioButton type="button" variant="destructive" disabled={busy} onClick={cancelInvoice} loadingLabel="Cancelling invoice">
                Cancel invoice
              </StudioButton>
            )}
            {modal === "approve" && (
              <StudioButton type="button" variant="primary" icon={ShieldCheck} disabled={busy} onClick={approveInvoice} loadingLabel="Issuing invoice">
                Approve &amp; issue
              </StudioButton>
            )}
            {modal === "confirm-link" && (
              <StudioButton type="button" variant="primary" icon={Link2} disabled={busy} onClick={share} loadingLabel="Preparing invoice link">
                Get share link
              </StudioButton>
            )}
          </>}
        >
          {error && <OperationsError>{error}</OperationsError>}
          {modal === "approve" && (
            <p className="invoice-dialog-copy">
              Issue the invoice to publish its payment schedule and payment details on the client’s existing project link.
              Share or email the invoice separately.
            </p>
          )}
          {modal === "business" && (
            <>
              <p className="invoice-dialog-copy">Changes apply to this invoice. Manage your studio defaults in Settings.</p>
              <fieldset className="invoice-dialog-fields" disabled={busy}>
                <legend>Business identity</legend>
                <InvoiceIssuerFields issuer={draft.issuer}
                  onChange={(key, value) => change("issuer", { ...draft.issuer, [key]: value })} />
              <Field
                label="Business address"
                type="textarea"
                value={draft.issuer?.address}
                onChange={(v) =>
                  change("issuer", { ...draft.issuer, address: v })
                }
                rows={3}
                maxLength={4000}
              />
              <Field
                label="Logo image URL"
                value={draft.issuer?.logoUrl}
                onChange={(v) =>
                  change("issuer", { ...draft.issuer, logoUrl: v })
                }
                placeholder="HTTPS image URL"
                maxLength={2000}
              />
              <Field label="Upload business logo">
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={busy}
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    if (file.size > 8 * 1024 * 1024) {
                      setError("Use a logo up to 8 MB.");
                      return;
                    }
                    const form = new FormData();
                    form.append("image", file);
                    setBusy(true);
                    setError("");
                    try {
                      const result = await workspaceRequest(
                        "post",
                        "/api/studio/document-covers",
                        form,
                      );
                      change("issuer", {
                        ...draft.issuer,
                        logoUrl: result.url,
                      });
                    } catch (e) {
                      setError(recordError(e));
                    } finally {
                      setBusy(false);
                      event.target.value = "";
                    }
                  }}
                />
              </Field>
              </fieldset>
              <fieldset className="invoice-dialog-fields" disabled={busy}>
                <legend>Payment instructions</legend>
              <Field
                label="Bank details"
                type="textarea"
                value={draft.issuer?.bankDetails}
                onChange={(v) =>
                  change("issuer", { ...draft.issuer, bankDetails: v })
                }
                rows={3}
                maxLength={4000}
              />
              <Field
                label="UPI ID"
                value={draft.issuer?.upiId}
                onChange={(v) =>
                  change("issuer", { ...draft.issuer, upiId: v })
                }
              />
              <Field
                label="Payment instructions"
                type="textarea"
                value={draft.issuer?.paymentInstructions}
                onChange={(v) =>
                  change("issuer", { ...draft.issuer, paymentInstructions: v })
                }
                rows={3}
                maxLength={4000}
              />
              </fieldset>
              <StudioButton type="button" variant="outline" disabled={busy}
                onClick={() => change("issuer", studioIssuer(context.studio))}>
                Restore studio defaults
              </StudioButton>
            </>
          )}
          {modal === "discount" && (
            <>
              <DocumentDiscountType name="invoice-discount-type" percent={draft.discountType === "percent"}
                onChange={percent => change("discountType", percent ? "percent" : "fixed")} />
              <Field
                label={
                  draft.discountType === "fixed" ? "Amount (₹)" : "Percent (%)"
                }
                type="number"
                value={draft.discountValue}
                min="0"
                max={draft.discountType === "percent" ? 100 : subtotal / 100}
                step="0.01"
                onChange={(v) => change("discountValue", Number(v))}
              />
              <StudioButton type="button" variant="outline" icon={Trash2} disabled={busy} onClick={() => {
                change("discountValue", 0);
                setModal("");
              }}>Remove discount</StudioButton>
            </>
          )}
          {modal === "tax" && (
            <Field
              label="Tax rate (%)"
              type="number"
              min="0"
              max="100"
              step="0.01"
              value={draft.taxRateBps / 100}
              onChange={(v) =>
                change("taxRateBps", Math.round(Number(v) * 100))
              }
            />
          )}
          {modal === "design" && (
            <fieldset className="invoice-dialog-fields" disabled={busy}>
              <legend className="sr-only">Invoice appearance</legend>
              <Field label="Upload cover photo">
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={busy}
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    if (file.size > 8 * 1024 * 1024) {
                      setError("Use a cover photo up to 8 MB.");
                      return;
                    }
                    const form = new FormData();
                    form.append("image", file);
                    setBusy(true);
                    setError("");
                    try {
                      const result = await workspaceRequest(
                        "post",
                        "/api/studio/document-covers",
                        form,
                      );
                      change("design", {
                        ...draft.design,
                        coverUrl: result.url,
                      });
                      setNotice("Cover photo uploaded.");
                    } catch (e) {
                      setError(recordError(e));
                    } finally {
                      setBusy(false);
                      event.target.value = "";
                    }
                  }}
                />
              </Field>
              <Field
                label="Cover image URL"
                value={draft.design.coverUrl}
                onChange={(v) =>
                  change("design", { ...draft.design, coverUrl: v })
                }
                placeholder="HTTPS image URL"
              />
              <div className="invoice-dialog-pair">
              <Field
                label="Accent colour"
                type="color"
                value={draft.design.accentColor}
                onChange={(v) =>
                  change("design", { ...draft.design, accentColor: v })
                }
              />
              <Field label="Font theme">
                <StudioSelect aria-label="Font theme"
                  value={draft.design.fontFamily}
                  onChange={(e) =>
                    change("design", {
                      ...draft.design,
                      fontFamily: e.target.value,
                    })
                  }
                >
                  {["modern", "classic", "editorial"].map((font) => (
                    <option key={font}>{font}</option>
                  ))}
                </StudioSelect>
              </Field>
              </div>
              <label className="invoice-dialog-toggle">
                <input
                  type="checkbox"
                  checked={draft.design.showLogo}
                  onChange={(e) =>
                    change("design", {
                      ...draft.design,
                      showLogo: e.target.checked,
                    })
                  }
                />
                Show studio logo
              </label>
            </fieldset>
          )}
          {modal === "link" && (
            <div className="invoice-dialog-share">
              <label className="invoice-field">
                <span>Invoice share link</span>
                <input ref={shareInput} className="invoice-share-url" readOnly value={link} />
              </label>
              <div className="invoice-dialog-share-actions">
                <StudioButton type="button" icon={Copy} onClick={async () => {
                  try {
                    if (!navigator.clipboard?.writeText) throw new Error();
                    await navigator.clipboard.writeText(link);
                    setNotice("Link copied to clipboard.");
                  } catch {
                    shareInput.current?.focus();
                    shareInput.current?.select();
                    setNotice("Link selected. Copy it from your device.");
                  }
                }}>Copy link</StudioButton>
                <a className="studio-button"
                  href={`https://wa.me/?text=${encodeURIComponent(`Hi ${draft.clientName}, please review your Team Alpha invoice: ${link}`)}`}
                  target="_blank" rel="noreferrer">
                  WhatsApp <ExternalLink size={14} aria-hidden="true" />
                </a>
                <a className="studio-button" href={link} target="_blank" rel="noreferrer">
                  View invoice <ExternalLink size={14} aria-hidden="true" />
                </a>
              </div>
              {notice && <p className="invoice-dialog-copy" role="status">{notice}</p>}
            </div>
          )}
          {modal === "confirm-link" && (
            <p>
              Create a secure link and mark this invoice as sent. Copy the link to share it with your client.
            </p>
          )}
          {modal === "history" && (
            <div className="invoice-history">
              {draft.deliveries?.length ? (
                [...draft.deliveries].reverse().map((delivery, n) => (
                  <div key={n}>
                    <strong>
                      {delivery.channel} · {delivery.state}
                    </strong>
                    {delivery.sentAt && <small>{new Date(delivery.sentAt).toLocaleString()}</small>}
                    {delivery.subject && <p>{delivery.subject}</p>}
                    {delivery.error && <p>{delivery.error}</p>}
                  </div>
                ))
              ) : (
                <p>No deliveries recorded yet.</p>
              )}
            </div>
          )}
          {modal === "cancel" && (
            <p>
              Cancel this invoice and close its client link. The invoice remains
              in studio records.
            </p>
          )}
        </OperationsModal>
      )}
      {modal === "send" && (
        <OperationsModal
          className="invoice-record-dialog invoice-email-dialog"
          title="Email invoice"
          onClose={() => setModal("")}
          busy={busy}
          footer={<>
            <StudioButton type="button" disabled={busy} onClick={() => setModal("")}>Back to invoice</StudioButton>
            <StudioButton type="submit" form="invoice-email-form" variant="primary" icon={Send}
              disabled={busy || !draft.clientEmail || !context.emailConfigured}
              loading={busy} loadingLabel={compose.scheduledAt ? "Scheduling invoice email" : "Sending invoice"}>
              {compose.scheduledAt ? "Schedule email" : "Send email"}
            </StudioButton>
          </>}
        >
          <div className="invoice-email-layout">
            <form id="invoice-email-form" className="invoice-email-fields" onSubmit={event => {
              event.preventDefault();
              if (busy || !draft.clientEmail || !context.emailConfigured) return;
              if (compose.scheduledAt) {
                const delay = Date.parse(compose.scheduledAt) - Date.now();
                if (!Number.isFinite(delay) || delay < 60_000 || delay > 366 * 86_400_000) {
                  setError("Choose a send time from one minute to one year from now.");
                  return;
                }
              }
              return send();
            }}>
              {!context.emailConfigured && <div className="document-mail-notice" role="status">
                <strong>Outgoing email needs setup</strong>
                <p>Use a secure invoice link while you configure outgoing email.</p>
                <Link to="/admin/settings?section=communication">Review email settings <ExternalLink size={14} aria-hidden="true" /></Link>
              </div>}
              <div className="invoice-email-recipient">
                <dl>
                  <dt>To</dt>
                  <dd><strong>{draft.clientName || "Client"}</strong><span>{draft.clientEmail || "Add a client email in invoice details."}</span></dd>
                </dl>
                <StudioButton type="button" variant="outline" icon={Link2} disabled={busy} onClick={() => {
                  shareFromEmail.current = true;
                  setError("");
                  setModal('confirm-link');
                }}>Share link</StudioButton>
              </div>
              <Field label="Subject" value={compose.subject} disabled={busy}
                onChange={subject => setCompose(current => ({ ...current, subject }))} maxLength={200} />
              <Field label="Message" type="textarea" value={compose.message} disabled={busy}
                onChange={message => setCompose(current => ({ ...current, message }))} rows={6} maxLength={12000} />
              <StudioButton type="button" variant="ghost" disabled={busy} onClick={() => setCompose(current => ({
                ...current,
                message: `Hi ${draft.clientName.split(" ")[0]},\n\nPlease find your invoice for ${money(totalPaise / 100)}. View the invoice for the payment schedule and studio payment instructions.\n\nThank you,\n${draft.issuer?.name || "Team Alpha"}`,
              }))}>Insert email template</StudioButton>
              <div className="invoice-email-options">
                <label className="invoice-dialog-toggle">
                  <input type="checkbox" checked={compose.sendCopy} disabled={busy}
                    onChange={event => setCompose(current => ({ ...current, sendCopy: event.target.checked }))} />
                  Send me a copy
                </label>
                <StudioButton type="button" variant="outline" icon={CalendarClock} aria-pressed={Boolean(compose.scheduledAt)}
                  disabled={busy || !context.emailConfigured} onClick={() => setCompose(current => ({
                    ...current,
                    scheduledAt: current.scheduledAt ? "" : new Date(Date.now() + 3_600_000 - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16),
                  }))}>Schedule</StudioButton>
              </div>
              {compose.scheduledAt !== "" && <Field label="Send on" type="datetime-local" value={compose.scheduledAt}
                onChange={scheduledAt => setCompose(current => ({ ...current, scheduledAt }))} disabled={busy} required />}
              {error && <OperationsError>{error}</OperationsError>}
            </form>
            <InvoiceEmailPreview draft={draft} message={compose.message} totalPaise={totalPaise} />
          </div>
        </OperationsModal>
      )}
    </div>
  );
}

function InvoiceEmailPreview({ draft, message, totalPaise }) {
  const [expanded, setExpanded] = useState(() => window.matchMedia('(min-width: 800px)').matches);
  return <details className="document-email-preview-wrap invoice-email-preview-details" open={expanded}
    onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>Email preview <ChevronDown size={16} aria-hidden="true" /></summary>
    <section className="invoice-email-preview">
      <img src={resolveStudioImage(draft.issuer?.logoUrl || TEAM_ALPHA_LOGO, API_BASE_URL)} alt={draft.issuer?.name || "Team Alpha"} />
      <div>
        <h3>Invoice {draft.documentNumber}</h3>
        <strong>{money(totalPaise / 100)}</strong>
        {draft.dueDate && <p>Due by {draft.dueDate}</p>}
      </div>
      <p>{message}</p>
      <span className="document-email-example-button">View invoice</span>
      <small>{draft.issuer?.name || "Team Alpha"}<br />Questions? Reply to this email.</small>
    </section>
  </details>;
}


function InvoiceIssuerFields({ issuer, onChange }) {
  const fields = [
    ["name", "Business name"],
    ["email", "Business email", "email"],
    ["phone", "Business phone", "tel"],
    ["website", "Business website", "url"],
    ["taxId", "GSTIN / Tax ID"],
  ];
  return <div className="invoice-dialog-pair">
    {fields.map(([key, label, inputMode]) => (
      <Field key={key} label={label} inputMode={inputMode} value={issuer?.[key]}
        onChange={value => onChange(key, value)} maxLength={2000} />
    ))}
  </div>;
}
