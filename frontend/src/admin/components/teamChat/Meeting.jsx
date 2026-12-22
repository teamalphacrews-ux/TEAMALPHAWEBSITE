import { useId, useRef, useState } from 'react';
import { CalendarPlus, CalendarDays, Video } from 'lucide-react';
import { OperationsModal } from '../operations/OperationsUI';
import { operationError } from '../operations/operationsUtils';
import StudioButton from '../common/StudioButton';
import { calendarFile, localTimeValue, meetingLink, prepareMeeting } from './meetingCalendar';
import './meeting.css';

const halfHour = 30 * 60000;

export function MeetingDialog({ onClose, onSchedule, roomTitle }) {
  const formId = useId();
  const [initialStart] = useState(() =>
    localTimeValue(new Date(Math.ceil((Date.now() + 5 * 60000) / halfHour) * halfHour)));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  async function submit(event) {
    event.preventDefault();
    if (pending.current) return;
    const payload = prepareMeeting(Object.fromEntries(new FormData(event.currentTarget)));
    if (payload.error) return setError(payload.error);
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await onSchedule(payload);
      onClose();
    } catch (err) {
      setError(operationError(err, 'Couldn’t schedule this meeting. Check the conversation before trying again.'));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <OperationsModal title="Schedule meeting" className="sx-meeting-dialog" busy={busy} onClose={onClose}
    description={<>Visible to everyone in <strong>{roomTitle}</strong>. Each person can add it to their calendar.</>}
    footer={<>
      <StudioButton type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</StudioButton>
      <StudioButton type="submit" form={formId} variant="primary" loading={busy} loadingLabel="Scheduling meeting">
        Schedule meeting
      </StudioButton>
    </>}>
    <form className="sx-meeting-form" onSubmit={submit} id={formId}>
      <label className="studio-field"><span>Meeting title</span>
        <input name="title" className="studio-input" required maxLength={140} disabled={busy} placeholder="Shoot planning" />
      </label>
      <div className="sx-meeting-time">
        <label className="studio-field"><span>Starts</span>
          <input name="start" type="datetime-local" className="studio-input" defaultValue={initialStart}
            required disabled={busy} aria-describedby={formId + '-zone'} />
        </label>
        <label className="studio-field"><span>Duration (minutes)</span>
          <input name="duration" type="number" inputMode="numeric" className="studio-input" required
            min={5} max={480} step={1} defaultValue={30} disabled={busy} />
        </label>
      </div>
      <span id={formId + '-zone'} className="sx-meeting-zone">Your local time · {Intl.DateTimeFormat().resolvedOptions().timeZone}</span>
      <label className="studio-field"><span>Meeting link (optional)</span>
        <input name="link" className="studio-input" type="url" disabled={busy} maxLength={500}
          autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="https://" />
      </label>
      {error && <div role="alert">{error}</div>}
    </form>
  </OperationsModal>;
}

function download(message) {
  const file = new Blob([calendarFile(message)], { type: 'text/calendar;charset=utf-8' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(file);
  link.href = url;
  link.download = 'studio-meeting.ics';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function MeetingCard({ message, onCancel }) {
  const { text, meeting } = message;
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const start = new Date(meeting.start);
  const link = meetingLink(meeting.url);
  const when = start.toLocaleString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  });

  async function cancel() {
    setBusy(true);
    setError('');
    try {
      await onCancel();
      setConfirm(false);
    } catch (err) {
      setError(operationError(err, 'Couldn’t cancel the meeting. Check the conversation before trying again.'));
    } finally {
      setBusy(false);
    }
  }

  return <section className="sx-meeting-card" aria-label={meeting.cancelled ? 'Cancelled meeting' : 'Meeting'}>
    <div className="sx-meeting-label">
      <CalendarDays size={16} aria-hidden="true" />{meeting.cancelled ? 'Meeting cancelled' : 'Meeting'}
    </div>
    <strong>{text}</strong>
    <time dateTime={meeting.start}>{when} · {meeting.minutes} min</time>
    {meeting.cancelled ? <span>Remove any saved copy from your calendar.</span> :
      <div className="sx-meeting-actions">
        {link && <a className="studio-button primary" href={link} rel="noopener noreferrer" target="_blank">
          <Video size={16} aria-hidden="true" /> Join meeting<span className="sr-only"> in a new tab</span>
        </a>}
        <StudioButton type="button" icon={CalendarPlus} onClick={() => download(message)}>Add to calendar</StudioButton>
        {onCancel && <StudioButton variant="ghost" type="button" aria-haspopup="dialog" onClick={() => {
          setError('');
          setConfirm(true);
        }}>Cancel meeting</StudioButton>}
      </div>}
    {confirm && onCancel && !meeting.cancelled && <OperationsModal title="Cancel meeting?" className="sx-meeting-dialog"
      onClose={() => setConfirm(false)} busy={busy}
      footer={<>
        <StudioButton type="button" disabled={busy} onClick={() => setConfirm(false)}>Keep meeting</StudioButton>
        <StudioButton type="button" variant="destructive" loading={busy} loadingLabel="Cancelling meeting" onClick={cancel}>
          Cancel meeting
        </StudioButton>
      </>}>
      <strong>{text}</strong>
      <p>Everyone in this conversation will see the cancellation. Saved calendar copies need to be removed separately.</p>
      {error && <div role="alert">{error}</div>}
    </OperationsModal>}
  </section>;
}
