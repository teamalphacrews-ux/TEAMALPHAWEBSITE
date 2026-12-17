import { PlanLock } from "../../saas/PlanLock";
import { hasFeature } from "../../saas/planAccess.js";
import HelpWithError from '../components/common/HelpWithError';
import WorkspaceMotionTitle from '../components/common/WorkspaceMotionTitle';
import { useWorkspaceModuleSearch, WorkspaceSearchSummary } from '../components/common/WorkspaceModuleSearch';
import { useAuth } from '../../context/AuthContext';
import { hasFullModuleAccess } from '../../utils/moduleAccess';
import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import axios from "axios";
import { Search, CalendarDays, MapPin, ArrowUpRight, RefreshCw, FolderOpen, Wallet, List, LayoutGrid } from "lucide-react";
import StudioSelect from "../components/common/StudioSelect";
import StudioLeadDetails from "../components/studio/StudioLeadDetails";
import { invoiceForLead, invoiceDestination } from "../components/operations/invoiceNavigation";
import { studioApi, studioAuth, money, displayDate, initials, remainingAmount, populatedTasks, matchesLead, mergeLead, statusClass } from "../components/studio/leadUtils";
import "../studio-crm.css";

export function ProjectsView({ crewLocked = false, projects = [], loading = false, error = "", onSelect = () => {}, onRefresh = () => {} }) {
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState(searchParams.get("search") || "");
  const useTopbarSearch = useWorkspaceModuleSearch({ label: 'Search earlier bookings', query, onChange: setQuery });
  const [period, setPeriod] = useState("all");
  const [payment, setPayment] = useState("all");
  const [view, setView] = useState("grid");
  const today = new Date().setHours(0, 0, 0, 0);
  const upcoming = projects.filter((project) => project.eventDate && new Date(project.eventDate).getTime() >= today);
  const totalBalance = projects.reduce((sum, project) => sum + remainingAmount(project), 0);
  const filtered = projects.filter((project) => matchesLead(project, query) && (payment === "all" || project.paymentStatus === payment) && (period === "all" || (period === "upcoming" && project.eventDate && new Date(project.eventDate).getTime() >= today) || (period === "past" && project.eventDate && new Date(project.eventDate).getTime() < today) || (period === "unscheduled" && !project.eventDate))).sort((a, b) => (a.eventDate ? new Date(a.eventDate).getTime() : Infinity) - (b.eventDate ? new Date(b.eventDate).getTime() : Infinity));
  return <>
    <div className="studio-page-heading"><div><span className="studio-eyebrow">OPERATIONS</span><WorkspaceMotionTitle>Production projects</WorkspaceMotionTitle><p className="studio-muted">Manage the crew, tasks and payments for confirmed bookings.</p></div><Link className="studio-button" to="/admin/crm">View enquiries <ArrowUpRight size={16} /></Link></div>
    <div className="studio-metric-grid studio-crm-metrics">
      <div className="studio-metric"><span>Booked projects</span><strong>{loading ? "—" : projects.length}</strong><small>Every confirmed client, in one place</small></div>
      <div className="studio-metric"><span>Upcoming occasions</span><strong>{loading ? "—" : upcoming.length}</strong><small>Dates to look forward to</small></div>
      <div className="studio-metric"><span>Open tasks</span><strong>{loading ? "—" : projects.reduce((sum, project) => sum + populatedTasks(project).filter((task) => task.status !== "completed").length, 0)}</strong><small>The details that keep things moving</small></div>
      <div className="studio-metric"><span>Balance to collect</span><strong>{loading ? "—" : money(totalBalance)}</strong><small>Across all booked projects</small></div>
    </div>
    <section className="studio-crm-project-section">
      <div className="studio-crm-project-heading"><div><h2 id="earlier-projects-title">Your projects <span>{projects.length}</span></h2><p className="studio-muted">The team, the timeline, the final collection.</p></div><div className="studio-crm-view-toggle" aria-label="Project display"><button className={view === "grid" ? "active" : ""} aria-label="Show project cards" aria-pressed={view === "grid"} onClick={() => setView("grid")}><LayoutGrid size={16} /></button><button className={view === "list" ? "active" : ""} aria-label="Show project list" aria-pressed={view === "list"} onClick={() => setView("list")}><List size={17} /></button></div></div>
      {useTopbarSearch && <WorkspaceSearchSummary query={query} onClear={() => setQuery("")} />}
      <div className="studio-toolbar studio-crm-project-toolbar" data-topbar-search={useTopbarSearch || undefined}>{!useTopbarSearch && <label className="studio-search"><Search size={17} /><input aria-label="Search projects" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search client, venue or crew…" /></label>}<div className="studio-crm-toolbar-actions studio-project-filter-actions"><StudioSelect aria-label="Filter project dates" className="studio-input" value={period} onChange={(event) => setPeriod(event.target.value)}><option value="all">All dates</option><option value="upcoming">Upcoming occasions</option><option value="past">Past occasions</option><option value="unscheduled">Date to be confirmed</option></StudioSelect><StudioSelect aria-label="Filter project payment" className="studio-input" value={payment} onChange={(event) => setPayment(event.target.value)}><option value="all">All payments</option><option>Unpaid</option><option>Deposit Paid</option><option>Paid</option></StudioSelect><button className="studio-icon-button" aria-label="Refresh projects" onClick={onRefresh}><RefreshCw size={16} /></button></div></div>
      {error ? <div className="studio-error studio-crm-load-error" role="alert"><p>{error}</p><HelpWithError /><button className="studio-button small" onClick={onRefresh}>Try again</button></div> : loading ? <div className="studio-card studio-empty"><RefreshCw size={26} className="studio-crm-spin" /><h3>Gathering your projects…</h3><p>Bringing every booked story into view.</p></div> : !filtered.length ? <div className="studio-card studio-empty"><FolderOpen size={30} /><h3>{projects.length ? "No projects match your filters" : "Your next chapter starts here"}</h3><p>{projects.length ? "Try another name, date or payment status." : "Converted enquiries appear here as booked projects."}</p>{!projects.length && <Link className="studio-button primary" to="/admin/crm">Open enquiries <ArrowUpRight size={16} /></Link>}</div> : view === "grid" ? <div className="studio-crm-project-grid">{filtered.map((project) => {
        const tasks = populatedTasks(project);
        const complete = tasks.filter((task) => task.status === "completed").length;
        const crewCount = project.people?.length || 0;
        const crewLabel = crewCount ? `${crewCount} crew ${crewCount === 1 ? "member" : "members"}` : "Assign your crew";
        return <article key={project._id} className="studio-card studio-crm-project-card">
          <div className="studio-crm-project-card-top">
            <span aria-hidden="true" className="studio-crm-avatar large">{initials(project.name)}</span>
            <span className={`studio-badge studio-crm-badge ${statusClass(project.paymentStatus)}`}>{project.paymentStatus || "Unpaid"}</span>
          </div>
          <h3><button className="studio-crm-project-title" onClick={() => onSelect(project)}>
            <span>{project.name}</span><ArrowUpRight size={19} aria-hidden="true" />
          </button></h3>
          <span className="studio-crm-project-type">{project.eventType || "Celebration"}</span>
          <div className="studio-crm-project-facts">
            <p><CalendarDays size={15} />{displayDate(project.eventDate, "Date to be confirmed")}</p>
            <p><MapPin size={15} />{project.eventLocation || "Venue to be confirmed"}</p>
          </div>
          <div className="studio-crm-project-crew">
            {crewLocked ? <PlanLock feature="crew">Assign crew</PlanLock> : <>
            {crewCount > 0 && <div className="studio-crm-crew-avatars">{project.people.slice(0, 3).map(person =>
              <span className="studio-crm-avatar" key={person} title={person}>{initials(person)}</span>)}</div>}
            <button type="button" aria-label={`${crewLabel} for ${project.name}`} onClick={() => onSelect(project, "crew")}>
              {crewLabel}<ArrowUpRight size={13} aria-hidden="true" />
            </button></>}
          </div>
          <div className="studio-crm-project-progress">
            <div><span>Project checklist</span><strong>{complete} / {tasks.length}</strong></div>
            <div className="studio-crm-payment-progress"><span style={{ width: `${tasks.length ? complete / tasks.length * 100 : 0}%` }} /></div>
          </div>
          <div className="studio-crm-project-money">
            <div><small>PROJECT VALUE</small><strong>{money(project.totalAmount)}</strong></div>
            <div><small>BALANCE DUE</small><strong>{money(remainingAmount(project))}</strong></div>
          </div>
          <div className="studio-crm-project-links">
            <Link to="/admin/calendar" title="Open calendar"><CalendarDays size={15} /><span>Calendar</span></Link>
            <Link to="/admin/finance" title="Open finance"><Wallet size={15} /><span>Finance</span></Link>
          </div>
        </article>;
      })}</div> : <div className="studio-card studio-crm-table-scroll">
        <table className="studio-table studio-crm-table studio-phone-record-table" role="table" aria-labelledby="earlier-projects-title">
          <thead role="rowgroup"><tr role="row">
            {["Project", "Occasion", "Crew", "Payment", "Balance due", "Workspace"].map(label =>
              <th key={label} scope="col" role="columnheader">{label}</th>)}
          </tr></thead>
          <tbody role="rowgroup">{filtered.map(project => <tr key={project._id} role="row">
            <th role="rowheader" scope="row">
              <div className="studio-crm-client">
                <span className="studio-crm-avatar" aria-hidden="true">{initials(project.name)}</span>
                <div><strong>{project.name}</strong><small>{project.eventType || "Celebration"}</small></div>
              </div>
            </th>
            <td role="cell" data-label="Occasion"><strong>{displayDate(project.eventDate)}</strong><small>{project.eventLocation || "Venue to be confirmed"}</small></td>
            <td role="cell" data-label="Crew">{crewLocked ? <PlanLock feature="crew">Assign crew</PlanLock> : (project.people?.length || 0) + ' assigned'}</td>
            <td role="cell" data-label="Payment"><span className={`studio-badge studio-crm-badge ${statusClass(project.paymentStatus)}`}>{project.paymentStatus || "Unpaid"}</span></td>
            <td role="cell" data-label="Balance due"><strong>{money(remainingAmount(project))}</strong></td>
            <td role="cell" data-label="Workspace">
              <button className="studio-button small" aria-label={`Open ${project.name}`} onClick={() => onSelect(project)}>
                Open <ArrowUpRight size={15} aria-hidden="true" />
              </button>
            </td>
          </tr>)}</tbody>
        </table>
      </div>}
      {!loading && !error && <div className="studio-crm-project-count">Showing {filtered.length} of {projects.length} booked projects</div>}
    </section>
  </>;
}

export default function Projects() {
  const { user } = useAuth();
  return hasFullModuleAccess(user) ? <FullProjects crewLocked={!hasFeature(user?.workspace, 'crew')} /> : <Navigate to="/admin/studio-projects" replace />;
}
function FullProjects({ crewLocked }) {
  const navigate = useNavigate();
  const [leads, setLeads] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);
  const [focusCrew, setFocusCrew] = useState(false);
  const openProject = (project, section) => {
    setFocusCrew(section === "crew");
    setSelected(project);
  };
  const fetchProjects = () => axios.get(`${studioApi}/api/leads`, studioAuth())
    .then(({ data }) => { setLeads(Array.isArray(data) ? data : []); setError(""); })
    .catch(() => setError("We couldn’t load your projects. Please check your connection and try again."))
    .finally(() => setLoading(false));
  const fetchInvoices = () => axios.get(`${studioApi}/api/invoices`, studioAuth())
    .then(({ data }) => setInvoices(Array.isArray(data) ? data : []))
    .catch(() => {});
  useEffect(() => { fetchProjects(); fetchInvoices(); }, []);
  const update = (next) => { setLeads((previous) => previous.map((lead) => lead._id === next._id ? mergeLead(lead, next) : lead)); setSelected((previous) => previous?._id === next._id ? mergeLead(previous, next) : previous); };
  const openInvoice = project => navigate(invoiceDestination(invoices, project));
  return <div className="studio-crm"><ProjectsView crewLocked={crewLocked} projects={leads.filter((lead) => lead.status === "Converted")} loading={loading} error={error} onSelect={openProject} onRefresh={() => { setLoading(true); setError(""); fetchProjects(); }} />{selected && <StudioLeadDetails lead={selected} isProject focusCrew={focusCrew} onClose={() => setSelected(null)} onUpdate={update} onGenerateInvoice={openInvoice} existingInvoice={invoiceForLead(invoices, selected)} />}</div>;
}
