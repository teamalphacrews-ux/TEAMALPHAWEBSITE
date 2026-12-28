import HelpWithError from '../components/common/HelpWithError';
import WorkspaceMotionTitle from '../components/common/WorkspaceMotionTitle';
import { useAuth } from '../../context/AuthContext';
import { hasFeature, requestUpgrade, templateLimit } from '../../saas/planAccess';
import { PlanBadge, PlanLock } from '../../saas/PlanLock';
import { hasModuleAccess, hasFullModuleAccess } from '../../utils/moduleAccess';
import StudioButton from '../components/common/StudioButton';
import StudioSelect from '../components/common/StudioSelect';
import QuoteSuggestion from '../components/quotations/QuoteSuggestion';
import QuoteAlbumOptionsEditor from '../components/quotations/QuoteAlbumOptionsEditor';
import QuoteDeliverablesEditor from '../components/quotations/QuoteDeliverablesEditor';
import QuoteItemsEditor from '../components/quotations/QuoteItemsEditor';
import DocumentTextarea from '../components/common/DocumentTextarea';
import DocumentDiscountType from '../components/common/DocumentDiscountType';
import useDocumentPhone from '../components/common/useDocumentPhone';
import DocumentBuilderTotals from '../components/common/DocumentBuilderTotals';
import DocumentRunningTotal from '../components/common/DocumentRunningTotal';
import QuoteAlbumOptions from '../../components/QuoteAlbumOptions';
import QuoteDeliverables from '../../components/QuoteDeliverables';
import { useWorkspaceModuleSearch } from '../components/common/WorkspaceModuleSearch';
import DocumentSettingsPanel, { DocumentSettingsGroup } from '../components/common/DocumentSettingsPanel';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { TEAM_ALPHA_LOGO } from "../../utils/branding";
import { quotationDefaults, addDocumentDays, documentCommunication, resolveStudioImage } from '../../utils/settingsDefaults';
import { API_BASE_URL } from '../../utils/apiConfig';
import { canDeleteWorkspaceModule, canWriteWorkspaceModule } from '../../utils/workspaceActions';
import RecordDeleteDialog from "../components/operations/RecordDeleteDialog";
import { deviceDraftBlock } from "../components/operations/recordDeletion";
import { IS_COMMERCIAL_DEPLOYMENT } from '../../saas/release';
import DocumentNextStep from '../components/operations/DocumentNextStep';
import { documentClientContext, projectIncludesClient, quoteNextStep } from '../components/operations/documentGuidance';
import { quotationStatus } from '../../utils/quotationStatus';
import { documentClientLink } from '../../utils/documentClientLink';
import { albumPageCountError } from '../../utils/quoteAlbumOptions';
import { quotePresetsWithDefaults } from '../../utils/quotePresets';
import { DEFAULT_QUOTE_WALLPAPER, defaultDocumentCover, quotePreviewCover, quoteWallpapers } from '../../utils/quoteWallpapers';
import { removeQuoteItem, restoreQuoteItem } from '../utils/quoteItemUndo';
import { buildQuotationRegister, formatQuoteDay, quoteDateOnly, QUOTATION_STATUSES } from '../utils/quotationRegister';
import { formatStudioDate } from '../../utils/studioTime';
import {useOfflineDraft,OfflineDraftStatus} from '../../offline/OfflineDrafts';
import { Link, useLocation, useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import {
  Save, Send, Mail, Link2, ReceiptText, Palette, CalendarDays, Ellipsis, Share,
  Plus,
  ArrowLeft,
  X,
  ChevronDown,
  Trash2,
  Eye,
  Pencil,
  ImagePlus,
  Printer,
  ArrowUpRight,
  Check,
} from "lucide-react";
import toast from "react-hot-toast";
import { OperationsModal } from "../components/operations/OperationsUI";
import { WorkspaceError } from "../components/operations/WorkspaceUI";
import {
  useWorkspaceData,
  workspaceRequest,
  recordError,
  recordDate,
} from "../components/operations/workspaceData";
import { documentMoney as rupees } from '../utils/documentMoney';
import "./quotationWorkspace.css";
import "./documentWorkspaceRefinements.css";
import "./documentWorkflowRepair.css";
import "./quotationEditorPolish.css";
import "./quoteBuilder.css";
import { QuoteActivity, QuoteSetup } from "./QuoteHandoff";
import "./quoteBuilderContent.css";
import { WorkspaceActionMenu } from "../components/operations/WorkspaceActionMenu";
import QuotationRegister from "./QuotationRegister";
import "./documentRegister.css";
import "./quotationEditorHeader.css";
import './quoteChangeReview.css';
const itemDescriptionLimit = 4000;
const blankItem = () => ({
  title: "Photography coverage",
  description: "",
  quantity: 1,
  unitPricePaise: 0,
});
const quoteNumber = (q) =>
  q.documentNumber || q._id?.slice(-6).toUpperCase() || "New";
const emptyRecords = [];
const emptySettings = {};
const quoteRouteKeys = ["quote", "new", "template", "contact", "project"];
const defaultForm = (settings) => ({
  clientName: "",
  email: "",
  lead: "",
  contactId: "",
  studioProjectId: "",
  title: "Wedding photography & cinematography",
  documentNumber: "",
  issueDate: quoteDateOnly(Date.now()),
  validUntil: quoteDateOnly(Date.now() + (settings.quotationValidityDays ?? 14) * 86400000),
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
    coverImage: defaultDocumentCover(settings.coverImage),
    colorTheme: settings.colorTheme || "#202622",
    fontTheme: settings.fontTheme || "modern",
  },
});
const normalize = (q) => ({
  ...q,
  softCopyDeliverables: q.softCopyDeliverables || [],
  albumOptions: q.albumOptions || {},
  issueDate: quoteDateOnly(q.issueDate) || quoteDateOnly(q.createdAt) || quoteDateOnly(Date.now()),
  validUntil: quoteDateOnly(q.validUntil),
  lead: q.lead?._id || q.lead || "",
  contactId: q.contactId?._id || q.contactId || "",
  studioProjectId: q.studioProjectId?._id || q.studioProjectId || "",
  discountType: q.discountType || "amount",
  discountValue: q.discountValue ?? (q.discountPaise ?? 0) / 100,
  items: (q.items || []).filter(Boolean).map(item => {
    const description = typeof item.description === 'string' ? item.description : '';
    const [firstLine, ...otherLines] = description.split('\n');
    return {
      ...item,
      title: item.title || firstLine,
      description: item.title ? description : otherLines.join('\n'),
      quantity: item.quantity ?? 1,
      unitPricePaise: item.unitPricePaise ?? 0,
    };
  }),
  autoCreateInvoice: q.autoCreateInvoice !== false,
  autoCreateDeliveryTasks: q.autoCreateDeliveryTasks === true,
  expiryEnabled: q.expiryEnabled !== false,
  reminderDays: q.reminderDays || [3, 7, 14, 21, 30],
  design: q.design || {
    coverImage: DEFAULT_QUOTE_WALLPAPER,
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
          checked={Boolean(checked)}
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

  return (
    <div className="qw-cover-picker">
      <div className="qw-cover-picker-heading">
        <h3>Cover image</h3>
        <StudioButton type="button" icon={ImagePlus} onClick={onAddPhoto}>Add photo</StudioButton>
      </div>
      <div className="qw-cover-group">
        <h4 id={id + "-wallpapers"}>Wallpapers</h4>
        <div className="qw-cover-options" role="radiogroup" aria-labelledby={id + "-wallpapers"}>
          {quoteWallpapers.map(({ title, cover, thumbnail }) => (
            <label className="qw-cover-option" key={cover}>
              <input
                className="sr-only"
                type="radio"
                name={id}
                value={cover}
                checked={selectedCover === cover}
                onChange={() => onChange(cover)}
                aria-label={title}
              />
              <span className="qw-cover-option-tile">
                <img src={thumbnail} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                <span className="qw-cover-option-caption">{title}</span>
                {selectedCover === cover && (
                  <span className="qw-cover-option-check" aria-hidden="true"><Check size={14} strokeWidth={2.5} /></span>
                )}
              </span>
            </label>
          ))}
        </div>
      </div>
    </div>
  );
}
function QuoteChangeReview({ quote, canEdit }) {
  const { data, loading, error, reload } = useWorkspaceData(['/api/studio/quotations/' + quote._id + '/change-requests']);
  const [latest, ...previous] = [...(data[0] || [])].reverse();
  const current = quote.status === 'Sent' && latest?.revision === quote.revision;
  const note = row => <div key={row.revision}>
    <small>Version {row.revision} · {recordDate(row.at)}</small>
    <p dir="auto">{row.message}</p>
  </div>;
  return <section className="quote-change-review" aria-label="Client change requests">
    <strong>{current ? 'Client requested changes' : 'Client change requests'}</strong>
    {loading ? <p role="status">Loading client feedback…</p> : error ? <WorkspaceError error={error} retry={reload} /> : latest && <>
      {note(latest)}
      {current && <small>Reminders are paused for this version.{canEdit && ' Edit the quote and share a new version for review.'}</small>}
      {!!previous.length && <details><summary>Earlier requests</summary>{previous.map(note)}</details>}
    </>}
  </section>;
}

export default function Quotations() {
  const phone = useDocumentPhone();
  const { user } = useAuth();
  const canRemind = hasFeature(user?.workspace, 'quoteReminders');
  const canManageDeliveryTasks = hasModuleAccess(user, 'production');
  const canWriteQuotes = !IS_COMMERCIAL_DEPLOYMENT || canWriteWorkspaceModule(user, 'quotations');
  const canUseTemplates = !IS_COMMERCIAL_DEPLOYMENT || (user?.workspaceRole || user?.workspace?.role) !== 'staff';
  const fullAccess = hasFullModuleAccess(user);
  const canDeleteQuote = canDeleteWorkspaceModule(user, 'quotations');
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const mail = useWorkspaceData([hasModuleAccess(user, 'email') ? '/api/studio/email/status' : null]);
  const emailConfigured = mail.data[0]?.configured === true;
  const { data: quoteData, loading, error, reload } = useWorkspaceData(['/api/studio/quotations']);
  const leadLookup = useWorkspaceData([hasModuleAccess(user, 'enquiries') ? '/api/leads' : null]);
  const studioLookup = useWorkspaceData(['/api/studio/settings']);
  const templateLookup = useWorkspaceData([canUseTemplates ? '/api/studio/quote-templates' : null]);
  const contactLookup = useWorkspaceData([hasModuleAccess(user, 'contacts') ? '/api/contacts' : null]);
  const projectLookup = useWorkspaceData([hasModuleAccess(user, 'projects') ? '/api/studio-projects' : null]);
  const [quotes = emptyRecords] = quoteData;
  const [leads = emptyRecords] = leadLookup.data;
  const [settings = emptySettings] = studioLookup.data;
  const [templates = emptyRecords] = templateLookup.data;
  const templateCap = templateLimit(user?.workspace);
  const [contacts = emptyRecords] = contactLookup.data;
  const [projects = emptyRecords] = projectLookup.data;
  const wantedStatus = searchParams.get('status');
  const filter = QUOTATION_STATUSES.includes(wantedStatus) ? wantedStatus : 'All';
  const wantedSort = searchParams.get('sort');
  const sort = ['deadline', 'amount'].includes(wantedSort) ? wantedSort : 'newest';
  const search = searchParams.get('search') || '';
  const quoteParams = (currentParams, updates = {}) => {
    const next = new URLSearchParams(currentParams);
    for (const key of quoteRouteKeys) next.delete(key);
    for (const [key, value] of Object.entries(updates)) if (value) next.set(key, value);
    return next;
  };
  const updateRegister = updates => setSearchParams(currentParams => {
    const next = quoteParams(currentParams);
    for (const [key, value] of Object.entries(updates)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    return next;
  }, { replace: true, preventScrollReset: true });
  const closeQuoteRoute = () => setSearchParams(currentParams => quoteParams(currentParams), { replace: true, preventScrollReset: true });
  const quoteLink = id => ({ pathname: '/admin/quotations', search: '?' + quoteParams(searchParams, { quote: id }) });
  const quotePresets = useMemo(() => quotePresetsWithDefaults(settings.quotePresets), [settings.quotePresets]);
  const [current, setCurrent] = useState(null),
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { setIsFocusMode } = useOutletContext();
  const quoteSurface = useRef(null);
  const returnTarget = useRef(null);
  const fullscreen = mode !== 'list';
  useLayoutEffect(() => {
    if (!fullscreen) return;
    setIsFocusMode(true);
    return () => setIsFocusMode(false);
  }, [fullscreen, setIsFocusMode]);
  useEffect(() => {
    quoteSurface.current?.focus({ preventScroll: true });
  }, [mode]);
  useEffect(() => {
    if (mode !== 'list') {
      // The register unmounts while editing. Remember a stable row ID, not its DOM node.
      returnTarget.current ??= searchParams.get('quote') || 'new';
    } else if (returnTarget.current && !loading) {
      const row = document.getElementById('quote-list-' + returnTarget.current);
      const origin = row?.querySelector('a') || document.getElementById('new-quotation');
      origin?.focus({ preventScroll: true });
      origin?.scrollIntoView({ block: 'nearest' });
      returnTarget.current = null;
    }
  }, [mode, loading, searchParams]);
  const settingsSection = useRef(null);
  const usesTopbarSearch = useWorkspaceModuleSearch({
    label: 'Search quotes',
    query: search,
    onChange: value => updateRegister({ search: value }),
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
    setSettingsOpen(false);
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
            remindersEnabled: canRemind ? snapshot.remindersEnabled : undefined,
            reminderDays: canRemind ? snapshot.reminderDays : undefined,
            autoCreateInvoice: hasModuleAccess(user, 'invoices') && snapshot.autoCreateInvoice,
            autoCreateDeliveryTasks: canManageDeliveryTasks ? snapshot.autoCreateDeliveryTasks : undefined,
            status: snapshot.status === "Sent" ? "Draft" : snapshot.status,
            revision: record?.revision,
          });
        if (generation !== generationRef.current) throw stale();
        lastSavedVersion.current = version;
        if (!record) {
          setSearchParams(currentParams => quoteParams(currentParams, { quote: result._id }), { replace: true });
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
    setSettingsOpen(false);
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
    setSettingsOpen(false);
    setMode("list");
    setCurrent(null);
    currentRef.current = null;
    setActionMenu(false);
    setDeletedItem(null);
    closeQuoteRoute();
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
  const linkedInvoiceNumber = current?.invoiceId?.documentNumber || current?.invoiceId?.invoiceNumber;
  const nextStep = IS_COMMERCIAL_DEPLOYMENT ? quoteNextStep({
    status: status(current || form), totalPaise: total, hasInvoice: Boolean(invoiceId), linkRevoked: Boolean(current?.linkRevokedAt),
    canSeeInvoices, invoicePending, canShare: fullAccess && canWriteQuotes, editing: canWriteQuotes && mode === 'editor', readOnly: !canWriteQuotes,
  }) : null;
  const phoneEditor = phone && mode === 'editor';
  const quoteReference = current ? `Quote #${quoteNumber(current)}` : 'New quote';
  const guidance = <DocumentNextStep step={nextStep} compact={mode === "editor"}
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
        closeQuoteRoute();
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
  const preview = () => {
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
    const openPreview = q => {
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
      navigate(path, { state: { returnToQuote: true, registerSearch: quoteLink(q._id).search } });
    };
    // A saved quote opens synchronously. Entering the loading state here
    // would disable the button and lose keyboard focus in the original tab.
    if (!dirty && currentRef.current) return openPreview(currentRef.current);
    return saveDraft().then(openPreview, () => {
      // The editor already shows save errors.
      tab?.close();
    });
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
      {templates.length >= templateCap ? (
        <button aria-haspopup="dialog" onClick={() => requestUpgrade('quoteTemplates', { used: templates.length })}>
          Save as template <PlanBadge feature="quoteTemplates" workspace={user?.workspace} used={templates.length} />
        </button>
      ) : (
        <button
          onClick={() => {
            setModalValue(form.title);
            setModal("template");
            setActionMenu(false);
          }}
        >
          Save as template
        </button>
      )}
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
      remindersEnabled: canRemind && !!t.remindersEnabled,
      reminderDays: t.reminderDays || [3, 7, 14, 21, 30],
      design: t.design || formRef.current.design,
      validUntil: addDocumentDays(quotationDefaults(settings, clock).issueDate, t.validityDays ?? settings.quotationValidityDays ?? 14),
    };
    setDraft(f);
  };
  useEffect(() => {
    const request = new URLSearchParams(location.search);
    const params = new URLSearchParams();
    for (const key of quoteRouteKeys) if (request.has(key)) params.set(key, request.get(key));
    const signature = params.toString();
    if (!signature) {
      prefilled.current = '';
      return;
    }
    if (prefilled.current === signature) return;
    const quoteId = params.get('quote');
    const templateId = params.get('template');
    const hasLinkedRecords = params.has('contact') || params.has('project');
    const settingsPending = navigator.onLine && (studioLookup.loading || studioLookup.error);
    if (quoteId ? loading || error : settingsPending ||
      (templateId && (templateLookup.loading || templateLookup.error)) ||
      (hasLinkedRecords && (contactLookup.loading || projectLookup.loading ||
        (params.has('contact') && contactLookup.error) || (params.has('project') && projectLookup.error)))) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      prefilled.current = signature;
      if (quoteId) {
        if (quoteId === currentRef.current?._id) return;
        const quote = quotes.find(record => record._id === quoteId);
        if (quote) {
          loadQuote(quote);
          if (!canWriteQuotes || quote.status !== 'Draft') setMode('detail');
        }
        return;
      }
      if (!canWriteQuotes) return;
      if (params.get('new') === '1' || (params.has('contact') && !templateId)) {
        const fields = defaultForm(settings);
        const { contact, projectId } = documentClientContext(params, projects, contacts);
        if (contact) Object.assign(fields, { contactId: contact._id, clientName: [contact.firstName, contact.lastName].filter(Boolean).join(' '), email: contact.email });
        fields.studioProjectId = projectId;
        setDraft(fields);
        setMode('wizard');
        return;
      }
      const template = templates.find(record => record._id === templateId);
      if (template) {
        formRef.current = defaultForm(settings);
        applyTemplate(template);
        setMode('wizard');
        setStep(1);
      }
    });
    return () => { active = false; };
    // Document identity and the availability of linked records drive initialization.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search, quotes, loading, error, settings, studioLookup.loading, studioLookup.error, templates, templateLookup.loading,
    templateLookup.error, contacts, projects, contactLookup.loading, contactLookup.error, projectLookup.loading, projectLookup.error, canWriteQuotes]);
  const { rows, counts } = buildQuotationRegister(quotes, { query: search, status: filter, sort, now: clock });
  const startNewQuote = () => setSearchParams(currentParams => quoteParams(currentParams, { new: '1' }), { replace: true });
  const requestedQuote = searchParams.get('quote');
  const missingQuote = Boolean(requestedQuote && !loading && !error && !quotes.some(quote => quote._id === requestedQuote));
  const draftRequested = searchParams.get('new') === '1' || searchParams.has('template') || (!requestedQuote && searchParams.has('contact'));
  const draftLookupFailure = draftRequested && !requestedQuote ? [
    [navigator.onLine, studioLookup, 'Studio quote defaults could not be loaded.'],
    [searchParams.has('template'), templateLookup, 'The requested template could not be loaded.'],
    [searchParams.has('contact'), contactLookup, 'The client for this quote could not be loaded.'],
    [searchParams.has('project'), projectLookup, 'The project for this quote could not be loaded.'],
  ].find(([needed, lookup]) => needed && lookup.error) : undefined;
  const showDeleteQuote = canDeleteQuote && current?._id;
  const quoteActionsMenu = canWriteQuotes && (fullAccess || showDeleteQuote) && (
    <WorkspaceActionMenu label="Actions" triggerVariant="secondary" phoneIcon={mode === "editor" ? Ellipsis : undefined}
      phoneMenuClassName={mode === "editor" ? "document-phone-menu" : undefined} className="qw-menu document-actions-menu"
      menuClassName="qw-dropdown qw-editor-action-menu" open={actionMenu} onOpenChange={setActionMenu} disabled={busy}
      phoneItems={fullAccess && mode === 'editor' && <>
        <button onClick={() => saveDraft().catch(() => {})}><Save size={15} aria-hidden="true" />Save to studio</button>
        <button aria-haspopup="dialog" onClick={prepareSend}><Mail size={15} aria-hidden="true" />Email quote</button>
      </>}>
      {actionItems()}
      {showDeleteQuote && <button type="button" className="studio-document-destructive" aria-haspopup="dialog"
        onClick={() => { setActionMenu(false); setModal("delete"); }}>Delete quote</button>}
    </WorkspaceActionMenu>
  );
  const changesPending = current?.status === 'Sent' && !!current.changeRequestedRevision && current.changeRequestedRevision === current.revision;
  const changeReview = !!current?.changeRequestedRevision && <QuoteChangeReview
    key={current._id + ':' + current.changeRequestedRevision} quote={current} canEdit={canWriteQuotes} />;
  const editorActions = (mode === 'editor' || mode === 'detail') && (
    <div className="qw-header-actions qw-quotation-toolbar document-editor-actions" data-layout={mode === "detail" && invoiceId && nextStep?.action !== "invoice" ? "with-invoice" : mode}>
      {mode === "editor" ? (
        <>
          <StudioButton type="button" className={fullAccess ? "document-action-desktop" : undefined} data-document-action="save" variant="secondary" icon={Save} aria-label="Save to studio" disabled={busy}
            onClick={() => saveDraft().catch(() => {})}>Save to studio</StudioButton>
          {fullAccess && <StudioButton type="button" className="document-action-phone" data-document-action="share" variant="primary" icon={Share}
            aria-label="Share quote link" aria-haspopup="dialog" disabled={busy} onClick={openClientLink} loadingLabel="Preparing client link">Share</StudioButton>}
          <StudioButton type="button" data-document-action="preview" icon={Eye} disabled={busy}
            onClick={preview} loadingLabel="Preparing preview">Preview</StudioButton>
          {quoteActionsMenu}
          {fullAccess && <StudioButton type="button" className="document-action-desktop" data-document-action="email" variant="primary" icon={Mail} aria-label="Email quote" disabled={busy}
            onClick={prepareSend} loadingLabel="Preparing email">Email quote</StudioButton>}
          <StudioButton type="button" className="document-action-phone" data-document-action="design" icon={Palette}
            aria-haspopup="dialog" disabled={busy} onClick={() => setDesignOpen(true)}>Edit design</StudioButton>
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
          <StudioButton type="button" icon={Eye} data-document-action="preview" disabled={busy} onClick={preview} loadingLabel="Preparing preview">View quote</StudioButton>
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
  );
  const editorSettings = mode === 'editor' && (
    <div className={"quote-builder-settings document-builder-settings" + (phoneEditor ? " document-editor-sidebar" : "")}
      hidden={phoneEditor && !settingsOpen} id="quote-builder-settings" ref={settingsSection} tabIndex={-1}>
      <DocumentSettingsPanel title="Quote settings" onReveal={() => setSettingsOpen(true)}>
        <DocumentSettingsGroup title="Client">
          <div className="qw-client">
            <span aria-hidden="true">{form.clientName?.trim()?.[0]?.toLocaleUpperCase()}</span>
            <div>
              <strong>{form.clientName || 'No client selected'}</strong>
              {form.email && <small>{form.email}</small>}
            </div>
            <StudioButton type="button" variant="ghost"
              aria-label="Change client"
              onClick={() => {
                setMode("wizard");
                setStep(1);
              }}
            >
              Change
            </StudioButton>
          </div>
        </DocumentSettingsGroup>
        <DocumentSettingsGroup title="Dates & expiry">
          <Field label="Quote date">
            <input type="date" value={form.issueDate || ''} onChange={(e) => change("issueDate", e.target.value)} />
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
                aria-describedby="quote-expiry-help"
                type="date"
                value={form.validUntil || ''}
                onChange={(e) => change("validUntil", e.target.value)}
              />
              <small id="quote-expiry-help">Clients can accept until 11:59 pm IST on this date.</small>
            </Field>
          )}
        </DocumentSettingsGroup>
        <DocumentSettingsGroup title="Reminders">
          {!canRemind ? <PlanLock feature="quoteReminders">Quote follow-ups</PlanLock> : <>
          <div className="qw-reminder-summary">
            <div><strong>Email reminders</strong><p>{reminderSummary}</p></div>
            <StudioButton type="button" variant="ghost" aria-label={remindersOpen ? 'Close reminder settings' : 'Edit email reminders'} aria-expanded={remindersOpen} aria-controls="quote-reminder-options"
              onClick={() => setRemindersOpen(open => !open)}>{remindersOpen ? 'Done' : 'Edit'}</StudioButton>
          </div>
          <div id="quote-reminder-options" className="qw-reminder-options" hidden={!remindersOpen}><Toggle
            label={IS_COMMERCIAL_DEPLOYMENT ? "Enable quote reminders" : "Enable email reminders"}
            checked={form.remindersEnabled}
            onChange={(v) => change("remindersEnabled", v)}
          />
          {form.remindersEnabled && (
            <fieldset className="qw-check-list">
              <legend>Send on</legend>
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
            </fieldset>
          )}
          {form.remindersEnabled && <p>These days apply to email reminders after sharing. {IS_COMMERCIAL_DEPLOYMENT && 'WhatsApp can also follow up once after 48 hours when enabled for a client who opted in. '}Reminders stop after acceptance or expiry.</p>}
          </div>
          </>}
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
          <StudioButton type="button" className="document-action-desktop" variant="outline" fullWidth onClick={() => setDesignOpen(true)}>
            Edit document design
          </StudioButton>
        </DocumentSettingsGroup>
      </DocumentSettingsPanel>
    </div>
  );
  const editorTools = mode === 'editor' && (
    <DocumentRunningTotal
      documentName="Quote" amount={rupees(total / 100)}
      summaryRef={summaryHeading} settingsRef={settingsSection}
      phone={phoneEditor} settingsOpen={settingsOpen} setSettingsOpen={setSettingsOpen}
    />
  );
  return (
    <div className={'qw-page' + (mode === 'list' ? ' qw-list-workspace document-register-page' : '')}>
      {mode === 'list' && <QuotationRegister
        rows={rows} counts={counts} search={search} filter={filter} sort={sort} topbarSearch={usesTopbarSearch}
        loading={loading} error={error} missingQuote={missingQuote} draftContextError={draftLookupFailure?.[2]}
        onChange={updateRegister} onClear={() => updateRegister({ search: '', status: '' })} onRetry={reload} onRetryDraftContext={draftLookupFailure?.[1].reload}
        onNew={startNewQuote} canWrite={canWriteQuotes} canUseTemplates={canUseTemplates} quoteLink={quoteLink} />}
      {mode === "wizard" && (
        <QuoteSetup step={step} editing={Boolean(current)} offline={offline}
          onExit={current ? () => setMode('editor') : close}>
          {step === 0 ? (
            <div className="quote-setup-start">
              <StudioButton type="button" variant="primary" icon={Plus} onClick={() => {
                setDraft({
                  ...defaultForm(settings),
                  clientName: form.clientName,
                  email: form.email,
                  lead: form.lead,
                  contactId: form.contactId,
                  studioProjectId: form.studioProjectId,
                });
                setMode('wizard');
                setStep(1);
              }}>Blank quote</StudioButton>
              {canUseTemplates && <section className="quote-setup-templates" aria-labelledby="quote-setup-templates-heading">
                <h2 id="quote-setup-templates-heading">Templates</h2>
                {templateLookup.error ? <WorkspaceError error={templateLookup.error} retry={templateLookup.reload} />
                  : templateLookup.loading && !templates.length ? <p className="studio-muted" role="status">Loading templates…</p>
                  : templates.length ? <ul>
                    {templates.map(template => (
                      <li key={template._id}>
                        <StudioButton type="button" variant="outline" trailingIcon={ArrowUpRight} onClick={() => {
                          applyTemplate(template);
                          setMode('wizard');
                          setStep(1);
                        }}>{template.name}</StudioButton>
                      </li>
                    ))}
                  </ul>
                    : <p className="studio-muted">Saved templates will appear here.</p>}
              </section>}
            </div>
          ) : (
            <form className="quote-setup-client-form" onSubmit={async event => {
              event.preventDefault();
              if (busy || !form.clientName?.trim() || !form.email?.trim()) return;
              setMode('editor');
              try {
                await saveDraft();
              } catch {
                /* The editor shows the save error and keeps the entered details. */
              }
            }}>
              {(hasModuleAccess(user, 'contacts') || hasModuleAccess(user, 'enquiries')) && <div className="quote-setup-wide">
                <Field label="Client record">
                  <StudioSelect title="Client record" value={form.lead || form.contactId || ''} onChange={event => {
                    const id = event.target.value;
                    const contact = contacts.find(row => row._id === id);
                    const enquiry = leads.find(row => row._id === id);
                    if (contact) {
                      if (form.contactId !== contact._id) {
                        const linked = projects.filter(project => projectIncludesClient(project, contact._id));
                        change('studioProjectId', linked.length === 1 ? linked[0]._id : '');
                      }
                      change('lead', '');
                      change('contactId', contact._id);
                      change('clientName', [contact.firstName, contact.lastName].filter(Boolean).join(' '));
                      change('email', contact.email || '');
                    } else if (enquiry) {
                      change('contactId', enquiry.contactId?._id || enquiry.contactId || '');
                      change('studioProjectId', enquiry.studioProjectId?._id || enquiry.studioProjectId || '');
                      change('lead', enquiry._id);
                      change('clientName', enquiry.name || '');
                      change('email', enquiry.email || '');
                    } else if (!id) {
                      change('lead', '');
                      change('contactId', '');
                      change('studioProjectId', '');
                    }
                  }}>
                    <option value="">Enter details manually</option>
                    {Boolean(form.lead || form.contactId) && ![...contacts, ...leads].some(record => record._id === (form.lead || form.contactId))
                      && <option value={form.lead || form.contactId}>Current client record</option>}
                    {contacts.length > 0 && <optgroup label="Contacts">
                      {contacts.map(contact => <option key={contact._id} value={contact._id}>{[contact.firstName, contact.lastName].filter(Boolean).join(' ')}</option>)}
                    </optgroup>}
                    {leads.length > 0 && <optgroup label="Enquiries">
                      {leads.map(enquiry => <option key={enquiry._id} value={enquiry._id}>{enquiry.name}</option>)}
                    </optgroup>}
                  </StudioSelect>
                </Field>
                {contactLookup.error && <WorkspaceError error={contactLookup.error} retry={contactLookup.reload} />}
                {leadLookup.error && <WorkspaceError error={leadLookup.error} retry={leadLookup.reload} />}
                {(contactLookup.loading || leadLookup.loading) && <p className="studio-muted" role="status">Loading client records…</p>}
              </div>}
              {canUseTemplates && !current && form.lead && !templateLookup.error &&
                form.items?.length === 1 && JSON.stringify(form.items[0]) === JSON.stringify(blankItem()) &&
                <QuoteSuggestion lead={leads.find(lead => lead._id === form.lead)} templates={templates}
                  onUse={template => {
                    applyTemplate(template);
                    setMode('wizard');
                    setStep(1);
                    toast.success('Template applied. Review the quote before sharing.');
                  }} />}
              <Field label="Client name">
                <input autoComplete="name" value={form.clientName || ''} onChange={event => change('clientName', event.target.value)} required />
              </Field>
              <Field label="Email">
                <input type="email" autoComplete="email" value={form.email || ''} onChange={event => change('email', event.target.value)} required />
              </Field>
              {form.contactId && hasModuleAccess(user, 'projects') && <div className="quote-setup-wide">
                <Field label="Project">
                  <StudioSelect title="Project" value={form.studioProjectId || ''} onChange={event => change('studioProjectId', event.target.value)}>
                    <option value="">Select a project</option>
                    {form.studioProjectId && !projects.some(project => String(project._id) === form.studioProjectId && projectIncludesClient(project, form.contactId))
                      && <option value={form.studioProjectId}>{linkedProjectName}</option>}
                    {projects.filter(project => projectIncludesClient(project, form.contactId))
                      .map(project => <option value={project._id} key={project._id}>{project.name}</option>)}
                  </StudioSelect>
                  <small>Link the quote to a project so you can find it there later.</small>
                </Field>
                {projectLookup.error && <WorkspaceError error={projectLookup.error} retry={projectLookup.reload} />}
                {projectLookup.loading && <p className="studio-muted" role="status">Loading projects…</p>}
              </div>}
              <footer className="quote-setup-actions quote-setup-wide">
                {!current && <StudioButton type="button" variant="ghost" icon={ArrowLeft} onClick={() => setStep(0)}>Back</StudioButton>}
                <StudioButton type="submit" variant="primary" disabled={busy || !form.clientName?.trim() || !form.email?.trim()}>
                  {current ? 'Return to quote' : 'Continue to quote'}
                </StudioButton>
              </footer>
            </form>
          )}
        </QuoteSetup>
      )}
      {(mode === "editor" || mode === "detail") && (
        <div ref={quoteSurface} tabIndex={-1} className={'qw-fullscreen document-editor-shell quote-document-editor' + (mode === 'editor' ? ' qw-quote-editor quote-builder' : '')}>
          <header className="qw-doc-header document-editor-header">
            <button type="button" className="document-editor-back" aria-label="Back to quotes" onClick={close}>
              <ArrowLeft size={18} aria-hidden="true" />
            </button>
            <div className="qw-quote-identity document-editor-identity">
              <div className="document-editor-heading">
                <h1>{quoteReference}</h1>
                <span className="qw-badge document-status-chip">{status(current || { status: "Draft" })}</span>
              </div>
              <div className="document-editor-meta">
                {form.studioProjectId ? (
                  <Link to={`/admin/studio-projects/${form.studioProjectId}`}>{linkedProjectName}</Link>
                ) : mode === "detail" && form.title && <span>{form.title}</span>}
                <small className="qw-save-state" role="status" aria-live="polite">{saveState}</small>
              </div>
            </div>
            {phoneEditor ? editorTools : editorActions}
          </header>
          {saveError && (
            <p className="qw-error" role="alert">
              {saveError} <HelpWithError recordId={current?._id} />
            </p>
          )}
          {mode === "editor" ? (
            <div className="qw-editor">
              {phoneEditor && editorSettings}
              <section className="qw-editor-scroll" aria-label="Quote content">
                {needsDraftRecovery && <OfflineDraftStatus draft={offline} compact/>}
                <div className="qw-paper">
                  {changeReview}
                  {IS_COMMERCIAL_DEPLOYMENT && !needsDraftRecovery && !changesPending && guidance}
                  <section className="document-editor-panel document-title-panel" aria-label="Quote details">
                    <Field label="Quote title">
                      <DocumentTextarea
                        className="qw-title"
                        aria-label="Quote title"
                        rows={1}
                        singleLine
                        value={form.title}
                        onChange={title => change("title", title)}
                      />
                      <Pencil className="document-title-edit" size={15} aria-hidden="true" />
                    </Field>
                    {(form.clientName || linkedProject) && (
                      <dl className="quote-builder-context">
                        {form.clientName && <div><dt>Client</dt><dd>{form.clientName}</dd></div>}
                        {linkedProject?.type && <div><dt>Event</dt><dd>{linkedProject.type}</dd></div>}
                        {linkedProject?.location && <div><dt>Location</dt><dd>{linkedProject.location}</dd></div>}
                        {linkedProject?.startDate && <div><dt>Event date</dt><dd>
                          {formatQuoteDay(linkedProject.startDate)}
                          {linkedProject.endDate && formatQuoteDay(linkedProject.startDate) !== formatQuoteDay(linkedProject.endDate) && ` – ${formatQuoteDay(linkedProject.endDate)}`}
                        </dd></div>}
                      </dl>
                    )}
                  </section>
                  <QuoteItemsEditor
                    items={form.items} presets={quotePresets} descriptionLimit={itemDescriptionLimit}
                    deletedItem={deletedItem} onUndo={undoDeleteItem} onDismissUndo={() => setDeletedItem(null)}
                    onChange={updateItem} onReorder={reorder} onDelete={deleteItem}
                    onAdd={() => { setDeletedItem(null); change("items", [...form.items, blankItem()]); }}
                    onDuplicate={index => {
                      setDeletedItem(null);
                      change("items", [...form.items.slice(0, index + 1), { ...form.items[index] }, ...form.items.slice(index + 1)]);
                    }}
                  />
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
              <aside className="qw-settings document-editor-sidebar quote-builder-rail" aria-label={phoneEditor ? "Quote summary" : "Quote summary and settings"}>
                <section className="document-builder-summary" aria-labelledby="quote-summary-heading">
                  <h2 id="quote-summary-heading" ref={summaryHeading} tabIndex={-1}><ReceiptText className="document-section-icon" size={19} aria-hidden="true" />Quote summary</h2>
                  <DocumentBuilderTotals
                    documentName="Quote" formatMoney={rupees}
                    subtotal={subtotal} discount={discountPaise} tax={tax} taxRateBps={form.taxRateBps} total={total}
                    onDiscount={() => {
                      setDiscount({ type: form.discountType, value: form.discountValue });
                      setModal("discount");
                    }}
                    onTax={() => {
                      setModalValue(form.taxRateBps / 100);
                      setModal("tax");
                    }}
                  />
                  <div className="quote-builder-validity">
                    <CalendarDays size={16} aria-hidden="true" />
                    <span>Acceptance deadline</span>
                    <strong>{form.expiryEnabled && form.validUntil ? formatStudioDate(form.validUntil, {}, 'UTC') : "No deadline"}</strong>
                  </div>
                  {fullAccess && <div className="quote-builder-sharing document-action-desktop">
                    <h3>Client Smart Link</h3>
                    <StudioButton type="button" variant="outline" icon={Link2} disabled={busy}
                      onClick={openClientLink} loadingLabel="Preparing client link">Share link</StudioButton>
                  </div>}
                </section>
                {!phoneEditor && editorSettings}
              </aside>
            </div>
          ) : (
            <section className="qw-detail quote-saved-workspace" aria-label="Saved quotation">
              {changeReview}
              {IS_COMMERCIAL_DEPLOYMENT && !changesPending && guidance}
              <div className="quote-saved-grid">
                <section className="quote-saved-summary" aria-label="Quote details">
                  <div className="quote-saved-total">
                    <div><span>Client</span><strong>{form.clientName || 'Client to be confirmed'}</strong></div>
                    <div><span>Quote total</span><strong>{rupees(current.totalPaise / 100)}</strong></div>
                  </div>
                  <dl className="quote-saved-facts">
                    <div><dt>Quote number</dt><dd>{quoteNumber(current)}</dd></div>
                    <div><dt>Issued</dt><dd>{formatQuoteDay(form.issueDate)}</dd></div>
                    <div><dt>Accept by</dt><dd>{form.expiryEnabled && form.validUntil ? formatQuoteDay(form.validUntil) : 'No deadline'}</dd></div>
                    <div><dt>Reminders</dt><dd>{!form.remindersEnabled ? 'Off' : current.status === 'Accepted' ? 'Stopped' : canRemind ? 'On' : 'Paused'}</dd></div>
                    {form.studioProjectId && hasModuleAccess(user, 'projects') && (
                      <div><dt>Project</dt><dd><Link to={'/admin/studio-projects/' + form.studioProjectId}>{linkedProjectName}</Link></dd></div>
                    )}
                    {invoiceId && (!IS_COMMERCIAL_DEPLOYMENT || canSeeInvoices) && (
                      <div><dt>Invoice</dt><dd>
                        {invoicePending ? 'Preparing' : IS_COMMERCIAL_DEPLOYMENT
                          ? linkedInvoiceNumber || 'Linked'
                          : <Link to={'/admin/invoices/' + invoiceId}>View invoice</Link>}
                      </dd></div>
                    )}
                    {canManageDeliveryTasks && form.autoCreateDeliveryTasks && ['Accepted', 'Sent'].includes(current.status) && (
                      <div className="quote-saved-wide">
                        <dt>Automatic delivery tasks</dt>
                        <dd>{current.deliveryTasksCreatedAt ? 'Created'
                          : !form.softCopyDeliverables?.length ? 'Select soft copies'
                            : !hasDeliveryProject ? 'Project link needed'
                              : current.acceptedAt ? 'Waiting for production' : 'Waiting for acceptance'}</dd>
                      </div>
                    )}
                  </dl>
                  {canWriteQuotes && !current.acceptedAt && current.status !== 'Accepted' && (
                    <StudioButton type="button" variant="outline" icon={Pencil}
                      onClick={() => { setModalValue(form.documentNumber || ''); setModal('number'); }}>
                      Edit quote number
                    </StudioButton>
                  )}
                </section>
                <div className="qw-read-paper quote-saved-document">
                  <QuoteReadDocument quote={current} settings={settings} />
                </div>
                <QuoteActivity quote={current} />
              </div>
            </section>
          )}
          {mode === 'editor' && (phoneEditor ? <footer className="document-editor-dock" aria-label="Quote actions">{editorActions}</footer> : editorTools)}
          {designOpen && (
            <OperationsModal title="Quotation design" description="Choose how this document appears to your client." onClose={() => setDesignOpen(false)}
              footer={<>
                <StudioButton type="button" variant="secondary" onClick={preview}>Preview Quote</StudioButton>
                <StudioButton type="button" variant="primary" onClick={() => setDesignOpen(false)}>Done</StudioButton>
              </>}>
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
            </div></OperationsModal>
          )}
        </div>
      )}
      {mode === "send" && (
        <div ref={quoteSurface} tabIndex={-1} className="qw-fullscreen">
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
                    message: `Hi ${current.clientName},\n\nYour quote is ready to review.${current.expiryEnabled !== false && current.validUntil ? ` Please review and accept by ${formatQuoteDay(current.validUntil)}.` : ' Please review it using the client link below.'}\n\nThanks,\n${settings.studioName || "TEAM ALPHA"}`,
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
                  {saveError} <HelpWithError recordId={current?._id} />
                </p>
              )}
            </section>
            <details className="document-email-preview-wrap" open><summary>Email preview</summary><section className="qw-email-preview">
              <img src={resolveStudioImage(current?.issuer?.logoUrl || settings.logoUrl || TEAM_ALPHA_LOGO, API_BASE_URL)} alt="Team Alpha" />
              <div>
                Your quote is ready for review
                <strong>Quote #{quoteNumber(current)}</strong>
                {current.expiryEnabled !== false && current.validUntil && (
                  <span>Accept by {formatQuoteDay(current.validUntil)}</span>
                )}
              </div>
              <p>{email.message}</p>
              <span className="document-email-example-button">REVIEW QUOTE</span>
              <small>{settings.studioName || "TEAM ALPHA"}</small>
            </section></details>
          </div>
        </div>
      )}
      {modal === "delete" && showDeleteQuote && (
        <RecordDeleteDialog kind="quote" record={current} label={quoteReference}
          blocked={deviceDraftBlock(offline) || ((dirty || saving || busy) && "Save your changes to the studio before deleting this quote.")}
          onClose={() => setModal("")}
          onDeleted={() => {
            if (offline.isCurrent) offline.clear().catch(() => toast("Review the remaining device copy in Offline drafts."));
            setModal("");
            close();
            reload();
          }}>
          {offline.isCurrent && <p>The matching backup on this device will also be removed.</p>}
        </RecordDeleteDialog>
      )}
      {modal && modal !== "delete" && (
        <OperationsModal
          className={["discount", "tax"].includes(modal) ? "document-adjustment-dialog" : undefined}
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
                {modal === "link" ? "Done" : modal === "cancel" ? "Keep quote" : "Cancel"}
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
                          closeQuoteRoute();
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
                        if (modal === "template") {
                          await workspaceRequest(
                            "post",
                            "/api/studio/quote-templates",
                            {
                              ...form,
                              remindersEnabled: canRemind ? form.remindersEnabled : undefined,
                              reminderDays: canRemind ? form.reminderDays : undefined,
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
                          templateLookup.reload();
                        }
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
                        if (e.response?.data?.feature === 'quoteTemplates') templateLookup.reload();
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
              <DocumentDiscountType name="quote-discount-type" percent={discount.type === "percent"}
                onChange={percent => setDiscount({ ...discount, type: percent ? "percent" : "amount" })} />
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
