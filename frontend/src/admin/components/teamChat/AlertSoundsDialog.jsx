import { useState } from 'react';
import { BellRing, Volume2 } from 'lucide-react';
import { useStudioIdentity } from '../../../utils/studioIdentity';
import { notificationQuietNow, notificationVolume, playNotificationSound } from '../../../utils/studioNotifications';
import { useStudioPreferences } from '../common/StudioPreferences';
import { OperationsModal } from '../operations/OperationsUI';
import StudioButton from '../common/StudioButton';
import { chatSoundsEnabled } from './chatAlerts';

export default function AlertSoundsDialog({ onClose }) {
  const { preferences, update, syncState } = useStudioPreferences();
  const { identity } = useStudioIdentity();
  const [result, setResult] = useState('');
  const enabled = chatSoundsEnabled(preferences);
  const categories = preferences.notificationCategories;
  const volume = notificationVolume(preferences.notificationVolume) || 50;
  const quiet = notificationQuietNow(preferences, new Date(), identity?.timezone);
  async function test() {
    if (!enabled) {
      update({ notificationSound: true, notificationVolume: volume,
        ...(categories && !categories.includes('messages') && { notificationCategories: [...categories, 'messages'] }) });
    }
    const played = await playNotificationSound(preferences.notificationTone, volume, { userGesture: true });
    setResult(played ? 'Test sound played. Check your device volume if you didn’t hear it.' :
      'Sound is blocked. Check browser permissions and try again.');
  }

  return <OperationsModal title="Alert sounds" className="tc-sheet tc-sound-sheet" onClose={onClose}
    description={enabled ? 'Notification sounds are on.' : 'Notification sounds are off for Team chat.'}
    footer={<>
      <StudioButton type="button" variant="ghost" onClick={onClose}>Close</StudioButton>
      <StudioButton type="button" variant="primary" icon={enabled ? Volume2 : BellRing} onClick={test}>
        {enabled ? 'Test sound' : 'Turn on sounds'}
      </StudioButton>
    </>}>
    <div className="tc-alert-details">
      <p>Direct calls ring. New messages and group calls chime while Studio X OS is visible. Muted chats stay silent.</p>
      <p>{typeof navigator.vibrate === 'function' ? 'Your device can also vibrate if allowed.' :
        'This browser does not support vibration.'}</p>
      {!enabled && <p>Turning on sounds plays a test at {volume}% and enables alerts for Messages &amp; calls and your other selected categories.</p>}
      {quiet && <strong>Quiet hours are active. Only the test will play.</strong>}
      <p>Change the tone, volume or quiet hours in Settings → Sound &amp; notifications.</p>
      {result && <p role="status">{result}</p>}
      {['local', 'memory'].includes(syncState) && <p role="alert">Your preference hasn’t synced yet. Check your connection.</p>}
    </div>
  </OperationsModal>;
}
