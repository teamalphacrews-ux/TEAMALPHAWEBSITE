import { useId, useState } from 'react';
import { Columns3, List, Search, SlidersHorizontal } from 'lucide-react';
import StudioButton from '../components/common/StudioButton';
import StudioSelect from '../components/common/StudioSelect';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../saas/release';
import RecordViewSwitch from './RecordViewSwitch';
import './taskRegister.css';

const views = [
  { id: 'board', label: 'Board', icon: Columns3 },
  { id: 'list', label: 'List', icon: List },
];

export default function TaskRegisterToolbar({ view, onView, query, topbarSearch, stages, projects, status, project, sort, onChange, onClear, count, total, ready }) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const projectName = projects.find(row => row.id === project)?.label;
  const filtered = Boolean(query.trim()) || status !== 'all' || project !== 'all';
  const optionsCount = Number(status !== 'all') + Number(project !== 'all') + Number(sort !== 'due');
  const activeLabels = [
    query.trim() && '“' + query.trim() + '”',
    status !== 'all' && stages.find(stage => stage.id === status)?.label,
    project !== 'all' && (project === 'unassigned' ? 'Studio tasks' : projectName || 'Selected project'),
  ].filter(Boolean);

  return <div className="task-register-controls">
    {!topbarSearch && <label className="studio-search task-register-search">
      <Search size={16} aria-hidden="true"/>
      <input type="search" aria-label="Search tasks, clients or projects" placeholder="Search tasks, clients or projects" maxLength={512}
        enterKeyHint="search" value={query} onChange={event => onChange({ search: event.target.value })}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing && window.matchMedia('(pointer: coarse)').matches) event.currentTarget.blur();
        }} />
    </label>}
    <div className="task-register-toolbar">
      {IS_COMMERCIAL_DEPLOYMENT && <RecordViewSwitch value={view} onChange={onView} label="Task view" views={views} className="sx-task-view-switch"
        surfaceSelector=".sx-task-client-boards,.ops-table-scroll" />}
      <button className="task-filter-toggle studio-button" type="button" aria-expanded={expanded} aria-controls={panelId} onClick={() => setExpanded(open => !open)}>
        <SlidersHorizontal size={16} aria-hidden="true" /> Filters{optionsCount > 0 && ' (' + optionsCount + ')'}
      </button>
      <div id={panelId} className="task-filter-fields" data-expanded={expanded} role="group" aria-label="Task filters and sort">
        <StudioSelect aria-label="Filter tasks by status" value={status} onChange={event => onChange({ status: event.target.value })}>
          {stages.map(stage => <option key={stage.id} value={stage.id}>{stage.label}{ready ? ' · ' + stage.count : ''}</option>)}
        </StudioSelect>
        <StudioSelect value={project} onChange={event => onChange({ project: event.target.value })} aria-label="Filter by project">
          <option value="all">All projects</option>
          <option value="unassigned">Studio tasks</option>
          {project !== 'all' && project !== 'unassigned' && !projectName && <option value={project}>Selected project</option>}
          {projects.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}
        </StudioSelect>
        <StudioSelect value={sort} onChange={event => onChange({ sort: event.target.value })} aria-label="Sort tasks">
          <option value="due">Due date</option><option value="newest">Newest first</option>
        </StudioSelect>
      </div>
    </div>
    {filtered && ready && <div className="task-filter-summary">
      <span role="status">{count} of {total} {total === 1 ? 'task' : 'tasks'} · {activeLabels.join(' · ')}</span>
      <StudioButton type="button" variant="ghost" onClick={onClear}>Clear filters</StudioButton>
    </div>}
  </div>;
}
