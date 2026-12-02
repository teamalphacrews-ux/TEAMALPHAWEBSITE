import WorkspaceMotionTitle from '../components/common/WorkspaceMotionTitle';
import { useAuth } from '../../context/AuthContext';
import { hasModuleAccess, hasFullModuleAccess } from '../../utils/moduleAccess';
import StudioButton from '../components/common/StudioButton';
import StudioSelect from '../components/common/StudioSelect';
import QuoteAlbumOptionsEditor from '../components/quotations/QuoteAlbumOptionsEditor';
import QuoteDeliverablesEditor from '../components/quotations/QuoteDeliverablesEditor';
import QuoteItemRequirements from '../components/quotations/QuoteItemRequirements';
import QuoteAlbumOptions from '../../components/QuoteAlbumOptions';
import QuoteDeliverables from '../../components/QuoteDeliverables';
import { useWorkspaceModuleSearch } from '../components/common/WorkspaceModuleSearch';
import DocumentSettingsPanel, { DocumentSettingsGroup } from '../components/common/DocumentSettingsPanel';
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { TEAM_ALPHA_LOGO } from "../../utils/branding";
import { quotationDefaults, addDocumentDays, documentCommunication, resolveStudioImage } from '../../utils/settingsDefaults';
import { API_BASE_URL } from '../../utils/apiConfig';
import { canWriteWorkspaceModule } from '../../utils/workspaceActions';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../saas/release';
import DocumentNextStep from '../components/operations/DocumentNextStep';
import { documentClientContext, projectIncludesClient, quoteNextStep } from '../components/operations/documentGuidance';
import { quotationStatus } from '../../utils/quotationStatus';
import { documentClientLink } from '../../utils/documentClientLink';
import { albumPageCountError } from '../../utils/quoteAlbumOptions';
import { quotePresetsWithDefaults } from '../../utils/quotePresets';
import { LEGACY_DEFAULT_QUOTE_COVER, quotePreviewCover, quoteWallpapers } from '../../utils/quoteWallpapers';
import { removeQuoteItem, restoreQuoteItem } from '../utils/quoteItemUndo';
import {useOfflineDraft,OfflineDraftStatus} from '../../offline/OfflineDrafts';
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  Save, Send, Mail, Link2, Undo2, UserRound, CalendarDays, MapPin,
  Plus,
  ArrowLeft,
  X,
  ChevronDown,
  Trash2,
  Copy,
  Eye,
  Pencil,
  MoveUp,
  MoveDown,
  ImagePlus,
  Printer,
  Search,
  ArrowUpRight,
  Check,
} from "lucide-react";
import toast from "react-hot-toast";
import { OperationsModal } from "../components/operations/OperationsUI";
import {
  useWorkspaceData,
  workspaceRequest,
  recordError,
  rupees,
  recordDate,
} from "../components/operations/workspaceData";
import "./quotationWorkspace.css";
import "./documentWorkspaceRefinements.css";
import "./quotationList.css";
import "./documentWorkflowRepair.css";
import "./quotationEditorPolish.css";
import "./quoteBuilder.css";
import { WorkspaceActionMenu } from "../components/operations/WorkspaceActionMenu";
import { WorkspaceHeader } from "../components/operations/WorkspaceUI";
import "./documentRegister.css";
const covers = [
  ['Classic banner', '/assets/quote-wallpapers/classic-banner.webp'],
  ['Wedding', '/assets/services/wedding.jpg'],
  ['Pre-wedding', '/assets/services/pre_wedding.jpg'],
  ['Engagement', '/assets/services/engagement.jpg'],
  ['Haldi', '/assets/services/haldi.jpg'],
  ['Studio wedding', '/assets/studio-wedding.webp'],
  ['Studio pre-wedding', '/assets/studio-pre-wedding.webp'],
].map(([title, cover]) => ({ title, cover }));
const itemDescriptionLimit = 4000;
const blankItem = () => ({
  title: "Photography coverage",
  description: "",
  quantity: 1,
  unitPricePaise: 0,
});
const dateOnly = (d) => new Date(d).toISOString().slice(0, 10);
const quoteNumber = (q) =>
  q.documentNumber || q._id?.slice(-6).toUpperCase() || "New";
