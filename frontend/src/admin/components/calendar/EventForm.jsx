import { PlanLock } from "../../../saas/PlanLock";
import { hasFeature } from "../../../saas/planAccess.js";
import { useEffect, useId, useRef, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { hasModuleAccess } from '../../../utils/moduleAccess';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';
import { eventScheduleRange } from '../../../utils/eventSchedule';
import { DEFAULT_STUDIO_TIMEZONE, shiftDayKey, studioDateTimeInput, studioDateTimeToISO, studioDayKey, validStudioDay } from '../../../utils/studioTime';
import StudioButton from '../common/StudioButton';
import { OperationsError, OperationsModal } from '../operations/OperationsUI';
import { WorkspaceError, WorkspaceField } from '../operations/WorkspaceUI';
import './calendarEventDialogs.css';

const occasions = ['Wedding', 'Pre-Wedding', 'Engagement', 'Meeting', 'Birthday', 'Other'];

export default function EventForm({
  onClose,
  onSave,
  initialData,
  crew = [],
  leads = [],
  crewLookup,
  leadLookup,
  busy,
  error,
  timezone = DEFAULT_STUDIO_TIMEZONE,
}) {
  const { user } = useAuth();
  const canAssignCrew = hasModuleAccess(user, 'crew') && hasFeature(user?.workspace, 'crew');
  const canReadEnquiries = hasModuleAccess(user, 'enquiries');
  const formId = useId();
  const feedback = useRef(null);
  const pending = useRef(false);
  const [validationError, setValidationError] = useState('');
  const [form, setForm] = useState(() => {
    const startDate = initialData?.startDate || studioDayKey(initialData?.start, timezone);
    return {
      title: '',
      type: 'Wedding',
      location: '',
      description: '',
      ...initialData,
      teamMembers: initialData?.teamMembers || [],
      start: initialData?.allDay ? '' : studioDateTimeInput(initialData?.start, timezone),
      end: initialData?.allDay ? '' : studioDateTimeInput(initialData?.end, timezone),
      allDay: initialData?.allDay === true,
      startDate,
      lastDate: initialData?.allDay ? eventScheduleRange(initialData, timezone).endDay || startDate : startDate,
      lead: initialData?.lead?._id || initialData?.lead || '',
    };
  });
  const message = validationError || error;
  useEffect(() => {
    if (message) feedback.current?.focus();
  }, [message]);

  const change = (name, value) => {
    setValidationError('');
    setForm(current => ({
      ...current,
      [name]: value,
      ...(name === 'lead' && (value !== current.lead || (IS_COMMERCIAL_DEPLOYMENT && !value))
        ? { contactId: '', studioProjectId: '' } : {}),
    }));
  };
  const switchDayType = checked => {
    setValidationError('');
    setForm(current => {
      if (checked) {
        const startDate = current.start.slice(0, 10) || current.startDate;
        const endDate = current.end.slice(0, 10);
        const lastDate = endDate && current.end.endsWith('T00:00') && endDate > startDate
          ? shiftDayKey(endDate, -1) : endDate;
        return { ...current, allDay: true, startDate, lastDate: lastDate >= startDate ? lastDate : startDate };
      }
      const start = current.startDate ? current.startDate + (current.start.slice(10) || 'T10:00') : '';
      const endTime = current.end.slice(10) || 'T18:00';
      const endDay = endTime === 'T00:00' ? shiftDayKey(current.lastDate, 1) : current.lastDate;
      return { ...current, allDay: false, start, end: endDay ? endDay + endTime : '' };
    });
  };
  const contextOnly = IS_COMMERCIAL_DEPLOYMENT && !form.lead && Boolean(form.studioProjectId || form.contactId);
  const currentLead = contextOnly ? 'current-context' : form.lead;
  const projectChoices = [
    ...(contextOnly ? [{ value: 'current-context', label: form.studioProjectId ? 'Current project' : 'Current client' }] : []),
    { value: '', label: 'Studio event' },
    ...(form.lead && !leads.some(lead => lead._id === form.lead) ? [{ value: form.lead, label: 'Linked enquiry / project' }] : []),
    ...leads.map(lead => ({ value: lead._id, label: lead.projectName || lead.name })),
  ];
  const rangeError = form.allDay
    ? Boolean(form.startDate && form.lastDate && form.lastDate < form.startDate)
    : Boolean(form.start && form.end && form.end <= form.start);
  const rangeMessage = form.allDay ? 'The last day must be on or after the first day.' : 'The end must be after the start.';
  const unavailableCrew = form.teamMembers.filter(name => !crew.some(member => member.name === name));
  const submit = async event => {
    event.preventDefault();
    if (busy || pending.current) return;
    if (!form.title.trim()) { setValidationError('Enter an event title.'); return; }
    if (rangeError) { setValidationError(rangeMessage); return; }
    if (form.allDay && (!validStudioDay(form.startDate) || !validStudioDay(form.lastDate))) {
      setValidationError('Choose a valid first and last day.');
      return;
    }
    const endDateExclusive = form.allDay ? shiftDayKey(form.lastDate, 1) : '';
    const start = studioDateTimeToISO(form.allDay ? form.startDate + 'T00:00' : form.start, timezone);
    const end = studioDateTimeToISO(form.allDay ? endDateExclusive + 'T00:00' : form.end, timezone);
    if (!start || !end) {
      setValidationError(`Choose dates and times that exist in ${timezone}. Check for a daylight-saving clock change.`);
      return;
    }
    if (end <= start) { setValidationError(rangeMessage); return; }
    setValidationError('');
    const payload = {
      ...form,
      title: form.title.trim(),
      start,
      end,
      allDay: form.allDay,
      startDate: form.allDay ? form.startDate : '',
      endDateExclusive,
      dateTimezone: form.allDay ? timezone : '',
    };
    if (!canAssignCrew) delete payload.teamMembers;
    pending.current = true;
    try {
      await onSave(payload);
    } finally {
      pending.current = false;
    }
  };

  return <OperationsModal className="calendar-event-dialog" title={initialData?._id ? 'Edit studio event' : 'Schedule event'} onClose={onClose} busy={busy}
    footer={<>
      <StudioButton type="button" onClick={onClose} disabled={busy}>Cancel</StudioButton>
      <StudioButton type="submit" variant="primary" form={formId} loading={busy} loadingLabel="Saving event">Save event</StudioButton>
    </>}>
    {message && <div className="calendar-event-feedback" ref={feedback} tabIndex={-1}><WorkspaceError error={message} /></div>}
    <form id={formId} className="calendar-event-form" onSubmit={submit}>
      <fieldset className="calendar-event-fields" disabled={busy}>
        <legend className="sr-only">Event details</legend>
        <label className="studio-field calendar-event-wide">
          <span>Event title</span>
          <input name="title" className="studio-input" required maxLength={200} value={form.title ?? ''} onChange={event => change('title', event.target.value)} />
        </label>
      </fieldset>
      <fieldset className="calendar-event-fields calendar-event-section" disabled={busy}>
        <legend>Schedule</legend>
        <div className="calendar-event-time-controls calendar-event-wide">
          <label className="calendar-event-check">
            <input type="checkbox" checked={form.allDay} onChange={event => switchDayType(event.target.checked)} />
            <span>All-day event</span>
          </label>
          <span className="calendar-event-zone">{timezone}</span>
        </div>
        {form.allDay ? <>
          <DateField label="First day" type="date" name="startDate" value={form.startDate} onChange={change} />
          <DateField label="Last day" type="date" name="lastDate" value={form.lastDate} onChange={change} invalid={rangeError} descriptionId={rangeError ? formId + '-range' : formId + '-inclusive'} />
        </> : <>
          <DateField label="Starts" name="start" value={form.start} onChange={change} />
          <DateField label="Ends" name="end" value={form.end} onChange={change} invalid={rangeError} descriptionId={rangeError ? formId + '-range' : undefined} />
        </>}
        {rangeError ? <p className="calendar-event-field-error calendar-event-wide" id={formId + '-range'}>{rangeMessage}</p>
          : form.allDay && <p className="studio-muted calendar-event-wide" id={formId + '-inclusive'}>Includes the last day.</p>}
      </fieldset>
      <fieldset className="calendar-event-fields calendar-event-section" disabled={busy}>
        <legend>Project and venue</legend>
        <WorkspaceField label="Occasion" name="type" value={form.type} onChange={change} options={occasions} />
        <WorkspaceField label="Linked enquiry / project" name="lead" value={currentLead} onChange={(name, value) => { if (value !== 'current-context') change(name, value); }} options={projectChoices} />
        {canReadEnquiries && <LookupStatus lookup={leadLookup} label="Project choices" />}
        <label className="studio-field calendar-event-wide">
          <span>Venue / location</span>
          <input name="location" className="studio-input" maxLength={500} value={form.location ?? ''} onChange={event => change('location', event.target.value)} />
        </label>
        <label className="studio-field calendar-event-wide">
          <span>Shoot notes</span>
          <textarea name="description" className="studio-input" rows={3} maxLength={6000} value={form.description ?? ''} onChange={event => change('description', event.target.value)} />
        </label>
      </fieldset>
      {!canAssignCrew && hasModuleAccess(user, 'crew') && <PlanLock feature="crew">Assign crew</PlanLock>}
      {canAssignCrew && <fieldset className="calendar-event-fields calendar-event-section" disabled={busy}>
        <legend>Assigned crew</legend>
        <LookupStatus lookup={crewLookup} label="Crew choices" />
        {crew.length ? <div className="calendar-event-crew calendar-event-wide">
          {crew.map(member => <label key={member._id} className="calendar-event-check">
            <input type="checkbox" checked={form.teamMembers.includes(member.name)} onChange={event =>
              change('teamMembers', event.target.checked ? [...form.teamMembers, member.name] : form.teamMembers.filter(name => name !== member.name))}
            />
            <span>{member.name}{member.specialty && <small>{member.specialty}</small>}</span>
          </label>)}
        </div> : !crewLookup?.loading && !crewLookup?.error && !unavailableCrew.length &&
          <p className="studio-muted calendar-event-wide">Add crew members in Crew &amp; scheduling first.</p>}
        {unavailableCrew.length > 0 && <p className="studio-muted calendar-event-wide">Existing assignments include {unavailableCrew.join(', ')}.</p>}
      </fieldset>}
    </form>
  </OperationsModal>;
}

function LookupStatus({ lookup, label }) {
  if (lookup?.loading) return <p className="calendar-event-wide studio-muted" role="status">Loading {label.toLowerCase()}…</p>;
  if (!lookup?.error) return null;
  return <div className="calendar-event-wide">
    <OperationsError onRetry={lookup.reload}>{label} could not be loaded.</OperationsError>
  </div>;
}

function DateField({ label, name, value, onChange, type = 'datetime-local', invalid, descriptionId }) {
  return <label className="studio-field">
    <span>{label}</span>
    <input className="studio-input" type={type} name={name} required value={value}
      aria-invalid={invalid || undefined} aria-describedby={descriptionId} onChange={event => onChange(name, event.target.value)} />
  </label>;
}
