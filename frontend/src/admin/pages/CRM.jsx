import HelpWithError from '../components/common/HelpWithError';
import WorkspaceMotionTitle from '../components/common/WorkspaceMotionTitle';
import { useWorkspaceModuleSearch } from '../components/common/WorkspaceModuleSearch';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../saas/release';
import { useAuth } from '../../context/AuthContext';
import { useRecordCreation } from '../../saas/RecordAllowance';
import { hasModuleAccess } from '../../utils/moduleAccess';
import { canDeleteWorkspaceModule, canWriteWorkspaceModule } from '../../utils/workspaceActions';
import StudioSelect from '../components/common/StudioSelect';
import StudioButton from '../components/common/StudioButton';
import { OperationsError, OperationsModal } from '../components/operations/OperationsUI';
import useReducedStudioMotion from '../components/operations/useReducedStudioMotion';
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import axios from "axios";
import { Plus, Search, ArrowUpRight, RefreshCw, Columns3, List, ListOrdered, X } from "lucide-react";
import toast from "react-hot-toast";
import { invoiceForLead, invoiceDestination } from "../components/operations/invoiceNavigation";
import { EnquirySources } from '../components/studio/EnquirySales';
import { salesQueue, sourceOf } from '../components/studio/enquirySources';
import { hasFeature } from '../../saas/planAccess';
import EnquiryPriorities from './EnquiryPriorities';
import EnquiryFormSettings from '../components/studio/EnquiryFormSettings';
import StudioLeadForm from "../components/studio/StudioLeadForm";
import StudioLeadDetails from "../components/studio/StudioLeadDetails";
import { studioApi, studioAuth, money, leadStatusLabel, mergeLead } from "../components/studio/leadUtils";
import "../studio-crm.css";
import "./studioRecordDesk.css";
import RecordViewSwitch from './RecordViewSwitch';
import { useStudioPreferences } from '../components/common/StudioPreferences';
import { resolveWorkspaceTimezone } from '../../utils/workspaceLocale';
import { useStudioIdentity } from '../../utils/studioIdentity';
import { studioDayKey } from '../../utils/studioTime';
import { buildEnquiryRegister, registerStages } from '../components/studio/enquiryRegisterData';
import './enquiryRegister.css';
import { safeStudioReturn } from '../../utils/studioNavigation';
import { EnquiryList, EnquiryPipeline, EnquiryResultsState } from './EnquiryRecords';
import { enquiryProjectId, enquiryQuoteId, enquiryProjectDestination, enquiryQuoteDestination, enquiryRemovalAction } from '../../utils/enquiryWorkflow';

const quickStageLabels = { All: 'All enquiries', Active: 'Open enquiries', Attention: 'Needs attention' };
const stageLabel = stage => quickStageLabels[stage] || leadStatusLabel(stage);

