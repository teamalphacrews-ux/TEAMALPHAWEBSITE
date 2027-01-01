import { hasModuleAccess } from '../../utils/moduleAccess';
import { canDeleteWorkspaceModule, canWriteWorkspaceModule } from '../../utils/workspaceActions';
import WorkspaceMotionTitle from '../components/common/WorkspaceMotionTitle';
import StudioSelect from '../components/common/StudioSelect';
import { useWorkspaceModuleSearch } from '../components/common/WorkspaceModuleSearch';
import StudioButton from '../components/common/StudioButton';
import { useEffect, useState, useRef } from "react";
import {
  Plus,
  FileText,
  Wallet,
} from "lucide-react";
import toast from "react-hot-toast";
import { Link, useSearchParams } from "react-router-dom";
import { useStudioIdentity } from '../../utils/studioIdentity';
import { deadlineDay, formatStudioDate, studioDayKey, studioTimezone } from '../../utils/studioTime';
import { invoiceDueQueue, invoiceOutstandingBalance } from '../components/finance/duePayments';
import DuePayments from '../components/finance/DuePayments.jsx';
import {
  WorkspaceError,
  WorkspaceSearch,
  WorkspaceEmpty,
} from "../components/operations/WorkspaceUI";
import {
  useWorkspaceData,
  workspaceRequest,
  recordError,
} from "../components/operations/workspaceData";
import FinanceAnalysis from "../components/finance/FinanceAnalysis";
import ExpenseBreakdown from "../components/finance/ExpenseBreakdown";
import { bookingCollections } from "../components/operations/insightData";
import API from '../../utils/apiConfig';
import CrewPayments from '../components/finance/CrewPayments';
import PaymentChecks from '../components/finance/PaymentChecks';
import ProjectProfitability from '../components/finance/ProjectProfitability.jsx';
import { BookingPaymentDialog, FinanceEntryDialog, RemoveExpenseDialog, MatchPaymentDialog } from '../components/finance/FinanceDialogs';
import {useAuth} from '../../context/AuthContext';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../saas/release';
import { hasFeature } from '../../saas/planAccess';
import { PlanLock } from '../../saas/PlanLock';
import AccountCashFlow from '../components/finance/AccountCashFlow';
import FinanceAccountSummary from '../components/finance/FinanceAccountSummary';
import FinanceRecords from './FinanceRecords';
import './financeProductionRefinement.css';
import './financeRegister.css';
const emptyFinanceRows = [];

export default function Finance() {
  const {token,user}=useAuth();
  if (!hasModuleAccess(user, 'finance')) return null;
  const scope = JSON.stringify([user?._id || user?.id, user?.workspace?._id || user?.workspace?.id,
    user?.workspaceRole, user?.moduleAccess, canWriteWorkspaceModule(user, 'finance'), canWriteWorkspaceModule(user, 'invoices')]);
  return <FinanceWorkspace key={scope} user={user} token={token} />;
}