const quoteFilters = ["All", "Draft", "Open", "Accepted", "Expired", "Declined", "Cancelled", "Archived"];
const defaultForm = (settings) => ({
  clientName: "",
  email: "",
  lead: "",
  contactId: "",
  studioProjectId: "",
  title: "Wedding photography & cinematography",
  documentNumber: "",
  issueDate: dateOnly(Date.now()),
  validUntil: dateOnly(Date.now() + (settings.quotationValidityDays ?? 14) * 86400000),
  status: "Draft",
  items: [blankItem()],
  softCopyDeliverables: [],
  albumOptions: {},
  discountType: "amount",
  discountValue: 0,
  discountPaise: 0,
  taxRateBps: 0,
  terms: settings.quotationTerms || "",
  notes: settings.defaultDeliverables || "",
  autoCreateInvoice: true,
  autoCreateDeliveryTasks: false,
  expiryEnabled: true,
  remindersEnabled: false,
  reminderDays: [3, 7, 14, 21, 30],
  ...quotationDefaults(settings),
  design: {
    coverImage: settings.coverImage || LEGACY_DEFAULT_QUOTE_COVER,
    colorTheme: settings.colorTheme || "#202622",
    fontTheme: settings.fontTheme || "modern",
  },
});
const normalize = (q) => ({
  ...q,
  softCopyDeliverables: q.softCopyDeliverables || [],
  albumOptions: q.albumOptions || {},
  issueDate: dateOnly(q.issueDate || q.createdAt || Date.now()),
  validUntil: q.validUntil ? dateOnly(q.validUntil) : "",
  lead: q.lead?._id || q.lead || "",
  contactId: q.contactId?._id || q.contactId || "",
  studioProjectId: q.studioProjectId?._id || q.studioProjectId || "",
  discountType: q.discountType || "amount",
  discountValue: q.discountValue ?? q.discountPaise / 100,
  items: q.items.map((i) => ({
    ...i,
    title: i.title || i.description.split("\n")[0],
    description: i.title
      ? i.description
      : i.description.split("\n").slice(1).join("\n"),
  })),
  autoCreateInvoice: q.autoCreateInvoice !== false,
  autoCreateDeliveryTasks: q.autoCreateDeliveryTasks === true,
  expiryEnabled: q.expiryEnabled !== false,
  reminderDays: q.reminderDays || [3, 7, 14, 21, 30],
  design: q.design || {
    coverImage: LEGACY_DEFAULT_QUOTE_COVER,
    colorTheme: "#202622",
    fontTheme: "modern",
  },
});
function Field({ label, children }) {
  return (
    <label className="qw-field">
      <span>{label}</span>
      {children}
    </label>
  );
}
function Toggle({ label, checked, onChange, help, disabled = false }) {
  const helpId = useId();
  return (
    <div className="qw-setting">
      <strong>{label}</strong>
      <label className="qw-toggle studio-switch-control">
        <input
          type="checkbox"
          role="switch"
          aria-label={label}
          aria-describedby={help ? helpId : undefined}
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="studio-switch-track" aria-hidden="true" />
        {checked ? "On" : "Off"}
      </label>
      {help && <p id={helpId}>{help}</p>}
    </div>
  );
}
function QuoteCoverPicker({ value, onChange, onAddPhoto }) {
  const id = useId();
  const selectedCover = quotePreviewCover(value);
  const customCover = ![...quoteWallpapers, ...covers].some(({ cover }) => cover === selectedCover);
  const sections = [
    { title: "Wallpapers", choices: quoteWallpapers },
    { title: "Studio photos", choices: customCover ? [...covers, { title: "Custom photo", cover: selectedCover }] : covers },
  ];

  return (
    <div className="qw-cover-picker">
      <div className="qw-cover-picker-heading">
        <h3 id={id}>Cover image</h3>
        <StudioButton type="button" icon={ImagePlus} onClick={onAddPhoto}>Add photo</StudioButton>
      </div>
      <div className="qw-cover-choices" role="radiogroup" aria-labelledby={id}>
        {sections.map(({ title, choices }) => (
          <div className="qw-cover-group" key={title}>
            <h4>{title}</h4>
            <div className="qw-cover-options">
              {choices.map(({ title: name, cover, thumbnail }) => (
                <label className="qw-cover-option" key={cover}>
                  <input
                    className="sr-only"
                    type="radio"
                    name={id}
                    value={cover}
                    checked={selectedCover === cover}
                    onChange={() => onChange(cover)}
                    aria-label={name}
                  />
                  <span className="qw-cover-option-tile">
                    <img src={thumbnail || cover} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                    <span className="qw-cover-option-caption">{name}</span>
                    {selectedCover === cover && (
                      <span className="qw-cover-option-check" aria-hidden="true"><Check size={14} strokeWidth={2.5} /></span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
export default function Quotations() {
  const { user } = useAuth();
  const canManageDeliveryTasks = hasModuleAccess(user, 'production');
  const canWriteQuotes = !IS_COMMERCIAL_DEPLOYMENT || canWriteWorkspaceModule(user, 'quotations');
  const canUseTemplates = !IS_COMMERCIAL_DEPLOYMENT || (user?.workspaceRole || user?.workspace?.role) !== 'staff';
  const fullAccess = hasFullModuleAccess(user);
  const [searchParams, setSearchParams] = useSearchParams(),
    location = useLocation();
  const navigate = useNavigate();
  const mail = useWorkspaceData([hasModuleAccess(user, 'email') ? '/api/studio/email/status' : null]);
  const emailConfigured = mail.data[0]?.configured === true;
  const { data, loading, error, reload } = useWorkspaceData([
    "/api/studio/quotations",
    hasModuleAccess(user, 'enquiries') ? '/api/leads' : null,
    "/api/studio/settings",
    canUseTemplates ? "/api/studio/quote-templates" : null,
    hasModuleAccess(user, 'contacts') ? '/api/contacts' : null,
    hasModuleAccess(user, 'projects') ? '/api/studio-projects' : null,
  ]);
  const [
    quotes = [],
    leads = [],
    settings = {},
    templates = [],
    contacts = [],
    projects = [],
  ] = data;
  const quotePresets = useMemo(() => quotePresetsWithDefaults(settings.quotePresets), [settings.quotePresets]);
  const [filter, setFilter] = useState("All"),
    [search, setSearch] = useState(""),
    [current, setCurrent] = useState(null),
    [form, setForm] = useState({}),
    [mode, setMode] = useState("list"),
    [step, setStep] = useState(0),
    [busy, setBusy] = useState(false),
    [saveError, setSaveError] = useState(""),
    [dirty, setDirty] = useState(false),
    [saving, setSaving] = useState(false),
    [deletedItem, setDeletedItem] = useState(null),
    [remindersOpen, setRemindersOpen] = useState(false),
    [actionMenu, setActionMenu] = useState(false),
    [designOpen, setDesignOpen] = useState(false),
    [modal, setModal] = useState(""),
    [modalValue, setModalValue] = useState(""),
    [shareUrl, setShareUrl] = useState(""),
    [discount, setDiscount] = useState({ type: "amount", value: 0 }),
    [email, setEmail] = useState({
      subject: "",
      message: "",
      sendCopy: true,
      scheduledFor: "",
    }),
    [history, setHistory] = useState([]),
    [clock, setClock] = useState(() => Date.now());
  const summaryHeading = useRef(null);
  const settingsToggle = useRef(null);
  const usesTopbarSearch = useWorkspaceModuleSearch({
    label: 'Search quotes',
    query: search,
    onChange: setSearch,
    enabled: mode === 'list',
  });
  const formRef = useRef(form),
    currentRef = useRef(current),
    saveRef = useRef(null),
    timerRef = useRef(null),
    versionRef = useRef(0),
    prefilled = useRef(""),
    generationRef = useRef(0),
    lastSavedVersion = useRef(-1);
  const offline=useOfflineDraft({kind:'quotation',recordId:current?._id||'new',value:form,dirty,enabled:['wizard','editor'].includes(mode)&&current?.status!=='Accepted',onRestore:value=>{
    const base={...defaultForm(settings),...formRef.current};const restored={...base,...value,design:{...base.design,...value.design}};formRef.current=restored;setForm(restored);versionRef.current++;lastSavedVersion.current=-1;setDirty(true);setMode('editor');setDeletedItem(null);
  }});
  useEffect(() => {
    const documentGeneration = generationRef;
    const t = setInterval(() => setClock(Date.now()), 60000);
    return () => {
      documentGeneration.current++;
      clearInterval(t);
      clearTimeout(timerRef.current);
    };
  }, []);
  const loadQuote = (q) => {
    versionRef.current++;
    lastSavedVersion.current = versionRef.current;
    generationRef.current++;
    clearTimeout(timerRef.current);
    setCurrent(q);
    currentRef.current = q;
    const f = normalize(q);
    formRef.current = f;
    setForm(f);
    setMode(q.status === "Accepted" ? "detail" : "editor");
    setDirty(false);
    setSaveError("");
    setSaving(false);
    setDeletedItem(null);
    setRemindersOpen(false);
    setModal("");
    setActionMenu(false);
    setDesignOpen(false);
    setBusy(false);
  };
  const saveDraft = async () => {
    if(offline.enabled&&offline.status==='loading'){const error=new Error('Wait for local draft recovery to finish loading.');setSaveError(error.message);throw error;}
    if(offline.candidate){const error=new Error('Restore or discard the local draft before saving.');setSaveError(error.message);throw error;}
    if(!navigator.onLine){const kept=await offline.saveNow();const error=Object.assign(new Error(kept?'Draft saved on this device. Reconnect to save it to your studio.':'Local draft storage is unavailable. Keep this page open.'),{cancelled:true});setSaveError(error.message);throw error;}
    const invocation = generationRef.current;
    const stale = () => Object.assign(new Error("This quotation is no longer open."), { cancelled: true });
    clearTimeout(timerRef.current);
    // All callers wait on the full save, including revision and identity updates.
    // A second waiter rechecks the lock before starting its own write.
    while (saveRef.current) {
      const pending = saveRef.current;
      try { await pending.promise; }
      catch (error) { if (pending.generation === invocation) throw error; }
      if (generationRef.current !== invocation) throw stale();
    }
    if (generationRef.current !== invocation) throw stale();
    if (versionRef.current === lastSavedVersion.current && currentRef.current)
      return currentRef.current;
    const snapshot = formRef.current, record = currentRef.current;
    const version = versionRef.current, generation = generationRef.current;
    const emptyItemIndex = snapshot.items?.findIndex(i => !i.title?.trim() && !i.description?.trim()) ?? -1;
    const validationMessage = !snapshot.clientName?.trim() ? 'Add the client’s name in Quote settings before continuing.'
      : !snapshot.email?.trim() ? 'Add the client’s email in Quote settings before continuing.'
      : !snapshot.items?.length ? 'Add at least one item to this quote before continuing.'
      : emptyItemIndex !== -1 ? `Add a title or description to item ${emptyItemIndex + 1} before continuing.`
      : albumPageCountError(snapshot.albumOptions?.pageCount);
    if (validationMessage) {
      const error = new Error(validationMessage);
      setSaveError(error.message);
      throw error;
    }
    setBusy(true);
    setSaving(true);
    setSaveError("");
    const promise = (async () => {
      try {
        const result = await workspaceRequest(record ? "put" : "post",
          `/api/studio/quotations${record ? "/" + record._id : ""}`,
          {
            ...snapshot,
            autoCreateInvoice: hasModuleAccess(user, 'invoices') && snapshot.autoCreateInvoice,
            autoCreateDeliveryTasks: canManageDeliveryTasks ? snapshot.autoCreateDeliveryTasks : undefined,
            status: snapshot.status === "Sent" ? "Draft" : snapshot.status,
            revision: record?.revision,
          });
        if (generation !== generationRef.current) throw stale();
        lastSavedVersion.current = version;
        if (!record) {
          prefilled.current = "?quote=" + encodeURIComponent(result._id);
          setSearchParams({ quote: result._id }, { replace: true });
        }
        setCurrent(result);
        currentRef.current = result;
        if (version === versionRef.current) {
          await offline.clear().catch(()=>toast('Quotation saved. Review local drafts before resubmitting.'));
        }
        if (generation !== generationRef.current) throw stale();
        if (version === versionRef.current) {
          const next = normalize(result);
          setForm(next); formRef.current = next;
          setDirty(false);
        } else if (formRef.current.contactId === snapshot.contactId && formRef.current.studioProjectId === snapshot.studioProjectId && !formRef.current.lead) {
          const next = { ...formRef.current, lead: result.lead?._id || result.lead || "" };
          formRef.current = next; setForm(next);
        }
        reload();
        return result;
      } catch (error) {
        if(generation === generationRef.current&&!error.cancelled&&(!error.response||error.response.status>=500))await offline.markUncertain();
        if (generation === generationRef.current && !error.cancelled) setSaveError(recordError(error));
        throw error;
      } finally {
        if (saveRef.current?.promise === promise) saveRef.current = null;
        if (generation === generationRef.current) { setBusy(false); setSaving(false); }
      }
    })();
    saveRef.current = { promise, generation, version };
    const result = await promise;
    if (generation === generationRef.current && versionRef.current !== lastSavedVersion.current) return saveDraft();
    return result;
  };
  const change = (name, value) => {
    const next = { ...formRef.current, [name]: value };
    formRef.current = next;
    setForm(next);
    versionRef.current++;
    setDirty(true);
    clearTimeout(timerRef.current);
    if (offline.ready && !offline.candidate && offline.status !== "uncertain" && currentRef.current && currentRef.current.status !== "Accepted")
      timerRef.current = setTimeout(() => {
        saveDraft().catch(() => {});
      }, 1100);
  };
  const setDraft = (value) => {
    if (!hasModuleAccess(user, 'invoices')) value = { ...value, autoCreateInvoice: false };
    setBusy(false);
    versionRef.current++;
    lastSavedVersion.current = -1;
    generationRef.current++;
    clearTimeout(timerRef.current);
    currentRef.current = null;
    setCurrent(null);
    formRef.current = value;
    setForm(value);
    setDirty(true);
    setMode("editor");
    setStep(0);
    setSaveError("");
    setSaving(false);
    setDeletedItem(null);
    setRemindersOpen(false);
    setModal("");
    setModalValue("");
    setActionMenu(false);
    setDesignOpen(false);
    setShareUrl("");
    setHistory([]);
  };

  const status = (quote) => quotationStatus(quote, clock);
  const subtotal = (form.items || []).reduce(
    (s, i) => s + Number(i.quantity) * Number(i.unitPricePaise),
    0,
  );
  const discountPaise =
    form.discountType === "percent"
      ? Math.round((subtotal * Number(form.discountValue || 0)) / 100)
      : Math.round(Number(form.discountValue || 0) * 100);
  const tax = Math.round(
      ((subtotal - discountPaise) * Number(form.taxRateBps || 0)) / 10000,
    ),
    total = subtotal - discountPaise + tax;
  const close = () => {
    if (dirty) {
      setModal("leave");
      return;
    }
    generationRef.current++;
    clearTimeout(timerRef.current);
    setMode("list");
    setCurrent(null);
    currentRef.current = null;
    setActionMenu(false);
    setDeletedItem(null);
    setSearchParams({});
  };
  const updateItem = (index, patch) =>
    change(
      "items",
      formRef.current.items.map((i, n) => (n === index ? { ...i, ...patch } : i)),
    );
  const reorder = (index, offset) => {
    setDeletedItem(null);
    const a = [...form.items];
    [a[index], a[index + offset]] = [a[index + offset], a[index]];
    change("items", a);
  };
  const deleteItem = index => {
    const removed = removeQuoteItem(formRef.current.items, index, generationRef.current);
    if (!removed) return;
    setDeletedItem(removed.undo);
    change('items', removed.items);
  };
  const undoDeleteItem = () => {
    const restored = restoreQuoteItem(formRef.current.items, deletedItem, generationRef.current);
    if (!restored) return;
    setDeletedItem(null);
    change('items', restored);
  };
  const linkedProject = projects.find(project => String(project._id) === String(form.studioProjectId));
  const hasDeliveryProject = Boolean(form.studioProjectId || form.lead);
  const linkedProjectName = linkedProject?.name || current?.studioProjectId?.name || 'View linked project';
  const invoiceId = current?.invoiceId?._id || current?.invoiceId;
  const invoicePending = IS_COMMERCIAL_DEPLOYMENT && invoiceId && current?.autoCreateInvoice === true && !current.invoiceGeneratedAt && !current.invoiceReady;
  const canSeeInvoices = hasModuleAccess(user, 'invoices');
  const nextStep = IS_COMMERCIAL_DEPLOYMENT ? quoteNextStep({
    status: status(current || form), totalPaise: total, hasInvoice: Boolean(invoiceId), linkRevoked: Boolean(current?.linkRevokedAt),
    canSeeInvoices, invoicePending, canShare: fullAccess && canWriteQuotes, editing: canWriteQuotes && mode === 'editor', readOnly: !canWriteQuotes,
  }) : null;
  const guidance = <DocumentNextStep step={nextStep}
    href={nextStep?.action === 'invoice' ? '/admin/invoices/' + invoiceId : nextStep?.action === 'register' ? '/admin/invoices' : undefined}
    focusTarget={nextStep?.action === 'price' ? (form.items?.length ? 'sx-quote-price' : 'sx-quote-add-item') : undefined} />;
  const needsDraftRecovery = !offline.online || !!offline.candidate || ['uncertain', 'unavailable'].includes(offline.status);
  const reminderSummary = !form.remindersEnabled ? 'Off' : form.reminderDays?.length
    ? `${form.reminderDays.length} email reminder${form.reminderDays.length === 1 ? '' : 's'}` : 'On · choose reminder days';
  const saveState = saving ? 'Saving to studio…'
    : offline.candidate ? 'Device draft available'
    : !dirty && current ? 'Saved to studio'
    : offline.status === 'uncertain' ? 'Studio save not confirmed'
    : dirty && offline.isCurrent ? 'Saved on this device · not saved to studio'
    : dirty ? 'Changes not saved to studio' : 'Not saved to studio';
  const act = async (action) => {
    if (action === 'share' && !fullAccess) return;
    const generation = generationRef.current;
    setBusy(true);
    setSaveError("");
    try {
      let q = currentRef.current;
      if (dirty || !q) q = await saveDraft();
      if (generation !== generationRef.current) return;
      if (!q) throw Error("Complete the client and item fields first.");
      const result = await workspaceRequest(
        "post",
        `/api/studio/quotations/${q._id}/${action}`,
        {},
      );
      if (generation !== generationRef.current) return;
      if (action === "duplicate") {
        loadQuote(result);
        toast.success("Quotation duplicated");
      } else if (action === "share") {
        const url = documentClientLink(result.url);
        setCurrent(result.quote);
        currentRef.current = result.quote;
        setShareUrl(url);
        setMode("detail");
        setModal("link");
      } else {
        setMode("list");
        setCurrent(null);
        currentRef.current = null;
        toast.success(
          action === "cancel" ? "Quote cancelled" : "Quote archived",
        );
      }
      reload();
      setActionMenu(false);
    } catch (e) {
      if (generation === generationRef.current && !e.cancelled) setSaveError(recordError(e));
    } finally {
      if (generation === generationRef.current) setBusy(false);
    }
  };
  const openClientLink = async () => {
    if (!fullAccess) return;
    if (busy) return;
    const quote = currentRef.current;
    if (!quote?.acceptedAt && quote?.status !== "Accepted") {
      await act("share");
      return;
    }
    const generation = generationRef.current;
    setBusy(true);
    setSaveError("");
    try {
      const result = await workspaceRequest("get", `/api/studio/quotations/${quote._id}/client-link`);
      if (generation !== generationRef.current) return;
      setShareUrl(documentClientLink(result?.url));
      setModal("link");
    } catch (error) {
      if (generation === generationRef.current) setSaveError(error.response ? recordError(error) : error.message);
    } finally {
      if (generation === generationRef.current) setBusy(false);
    }
  };
  const preview = async () => {
    const generation = generationRef.current;
    let tab = null;
    // Open while the click still grants browser activation, before saving.
    try {
      tab = window.open("about:blank", "_blank");
      if (tab) {
        tab.opener = null;
        tab.document.title = "Preparing quote preview";
        if (tab.document.body) tab.document.body.textContent = "Preparing quote preview…";
      }
    } catch {
      tab?.close();
      tab = null;
    }
    let q;
    try {
      q = dirty || !currentRef.current ? await saveDraft() : currentRef.current;
    } catch {
      // The editor already shows save errors.
      tab?.close();
      return;
    }
    if (!q || generation !== generationRef.current) {
      tab?.close();
      return;
    }
    const path = `/quote-preview/${encodeURIComponent(q._id)}`;
    if (tab?.closed) return;
    if (tab) {
      try {
        tab.location.replace(window.location.origin + path);
        return;
      } catch {
        tab.close();
      }
    }
    navigate(path, { state: { returnToQuote: true } });
  };
  const prepareSend = async () => {
    if (!fullAccess) return;
    const generation = generationRef.current;
    try {
      const q =
        dirty || !currentRef.current ? await saveDraft() : currentRef.current;
      if (!q || generation !== generationRef.current) return;
      setCurrent(q);
      setEmail({
        ...documentCommunication(settings, 'quote', q),
        sendCopy: true,
        scheduledFor: "",
        idempotencyKey: crypto.randomUUID(),
      });
      setMode("send");
    } catch {
      /* inline error */
    }
  };
  const send = async (schedule) => {
    if (!fullAccess) return;
    if (!emailConfigured) { setSaveError('Studio email sending is not set up. Use Share client link, or review Email & messages in Settings.'); return; }
    setBusy(true);
    setSaveError("");
    try {
      const response = await workspaceRequest(
        "post",
        `/api/studio/quotations/${current._id}/${schedule ? "schedule" : "email"}`,
        {
          ...email,
          ...(schedule
            ? { scheduledFor: new Date(email.scheduledFor).toISOString() }
            : {}),
        },
      );
      if (schedule) toast.success("Quote scheduled");
      else if (response.delivery?.status === "sent")
        toast.success("Quote email sent");
      else toast("Delivery is pending. Check Email history before resending.");
      setMode("list");
      reload();
    } catch (e) {
      setSaveError(recordError(e));
    } finally {
      setBusy(false);
    }
  };
  const manageClientLink = async regenerate => {
    if (!fullAccess) return;
    if (!current?._id || busy) return;
    if (dirty) { setSaveError('Save and share the revised quote before managing its smart client link.'); return; }
    setBusy(true);
    try {
      const result = await workspaceRequest(regenerate ? 'post' : 'delete', `/api/studio/quotations/${current._id}/share${regenerate ? '/regenerate' : ''}`, {});
      if (result.quote) loadQuote(result.quote);
      if (regenerate) { setShareUrl(documentClientLink(result.url)); setModal('link'); }
      toast.success(regenerate ? 'New smart client link created with current studio visibility settings. Previous copies no longer work.' : 'Smart client link revoked');
      reload();
    } catch (error) { setSaveError(recordError(error)); }
    finally { setBusy(false); setActionMenu(false); }
  };
  const actionItems = () => fullAccess && (
    <>
      {!current?.acceptedAt && current?.status !== "Accepted" && (
        <button
          onClick={() => {
            setModalValue(form.documentNumber || quoteNumber(current || {}));
            setModal("number");
            setActionMenu(false);
          }}
        >
          Edit quote number
        </button>
      )}
      <button
        onClick={() => {
          setModalValue(form.title);
          setModal("template");
          setActionMenu(false);
        }}
      >
        Save as template
      </button>
      <button
        onClick={() => {
          setModalValue(form.studioProjectId || "");
          setModal("project");
          setActionMenu(false);
        }}
      >
        Link to project
      </button>
      <button onClick={() => act("duplicate")}>Duplicate</button>
      {fullAccess && ['Sent', 'Accepted'].includes(current?.status) && <>
        <button className="studio-document-destructive" onClick={() => manageClientLink(false)}>Revoke smart client link</button>
        <button onClick={() => manageClientLink(true)}>Regenerate smart client link</button>
      </>}
      {!current?.acceptedAt && current?.status !== "Accepted" && (
        <button
          className="studio-document-destructive"
          onClick={() => {
            setModal("cancel");
            setActionMenu(false);
          }}
        >
          Cancel quote
        </button>
      )}
      <button
        className="studio-document-destructive"
        onClick={() => {
          setModal("archive");
          setActionMenu(false);
        }}
      >
        Archive quote
      </button>
      <button
        onClick={async () => {
          try {
            await workspaceRequest(
              "delete",
              `/api/studio/quotations/${current._id}/schedule`,
            );
            toast.success("Scheduled sending cancelled");
          } catch (e) {
            setSaveError(recordError(e));
          }
          setActionMenu(false);
        }}
      >
        Cancel scheduled sending
      </button>
      <button
        onClick={async () => {
          try {
            setHistory(
              await workspaceRequest(
                "get",
                `/api/studio/quotations/${current._id}/email-history`,
              ),
            );
            setModal("history");
          } catch (e) {
            setSaveError(recordError(e));
          }
          setActionMenu(false);
        }}
      >
        Email history
      </button>
    </>
  );
  const applyTemplate = (t) => {
    lastSavedVersion.current = -1;
    const f = {
      ...formRef.current,
      title: t.title,
      items: t.items.map((i) => ({
        ...i,
        title: i.title || i.description,
        description: i.title ? i.description : "",
      })),
      discountType: t.discountType || "amount",
      discountValue: t.discountValue ?? (t.discountPaise ?? 0) / 100,
      taxRateBps: t.taxRateBps,
      terms: t.terms,
      notes: t.notes || "",
      softCopyDeliverables: t.softCopyDeliverables || [],
      albumOptions: t.albumOptions || {},
      autoCreateInvoice: t.autoCreateInvoice !== false,
      expiryEnabled: t.expiryEnabled !== false,
      remindersEnabled: !!t.remindersEnabled,
      reminderDays: t.reminderDays || [3, 7, 14, 21, 30],
      design: t.design || formRef.current.design,
      validUntil: addDocumentDays(quotationDefaults(settings, clock).issueDate, t.validityDays ?? settings.quotationValidityDays ?? 14),
    };
    setDraft(f);
  };
  useEffect(() => {
    const signature = location.search;
    const newQuote = searchParams.get('new') === '1';
    if (!signature) {
      prefilled.current = '';
      return;
    }
    const waiting = newQuote ? loading && navigator.onLine : loading || !data.length;
    if (prefilled.current === signature || waiting) return;
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      prefilled.current = signature;
      if (newQuote) {
        if (!canWriteQuotes) { setMode('list'); return; }
        const fields = defaultForm(settings);
        if (IS_COMMERCIAL_DEPLOYMENT) {
          const { contact, projectId } = documentClientContext(searchParams, projects, contacts);
          if (contact) Object.assign(fields, { contactId: contact._id, clientName: [contact.firstName, contact.lastName].filter(Boolean).join(' '), email: contact.email });
          fields.studioProjectId = projectId;
        }
        setDraft(fields);
        setMode('wizard');
        return;
      }
      if (searchParams.get("quote") === currentRef.current?._id) return;
      const quote = quotes.find((q) => q._id === searchParams.get("quote"));
      if (quote) {
        loadQuote(quote);
        if (IS_COMMERCIAL_DEPLOYMENT && (!canWriteQuotes || quote.status !== 'Draft')) setMode('detail');
        return;
      }
      const template = templates.find(
        (t) => t._id === searchParams.get("template"),
      );
      if (template && canWriteQuotes) {
        formRef.current = defaultForm(settings);
        applyTemplate(template);
        setMode("wizard");
        setStep(1);
        return;
      }
      const contact = contacts.find(
        (c) => c._id === searchParams.get("contact"),
      );
      if (contact && canWriteQuotes) {
        const f = {
          ...defaultForm(settings),
          clientName: [contact.firstName, contact.lastName]
            .filter(Boolean)
            .join(" "),
          email: contact.email,
          contactId: contact._id,
          studioProjectId: searchParams.get("project") || "",
        };
        setDraft(f);
        setMode("wizard");
        setStep(0);
      }
    });
    return () => {
      active = false;
    };
    // Query-driven navigation initializes a specific document only after its records load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, data, location.search]);
  const statusFilters = (
    <div className="qw-list-filters" role="group" aria-label="Filter quotations by status">
      {quoteFilters.map(value => <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{value === 'All' ? 'All quotes' : value}</button>)}
    </div>
  );
  const normalizedSearch = search.trim().toLowerCase();
  const visible = quotes.filter(
    (q) =>
      (filter === "All" || status(q) === filter) &&
      [q.clientName, q.documentNumber, q.title]
        .join(" ")
        .toLowerCase()
        .includes(normalizedSearch),
  );
  const startNewQuote = () => {
    setDraft(defaultForm(settings));
    setMode("wizard");
  };
  const openListQuote = quote => {
    loadQuote(quote);
    setMode(canWriteQuotes && quote.status === "Draft" ? "editor" : "detail");
  };
  const quoteActionsMenu = canWriteQuotes && fullAccess && (
    <WorkspaceActionMenu label="Actions" triggerVariant="secondary" className="qw-menu document-actions-menu" menuClassName="qw-dropdown qw-editor-action-menu" open={actionMenu} onOpenChange={setActionMenu} disabled={busy}>
      {actionItems()}
    </WorkspaceActionMenu>
  );
  return (
    <div className={'qw-page' + (mode === 'list' ? ' qw-list-workspace document-register-page' : '')}>
      {mode === "list" && (
        <>
          <WorkspaceHeader title="Quotations" description="Prepare quotes, share them with clients and follow their decisions.">
            {canUseTemplates && <Link className="studio-button" to="/admin/quote-templates"><Copy size={16} aria-hidden="true" />Templates</Link>}
            {canWriteQuotes && <button type="button" className="studio-button primary" onClick={startNewQuote}><Plus size={16} aria-hidden="true" />New quote</button>}
          </WorkspaceHeader>
          <section className="qw-list-panel document-register-panel" aria-labelledby="quote-register-heading">
            <header className="document-register-heading">
              <div className="document-register-intro">
                <h2 id="quote-register-heading">Quote register</h2>
                <p className="document-register-meta" role="status">
                  {error ? 'Unavailable' : loading ? 'Loading quotations…' : visible.length === quotes.length
                    ? `${quotes.length} ${quotes.length === 1 ? 'quote' : 'quotes'}`
                    : `${visible.length} of ${quotes.length} quotes`}
                </p>
              </div>
              <div className={'document-register-controls qw-list-toolbar' + (usesTopbarSearch ? ' is-topbar-search' : '')}>
                {!usesTopbarSearch && <label className="studio-search qw-list-search"><Search size={17} aria-hidden="true" /><input aria-label="Search quotes" placeholder="Search quote or client name" value={search} onChange={event => setSearch(event.target.value)} /></label>}
                <div className="qw-list-status-filter">
                  <StudioSelect aria-label="Quote status" value={filter} onChange={event => setFilter(event.target.value)}>
                    {quoteFilters.map(value => <option key={value} value={value}>{value === 'All' ? 'All statuses' : value}</option>)}
                  </StudioSelect>
                </div>
              </div>
            </header>
            {statusFilters}
            {error ? <div className="studio-error" role="alert"><span>{error}</span><button className="studio-button small" onClick={reload}>Retry</button></div> : loading ? <div className="qw-list-empty" role="status"><span className="studio-loader" />Loading quotations…</div> : visible.length ? <>
              <div className="qw-list-columns" aria-hidden="true"><span>Client and quote</span><div className="qw-quote-metadata"><span>Quote number</span><span className="qw-quote-amount">Amount</span><span>Accept by</span><span>Status</span></div></div>
              <div className="qw-quote-records">{visible.map(quote => <article className="qw-quote-row" key={quote._id} aria-labelledby={'quote-list-' + quote._id}>
                <div className="qw-quote-description">
                  <h3 id={'quote-list-' + quote._id}>
                    <button type="button" className="qw-quote-title" aria-describedby={quote.title ? 'quote-title-' + quote._id : undefined} aria-label={`Open quote ${quoteNumber(quote)} for ${quote.clientName || 'client to be confirmed'}`} onClick={() => openListQuote(quote)}>
                      <span>
                        <strong>{quote.clientName || 'Client to be confirmed'}</strong>
                        {quote.title && <small id={'quote-title-' + quote._id}>{quote.title}</small>}
                      </span>
                      <ArrowUpRight size={16} aria-hidden="true" />
                    </button>
                  </h3>
                </div>
                <dl className="qw-quote-metadata">
                  <div className="qw-quote-reference"><dt>Quote number</dt><dd>{quoteNumber(quote)}</dd></div>
                  <div className="qw-quote-amount"><dt>Amount</dt><dd>{rupees(quote.totalPaise / 100)}</dd></div>
                  <div><dt>Accept by</dt><dd>{quote.expiryEnabled === false ? 'No deadline' : recordDate(quote.validUntil)}</dd></div>
                  <div><dt>Status</dt><dd><span className="qw-badge" data-status={status(quote).toLowerCase()}>{status(quote)}</span></dd></div>
                </dl>
              </article>)}</div>
            </> : <div className="qw-list-empty" role="status"><h2>{search.trim() || filter !== 'All' ? 'No matching quotations' : 'Your next quote starts here'}</h2><p>{search.trim() || filter !== 'All' ? 'Try another client name or choose a different status.' : 'Create a quotation to start a new client conversation.'}</p>{search.trim() || filter !== 'All' ? <button className="studio-button" onClick={() => { setSearch(''); setFilter('All'); }}>Reset filters</button> : <button className="studio-button primary" onClick={startNewQuote}><Plus size={16} />New quote</button>}</div>}
          </section>
        </>
      )}
      {mode === "wizard" && (
        <div className="qw-fullscreen">
          <header className="qw-doc-header">
            <button
              onClick={() => {
                setDirty(false);
                setMode("list");
                if (IS_COMMERCIAL_DEPLOYMENT) setSearchParams({});
              }}
            >
              <X size={18} /> New Quote
            </button>
          </header>
          <div className="qw-wizard"><OfflineDraftStatus draft={offline}/>
            <WorkspaceMotionTitle>
              {step === 0
                ? "How would you like to start?"
                : "Who is this quote for?"}
            </WorkspaceMotionTitle>
            {step === 0 ? (
              <>
                <button
                  className="qw-template-choice"
                  onClick={() => {
                    setStep(1);
                  }}
                >
                  <Plus size={18} /> Blank quote
                </button>
                <p>Start with a template</p>
                {templates.map((t) => (
                  <button
                    className="qw-template-choice"
                    key={t._id}
                    onClick={() => {
                      applyTemplate(t);
                      setMode("wizard");
                      setStep(1);
                    }}
                  >
                    {t.name}
                  </button>
                ))}
                {!templates.length && (
                  <p>
                    No templates saved yet. Prepare a blank quote, then use
                    Save as template.
                  </p>
                )}
              </>
            ) : (
              <>
                <Field label="Client">
                  <StudioSelect title="Client"
                    value={form.contactId || form.lead || ""}
                    onChange={(e) => {
                      const c = contacts.find((c) => c._id === e.target.value),
                        l = leads.find((l) => l._id === e.target.value);
                      if (c) {
                        if (form.contactId !== c._id) {
                          const linked = projects.filter(p => String(p.contactId?._id || p.contactId) === c._id);
                          change("studioProjectId", linked.length === 1 ? linked[0]._id : "");
                        }
                        change("lead", "");
                        change("contactId", c._id);
                        change(
                          "clientName",
                          [c.firstName, c.lastName].filter(Boolean).join(" "),
                        );
                        change("email", c.email);
                      } else if (l) {
                        change("contactId", l.contactId?._id || l.contactId || "");
                        change("studioProjectId", l.studioProjectId?._id || l.studioProjectId || "");
                        change("lead", l._id);
                        change("clientName", l.name);
                        change("email", l.email);
                      }
                    }}
                  >
                    <option value="">Select contact or enquiry</option>
                    <optgroup label="Contacts">
                      {contacts.map((c) => (
                        <option key={c._id} value={c._id}>
                          {c.firstName} {c.lastName}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Enquiries">
                      {leads.map((l) => (
                        <option key={l._id} value={l._id}>
                          {l.name}
                        </option>
                      ))}
                    </optgroup>
                  </StudioSelect>
                </Field>
                {form.contactId && <Field label="Project">
                  <StudioSelect title="Project" value={form.studioProjectId || ""} onChange={e => change("studioProjectId", e.target.value)}>
                    <option value="">Select a project</option>
                    {projects.filter(p => IS_COMMERCIAL_DEPLOYMENT ? projectIncludesClient(p, form.contactId) : String(p.contactId?._id || p.contactId) === form.contactId).map(p => <option key={p._id} value={p._id}>{p.name}</option>)}
                  </StudioSelect>
                  <small>Link a project to keep this quote visible in its enquiry.</small>
                </Field>}
                <Field label="Client name">
                  <input
                    value={form.clientName}
                    onChange={(e) => change("clientName", e.target.value)}
                    required
                  />
                </Field>
                <Field label="Email">
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => change("email", e.target.value)}
                    required
                  />
                </Field>
                <button
                  className="qw-primary"
                  disabled={!form.clientName || !form.email}
                  onClick={async () => {
                    setMode("editor");
                    try {
                      await saveDraft();
                    } catch {
                      /* inline */
                    }
                  }}
                >
                  Next
                </button>
              </>
            )}
          </div>
        </div>
      )}
      {(mode === "editor" || mode === "detail") && (
        <div className={'qw-fullscreen document-editor-shell' + (mode === 'editor' ? ' qw-quote-editor quote-builder' : '')}>
          <header className="qw-doc-header document-editor-header">
            <button type="button" className="document-editor-back" aria-label="Back to quotes" onClick={close}>
              <ArrowLeft size={18} aria-hidden="true" />
            </button>
            <div className="qw-quote-identity document-editor-identity">
              <div className="document-editor-heading">
                <h1>{mode === "editor" ? form.title?.trim() || "New quote" : `Quote #${quoteNumber(current || {})}`}</h1>
                <span className="qw-badge document-status-chip">{status(current || { status: "Draft" })}</span>
              </div>
              <div className="document-editor-meta">
                {mode === "editor" && current && <span>Quote #{quoteNumber(current)}</span>}
                {form.studioProjectId ? (
                  <Link to={`/admin/studio-projects/${form.studioProjectId}`}>{linkedProjectName}</Link>
                ) : form.title && <span className={mode === "editor" ? "quote-builder-title-repeat" : undefined}>{form.title}</span>}
                <small className="qw-save-state" role="status" aria-live="polite">{saveState}</small>
              </div>
            </div>
            <div className="qw-header-actions qw-quotation-toolbar document-editor-actions" data-layout={mode === "detail" && invoiceId && nextStep?.action !== "invoice" ? "with-invoice" : mode}>
              {mode === "editor" ? (
                <>
                  <StudioButton type="button" data-document-action="save" icon={Save} disabled={busy}
                    onClick={() => saveDraft().catch(() => {})}>Save to studio</StudioButton>
                  <StudioButton type="button" data-document-action="preview" icon={Eye} disabled={busy}
                    onClick={preview} loadingLabel="Preparing preview">Preview</StudioButton>
                  {fullAccess && <StudioButton type="button" data-document-action="email" icon={Mail} disabled={busy}
                    onClick={prepareSend} loadingLabel="Preparing email">Email quote</StudioButton>}
                  {quoteActionsMenu}
                </>
              ) : (
                <>
                  {canWriteQuotes && !current?.acceptedAt && current?.status !== "Accepted" && (
                    <button type="button" data-document-action="edit"
                      onClick={() => {
                        if (["Cancelled", "Declined"].includes(form.status))
                          change("status", "Draft");
                        setMode("editor");
                      }}
                    >
                      Edit quote
                    </button>
                  )}
                  <button type="button" data-document-action="preview" onClick={preview}>View quote</button>
                  {canSeeInvoices && invoiceId && !invoicePending && nextStep?.action !== 'invoice' && (
                    <Link
                      data-document-action="linked-invoice"
                      to={`/admin/invoices/${invoiceId}`}
                    >
                      View invoice
                    </Link>
                  )}
                  {fullAccess && (canWriteQuotes || current?.status === 'Accepted') && <button type="button" data-document-action="share" disabled={busy} onClick={openClientLink}>
                    Smart client link
                  </button>}
                  {quoteActionsMenu}
                </>
              )}
            </div>
          </header>
          {saveError && (
            <p className="qw-error" role="alert">
              {saveError}
            </p>
          )}
          {mode === "editor" ? (
            <div className="qw-editor">
              <section className="qw-editor-scroll" aria-label="Quote content">
                {needsDraftRecovery && <OfflineDraftStatus draft={offline} compact/>}
                <div className="qw-paper">
                  {IS_COMMERCIAL_DEPLOYMENT && !needsDraftRecovery && guidance}
                  <section className="document-editor-panel document-title-panel" aria-label="Quote details">
                    <Field label="Quote title">
                      <input
                        className="qw-title"
                        value={form.title}
                        onChange={(e) => change("title", e.target.value)}
                      />
                    </Field>
                    {(form.clientName || linkedProject) && (
                      <dl className="quote-builder-context">
                        {form.clientName && <div><dt><UserRound size={16} aria-hidden="true" />Client</dt><dd>{form.clientName}</dd></div>}
                        {linkedProject?.type && <div><dt>Event</dt><dd>{linkedProject.type}</dd></div>}
                        {linkedProject?.location && <div><dt><MapPin size={16} aria-hidden="true" />Location</dt><dd>{linkedProject.location}</dd></div>}
                        {linkedProject?.startDate && <div><dt><CalendarDays size={16} aria-hidden="true" />Event date</dt><dd>
                          {recordDate(linkedProject.startDate)}
                          {linkedProject.endDate && recordDate(linkedProject.startDate) !== recordDate(linkedProject.endDate) && ` – ${recordDate(linkedProject.endDate)}`}
                        </dd></div>}
                      </dl>
                    )}
                  </section>
                  <section className="document-editor-panel" aria-labelledby="quote-items-heading">
                    <header className="quote-builder-items-heading">
                      <h2 id="quote-items-heading">Items <span className="qw-item-count">{form.items?.length || 0}</span></h2>
                      <StudioButton type="button" variant="outline" icon={Plus}
                        id={IS_COMMERCIAL_DEPLOYMENT ? 'sx-quote-add-item' : undefined}
                        disabled={form.items?.length >= 40}
                        onClick={() => { setDeletedItem(null); change("items", [...form.items, blankItem()]); }}>
                        Add item
                      </StudioButton>
                    </header>
                    {deletedItem && <div className="qw-item-undo"><span role="status">Removed “{deletedItem.item.title || 'Quotation item'}”.</span><button type="button" onClick={undoDeleteItem}><Undo2 size={16}/>Undo</button><button type="button" className="qw-undo-dismiss" aria-label="Dismiss item undo" onClick={()=>setDeletedItem(null)}><X size={16}/></button></div>}
                    {form.items?.map((item, index) => (
                      <div className="qw-item" key={index}>
                        <div className="qw-item-copy">
                          <input
                            aria-label={`Item title ${index + 1}`}
                            value={item.title}
                            onChange={(e) =>
                              updateItem(index, { title: e.target.value })
                            }
                            maxLength={300}
                          />
                          <textarea
                            aria-label={`Item description ${index + 1}`}
                            value={item.description}
                            onChange={(e) =>
                              updateItem(index, { description: e.target.value })
                            }
                            rows={Math.max(
                              1,
                              Math.min(
                                8,
                                item.description?.split("\n").length || 1,
                              ),
                            )}
                            maxLength={itemDescriptionLimit}
                          />
                          <QuoteItemRequirements itemNumber={index + 1}
                            presets={quotePresets}
                            description={item.description || ""} maxLength={itemDescriptionLimit}
                            onChange={description => updateItem(index, { description })} />
                        </div>
                        <label className="studio-document-number-field"><span className="studio-phone-field-label">Quantity</span><input
                          aria-label={`Quantity ${index + 1}`}
                          type="number"
                          min="1"
                          max="1000"
                          step="1"
                          value={item.quantity}
                          onChange={(e) =>
                            updateItem(index, {
                              quantity: Number(e.target.value),
                            })
                          }
                        /></label>
                        <label className="studio-document-number-field"><span className="studio-phone-field-label">Unit price (₹)</span><input
                          id={IS_COMMERCIAL_DEPLOYMENT && index === 0 ? 'sx-quote-price' : undefined}
                          aria-label={`Price ${index + 1}`}
                          type="number"
                          min="0"
                          step="0.01"
                          value={item.unitPricePaise / 100}
                          onChange={(e) =>
                            updateItem(index, {
                              unitPricePaise: Math.round(
                                Number(e.target.value) * 100,
                              ),
                            })
                          }
                        /></label>
                        <strong><span className="studio-phone-field-label">Amount</span>
                          {rupees((item.quantity * item.unitPricePaise) / 100)}
                        </strong>
                        <div className="qw-item-tools">
                          <button
                            aria-label={`Move item ${index + 1} up`}
                            disabled={index === 0}
                            onClick={() => reorder(index, -1)}
                          >
                            <MoveUp size={12} />
                          </button>
                          <button
                            aria-label={`Move item ${index + 1} down`}
                            disabled={index === form.items.length - 1}
                            onClick={() => reorder(index, 1)}
                          >
                            <MoveDown size={12} />
                          </button>
                          <button
                            aria-label={`Duplicate item ${index + 1}`}
                            disabled={form.items.length >= 40}
                            onClick={() => {
                              setDeletedItem(null);
                              change("items", [
                                ...form.items.slice(0, index + 1),
                                { ...item },
                                ...form.items.slice(index + 1),
                              ]);
                            }}
                          >
                            <Copy size={12} />
                          </button>
                          <button
                            className="studio-document-destructive"
                            aria-label={`Delete item ${index + 1}`}
                            disabled={form.items.length === 1}
                            onClick={() => deleteItem(index)}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </section>
                  <QuoteDeliverablesEditor
                    className="document-editor-panel"
                    value={form.softCopyDeliverables}
                    presets={quotePresets.softCopies}
                    onChange={value => change("softCopyDeliverables", value)}
                  />
                  <QuoteAlbumOptionsEditor
                    className="document-editor-panel"
                    value={form.albumOptions}
                    presets={quotePresets}
                    onChange={value => change("albumOptions", value)}
                  />
                  <details className="qw-editor-notes document-editor-panel">
                    <summary><span>Notes & terms<small>Shown on the client’s quote</small></span><ChevronDown size={18} aria-hidden="true" /></summary>
                  <Field label="Notes for the client">
                    <textarea
                      value={form.notes || ""}
                      onChange={(e) => change("notes", e.target.value)}
                      rows={5}
                    />
                  </Field>
                  <Field label="Terms & conditions">
                    <textarea
                      value={form.terms || ""}
                      onChange={(e) => change("terms", e.target.value)}
                      rows={5}
                    />
                  </Field>
                  </details>
                  {!needsDraftRecovery && <OfflineDraftStatus draft={offline} compact/>}
                </div>
              </section>
              <aside className="qw-settings document-editor-sidebar quote-builder-rail" aria-label="Quote summary and settings">
                <section className="quote-builder-summary" aria-labelledby="quote-summary-heading">
                  <h2 id="quote-summary-heading" ref={summaryHeading} tabIndex={-1}>Quote summary</h2>
                  <dl className="quote-builder-totals">
                    <dt>Subtotal</dt>
                    <dd>{rupees(subtotal / 100)}</dd>
                    <dt>
                      <button
                        onClick={() => {
                          setDiscount({
                            type: form.discountType,
                            value: form.discountValue,
                          });
                          setModal("discount");
                        }}
                      >
                        {discountPaise ? "Discount" : "Add discount"}
                      </button>
                    </dt>
                    <dd>
                      {discountPaise ? `− ${rupees(discountPaise / 100)}` : "—"}
                    </dd>
                    <dt>
                      <button
                        onClick={() => {
                          setModalValue(form.taxRateBps / 100);
                          setModal("tax");
                        }}
                      >
                        {form.taxRateBps ? "Tax" : "Add tax"}
                      </button>
                    </dt>
                    <dd>{tax ? rupees(tax / 100) : "—"}</dd>
                  </dl>
                  <div className="quote-builder-total">
                    <span>Total{tax > 0 && <small>Includes tax</small>}</span>
                    <output aria-label="Quote total">{rupees(total / 100)}</output>
                  </div>
                  <div className="quote-builder-validity">
                    <CalendarDays size={16} aria-hidden="true" />
                    <span>Acceptance deadline</span>
                    <strong>{form.expiryEnabled && form.validUntil ? recordDate(form.validUntil) : "No deadline"}</strong>
                  </div>
                  {fullAccess && <div className="quote-builder-sharing">
                    <h3>Client Smart Link</h3>
                    <StudioButton type="button" variant="outline" icon={Link2} fullWidth disabled={busy}
                      onClick={openClientLink} loadingLabel="Preparing client link">Share link</StudioButton>
                  </div>}
                </section>
                <div className="quote-builder-settings">
                  <DocumentSettingsPanel title="Quote settings" description={`${form.clientName || 'Client'} · ${form.expiryEnabled && form.validUntil ? `Accept by ${recordDate(form.validUntil)}` : 'No acceptance deadline'}`} toggleRef={settingsToggle}>
                    <DocumentSettingsGroup title="Client">
                      <div className="qw-client">
                        <span>{form.clientName?.[0]}</span>
                        <div>
                          <strong>{form.clientName}</strong>
                          <small>{form.email}</small>
                        </div>
                        <button
                          aria-label="Change client"
                          onClick={() => {
                            setMode("wizard");
                            setStep(1);
                          }}
                        >
                          •••
                        </button>
                      </div>
                    </DocumentSettingsGroup>
                    <DocumentSettingsGroup title="Dates & expiry">
                      <Field label="Quote date">
                        <input type="date" value={form.issueDate} onChange={(e) => change("issueDate", e.target.value)} />
                      </Field>
                      <Toggle
                        label="Acceptance deadline"
                        checked={form.expiryEnabled}
                        onChange={(v) => change("expiryEnabled", v)}
                      />
                      {form.expiryEnabled && (
                        <Field label="Accept by">
                          <input
                            aria-label="Quote expiry date"
                            type="date"
                            value={form.validUntil}
                            onChange={(e) => change("validUntil", e.target.value)}
                          />
                          <small>Clients can accept until 11:59 pm IST on this date.</small>
                        </Field>
                      )}
                    </DocumentSettingsGroup>
                    <DocumentSettingsGroup title="Reminders">
                      <div className="qw-reminder-summary">
                        <div><strong>Email reminders</strong><p>{reminderSummary}</p></div>
                        <button type="button" aria-label={remindersOpen ? 'Close reminder settings' : 'Edit email reminders'} aria-expanded={remindersOpen} aria-controls="quote-reminder-options" onClick={()=>setRemindersOpen(!remindersOpen)}>{remindersOpen?'Done':'Edit'}</button>
                      </div>
                      {remindersOpen && <div id="quote-reminder-options" className="qw-reminder-options"><Toggle
                        label="Enable email reminders"
                        checked={form.remindersEnabled}
                        onChange={(v) => change("remindersEnabled", v)}
                      />
                      {form.remindersEnabled && (
                        <div className="qw-check-list">
                          {[...new Set([3, 7, 14, 21, 30, ...(form.reminderDays || [])])].sort((a, b) => a - b).map((day) => (
                            <label key={day}>
                              <input
                                type="checkbox"
                                checked={form.reminderDays.includes(day)}
                                onChange={(e) =>
                                  change(
                                    "reminderDays",
                                    e.target.checked
                                      ? [...form.reminderDays, day]
                                      : form.reminderDays.filter((d) => d !== day),
                                  )
                                }
                              />
                              Day {day}
                            </label>
                          ))}
                          <p>
                            Days after the client link is prepared. Reminders stop after acceptance or expiry. Outgoing studio email must be configured.
                          </p>
                        </div>
                      )}
                      </div>}
                    </DocumentSettingsGroup>
                    {(hasModuleAccess(user, 'invoices') || canManageDeliveryTasks) && <DocumentSettingsGroup title="Follow-up">
                      {hasModuleAccess(user, 'invoices') && <Toggle
                        label="Create draft invoice"
                        checked={form.autoCreateInvoice}
                        onChange={(v) => change("autoCreateInvoice", v)}
                        help="Created when the client accepts. Your team reviews and issues it before the client sees it."
                      />}
                      {canManageDeliveryTasks && <Toggle
                        label="Create delivery tasks"
                        checked={!!form.autoCreateDeliveryTasks}
                        disabled={!hasDeliveryProject && !form.autoCreateDeliveryTasks}
                        onChange={value => change("autoCreateDeliveryTasks", value)}
                        help={hasDeliveryProject
                          ? "Create a studio task for each selected soft copy after the client accepts and production is complete."
                          : "Link a project or enquiry to create delivery tasks."}
                      />}
                    </DocumentSettingsGroup>}
                    <DocumentSettingsGroup title="Document">
                      <div className="qw-currency-info"><span>Currency</span><strong>INR · Indian Rupee</strong></div>
                      <StudioButton type="button" variant="outline" icon={Pencil} fullWidth
                        disabled={!!current?.acceptedAt || current?.status === "Accepted"}
                        onClick={() => { setModalValue(form.documentNumber || ""); setModal("number"); }}>
                        Edit quote number
                      </StudioButton>
                      <StudioButton type="button" variant="outline" fullWidth onClick={() => setDesignOpen(true)}>
                        Edit document design
                      </StudioButton>
                    </DocumentSettingsGroup>
                  </DocumentSettingsPanel>
                </div>
              </aside>
            </div>
          ) : (
            <section className="qw-detail">
              {IS_COMMERCIAL_DEPLOYMENT && guidance}
              <div className="qw-detail-summary">
                <div>
                  <span>Quote to</span>
                  <strong>{form.clientName}</strong>
                </div>
                <div>
                  <span>Quote Amount</span>
                  <strong>{rupees(current.totalPaise / 100)}</strong>
                </div>
              </div>
              <h2>Quote Details</h2>
              <div className="qw-detail-meta">
                <div>
                  Client<strong>{form.clientName}</strong>
                </div>
                <div>
                  Project
                  <strong>
                    {form.studioProjectId ? (
                      <Link
                        to={`/admin/studio-projects/${form.studioProjectId}`}
                      >
                        View project
                      </Link>
                    ) : (
                      "None"
                    )}
                  </strong>
                </div>
                <div>
                  Invoice
                  <strong>
                    {invoiceId && !invoicePending && (!IS_COMMERCIAL_DEPLOYMENT || canSeeInvoices) ? (
                      <Link to={`/admin/invoices/${invoiceId}`}>
                        {String(invoiceId).slice(-6).toUpperCase()}
                      </Link>
                    ) : (
                      invoicePending && canSeeInvoices ? "Preparing" : "None"
                    )}
                  </strong>
                </div>
                <div>
                  Quote number<strong>{quoteNumber(current)}</strong>
                  {canWriteQuotes && !current?.acceptedAt && current?.status !== "Accepted" && (
                    <StudioButton type="button" variant="outline" icon={Pencil}
                      onClick={() => { setModalValue(form.documentNumber || ""); setModal("number"); }}>
                      Edit quote number
                    </StudioButton>
                  )}
                </div>
                <div>
                  Quote date<strong>{recordDate(form.issueDate)}</strong>
                </div>
                <div>
                  Document expiry
                  <strong>
                    {form.expiryEnabled ? recordDate(form.validUntil) : "Off"}
                  </strong>
                </div>
                <div>
                  Reminders
                  <strong>{form.remindersEnabled ? "On" : "Off"}</strong>
                </div>
                {canManageDeliveryTasks && form.autoCreateDeliveryTasks && ["Accepted", "Sent"].includes(current.status) && (
                  <div>
                    Automatic delivery tasks
                    <strong>{current.deliveryTasksCreatedAt ? "Created"
                      : !form.softCopyDeliverables?.length ? "Select soft copies"
                        : !hasDeliveryProject ? "Project link needed"
                          : current.acceptedAt ? "Waiting for production" : "Waiting for acceptance"}</strong>
                  </div>
                )}
              </div>
              <div className="qw-read-paper">
                <QuoteReadDocument quote={current} settings={settings} />
              </div>
              <h2>Timeline</h2>
              <div className="qw-timeline">
                {(current.timeline?.length
                  ? current.timeline
                  : [
                      {
                        message: "Draft quote created.",
                        at: current.createdAt,
                      },
                      ...(current.sharedAt
                        ? [
                            {
                              message: "Quote finalized and shared.",
                              at: current.sharedAt,
                            },
                          ]
                        : []),
                      ...(current.acceptedAt
                        ? [
                            {
                              message: `Quote accepted by ${current.acceptedBy}.`,
                              at: current.acceptedAt,
                            },
                          ]
                        : []),
                    ]
                )
                  .slice()
                  .reverse()
                  .map((event, i) => (
                    <p key={i}>
                      <i />
                      {event.message || event.action}
                      <small>
                        {new Date(event.at || event.createdAt).toLocaleString(
                          "en-IN",
                        )}
                      </small>
                    </p>
                  ))}
              </div>
            </section>
          )}
          {mode === 'editor' && <aside className="qw-running-total quote-builder-mobile-total" aria-label="Running quotation total">
            <div><strong>Quote total</strong><span>{rupees(total / 100)}</span></div>
            <StudioButton type="button" variant="outline" onClick={() => {
              summaryHeading.current?.focus({ preventScroll: true });
              summaryHeading.current?.scrollIntoView({ block: 'start' });
            }}>Summary</StudioButton>
            <StudioButton type="button" variant="outline" className="quote-builder-settings-jump" onClick={() => {
              const toggle = settingsToggle.current;
              if (!toggle) return;
              if (toggle.getAttribute('aria-expanded') === 'false') toggle.click();
              toggle.focus({ preventScroll: true });
              requestAnimationFrame(() => {
                if (toggle.isConnected) toggle.scrollIntoView({ block: 'start' });
              });
            }}>Settings</StudioButton>
          </aside>}
          {designOpen && (
            <OperationsModal title="Quotation design" description="Choose how this document appears to your client." onClose={() => setDesignOpen(false)} footer={<StudioButton type="button" variant="primary" onClick={() => setDesignOpen(false)}>Done</StudioButton>}>
            <div className="document-design-content">
              <QuoteCoverPicker
                value={form.design?.coverImage}
                onChange={(coverImage) => change("design", { ...formRef.current.design, coverImage })}
                onAddPhoto={() => {
                  setModalValue("");
                  setModal("photo");
                }}
              />
              <p>
                Manage document defaults in{" "}
                <Link to="/admin/settings?section=branding">Settings → Brand & documents</Link>.
              </p>
              <Field label="Color theme">
                <input
                  type="color"
                  value={form.design?.colorTheme || "#202622"}
                  onChange={(e) =>
                    change("design", {
                      ...form.design,
                      colorTheme: e.target.value,
                    })
                  }
                />
              </Field>
              <Field label="Font theme">
                <StudioSelect title="Font theme"
                  value={form.design?.fontTheme || "modern"}
                  onChange={(e) =>
                    change("design", {
                      ...form.design,
                      fontTheme: e.target.value,
                    })
                  }
                >
                  {["modern", "classic", "editorial"].map((f) => (
                    <option key={f}>{f}</option>
                  ))}
                </StudioSelect>
              </Field>
              <h3>Selected cover</h3>
              <img
                className="qw-cover-preview"
                src={quotePreviewCover(form.design?.coverImage)}
                alt="Selected quotation cover"
                referrerPolicy="no-referrer"
              />
              <button className="qw-primary" onClick={preview}>
                Preview Quote
              </button>
            </div></OperationsModal>
          )}
        </div>
      )}
      {mode === "send" && (
        <div className="qw-fullscreen">
          <header className="qw-doc-header document-send-header">
            <button type="button" onClick={() => setMode("editor")}>
              <ArrowLeft size={16} /> Back to quotation
            </button>
          </header>
          <div className="qw-send">
            <section>
              <div className="document-send-intro"><h1>Email your quote</h1><p>Send the client a link to review and accept. Issued invoices and published project updates appear on the same link.</p><StudioButton type="button" icon={Link2} disabled={busy} onClick={openClientLink} loadingLabel="Preparing client link">Share client link instead</StudioButton></div>
              {!emailConfigured && <div className="document-mail-notice" role="status"><strong>{mail.loading ? 'Checking email sending…' : mail.error ? 'Email status is unavailable' : 'Set up email sending when you’re ready'}</strong><p>{mail.error ? 'You can still share your client link. Retry the email check before sending.' : 'Client links work now. Outgoing email needs its own sender setup; connecting a read-only Gmail inbox does not enable sending.'}</p><Link to="/admin/settings?section=communication">Review email settings <ArrowUpRight size={14} /></Link>{mail.error && <button type="button" className="qw-button" onClick={mail.reload}>Check again</button>}</div>}
              <p>
                To: <strong>{current.clientName}</strong> · {current.email}
              </p>
              <Field label="Email subject"><input
                aria-label="Email subject"
                maxLength={200}
                value={email.subject}
                onChange={(e) =>
                  setEmail({ ...email, subject: e.target.value })
                }
              /></Field>
              <Field label="Message"><textarea
                aria-label="Email message"
                rows={8}
                maxLength={8000}
                value={email.message}
                onChange={(e) =>
                  setEmail({ ...email, message: e.target.value })
                }
              /></Field>
              <button
                className="qw-text-button"
                onClick={() =>
                  setEmail({
                    ...email,
                    message: `Hi ${current.clientName},\n\nYour quote is ready to review.${current.expiryEnabled !== false && current.validUntil ? ` Please review and accept by ${recordDate(current.validUntil)}.` : ' Please review it using the client link below.'}\n\nThanks,\n${settings.studioName || "TEAM ALPHA"}`,
                  })
                }
              >
                Use default message
              </button>
              <div className="qw-send-footer">
                <button disabled={!emailConfigured || busy} onClick={() => setModal("schedule")}>Schedule email</button>
                <label>
                  <input
                    type="checkbox"
                    checked={email.sendCopy}
                    onChange={(e) =>
                      setEmail({ ...email, sendCopy: e.target.checked })
                    }
                  />
                  Send me a copy
                </label>
                <StudioButton type="button" variant="primary" className="qw-primary" icon={Send} disabled={busy || !emailConfigured} onClick={() => send(false)} loadingLabel="Sending quotation email">Send email</StudioButton>
              </div>
              {saveError && (
                <p className="qw-error" role="alert">
                  {saveError}
                </p>
              )}
            </section>
            <details className="document-email-preview-wrap" open><summary>Email preview</summary><section className="qw-email-preview">
              <img src={resolveStudioImage(current?.issuer?.logoUrl || settings.logoUrl || TEAM_ALPHA_LOGO, API_BASE_URL)} alt="Team Alpha" />
              <div>
                Your quote is ready for review
                <strong>Quote #{quoteNumber(current)}</strong>
                {current.expiryEnabled !== false && current.validUntil && (
                  <span>Accept by {recordDate(current.validUntil)}</span>
                )}
              </div>
              <p>{email.message}</p>
              <span className="document-email-example-button">REVIEW QUOTE</span>
              <small>{settings.studioName || "TEAM ALPHA"}</small>
            </section></details>
          </div>
        </div>
      )}
      {modal && (
        <OperationsModal
          title={
            {
              discount: "Add discount",
              tax: "Add tax",
              template: "Create template",
              number: "Edit quote number",
              project: "Link to project",
              photo: "Add photo",
              link: "Client link ready",
              manual: "Share smart client link",
              schedule: "Schedule email",
              history: "Email history",
              cancel: "Cancel quote",
              archive: "Archive quote",
              leave: "Unsaved changes",
            }[modal]
          }
          onClose={() => setModal("")}
          footer={
            <>
              <button className="qw-button" onClick={() => setModal("")}>
                {modal === "link" ? "Done" : "Cancel"}
              </button>
              {modal === "discount" ? (
                <>
                  <button
                    className="qw-button"
                    onClick={() => {
                      change("discountValue", 0);
                      setModal("");
                    }}
                  >
                    Remove discount
                  </button>
                  <button
                    className="qw-primary"
                    onClick={() => {
                      change("discountType", discount.type);
                      change("discountValue", Number(discount.value));
                      setModal("");
                    }}
                  >
                    Apply discount
                  </button>
                </>
              ) : modal === "link" ? (
                <button
                  className="qw-primary"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(shareUrl);
                      toast.success("Smart client link copied");
                    } catch {
                      toast.error("Select and copy the link.");
                    }
                  }}
                >
                  Copy link
                </button>
              ) : (
                modal !== "history" && (
                  <button
                    className="qw-primary"
                    data-document-intent={["cancel", "archive", "leave"].includes(modal) ? "destructive" : undefined}
                    disabled={busy}
                    onClick={async () => {
                      const generation = generationRef.current;
                      let loaded = false;
                      setBusy(true);
                      try {
                        if (modal === "manual") {
                          setModal("");
                          await act("share");
                          return;
                        }
                        if (modal === "schedule") {
                          await send(true);
                          setModal("");
                          return;
                        }
                        if (modal === "cancel" || modal === "archive") {
                          setModal("");
                          await act(modal);
                          return;
                        }
                        if (modal === "leave") {
                          generationRef.current++;
                          setDeletedItem(null);
                          setSaving(false);
                          currentRef.current = null;
                          setCurrent(null);
                          setSearchParams({});
                          setBusy(false);
                          clearTimeout(timerRef.current);
                          setMode("list");
                          setDirty(false);
                          setModal("");
                          return;
                        }
                        if (modal === "tax") {
                          change(
                            "taxRateBps",
                            Math.round(Number(modalValue) * 100),
                          );
                          setModal("");
                          return;
                        }
                        if (modal === "photo") {
                          if (!/^https:\/\//.test(modalValue))
                            throw Error("Use an HTTPS image URL.");
                          change("design", {
                            ...form.design,
                            coverImage: modalValue,
                          });
                          setModal("");
                          return;
                        }
                        const q =
                          dirty || !currentRef.current
                            ? await saveDraft()
                            : currentRef.current;
                        if (!q || generation !== generationRef.current) return;
                        if (modal === "template")
                          await workspaceRequest(
                            "post",
                            "/api/studio/quote-templates",
                            {
                              ...form,
                              albumOptions: q.albumOptions || {},
                              name: modalValue,
                              validityDays:
                                Math.max(
                                  1,
                                  Math.round(
                                    (Date.parse(form.validUntil) -
                                      Date.parse(form.issueDate)) /
                                      86400000,
                                  ),
                                ) || 30,
                            },
                          );
                        if (modal === "number") {
                          const r = await workspaceRequest(
                            "patch",
                            `/api/studio/quotations/${q._id}/number`,
                            { documentNumber: modalValue },
                          );
                          if (generation !== generationRef.current) return;
                          loadQuote(r); loaded = true;
                        }
                        if (modal === "project") {
                          const r = await workspaceRequest(
                            "patch",
                            `/api/studio/quotations/${q._id}/project`,
                            {
                              studioProjectId: modalValue || null,
                              contactId: form.contactId || null,
                              lead: form.lead || null,
                            },
                          );
                          if (generation !== generationRef.current) return;
                          loadQuote(r); loaded = true;
                        }
                        if (!loaded && generation !== generationRef.current) return;
                        setModal("");
                        reload();
                        toast.success("Saved");
                      } catch (e) {
                        if (generation === generationRef.current && !e.cancelled) toast.error(recordError(e));
                      } finally {
                        if (loaded || generation === generationRef.current) setBusy(false);
                      }
                    }}
                  >
                    {{ cancel: 'Cancel quote', archive: 'Archive quote', manual: 'Prepare client link', leave: 'Leave editor', schedule: 'Schedule email', template: 'Save template', project: 'Save project link', number: 'Save quote number', photo: 'Use photo', tax: 'Apply tax' }[modal] || 'Save'}
                  </button>
                )
              )}
            </>
          }
        >
          {modal === "photo" && (
            <Field label="Upload an image">
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={busy}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setBusy(true);
                  try {
                    const data = new FormData();
                    data.append("image", file);
                    const result = await workspaceRequest(
                      "post",
                      "/api/studio/document-covers",
                      data,
                    );
                    change("design", {
                      ...formRef.current.design,
                      coverImage: result.url,
                    });
                    setModal("");
                    toast.success("Cover photo uploaded");
                  } catch (error) {
                    toast.error(recordError(error));
                  } finally {
                    setBusy(false);
                  }
                }}
              />
              <small>JPEG, PNG or WebP · up to 8 MB</small>
            </Field>
          )}
          {modal === "discount" ? (
            <>
              <Field label="Type">
                <div className="qw-radio">
                  <label>
                    <input
                      type="radio"
                      checked={discount.type === "amount"}
                      onChange={() =>
                        setDiscount({ ...discount, type: "amount" })
                      }
                    />{" "}
                    Amount off
                  </label>
                  <label>
                    <input
                      type="radio"
                      checked={discount.type === "percent"}
                      onChange={() =>
                        setDiscount({ ...discount, type: "percent" })
                      }
                    />{" "}
                    Percent off
                  </label>
                </div>
              </Field>
              <Field
                label={discount.type === "percent" ? "Percent" : "Amount (₹)"}
              >
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  max={discount.type === "percent" ? 100 : subtotal / 100}
                  value={discount.value}
                  onChange={(e) =>
                    setDiscount({ ...discount, value: e.target.value })
                  }
                />
              </Field>
            </>
          ) : modal === "link" ? (
            <>
              <p>Copy the link or share it via WhatsApp. Preparing this link does not send an email.</p>
              <input
                className="qw-link-input"
                aria-label="Smart client link"
                readOnly
                value={shareUrl}
              />
              <div className="qw-share-options">
                <a
                  target="_blank"
                  rel="noreferrer"
                  href={`https://wa.me/?text=${encodeURIComponent(`Hi ${current?.clientName}, here is your Team Alpha smart client link. Review your quotation here and return to the same link for your issued invoice, payment schedule and published production updates: ${shareUrl}`)}`}
                >
                  Share via WhatsApp ↗
                </a>
                <a target="_blank" rel="noreferrer" href={shareUrl}>
                  Open smart client link ↗
                </a>
              </div>
              <p>Your client can review and accept the quote here. Issued invoices, payments and published updates appear on this same link, according to your client-visibility settings.</p>
            </>
          ) : modal === "manual" ? (
            <p>
              This prepares the quote for client review and starts its reminder schedule, if enabled. Copy or share the link yourself; no email is sent automatically.
            </p>
          ) : modal === "schedule" ? (
            <Field label="Send date and time">
              <input
                type="datetime-local"
                value={email.scheduledFor}
                onChange={(e) =>
                  setEmail({ ...email, scheduledFor: e.target.value })
                }
              />
            </Field>
          ) : modal === "history" ? (
            <>
              {!history.length ? (
                <p>No email deliveries recorded.</p>
              ) : (
                history.map((h, i) => (
                  <p key={i}>
                    {h.subject || h.kind} · {h.status} ·{" "}
                    {recordDate(h.sentAt || h.dueAt || h.createdAt)}
                    {h.error && <small>{h.error}</small>}
                  </p>
                ))
              )}
            </>
          ) : ["cancel", "archive", "leave"].includes(modal) ? (
            <p>
              {modal === "cancel"
                ? "Clients will no longer be able to accept this quote. Its history is kept. Cancel this quote?"
                : modal === "archive"
                  ? "Archive this quotation and remove it from active quotes? Its history is retained."
                  : "Leave without saving these changes to your studio? Any existing device backup remains in Offline drafts."}
            </p>
          ) : modal === "project" ? (
            <Field label="Project">
              <StudioSelect title="Project"
                value={modalValue}
                onChange={(e) => setModalValue(e.target.value)}
              >
                <option value="">No project</option>
                {projects
                  .filter(
                    (p) =>
                      !form.contactId ||
                      String(p.contactId?._id || p.contactId) ===
                        form.contactId,
                  )
                  .map((p) => (
                    <option key={p._id} value={p._id}>
                      {p.name}
                    </option>
                  ))}
              </StudioSelect>
            </Field>
          ) : (
            <Field
              label={
                {
                  tax: "Tax rate (%)",
                  template: "Template name",
                  number: "Quote number",
                  photo: "HTTPS image URL",
                }[modal]
              }
            >
              <input
                type={modal === "tax" ? "number" : "text"}
                min="0"
                max={modal === "tax" ? 100 : undefined}
                step="0.01"
                value={modalValue}
                onChange={(e) => setModalValue(e.target.value)}
              />
            </Field>
          )}
        </OperationsModal>
      )}
    </div>
  );
}
export function QuoteReadDocument({ quote, settings = {} }) {
  return (
    <article className="qw-read-document">
      <div className="qw-document-brand">
        <img src={resolveStudioImage(quote.issuer?.logoUrl || settings.logoUrl || TEAM_ALPHA_LOGO, API_BASE_URL)} alt="" width="88" height="88" />
        <span>{quote.issuer?.name || settings.legalName || settings.studioName || "TEAM ALPHA"}</span>
        {quote.issuer?.address && <small>{quote.issuer.address}</small>}
        {quote.issuer?.taxId && <small>GSTIN: {quote.issuer.taxId}</small>}
      </div>
      <h2>Items</h2>
      <table aria-label="Quotation items" role="table">
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader" scope="col">Item</th>
            <th role="columnheader" scope="col">Quantity</th>
            <th role="columnheader" scope="col">Unit price</th>
            <th role="columnheader" scope="col">Amount</th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {quote.items.map((i, n) => (
            <tr key={n} role="row">
              <td role="cell">
                <strong>{i.title}</strong>
                <p>{i.description}</p>
              </td>
              <td role="cell"><span className="qw-read-cell-label" aria-hidden="true">Quantity</span>{i.quantity}</td>
              <td role="cell"><span className="qw-read-cell-label" aria-hidden="true">Unit price</span>{rupees(i.unitPricePaise / 100)}</td>
              <td role="cell"><span className="qw-read-cell-label" aria-hidden="true">Amount</span>{rupees((i.unitPricePaise * i.quantity) / 100)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl>
        <dt>Subtotal</dt>
        <dd>{rupees(quote.subtotalPaise / 100)}</dd>
        <dt>Discount</dt>
        <dd>− {rupees(quote.discountPaise / 100)}</dd>
        <dt>Tax</dt>
        <dd>{rupees(quote.taxPaise / 100)}</dd>
        <dt>Total</dt>
        <dd>
          <strong>{rupees(quote.totalPaise / 100)}</strong>
        </dd>
      </dl>
      <QuoteDeliverables value={quote.softCopyDeliverables} />
      <QuoteAlbumOptions value={quote.albumOptions} />
      <h3>Notes</h3>
      <p>{quote.notes || quote.terms}</p>
      {quote.notes && quote.terms && (
        <>
          <h3>Terms</h3>
          <p>{quote.terms}</p>
        </>
      )}
      <button className="qw-print" onClick={() => window.print()}>
        <Printer size={14} /> Print / save PDF
      </button>
    </article>
  );
}
