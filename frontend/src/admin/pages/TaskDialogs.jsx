import { PlanLock } from "../../saas/PlanLock";
import { memo, useEffect, useId, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import StudioButton from '../components/common/StudioButton';
import { focusInlineError } from '../components/common/fieldValidation';
import StudioSelect from '../components/common/StudioSelect';
import { OperationsError, OperationsModal } from '../components/operations/OperationsUI';
import { taskProjectLabel } from '../utils/taskClientGroups';
import { deliveryHref } from '../../utils/projectWorkspace';
import './taskDialogs.css';

const deliverables = ['Photos', 'Album', 'Traditional video', 'Cinematic video', 'Other'];
const stages = ['Not started', 'In progress', 'Editing', 'In review', 'Awaiting your selection', 'Ready', 'Uploaded to Drive', 'Delivered'];
const linkHint = 'Use an HTTPS link to a folder or review page the client can access.';

function FormFeedback({ error }) {
  const message = useRef(null);
  useEffect(() => { if (error) message.current?.focus(); }, [error]);
  return error ? <div ref={message} tabIndex={-1}><OperationsError>{error}</OperationsError></div> : null;
}

function ChatAssignee({ assignment }) {
  return <div className="task-form-wide"><dt>Assigned in Team chat</dt><dd>@{assignment.name}</dd></div>;
}

// The project is immutable after creation. Render only its selection for edits
// and keep the searchable choices for new tasks stable while typing.
const ProjectField = memo(function ProjectField({ leadId, fixed, unavailable, leads, projectLabel, setForm }) {
  return <label className="studio-field"><span>Project</span>
    <StudioSelect title="Project" name="lead" className="studio-input" value={leadId}
      disabled={fixed || unavailable}
      onChange={event => { const lead = event.target.value; setForm(current => ({ ...current, lead, clientVisible: Boolean(lead && current.clientVisible) })); }}>
      <option value="">Studio task</option>
      {leadId && (fixed || !leads.some(item => item._id === leadId)) && <option value={leadId}>{projectLabel || 'Linked project'}</option>}
      {!fixed && leads.map(lead => <option key={lead._id} value={lead._id}>{taskProjectLabel({ lead }, lead)}</option>)}
    </StudioSelect>
    {fixed && <small>The project is fixed after creation.</small>}
  </label>;
});

export function TaskEditorDialog({
  task, form, setForm, onSave, onClose, saving, error, linkNotice, leads, projectLabel,
  crew, canCrew, crewLocked, projectsLoading, crewLoading, projectError, crewError, retryProjects, retryCrew,
}) {
  const id = useId();
  const link = useRef(null);
  const [titleChecked, setTitleChecked] = useState(false);
  const [linkChecked, setLinkChecked] = useState(false);
  const invalidTitle = titleChecked && !form.title.trim();
  const invalidUrl = Boolean(form.deliveryUrl && !deliveryHref(form.deliveryUrl));
  useEffect(() => {
    link.current?.setCustomValidity(invalidUrl ? linkHint : '');
  }, [invalidUrl, form.clientVisible]);
  const change = (field, value) => setForm(current => ({ ...current, [field]: value }));
  return <OperationsModal title={task ? 'Edit production task' : 'Add production task'} onClose={onClose}
    busy={saving} className="task-record-dialog" footer={<>
      <StudioButton type="button" onClick={onClose} disabled={saving}>Cancel</StudioButton>
      <StudioButton type="submit" variant="primary" form={id} loading={saving} loadingLabel="Saving production task">{task ? 'Save changes' : 'Add task'}</StudioButton>
    </>}>
    <form id={id} onSubmit={onSave} className="production-task-editor task-record-form">
      <fieldset className="task-form-group" disabled={saving}>
        <legend className="sr-only">Task details</legend>
        <label className="studio-field task-form-wide">
          <span>Internal task title <span aria-hidden="true">*</span></span>
          <input className="studio-input" name="title" value={form.title} required maxLength={200} pattern={String.raw`.*\S.*`}
            onChange={event => change('title', event.currentTarget.value)} onInvalid={event => { setTitleChecked(true); focusInlineError(event); }}
            aria-invalid={invalidTitle || undefined} aria-describedby={invalidTitle ? id + '-title-error' : undefined} />
          {invalidTitle && <small id={id + '-title-error'} className="task-field-error">Enter a task title.</small>}
        </label>
        <ProjectField leadId={form.lead} fixed={Boolean(task)} unavailable={Boolean(projectError || projectsLoading)}
          leads={leads} projectLabel={projectLabel} setForm={setForm} />
        <label className="studio-field"><span>Due date</span>
          <input className="studio-input" type="date" name="dueDate" value={form.dueDate} onChange={event => change('dueDate', event.currentTarget.value)} />
        </label>
        {linkNotice && <p className="task-form-wide studio-muted" role="status">{linkNotice}</p>}
        {projectError && <div className="task-form-wide"><OperationsError onRetry={retryProjects}>{projectError}</OperationsError></div>}
        <label className="studio-field"><span>Deliverable</span>
          <StudioSelect title="Deliverable" name="deliveryType" className="studio-input" value={form.deliveryType} onChange={event => change('deliveryType', event.currentTarget.value)}>
            {deliverables.map(type => <option key={type}>{type}</option>)}
          </StudioSelect>
        </label>
        <label className="studio-field"><span>Production stage</span>
          <StudioSelect title="Production stage" name="productionStage" className="studio-input" value={form.productionStage} onChange={event => change('productionStage', event.currentTarget.value)}>
            {stages.map(stage => <option key={stage}>{stage}</option>)}
          </StudioSelect>
        </label>
        {task?.chatAssignment ? (
          <dl className="task-read-details task-form-wide"><ChatAssignee assignment={task.chatAssignment} /></dl>
        ) : <>
          {crewLocked && <div className="task-form-wide"><PlanLock feature="crew">Assign crew</PlanLock></div>}
          {canCrew && <label className="studio-field task-form-wide"><span>Assigned crew member</span>
            <StudioSelect title="Assigned crew member" name="assignee" className="studio-input" value={form.assignee} disabled={Boolean(crewError || crewLoading)} onChange={event => change('assignee', event.currentTarget.value)}>
              <option value="">Not assigned</option>
              {form.assignee && !crew.some(person => person._id === form.assignee) && <option value={form.assignee}>{task?.assignee?.name || 'Current assigned crew member'}</option>}
              {crew.map(person => <option key={person._id} value={person._id}>{[person.name, person.specialty].filter(Boolean).join(' · ')}</option>)}
            </StudioSelect>
          </label>}
          {crewError && canCrew && <div className="task-form-wide"><OperationsError onRetry={retryCrew}>{crewError}</OperationsError></div>}
        </>}
      </fieldset>
      <fieldset className="task-form-group task-visibility-group" disabled={saving}>
        <legend className="sr-only">Client visibility</legend>
        <label className="task-sharing-control">
          <input type="checkbox" name="clientVisible" checked={form.clientVisible} disabled={!form.lead && !form.clientVisible}
            aria-describedby={id + '-visibility'} onChange={event => change('clientVisible', event.currentTarget.checked)} />
          <span>Publish update to client</span>
        </label>
        <p className="task-form-wide" id={id + '-visibility'}>{form.lead
          ? 'Show progress on the client’s project link after the invoice is issued.'
          : task ? 'Studio tasks are visible only to your team.' : 'Select a project to share this update with its client.'}</p>
        {form.clientVisible && <>
          <label className="studio-field task-form-wide"><span>Client-facing title</span>
            <input name="clientTitle" className="studio-input" maxLength={200} value={form.clientTitle} placeholder={form.deliveryType} onChange={event => change('clientTitle', event.currentTarget.value)} />
          </label>
          <label className="studio-field task-form-wide"><span>Client update</span>
            <textarea name="clientUpdate" className="studio-input" rows={3} maxLength={2000} value={form.clientUpdate} onChange={event => change('clientUpdate', event.currentTarget.value)} />
          </label>
          <label className="studio-field task-form-wide"><span>Delivery or review link</span>
            <input ref={link} name="deliveryUrl" type="url" className="studio-input" maxLength={2000} value={form.deliveryUrl}
              onChange={event => change('deliveryUrl', event.currentTarget.value)} onBlur={() => setLinkChecked(true)} onInvalid={event => { setLinkChecked(true); focusInlineError(event); }}
              aria-invalid={linkChecked && invalidUrl || undefined} aria-describedby={id + '-url-help'} />
            <small id={id + '-url-help'} className={linkChecked && invalidUrl ? 'task-field-error' : undefined}>{linkChecked && invalidUrl
              ? 'Enter an HTTPS link without an embedded username or password.'
              : 'Clients can open this link when the deliverable is ready, uploaded, delivered, or awaiting their selection.'}</small>
          </label>
          {form.deliveryType === 'Photos' && <label className="studio-field task-form-wide">
            <span>Photo previews (optional)</span>
            <textarea name="previewLinks" className="studio-input" rows={3} maxLength={48024} spellCheck={false}
              placeholder="One direct image link per line" value={form.previewLinks || ''}
              onChange={event => change('previewLinks', event.currentTarget.value)} />
            <small>Add up to 24 JPG, PNG, WebP or AVIF previews from the delivery website. Use shareable proofs only.
              Anyone with the Smart Link can see them when the delivery is ready. Changing the delivery type removes the previews.</small>
          </label>}
        </>}
      </fieldset>
      <FormFeedback error={error} />
    </form>
  </OperationsModal>;
}

export function TaskDetailsDialog({ task, projectLabel, dueLabel, crewName, onClose }) {
  const href = task.clientVisible && deliveryHref(task.deliveryUrl);
  return <OperationsModal title={task.title} className="task-record-dialog" onClose={onClose}
    footer={<StudioButton type="button" onClick={onClose}>Close</StudioButton>}>
    <dl className="task-read-details">
      <div><dt>Project</dt><dd>{projectLabel}</dd></div>
      <div><dt>Due date</dt><dd>{dueLabel || 'No due date'}</dd></div>
      <div><dt>Deliverable</dt><dd>{task.deliveryType || 'Other'}</dd></div>
      <div><dt>Status</dt><dd>{task.status === 'completed' ? 'Completed' : task.productionStage || 'Not started'}</dd></div>
      {task.chatAssignment ? <ChatAssignee assignment={task.chatAssignment} />
        : crewName && <div><dt>Assigned crew member</dt><dd>{crewName}</dd></div>}
      <div><dt>Visibility</dt><dd>{task.clientVisible ? 'Client-visible' : 'Studio only'}</dd></div>
      {task.clientVisible && task.clientTitle && <div className="task-form-wide"><dt>Client-facing title</dt><dd>{task.clientTitle}</dd></div>}
      {task.clientUpdate && <div className="task-form-wide"><dt>Client update</dt><dd>{task.clientUpdate}</dd></div>}
    </dl>
    {href && <a className="studio-button" href={href} target="_blank" rel="noreferrer">Open delivery link <ExternalLink size={14} aria-hidden="true" /></a>}
  </OperationsModal>;
}

export function TaskDeleteDialog({ task, onClose, onDelete, saving, error }) {
  return <OperationsModal title="Delete this task?" onClose={onClose} busy={saving} className="task-record-dialog" footer={<>
    <StudioButton type="button" onClick={onClose} disabled={saving}>Keep task</StudioButton>
    <StudioButton type="button" variant="destructive" onClick={onDelete} loading={saving} loadingLabel="Deleting production task">Delete task</StudioButton>
  </>}>
    <p className="ops-delete-title">{task.title}</p>
    <p className="task-delete-note">{task.clientVisible ? 'Deleting this task also removes its update from the client’s project link.' : 'This task will be removed from the production workspace.'} Owners can restore eligible tasks in Settings under Backups &amp; recovery.</p>
    <FormFeedback error={error} />
  </OperationsModal>;
}
