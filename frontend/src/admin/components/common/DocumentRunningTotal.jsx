import { ArrowDown, ChevronDown, Settings2 } from 'lucide-react';
import StudioButton from './StudioButton';
import './documentRunningTotal.css';

function jumpTo(element) {
  element?.focus({ preventScroll: true });
  element?.scrollIntoView({ block: 'start' });
}

export default function DocumentRunningTotal({ documentName, amount, summaryRef, settingsRef, phone, settingsOpen, setSettingsOpen }) {
  const name = documentName.toLowerCase();
  const summaryId = name + '-summary-heading';
  const settingsId = name + '-builder-settings';
  const showSummary = () => {
    if (!phone || !settingsOpen) return jumpTo(summaryRef.current);
    setSettingsOpen(false);
    requestAnimationFrame(() => jumpTo(summaryRef.current));
  };

  if (phone) {
    const toggleSettings = () => {
      setSettingsOpen(!settingsOpen);
      if (!settingsOpen) requestAnimationFrame(() => settingsRef.current?.scrollIntoView({ block: 'start' }));
    };
    return (
      <div className="document-running-total">
        <button type="button" className="studio-document-settings-toggle" aria-controls={settingsId}
          aria-expanded={settingsOpen} onClick={toggleSettings}>
          <Settings2 size={17} aria-hidden="true" />
          {documentName} settings
          <ChevronDown size={15} aria-hidden="true" />
        </button>
        <button type="button" className="document-summary-link" aria-controls={summaryId} onClick={showSummary}>
          <span>Summary</span>
          <strong>{amount}</strong>
          <ArrowDown size={15} aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <aside className="document-running-total" aria-label={`Running ${name} total`}>
      <div><span>{documentName} total</span><strong>{amount}</strong></div>
      <StudioButton type="button" variant="ghost" aria-controls={summaryId} onClick={showSummary}>Summary</StudioButton>
      <StudioButton type="button" variant="ghost" aria-controls={settingsId} onClick={() => jumpTo(settingsRef.current)}>Settings</StudioButton>
    </aside>
  );
}