export function EnquiriesView({ leads = [], loading = false, error = "", query = "", onQuery = () => {}, status = "All", onStatus = () => {}, sort = "newest", onSort = () => {}, onSelect = () => {}, onCreate, onDelete, onRefresh = () => {}, onClearFilters, timezone, navigation = null }) {
  const { user } = useAuth();
  const { meter, guard } = useRecordCreation('enquiries', Boolean(onCreate), leads.length);
  const newEnquiry = guard(onCreate);
  const useTopbarSearch = useWorkspaceModuleSearch({ label: 'Search enquiries', query, onChange: onQuery });
  const reducedMotion = useReducedStudioMotion();
  const [view, setView] = useState(IS_COMMERCIAL_DEPLOYMENT ? 'pipeline' : 'list');
  const finance = hasModuleAccess(user, 'finance');
  const today = studioDayKey(new Date(), timezone);
  const [ownerView, setOwnerView] = useState('all');
  const [source, setSource] = useState('');
  const canAssign = IS_COMMERCIAL_DEPLOYMENT && hasFeature(user?.workspace,'team') && !user?.isPreview;
  const assigned = salesQueue(leads, canAssign ? ownerView : 'all', user?._id || user?.id);
  const scoped = source ? assigned.filter(lead=>sourceOf(lead) === source) : assigned;
  const { filtered, stageCounts, openValue, followUpFor } = buildEnquiryRegister(scoped, { query, status, sort, today, timezone });
  const summaryFilters = ['Active', 'Attention', ...(hasModuleAccess(user, 'projects') ? ['Converted'] : [])];
  const search = query.trim();
  const hasFilters = Boolean(search || source) || status !== 'All' || ownerView !== 'all';
  const clearFilters = () => {
    setOwnerView('all'); setSource('');
    if (onClearFilters) onClearFilters();
    else { onQuery(''); onStatus('All'); }
  };
  return <div className={'studio-enquiries-page' + (IS_COMMERCIAL_DEPLOYMENT ? ' record-enquiries' : '')}>
    <div className="studio-page-heading workspace-register-heading">
      <WorkspaceMotionTitle>Enquiries</WorkspaceMotionTitle>
      <div className="studio-heading-actions workspace-register-actions">
        {IS_COMMERCIAL_DEPLOYMENT && (user?.workspaceRole || user?.workspace?.role) === 'owner' && !user?.isPreview && <EnquiryFormSettings />}
        {hasModuleAccess(user, 'projects') && <Link className="studio-button" to="/admin/studio-projects">View projects <ArrowUpRight size={15} /></Link>}
        {newEnquiry && <button type="button" className="studio-button primary" onClick={newEnquiry}><Plus size={17} />New enquiry</button>}
      </div>
    </div>
    {meter}
    {navigation}
    <div className="enquiry-summary" role="group" aria-label="Enquiry summary">
      {summaryFilters.map(stage => <button type="button" className="enquiry-summary-item" key={stage}
        aria-pressed={status === stage} disabled={loading || Boolean(error)}
        title={stage === 'Attention' ? 'New enquiries and follow-ups due today or earlier' : undefined}
        onClick={() => onStatus(status === stage ? 'All' : stage)}>
        <span className="enquiry-summary-label">{stageLabel(stage)} <ArrowUpRight size={13} aria-hidden="true" /></span>
        <strong>{loading || error ? '—' : stageCounts[stage]}</strong>
      </button>)}
      {finance && <div className="enquiry-summary-item">
        <span className="enquiry-summary-label">Open pipeline value</span>
        <strong>{loading || error ? '—' : money(openValue)}</strong>
      </div>}
    </div>
    {IS_COMMERCIAL_DEPLOYMENT && !!leads.length && !loading && !error &&
      <EnquirySources leads={assigned} canAssign={canAssign} view={ownerView}
        onView={value=>{setOwnerView(value);setSource('');}} source={source} onSource={setSource} />}
    <div className="enquiry-register-toolbar studio-crm-toolbar" role="group" aria-label="Enquiry views and filters">
      {IS_COMMERCIAL_DEPLOYMENT && <RecordViewSwitch value={view} onChange={setView} label="Enquiry view"
        views={[{ id: 'pipeline', label: 'Pipeline', icon: Columns3 }, { id: 'list', label: 'List', icon: List }, { id: 'priorities', label: 'Priorities', icon: ListOrdered }]}
        surfaceSelector=".record-pipeline,.studio-crm-table-scroll,.sx-enquiry-queue" />}
      {!useTopbarSearch && <div className="studio-search studio-crm-search">
        <Search size={18} aria-hidden="true" />
        <input aria-label="Search enquiries" value={query} onChange={event => onQuery(event.target.value)} placeholder="Search enquiries" autoComplete="off" />
        {query && <button type="button" className="studio-crm-clear-search" aria-label="Clear enquiry search" onClick={() => onQuery('')}><X size={16} /></button>}
      </div>}
      <div className="enquiry-filter-controls">
        <StudioSelect aria-label="Filter by enquiry stage" value={status} onChange={event => onStatus(event.target.value)}>
          {registerStages.map(stage => <option key={stage} value={stage}>{stageLabel(stage)} · {stageCounts[stage]}</option>)}
        </StudioSelect>
        {view !== 'priorities' && <StudioSelect aria-label="Sort enquiries" value={sort} onChange={event => onSort(event.target.value)}>
          <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
          <option value="followup">Next follow-up</option><option value="event">Event date</option>
          <option value="name">Client name</option>{finance && <option value="value">Project value</option>}
        </StudioSelect>}
        <button type="button" className="studio-icon-button" aria-label="Refresh enquiries" title="Refresh enquiries" disabled={loading} onClick={onRefresh}>
          <RefreshCw size={17} aria-hidden="true" className={loading ? 'studio-crm-spin' : undefined} />
        </button>
      </div>
    </div>
    <section className="studio-card studio-crm-table-card enquiry-register-results" aria-label="Enquiry results" aria-busy={loading}>
      {error ? <div className="studio-error studio-crm-load-error" role="alert"><p>{error}</p><HelpWithError /><button className="studio-button small" onClick={onRefresh}>Try again</button></div> : loading || !filtered.length ? (
        <EnquiryResultsState loading={loading} hasLeads={leads.length > 0} onClear={clearFilters} onCreate={newEnquiry} />
      ) : view === 'priorities' ? (
        <EnquiryPriorities leads={filtered} all={leads} today={today} timezone={timezone} onSelect={onSelect} />
      ) : view === 'pipeline' ? (
        <EnquiryPipeline leads={filtered} finance={finance} followUpFor={followUpFor} onSelect={onSelect} onDelete={onDelete} />
      ) : (
        <EnquiryList leads={filtered} finance={finance} followUpFor={followUpFor} onSelect={onSelect} onDelete={onDelete} reducedMotion={reducedMotion} />
      )}
      {!loading && !error && <div className="studio-crm-table-footer">
        <span role="status">{hasFilters ? `${filtered.length} of ${leads.length}` : leads.length} {leads.length === 1 ? 'enquiry' : 'enquiries'}
          {status !== 'All' && ` · ${stageLabel(status)}`}{search && ` · “${search}”`}
        </span>
        {hasFilters && (filtered.length > 0 || leads.length === 0) && <button type="button" className="studio-crm-text-link" onClick={clearFilters}>Clear filters</button>}
      </div>}
    </section>
  </div>;
}

