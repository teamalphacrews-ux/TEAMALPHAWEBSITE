import { TabReads } from '../utils/useTabReads';
import { useContext, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowUpRight, CalendarDays, LayoutGrid, List, Plus, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useRecordCreation } from '../../saas/RecordAllowance';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../saas/release';
import { canAccessStudioPath, hasModuleAccess } from '../../utils/moduleAccess';
import { canDeleteWorkspaceModule, canWriteWorkspaceModule } from '../../utils/workspaceActions';
import StudioButton from '../components/common/StudioButton';
import StudioSelect from '../components/common/StudioSelect';
import WorkspaceMotionTitle from '../components/common/WorkspaceMotionTitle';
import { useWorkspaceModuleSearch } from '../components/common/WorkspaceModuleSearch';
import { ContactForm, ProjectForm } from '../components/contacts/ContactWorkflowUI';
import { OperationsModal } from '../components/operations/OperationsUI';
import { WorkspaceEmpty, WorkspaceError, WorkspaceSearch } from '../components/operations/WorkspaceUI';
import { useWorkspaceData } from '../components/operations/workspaceData';
import ProjectDeleteDialog from '../components/projects/ProjectDeleteDialog';
import { buildProjectDirectory, projectTaskProgress } from '../components/projects/projectDirectoryData';
import { ProjectList, ProjectSlate, ProjectTimeline } from './ProjectSlate';
import RecordViewSwitch from './RecordViewSwitch';
import './referenceContacts.css';
import './projectContactRefinement.css';
import './studioCommercialProjects.css';
import './studioRecordDesk.css';
import './directoryRegister.css';

const views = [
  { id: 'grid', label: 'Slate', icon: LayoutGrid },
  { id: 'timeline', label: 'Timeline', icon: CalendarDays },
  { id: 'list', label: 'List', icon: List },
];
const statusLabels = { All: 'All projects', Pinned: 'Pinned', Inquiry: 'Inquiry', Booked: 'Booked', Completed: 'Completed' };
const sortLabels = { active: 'Active first', schedule: 'Project date', name: 'Name A–Z', recent: 'Newest first' };
const emptyRows = [];

export default function StudioProjects() {
  const { user } = useAuth();
  const userId = user?._id || user?.id || 'current';
  const workspaceId = user?.workspace?._id || user?.workspaceId || '';
  const pinKey = 'studioxos-pinned-projects:' + workspaceId + ':' + userId;
  return <ProjectRegister key={pinKey} user={user} pinKey={pinKey} viewKey={'studioxos-project-view:' + userId} />;
}