function FinanceWorkspace({ user, token }) {
  const reportsEnabled = hasFeature(user?.workspace, 'financeReports');
  const monthlyEnabled = hasFeature(user?.workspace, 'monthlyAnalytics');
  const canViewBookings = hasModuleAccess(user, 'enquiries');
  const canViewInvoices = hasModuleAccess(user, 'invoices');
  const canReadProjects = hasModuleAccess(user, 'projects');
  const canReadProfitability = reportsEnabled && canReadProjects && canViewBookings && canViewInvoices;
  const canViewCrew = canReadProjects && hasModuleAccess(user, 'crew') && hasModuleAccess(user, 'calendar') &&
    hasFeature(user?.workspace, 'crew');
  const canEditFinance = !IS_COMMERCIAL_DEPLOYMENT || canWriteWorkspaceModule(user, 'finance');
  const canRecordBookings = canViewBookings && canEditFinance;
  const canEditInvoices = canViewInvoices && (!IS_COMMERCIAL_DEPLOYMENT || canWriteWorkspaceModule(user, 'invoices'));
  const canDeleteExpenses = !IS_COMMERCIAL_DEPLOYMENT || canDeleteWorkspaceModule(user, 'finance');
  const [receiptFile,setReceiptFile]=useState(null),[openingReceipt,setOpeningReceipt]=useState('');
  const expenseRequest=useRef(''),saveLock=useRef(false), invoiceStatusLock=useRef(false);
  const [params, setParams] = useSearchParams();
  const financeViews = [
    ...(canViewBookings ? [['bookings', 'Bookings']] : []),
    ...(canViewInvoices ? [['due', 'Due now'], ['invoices', 'Invoices']] : []),
    ['ledger', 'Ledger'],
    ...(canReadProfitability ? [['profitability', 'Profitability']] : []),
  ];
  const requestedView = params.get('view');
  const tab = financeViews.some(([key]) => key === requestedView) ? requestedView : canViewBookings ? 'bookings' : 'ledger';
  const fullWidth = tab === 'due' || tab === 'profitability';
  const query = params.get('search') || '';
  const wantedType = params.get('type');
  const ledgerType = tab === 'ledger' && ['income', 'expense'].includes(wantedType) ? wantedType : 'all';
  const updateFinance = (changes, replace = true) => setParams(current => {
    const next = new URLSearchParams(current);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    return next;
  }, { replace, preventScrollReset: true });
  const setQuery = search => updateFinance({ search });
  const changeView = (view, search = '', type = '') => updateFinance({ view, search, type, new: '' }, false);
  const retained = new URLSearchParams({ view: tab });
  if (query) retained.set('search', query);
  if (ledgerType !== 'all') retained.set('type', ledgerType);
  const invoiceFinanceState = { invoiceFinanceSearch: '?' + retained.toString() };
  const { identity } = useStudioIdentity();
  const timezone = studioTimezone(identity?.timezone);
  const recordDate = value => formatStudioDate(deadlineDay(value, timezone), {}, 'UTC');
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(timer); }, []);
  const financeSource = useWorkspaceData(['/api/studio/finance']);

  const projectSource = useWorkspaceData([canEditFinance && canReadProjects ? '/api/studio-projects' : null]);
  const { leads = emptyFinanceRows, entries = emptyFinanceRows, invoices = emptyFinanceRows,
    matches = emptyFinanceRows } = financeSource.data[0] || {};
  const [projects = emptyFinanceRows] = projectSource.data;
  const { loading, error, reload } = financeSource;
  const canMatch = canRecordBookings && canEditInvoices;
  const byBooking = new Map(), byInvoice = new Map();
  for (const row of matches) {
    if (row.issue) continue;
    byBooking.set(row.bookingId, row);
    byInvoice.set(row.invoiceId, row);
  }
  const [match, setMatch] = useState(null);
  const review = row => {
    if (!canMatch) return;
    setMatch(row);
    setSaveError('');
  };
  const collections = bookingCollections(leads);
  const [entry, setEntry] = useState(undefined),
    [form, setForm] = useState({}),
    [payment, setPayment] = useState(null),
    [busy, setBusy] = useState(false),
    [saveError, setSaveError] = useState(""),
    [updatingInvoice, setUpdatingInvoice] = useState(""),
    [deleting, setDeleting] = useState(null);
  const bookings = leads.filter((lead) => lead.status === "Converted");
  const dueRows = invoiceDueQueue(invoices, now, timezone);
  const paidExpenses = entries.filter(
    (row) => row.type === "expense" && row.status === "Paid",
  );
  const sum = (rows, key) =>
    rows.reduce((total, row) => total + Math.round((Number(row[key]) || 0) * 100), 0) / 100;
  const invoiceBalance = invoiceOutstandingBalance;
  const openEntry = (row, projectId = "") => {
    if (!canEditFinance) return;
    setReceiptFile(null);
    setEntry(row || null);
    setForm(
      row
        ? {
            title: row.description,
            studioProjectId: row.studioProjectId?._id || row.studioProjectId || "",
            amount: row.amount,
            category: row.category,
            date: deadlineDay(row.date, timezone),
            type: row.type,
            status: row.status,
          }
        : {
            title: "",
            studioProjectId:projectId,
            amount: "",
            category: "Operational",
            date: studioDayKey(now, timezone),
            type: "expense",
            status: "Paid",
          },
    );
    setSaveError("");
  };
  const change = (name, value) =>
    setForm((current) => ({ ...current, [name]: value }));
  useEffect(()=>{
    if(!canEditFinance||params.get('new')!=='expense'||expenseRequest.current===params.toString())return;
    const signature=params.toString();let active=true;Promise.resolve().then(()=>{if(active){expenseRequest.current=signature;openEntry(null);}});return()=>{active=false;};
    // New-entry defaults follow the current studio date.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[params,timezone,canEditFinance]);
  const closeEntry = () => {
    setEntry(undefined);
    setReceiptFile(null);
    if (params.has('new')) updateFinance({ new: '' });
    expenseRequest.current = '';
  };
  const saveEntry=async event=>{
    event.preventDefault();if(saveLock.current || !canEditFinance)return;saveLock.current=true;setBusy(true);setSaveError('');
    let record;
    try{
      const payload = { ...form, amount: String(form.amount) };
      const existingProject = entry?.studioProjectId?._id || entry?.studioProjectId || '';
      if (!canReadProjects || form.type !== 'expense' || (entry && form.studioProjectId === existingProject)) {
        delete payload.studioProjectId;
      }
      record=await workspaceRequest(entry?'put':'post',entry?'/api/studio/ledger/'+entry._id:'/api/studio/ledger',payload);
      if(!record?._id)throw new Error('The server did not confirm the transaction.');
      setEntry(record);
      if(receiptFile&&form.type==='expense'){
        const body=new FormData();body.append('receipt',receiptFile,'receipt.jpg');
        const response=await fetch(API+'/api/studio/ledger/'+record._id+'/receipt',{method:'POST',headers:{Authorization:'Bearer '+token},body});
        if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.error||'Receipt upload failed. The expense is saved; retry to attach its photo.');}
      }
      closeEntry();financeSource.reload();toast.success('Transaction saved');
    }catch(err){if(record?._id){setEntry(record);financeSource.reload();setSaveError('The expense is saved. '+(err.message||recordError(err))+' Retry here to attach the receipt.');}else setSaveError(recordError(err));}
    finally{setBusy(false);saveLock.current=false;}
  };
  const viewReceipt=async row=>{
    if(openingReceipt)return;setOpeningReceipt(row._id);
    try{
      const response=await fetch(API+'/api/studio/ledger/'+row._id+'/receipt',{headers:{Authorization:'Bearer '+token}});
      if(!response.ok)throw new Error('Receipt could not be loaded.');
      const file=await response.blob(),name='receipt-'+row._id+'.'+(file.type==='image/png'?'png':file.type==='image/webp'?'webp':'jpg');
      if(window.StudioOSNative?.saveFile)await window.StudioOSNative.saveFile(file,name);
      else{const url=URL.createObjectURL(file),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
    }catch(err){toast.error(err.message);}finally{setOpeningReceipt('');}
  };
  const matchPayment = async payload => {
    if (!canMatch || !match || saveLock.current) return;
    saveLock.current = true;
    setBusy(true);
    setSaveError('');
    try {
      const result = await workspaceRequest('post', '/api/studio/booking-payments/' + match.bookingId + '/reconcile', payload);
      if (result?.paidPaise !== payload.paidPaise) throw new Error('Unconfirmed payment');
      setMatch(null);
      toast.success(payload.ledger === 'skip' ? 'Booking and invoice matched' : 'Booking, invoice and ledger updated');
      await reload();
    } catch (err) {
      if (err.response?.status === 409) {
        setMatch(null);
        toast.error(recordError(err));
        await reload();
      } else setSaveError(recordError(err));
    } finally {
      saveLock.current = false;
      setBusy(false);
    }
  };
  const openPayment = row => {
    if (!canRecordBookings) return;
    setPayment(row);
    setForm({ totalAmount: row.totalAmount, depositAmount: row.paymentStatus === "Paid" ? row.totalAmount : row.depositAmount });
    setSaveError('');
  };
  const savePayment = async (event) => {
    event.preventDefault();
    if (!canRecordBookings || !payment || saveLock.current) return;
    saveLock.current = true;
    setBusy(true);
    setSaveError("");
    try {
      const totalAmount = Number(form.totalAmount),
        depositAmount = Number(form.depositAmount);
      if (!Number.isFinite(totalAmount) || !Number.isFinite(depositAmount) || totalAmount < 0 || depositAmount < 0 || depositAmount > totalAmount)
        throw new Error("Deposit must be between zero and the project value.");
      await workspaceRequest(
        "patch",
        "/api/studio/booking-payments/" + payment._id,
        {
          paymentStatus: !depositAmount ? 'Unpaid' : depositAmount === totalAmount ? 'Paid' : 'Deposit Paid',
          updatedAt: payment.updatedAt,
          totalAmount,
          depositAmount,
        },
      );
      setPayment(null);
      financeSource.reload();
      toast.success("Booking payment record saved");
    } catch (err) {
      setSaveError(
        err.message === "Deposit must be between zero and the project value."
          ? err.message
          : recordError(err),
      );
    } finally {
      saveLock.current = false;
      setBusy(false);
    }
  };
  const removeExpense = async (event) => {
    event.preventDefault();
    if (!canDeleteExpenses || !deleting || saveLock.current) return;
    saveLock.current = true;
    setBusy(true);
    try {
      await workspaceRequest("delete", "/api/studio/ledger/" + deleting._id);
      setDeleting(null);
      financeSource.reload();
      toast.success("Expense removed");
    } catch (err) {
      setSaveError(recordError(err));
    } finally {
      saveLock.current = false;
      setBusy(false);
    }
  };
  const invoiceStatus = async (row, status) => {
    if (!canEditInvoices || invoiceStatusLock.current || status === row.status) return;
    invoiceStatusLock.current = true;
    setUpdatingInvoice(row._id);
    try {
      await workspaceRequest("put", "/api/invoices/" + row._id, { status, editVersion: row.editVersion });
      reload();
      toast.success("Invoice status updated");
    } catch (err) {
      toast.error(recordError(err));
    } finally {
      invoiceStatusLock.current = false;
      setUpdatingInvoice("");
    }
  };
  const expenseTotal = sum(paidExpenses, "amount");
  const searchText = value => String(value || '').normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').toLowerCase().replace(/\s+/g, ' ').trim();
  const term = searchText(query);
  const visible = (tab === 'bookings' ? bookings : tab === 'invoices' ? invoices : entries)
    .filter(row => (ledgerType === 'all' || row.type === ledgerType) && (!term ||
      searchText([row.name, row.clientName, row.description, row.title, row.category, row.type,
        row.documentNumber, row.invoiceNumber, row.status, row.paymentStatus].filter(Boolean).join(' ')).includes(term)));
  const viewContent = {
    bookings: { title: 'Booking payments', searchLabel: 'Search clients or payment status', empty: 'No confirmed bookings yet', hint: 'Payment records for confirmed enquiries will appear here.' },
    due: { title: 'Due now', searchLabel: 'Search due invoices or clients' },
    profitability: { title: 'Project profitability', searchLabel: 'Search projects, clients or invoices' },
    invoices: { title: 'Invoice balances', searchLabel: 'Search invoice number, client or status', empty: 'No invoices yet', hint: 'Invoices issued or saved by your studio will appear here.' },
    ledger: { title: 'Cash ledger', searchLabel: 'Search transactions or categories', empty: 'No transactions yet', hint: 'Recorded income and expenses will appear here.' },
  }[tab];
  const usesTopbarSearch = useWorkspaceModuleSearch({
    label: viewContent.searchLabel,
    query,
    onChange: setQuery,
  });
  const dueTotal = dueRows.reduce((total, row) => total + Math.round(row.amountDue * 100), 0) / 100;
  const financeLoading = financeSource.loading && !financeSource.data.length;
  const financeUnavailable = Boolean(financeSource.error && !financeSource.data.length);
  return (
    <div className="finance-workspace-refined">
      <header className="finance-page-heading">
        <WorkspaceMotionTitle>Finance</WorkspaceMotionTitle>
        <div className="finance-page-actions">
          {canEditInvoices && <Link className="studio-button" to="/admin/invoices/new" state={invoiceFinanceState}><FileText size={16} aria-hidden="true" />New invoice</Link>}
          {canEditFinance && <StudioButton type="button" variant="primary" icon={Plus} onClick={() => openEntry(null)}>Record transaction</StudioButton>}
        </div>
      </header>
      {!canEditFinance && params.get('new') === 'expense' && <p className="workspace-info" role="status">Your workspace access allows you to review ledger transactions.</p>}
      <div className="finance-account-summary">
        <FinanceAccountSummary collections={collections} expenseTotal={expenseTotal} dueTotal={dueTotal}
          canViewBookings={canViewBookings} canViewInvoices={canViewInvoices} loading={financeLoading} unavailable={financeUnavailable}
          invoicesLoading={financeLoading} invoicesUnavailable={financeUnavailable} />
        {IS_COMMERCIAL_DEPLOYMENT && monthlyEnabled && <AccountCashFlow entries={entries} timezone={timezone} now={now}
          loading={financeLoading} unavailable={financeUnavailable} />}
      </div>
      {canViewBookings && canViewInvoices && !error && matches.length > 0 && <PaymentChecks
        matches={matches} onOpen={canMatch ? review : null} invoiceState={invoiceFinanceState}
        onExpense={canEditFinance && canReadProjects ? projectId => openEntry(null, projectId) : null}
        query={tab === 'bookings' || tab === 'invoices' ? query : ''} />}
      {canViewCrew && !error && !financeLoading && <CrewPayments entries={entries} projects={projects}
        projectSource={projectSource} canEdit={canEditFinance} recordDate={recordDate}
        today={studioDayKey(now, timezone)} reload={reload} />}
      <nav className="finance-view-navigation" aria-label="View finance records">
        {financeViews.map(([key, label]) => <button key={key} type="button" aria-pressed={tab === key} onClick={() => { if (key !== tab) changeView(key); }}>
          {label}
        </button>)}
      </nav>
      <div className={fullWidth ? 'finance-due-layout' : 'finance-content-layout'}>
        <section className="studio-card finance-register finance-main-register" aria-label={viewContent.title} aria-busy={loading}>
          {!fullWidth && <header className="finance-main-register-heading">
            <div>
              <h2>{viewContent.title}</h2>
              {!loading && !error && <p role="status">{visible.length} {tab === 'ledger' ? visible.length === 1 ? 'transaction' : 'transactions' : visible.length === 1 ? 'record' : 'records'}</p>}
            </div>
            {tab === 'ledger' && <StudioSelect aria-label="Transaction type" value={ledgerType}
              onChange={event => updateFinance({ type: event.target.value === 'all' ? '' : event.target.value })}>
              <option value="all">All transactions</option><option value="income">Income</option><option value="expense">Expenses</option>
            </StudioSelect>}
          </header>}
          {(!usesTopbarSearch || query.trim()) && <div className="finance-search-actions">
            {!usesTopbarSearch && <WorkspaceSearch value={query} onChange={setQuery} placeholder={viewContent.searchLabel} maxLength={512} />}
            {usesTopbarSearch && query.trim() && <span>“{query.trim()}”</span>}
            {query.trim() && <StudioButton type="button" variant="ghost" onClick={() => setQuery('')}>Clear search</StudioButton>}
          </div>}
          <WorkspaceError error={error} retry={reload} />
          {loading && !financeSource.data.length ? <WorkspaceEmpty loading /> : error && !financeSource.data.length ? null
            : tab === 'due' ? <DuePayments rows={dueRows} query={query} timezone={timezone} invoiceLinkState={invoiceFinanceState} onClearSearch={() => setQuery('')} />
            : tab === 'profitability' ? !error && <ProjectProfitability matches={matches} projects={projects} entries={entries}
              leads={leads} query={query} recordDate={recordDate} invoiceState={invoiceFinanceState}
              refreshing={loading || projectSource.loading}
              onReview={canMatch ? review : null} onExpense={canEditFinance ? projectId => openEntry(null, projectId) : null} />
            : !visible.length ? (
              <WorkspaceEmpty title={term ? 'No matching financial records' : ledgerType !== 'all' ? 'No ' + (ledgerType === 'income' ? 'income entries' : 'expenses') : viewContent.empty}
                description={term ? 'Try another search or clear the current search.' : ledgerType !== 'all' ? 'Choose All transactions to review other ledger entries.' : viewContent.hint} />
            ) : (
            <FinanceRecords tab={tab} rows={visible} recordDate={recordDate} invoiceBalance={invoiceBalance}
              invoiceFinanceState={invoiceFinanceState} canWriteBookings={canRecordBookings} canWriteInvoices={canEditInvoices}
              canWriteLedger={canEditFinance} canDeleteLedger={canDeleteExpenses} openingReceipt={openingReceipt} updatingInvoice={updatingInvoice}
              onRecordPayment={openPayment} onInvoiceStatus={invoiceStatus}
              paymentMatches={tab === 'bookings' ? byBooking : byInvoice} onMatch={canMatch ? review : null} onEditLedger={openEntry} onViewReceipt={viewReceipt}
              onRemoveLedger={row => { setDeleting(row); setSaveError(''); }} />
          )}
        </section>
        {!fullWidth && <ExpenseBreakdown entries={entries} showBreakdown={reportsEnabled} loading={financeSource.loading} unavailable={Boolean(financeSource.error)}
          onCategory={category => {
            changeView('ledger', category, 'expense');
            document.querySelector('.finance-view-navigation')?.scrollIntoView({ block: 'start' });
          }} />}
      </div>
      {!fullWidth && reportsEnabled && <FinanceAnalysis entries={entries} leads={leads} showBookings={canViewBookings} timezone={timezone} now={now}
        loading={financeSource.loading} unavailable={Boolean(financeSource.error)} />}
      {!fullWidth && (!reportsEnabled || !monthlyEnabled) && (
        <div className="finance-report-upgrades" role="group" aria-label="Advanced reports">
          {!reportsEnabled && <PlanLock feature="financeReports">Business insights and expense reports</PlanLock>}
          {IS_COMMERCIAL_DEPLOYMENT && !monthlyEnabled && <PlanLock feature="monthlyAnalytics">Monthly cash flow</PlanLock>}
        </div>
      )}
      <details className="finance-balance-explainer">
        <summary><Wallet size={16} aria-hidden="true" />How balances work</summary>
        <p>Booking payments and invoice receipts can refer to the same transfer. Use Payment checks for a linked booking and invoice to confirm one cumulative amount. Only received ledger income counts towards cash flow. Match an existing receipt before adding new income.</p>
      </details>
      {entry !== undefined && (
        <FinanceEntryDialog entry={entry} form={form} onChange={change} projects={projects} canReadProjects={canReadProjects} projectLookup={projectSource}
          onTypeChange={(name, value) => setForm(current => ({ ...current, [name]: value, status: value === 'income' ? 'Received' : 'Paid' }))}
          file={receiptFile} onFileChange={setReceiptFile} busy={busy} error={saveError} onClose={closeEntry} onSubmit={saveEntry}
        />
      )}
      {match && <MatchPaymentDialog row={match} entries={entries} today={studioDayKey(now, timezone)}
        busy={busy} error={saveError} onClose={() => setMatch(null)} onSave={matchPayment} />}
      {payment && <BookingPaymentDialog payment={payment} form={form} onChange={change}
        busy={busy} error={saveError} onClose={() => setPayment(null)} onSubmit={savePayment} />}
      {deleting && <RemoveExpenseDialog entry={deleting} busy={busy} error={saveError}
        onClose={() => setDeleting(null)} onSubmit={removeExpense} />}
    </div>
  );
}