export default function CRM() {
  const { user } = useAuth();
  const { identity } = useStudioIdentity();
  const { preferences } = useStudioPreferences();
  const timezone = resolveWorkspaceTimezone(preferences, identity?.timezone || user?.workspace?.timezone);
  const canUpdate = !IS_COMMERCIAL_DEPLOYMENT || canWriteWorkspaceModule(user, 'enquiries');
  const canDelete = canDeleteWorkspaceModule(user, 'enquiries');
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [leads, setLeads] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedLead, setSelectedLead] = useState(null);
  const [workflowBusy, setWorkflowBusy] = useState('');
  const [workflowError, setWorkflowError] = useState('');
  const workflowInFlight = useRef(false);
  const [removal, setRemoval] = useState(null);
  const [removalError, setRemovalError] = useState('');
  const [removing, setRemoving] = useState(false);
  const removalInFlight = useRef(false);
  const requestedLeadId = searchParams.get('lead');
  const activeLead = requestedLeadId ? leads.find(lead => lead._id === requestedLeadId) || (selectedLead?._id === requestedLeadId ? selectedLead : null) : null;
  const returnTo = searchParams.get('returnTo');
  const [leadFormOpen, setShowLeadForm] = useState(false);
  const showLeadForm = leadFormOpen || searchParams.get("new") === "1";
  const searchQuery = searchParams.get('search') || '';
  const requestedStage = searchParams.get('stage');
  const filterStatus = registerStages.includes(requestedStage) ? requestedStage : 'All';
  const changeFilters = changes => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setSearchParams(next, { replace: true });
  };
  const [sortBy, setSortBy] = useState("newest");
  const fetchLeads = () => axios.get(`${studioApi}/api/leads`, studioAuth())
    .then(({ data }) => { setLeads(Array.isArray(data) ? data : []); setError(""); })
    .catch(() => setError("We couldn’t load your enquiries. Please check your connection and try again."))
    .finally(() => setLoading(false));
  const invoicesAllowed = hasModuleAccess(user, 'invoices');
  const fetchInvoices = useCallback(() => invoicesAllowed ? axios.get(`${studioApi}/api/invoices`, studioAuth())
    .then(({ data }) => { setInvoices(Array.isArray(data) ? data : []); })
    .catch(() => {}) : Promise.resolve(), [invoicesAllowed]);
  useEffect(() => { fetchLeads(); fetchInvoices(); }, [fetchInvoices]);

  const updateLead = (next) => {
    setLeads((previous) => previous.map((lead) => lead._id === next._id ? mergeLead(lead, next) : lead));
    setSelectedLead((previous) => previous?._id === next._id ? mergeLead(previous, next) : previous);
  };
  const createLead = (lead) => {
    setLeads(previous => [lead, ...previous.filter(item => item._id !== lead._id)]);
    setSelectedLead(lead);
    setWorkflowError('');
    const next = new URLSearchParams(searchParams);
    next.delete('new'); next.set('lead', lead._id);
    setSearchParams(next, { replace: true });
  };
  const closeLeadForm = () => { setShowLeadForm(false); if (searchParams.has("new")) { const next = new URLSearchParams(searchParams); next.delete("new"); setSearchParams(next, { replace: true }); } };
  const reviewRemoval = lead => {
    if (!canDelete || removalInFlight.current) return;
    const action = enquiryRemovalAction(lead);
    if (!action) return;
    setRemoval({ lead, archive: action === 'archive' });
    setRemovalError('');
  };
  const closeRemoval = () => {
    if (removalInFlight.current) return;
    setRemoval(null);
    setRemovalError('');
  };
  const confirmRemoval = async () => {
    if (!canDelete || !removal || removalInFlight.current) return;
    const { lead, archive } = removal;
    const path = `${studioApi}/api/leads/${encodeURIComponent(lead._id)}`;
    removalInFlight.current = true;
    setRemoving(true);
    setRemovalError('');
    try {
      if (archive) {
        const { data } = await axios.patch(path, { status: 'Archived' }, studioAuth());
        updateLead(data);
        toast.success('Enquiry archived');
      } else {
        const { data } = await axios.delete(path, studioAuth());
        if (data?.archived) {
          updateLead({ _id: lead._id, status: 'Archived' });
          toast.success('Linked enquiry archived');
        } else {
          setLeads(previous => previous.filter(item => item._id !== lead._id));
          toast.success('Enquiry moved to the Recovery bin');
        }
      }
      if (lead._id === requestedLeadId) closeLead();
      setRemoval(null);
    } catch (failure) {
      setRemovalError(failure.response?.data?.error || failure.response?.data?.msg ||
        (archive ? 'The enquiry could not be archived. Try again.' : 'The enquiry could not be deleted. Try again.'));
    } finally {
      removalInFlight.current = false;
      setRemoving(false);
    }
  };
  const openInvoice = lead => navigate(invoiceDestination(invoices, lead));
  const continueEnquiry = async (lead, action) => {
    if (workflowInFlight.current) return;
    setWorkflowError('');
    if (action === 'project' && enquiryProjectId(lead)) {
      navigate(enquiryProjectDestination(enquiryProjectId(lead))); return;
    }
    if (action === 'quote' && enquiryQuoteId(lead)) {
      navigate(enquiryQuoteDestination({ lead })); return;
    }
    workflowInFlight.current = true;
    setWorkflowBusy(action);
    try {
      const { data } = await axios.post(`${studioApi}/api/leads/${encodeURIComponent(lead._id)}/project`, {}, { ...studioAuth(), timeout: 30000 });
      updateLead(data.lead);
      navigate(action === 'quote' ? enquiryQuoteDestination(data) : enquiryProjectDestination(data.project));
    } catch (error) {
      setWorkflowError(error.response?.data?.error || error.response?.data?.msg || (error.code === 'ECONNABORTED'
        ? 'This request timed out. Retry to safely reopen the same project.'
        : 'The next step could not be opened. Please check your connection and retry.'));
    } finally { setWorkflowBusy(''); workflowInFlight.current = false; }
  };
  const selectLead = lead => {
    setSelectedLead(lead);
    setWorkflowError('');
    const next = new URLSearchParams(searchParams);
    next.set('lead', lead._id);
    setSearchParams(next);
  };
  const closeLead = () => {
    setSelectedLead(null);
    if (returnTo) { navigate(safeStudioReturn(returnTo)); return; }
    const next = new URLSearchParams(searchParams);
    next.delete('lead');
    next.delete('returnTo');
    setSearchParams(next, { replace: true });
  };
  return <div className="studio-crm">
    {requestedLeadId && !loading && !error && !activeLead && <div className="studio-error" role="status"><span>This enquiry is unavailable or has been removed.</span><Link className="studio-button small" to={safeStudioReturn(returnTo)}>Back to overview</Link></div>}
    <EnquiriesView timezone={timezone} leads={leads} loading={loading} error={error} query={searchQuery} onQuery={value => changeFilters({ search: value })} status={filterStatus} onStatus={value => changeFilters({ stage: value === 'All' ? '' : value })} onClearFilters={() => changeFilters({ search: '', stage: '' })} sort={sortBy} onSort={setSortBy} onSelect={selectLead} onCreate={canUpdate ? () => setShowLeadForm(true) : undefined} onDelete={canDelete ? reviewRemoval : undefined} onRefresh={() => { setLoading(true); setError(""); fetchLeads(); }} />
    {canUpdate && showLeadForm && <StudioLeadForm onClose={closeLeadForm} onSaved={createLead} />}
    {activeLead && <StudioLeadDetails key={activeLead._id} timezone={timezone} lead={activeLead} onClose={closeLead} onUpdate={updateLead} onRemove={canDelete ? reviewRemoval : undefined} onGenerateInvoice={hasModuleAccess(user, 'invoices') ? openInvoice : null} existingInvoice={invoiceForLead(invoices, activeLead)} onOpenProject={hasModuleAccess(user, 'projects') ? lead => continueEnquiry(lead, 'project') : null} onPrepareQuote={hasModuleAccess(user, 'quotations') && (hasModuleAccess(user, 'projects') || (IS_COMMERCIAL_DEPLOYMENT && enquiryQuoteId(activeLead))) ? lead => continueEnquiry(lead, 'quote') : null} workflowBusy={workflowBusy} workflowError={workflowError} />}
    {removal && <OperationsModal className="studio-enquiry-remove-overlay"
      title={removal.archive ? 'Archive enquiry' : 'Delete enquiry'}
      description={removal.lead.name} onClose={closeRemoval} busy={removing}
      footer={<>
        <StudioButton type="button" disabled={removing} onClick={closeRemoval}>Cancel</StudioButton>
        <StudioButton type="button" variant={removal.archive ? 'primary' : 'destructive'} loading={removing}
          loadingLabel={removal.archive ? 'Archiving enquiry' : 'Deleting enquiry'}
          disabled={!canDelete} onClick={confirmRemoval}>{removal.archive ? 'Archive enquiry' : 'Delete enquiry'}</StudioButton>
      </>}>
      <p className="studio-muted">{removal.archive ? 'The enquiry will be archived. Its linked records will be kept.' : 'This enquiry will move to the Recovery bin. The studio owner can restore it from Settings → Data.'}</p>
      {removalError && <OperationsError>{removalError}</OperationsError>}
    </OperationsModal>}
  </div>;
}
