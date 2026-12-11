import StudioButton from './StudioButton';
import './documentRunningTotal.css';

export default function DocumentRunningTotal({ label, amount, summaryId, settingsId, onSummary, onSettings }) {
  return (
    <aside className="document-running-total" aria-label={`Running ${label.toLowerCase()}`}>
      <div><span>{label}</span><strong>{amount}</strong></div>
      <StudioButton type="button" variant="ghost" aria-controls={summaryId} onClick={onSummary}>Summary</StudioButton>
      <StudioButton type="button" variant="ghost" aria-controls={settingsId} onClick={onSettings}>Settings</StudioButton>
    </aside>
  );
}
