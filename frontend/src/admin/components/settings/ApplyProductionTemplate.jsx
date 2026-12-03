import { useId, useRef, useState } from 'react';
import { Workflow } from 'lucide-react';
import toast from 'react-hot-toast';
import StudioButton from '../common/StudioButton';
import { OperationsLoading, OperationsModal } from '../operations/OperationsUI';
import { WorkspaceError, WorkspaceField } from '../operations/WorkspaceUI';
import { workspaceRequest, recordError, useWorkspaceData } from '../operations/workspaceData';
import { taskProjectLabel } from '../../utils/taskClientGroups';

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
  const ready = !loading && !error && validLead && templates.some(item => item.id === templateId);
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
      const result = await workspaceRequest('post', '/api/tasks/apply-template', { leadId, templateId });
      toast.success(result.template + ': ' + result.count + ' tasks ready.');
      onClose();
      onApplied?.();
    } catch (failure) {
      setSaveError(recordError(failure));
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
      <form id={formId} onSubmit={apply} className="workspace-form">
        <WorkspaceField label="Project enquiry" name="leadId" value={validLead ? leadId : ''} onChange={(_, value) => setLeadId(value)} required wide
          options={[{ value: '', label: 'Choose a project' }, ...leads.map(lead => ({ value: lead._id, label: taskProjectLabel({ lead }, lead) }))]} />
        <WorkspaceField label="Production template" name="templateId" value={templateId} onChange={(_, value) => setChosenTemplate(value)} required wide
          options={[{ value: '', label: 'Choose a template' }, ...templates.map(item => ({ value: item.id, label: item.name }))]} />
        <p className="studio-muted workspace-wide">{!leads.length ? 'Add a project enquiry before applying a template.' : !templates.length ? 'Create a production template in Studio settings to apply it here.' : 'Adds the missing tasks from this template to the selected project.'}</p>
        {saveError && <div className="workspace-wide"><WorkspaceError error={saveError} /></div>}
      </form>
    )}
  </OperationsModal>;
}
