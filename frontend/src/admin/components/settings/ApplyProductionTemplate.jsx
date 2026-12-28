import { useEffect, useId, useRef, useState } from 'react';
import { Workflow } from 'lucide-react';
import toast from 'react-hot-toast';
import StudioButton from '../common/StudioButton';
import { OperationsLoading, OperationsModal } from '../operations/OperationsUI';
import { WorkspaceError, WorkspaceField } from '../operations/WorkspaceUI';
import { workspaceRequest, recordError, useWorkspaceData } from '../operations/workspaceData';
import { useStudioPreferences } from '../common/StudioPreferences';
import { formatWorkspaceDate } from '../../../utils/workspaceLocale';
import './productionPreview.css';
import { taskProjectLabel } from '../../utils/taskClientGroups';

const basis = {
  session: 'Last shoot', projectEnd: 'Project end', projectStart: 'Project start',
  enquiry: 'Requested shoot', today: 'No shoot date yet. Using today',
};

function DeadlinePreview({ plan }) {
  const { preferences } = useStudioPreferences();
  const date = value => formatWorkspaceDate(value, preferences, plan.timezone, { day: 'numeric', month: 'short', year: 'numeric' });
  return <section className="production-preview workspace-wide" aria-label="Production deadlines">
    <strong>{plan.additions.length ? 'New deadlines' : 'All tasks already added'}</strong>
    {plan.additions.length > 0 && <>
      <p className="studio-muted">{plan.day && <>{basis[plan.source]} · <time dateTime={plan.day}>{date(plan.day)}</time> · </>}{plan.timezone}</p>
      <ul>{plan.additions.map((item, index) => <li key={index}>
        <span>{item.title}<small>{item.clientVisible ? 'Client visible' : 'Studio only'}</small></span>
        <time dateTime={item.day}>{date(item.day)}</time>
      </li>)}</ul>
    </>}
    {plan.existing > 0 && <p className="studio-muted">{plan.existing === 1 ? 'One existing task keeps its date and progress.' :
      plan.existing + ' existing tasks keep their dates and progress.'}</p>}
  </section>;
}

export default function ApplyProductionTemplate({ onApplied, initialProject = '' }) {
  const [open, setOpen] = useState(false);
  return <>
    <StudioButton type="button" icon={Workflow} onClick={() => setOpen(true)}>Apply template</StudioButton>
    {open && <TemplateDialog initialProject={initialProject} onApplied={onApplied} onClose={() => setOpen(false)} />}
  </>;
}

function TemplateDialog({ initialProject, onApplied, onClose }) {
  const { data, loading, error, reload } = useWorkspaceData(['/api/leads', '/api/studio/settings']);
  const [leads = [], settings = {}] = data;
  const templates = settings.productionDefaults?.templates || [];
  const [leadId, setLeadId] = useState(initialProject);
  const [chosenTemplate, setChosenTemplate] = useState(null);
  const defaultId = settings.productionDefaults?.defaultTemplateId;
  const templateId = chosenTemplate ?? (templates.some(item => item.id === defaultId) ? defaultId : templates[0]?.id || '');
  const validLead = leads.some(lead => lead._id === leadId);
  const selected = !loading && !error && validLead && templates.some(item => item.id === templateId);
  const path = selected ? '/api/tasks/template-preview?' + new URLSearchParams({ leadId, templateId }) : '';
  const [preview, setPreview] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const current = path && preview?.path === path && preview.attempt === attempt ? preview : null;
  const ready = !!current?.plan?.additions.length;
  const retry = () => setAttempt(value => value + 1);
  useEffect(() => {
    if (!path) return;
    let active = true;
    workspaceRequest('get', path).then(plan => {
      if (!Array.isArray(plan?.additions) || !plan.previewKey) throw new Error();
      if (active) setPreview({ path, attempt, plan });
    }).catch(() => {
      if (active) setPreview({ path, attempt, error: 'Could not check the deadlines. Try again.' });
    });
    return () => { active = false; };
  }, [path, attempt]);
  const formId = useId();
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');

  const apply = async event => {
    event.preventDefault();
    if (!ready || saving.current) return;
    saving.current = true;
    setBusy(true);
    setSaveError('');
    try {
      await workspaceRequest('post', '/api/tasks/apply-template', { leadId, templateId, previewKey: current.plan.previewKey });
      const added = current.plan.additions.length;
      toast.success(added === 1 ? 'One task added.' : added + ' tasks added.');
      onClose();
      onApplied?.();
    } catch (failure) {
      setSaveError(recordError(failure));
      if (failure?.response?.status === 409) retry();
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  return <OperationsModal title="Apply production template" className="task-record-dialog" onClose={onClose} busy={busy} footer={<>
    <StudioButton type="button" onClick={onClose} disabled={busy}>Cancel</StudioButton>
    <StudioButton type="submit" variant="primary" form={formId} disabled={!ready} loading={busy} loadingLabel="Applying template">Apply template</StudioButton>
  </>}>
    {loading ? <OperationsLoading label="Loading templates…" /> : error ? <WorkspaceError error={error} retry={reload} /> : (
      <form id={formId} onSubmit={apply} className="workspace-form" inert={busy}>
        <WorkspaceField label="Project enquiry" name="leadId" value={validLead ? leadId : ''} onChange={(_, value) => { setLeadId(value); setSaveError(''); }} required wide
          options={[{ value: '', label: 'Choose a project' }, ...leads.map(lead => ({ value: lead._id, label: taskProjectLabel({ lead }, lead) }))]} />
        <WorkspaceField label="Production template" name="templateId" value={templateId} onChange={(_, value) => { setChosenTemplate(value); setSaveError(''); }} required wide
          options={[{ value: '', label: 'Choose a template' }, ...templates.map(item => ({ value: item.id, label: item.name }))]} />
        {!selected ? <p className="studio-muted workspace-wide">{!leads.length ? 'Add a project enquiry before applying a template.' : !templates.length ? 'Create a production template in Studio settings to apply it here.' : 'Choose a project to preview the deadlines for new tasks.'}</p> :
          current?.error ? <WorkspaceError error={current.error} retry={retry} /> :
          current?.plan ? <DeadlinePreview plan={current.plan} /> :
          <p className="studio-muted workspace-wide" role="status">Checking deadlines…</p>}
        {saveError && <div className="workspace-wide"><WorkspaceError error={saveError} /></div>}
      </form>
    )}
  </OperationsModal>;
}