function ProjectRegister({ user, pinKey, viewKey }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [savedView, setSavedView] = useState(() => {
    try { return localStorage.getItem(viewKey); } catch { return null; }
  });
  const [pinned, setPinned] = useState(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(pinKey) || '[]');
      return Array.isArray(stored) ? stored.filter(id => typeof id === 'string') : [];
    } catch { return []; }
  });
  const canReadClients = hasModuleAccess(user, 'contacts');
  const canReadProduction = IS_COMMERCIAL_DEPLOYMENT && hasModuleAccess(user, 'production');
  const canCreate = canReadClients && (!IS_COMMERCIAL_DEPLOYMENT || canWriteWorkspaceModule(user, 'projects'));
  const { meter, guard } = useRecordCreation('projects', canCreate);
  const canCreateClient = !IS_COMMERCIAL_DEPLOYMENT || canWriteWorkspaceModule(user, 'contacts');
  const canDelete = IS_COMMERCIAL_DEPLOYMENT && canDeleteWorkspaceModule(user, 'projects');
  const tabReads = useContext(TabReads);
  const { data, loading, error, reload } = useWorkspaceData(['/api/studio-projects'], tabReads);
  const [projects = emptyRows] = data;
  const { data: taskData } = useWorkspaceData([canReadProduction ? '/api/tasks' : null], tabReads);
  const [tasks = emptyRows] = taskData;
  const progress = useMemo(() => projectTaskProgress(projects, tasks), [projects, tasks]);

  const requestedView = params.get('view');
  const chosenView = views.find(option => option.id === requestedView) || views.find(option => option.id === savedView);
  const view = IS_COMMERCIAL_DEPLOYMENT ? chosenView?.id || 'grid' : 'list';
  const query = params.get('search') || '';
  const rawStatus = params.get('status');
  const status = Object.hasOwn(statusLabels, rawStatus) && (IS_COMMERCIAL_DEPLOYMENT || rawStatus !== 'Pinned') ? rawStatus : 'All';
  const sort = Object.hasOwn(sortLabels, params.get('sort')) ? params.get('sort') : 'active';
  const { visible, counts } = useMemo(() => buildProjectDirectory(projects, { query, status, sort, pinned, canReadClients }),
    [projects, query, status, sort, pinned, canReadClients]);
  const filtered = Boolean(query.trim()) || status !== 'All';
  const resultCount = (filtered ? visible.length + ' of ' : '') + counts.All + (counts.All === 1 ? ' project' : ' projects');

  const changeParams = changes => {
    setParams(current => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      return next;
    }, { replace: true });
  };
  const setQuery = value => changeParams({ search: value });
  const useTopbarSearch = useWorkspaceModuleSearch({ label: 'Search projects', query, onChange: setQuery });
  const changeView = value => {
    changeParams({ view: value });
    setSavedView(value);
    try { localStorage.setItem(viewKey, value); } catch { /* Keep the view in the URL. */ }
  };
  const savePins = next => {
    setPinned(next);
    try { localStorage.setItem(pinKey, JSON.stringify(next)); } catch { /* Pins still work in this session. */ }
  };
  const togglePin = id => savePins(pinned.includes(id) ? pinned.filter(value => value !== id) : [...pinned, id]);
  const createRequested = IS_COMMERCIAL_DEPLOYMENT && params.get('new') === '1';
  const requestedClient = createRequested ? params.get('contact') : null;
  const closeCreate = () => {
    setCreating(false);
    if (createRequested) changeParams({ new: '', contact: '' });
  };
  const directoryParams = new URLSearchParams(params);
  directoryParams.delete('new');
  directoryParams.delete('contact');
  const search = directoryParams.toString();
  const directoryState = { projectDirectorySearch: search ? '?' + search : '' };
  const Records = view === 'grid' ? ProjectSlate : view === 'timeline' ? ProjectTimeline : ProjectList;

  return <div className={'directory-register project-register reference-workspace project-contact-workspace project-contact-register' + (IS_COMMERCIAL_DEPLOYMENT ? ' record-desk' : '')}>
    <div className="studio-page-heading directory-register-heading workspace-register-heading">
      <div>
        <WorkspaceMotionTitle>Projects</WorkspaceMotionTitle>
        <p className="directory-register-count" role="status">{!loading && !error && resultCount}</p>
      </div>
      {canCreate && <StudioButton type="button" variant="primary" icon={Plus} onClick={guard(() => setCreating(true))}>New project</StudioButton>}
    </div>
    {meter}
    {!useTopbarSearch && <WorkspaceSearch value={query} onChange={setQuery} placeholder="Search projects" maxLength={512} />}
    <div className="directory-register-toolbar" role="group" aria-label="Project views and filters">
      {IS_COMMERCIAL_DEPLOYMENT && <RecordViewSwitch label="Project view" views={views} value={view} onChange={changeView}
        surfaceSelector=".record-slate,.record-project-timeline,.project-list-surface" />}
      <div className="directory-register-filters">
        <StudioSelect aria-label="Filter projects" value={status} onChange={event => changeParams({ status: event.target.value === 'All' ? '' : event.target.value })}>
          {Object.entries(statusLabels).filter(([key]) => IS_COMMERCIAL_DEPLOYMENT || key !== 'Pinned').map(([key, label]) => (
            <option key={key} value={key}>{label}{!loading && !error ? ' · ' + counts[key] : ''}</option>
          ))}
        </StudioSelect>
        {view !== 'timeline' && <StudioSelect aria-label="Sort projects" value={sort} onChange={event => changeParams({ sort: event.target.value === 'active' ? '' : event.target.value })}>
          {Object.entries(sortLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </StudioSelect>}
      </div>
    </div>
    {query.trim() && !loading && !error && visible.length > 0 && (
      <button type="button" className="directory-search-filter" aria-label={'Clear search for ' + query.trim()} onClick={() => setQuery('')}>
        <span>“{query.trim()}”</span><X size={14} aria-hidden="true" />
      </button>
    )}
    <section className="directory-register-results" aria-label="Project directory" aria-busy={loading}>
      {loading ? <WorkspaceEmpty loading /> : error ? <WorkspaceError error={error} retry={reload} /> : visible.length > 0 ? (
        <Records projects={visible} progress={progress} pinned={pinned} sort={sort} directoryState={directoryState} canReadClients={canReadClients}
          togglePin={IS_COMMERCIAL_DEPLOYMENT ? togglePin : undefined} onDelete={canDelete ? setDeleting : undefined} />
      ) : filtered ? (
        <WorkspaceEmpty title={status === 'Pinned' && !query.trim() ? 'No pinned projects' : 'No matching projects'}
          description={status === 'Pinned' && !query.trim() ? 'Choose Pin project from a project’s actions to keep it here.' : 'Try a different project name, status, or location.'}>
          <StudioButton type="button" onClick={() => changeParams({ search: '', status: '' })}>Clear filters</StudioButton>
        </WorkspaceEmpty>
      ) : (
        <WorkspaceEmpty title="No projects yet" description={canCreate ? 'Create a project to bring its schedule, documents and delivery together.' : 'Projects shared with you will appear here.'} />
      )}
    </section>
    {canAccessStudioPath(user, '/admin/projects') && <Link className="project-earlier-bookings" to="/admin/projects">Earlier bookings <ArrowUpRight size={15} aria-hidden="true" /></Link>}
    {canCreate && (creating || createRequested) && <CreateProjectDraft key={requestedClient || 'no-client'} requestedClient={requestedClient}
      canCreateClient={canCreateClient} onClose={closeCreate}
      onSaved={project => navigate('/admin/studio-projects/' + encodeURIComponent(project._id), { replace: createRequested, state: directoryState })} />}
    {canDelete && deleting && <ProjectDeleteDialog project={deleting} onClose={() => setDeleting(null)} onDeleted={() => {
      if (pinned.includes(deleting._id)) savePins(pinned.filter(id => id !== deleting._id));
      setDeleting(null);
      reload();
    }} />}
  </div>;
}

function CreateProjectDraft({ requestedClient, canCreateClient, onClose, onSaved }) {
  const { data, loading, error, reload } = useWorkspaceData(['/api/contacts']);
  const [contacts = emptyRows] = data;
  const [firstClient, setFirstClient] = useState(null);
  if (!data.length && (loading || error)) return (
    <OperationsModal title="New project" onClose={onClose}>
      {loading ? <p role="status">Loading contacts…</p> : <WorkspaceError error={error} retry={reload} />}
    </OperationsModal>
  );
  if (IS_COMMERCIAL_DEPLOYMENT && !contacts.length && !firstClient) {
    return canCreateClient ? <ContactForm title="Add a client for this project" submitLabel="Save client and continue" onSaved={setFirstClient} onClose={onClose} />
      : <OperationsModal title="New project" onClose={onClose}><p>A studio administrator can add the first client for this project.</p></OperationsModal>;
  }
  const selectedClient = firstClient || contacts.find(client => client._id === requestedClient);
  return <ProjectForm key={selectedClient?._id || 'unassigned'} contact={selectedClient} contacts={contacts} onClose={onClose} onSaved={onSaved} />;
}
