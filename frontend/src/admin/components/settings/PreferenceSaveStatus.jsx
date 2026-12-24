import { Cloud, RefreshCw } from 'lucide-react';
import StudioButton from '../common/StudioButton';
import './personalPreferenceSections.css';

const syncMessages = {
  loading: 'Loading your personal preferences…',
  saving: 'Saving your personal preferences…',
  frozen: 'Preference changes apply only to this session while your account is frozen.',
  saved: 'Personal preferences saved to your account.',
  local: 'Saved on this device. Account sync is unavailable.',
  preview: 'Saved on this device for this sample preview.',
  memory: 'Applied for this session. Retry to save your preferences.',
};

export default function PreferenceSaveStatus({ syncState, retrySave }) {
  return <div className="settings-personal-sync">
    <p role="status">
      <Cloud size={16} aria-hidden="true" />
      <span>{syncMessages[syncState] || syncMessages.loading}</span>
    </p>
    {['local', 'memory'].includes(syncState) && <StudioButton type="button" icon={RefreshCw} onClick={retrySave}>Retry sync</StudioButton>}
  </div>;
}
