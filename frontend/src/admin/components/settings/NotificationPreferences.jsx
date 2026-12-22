import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Volume2, Moon, ArrowUpRight } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { hasFullModuleAccess } from '../../../utils/moduleAccess';
import { useStudioIdentity } from '../../../utils/studioIdentity';
import { NOTIFICATION_CATEGORIES, NOTIFICATION_TONES, notificationTimezone, notificationVolume, playNotificationSound } from '../../../utils/studioNotifications';
import StudioButton from '../common/StudioButton';
import StudioSelect from '../common/StudioSelect';
import { useStudioPreferences } from '../common/StudioPreferences';
import { SettingsToggle } from './SettingsEditor';
import { SettingsGroup } from './SettingsDisclosures';
import PreferenceSaveStatus from './PreferenceSaveStatus';
import './NotificationPreferences.css';

export default function NotificationPreferences() {
  const { user } = useAuth();
  const { preferences, update, syncState, retrySave } = useStudioPreferences();
  const { identity } = useStudioIdentity();
  const [notice, setNotice] = useState('');
  const selected = preferences.notificationCategories || NOTIFICATION_CATEGORIES.map(item => item.id);
  const timezone = notificationTimezone(preferences, identity?.timezone);
  const volume = notificationVolume(preferences.notificationVolume);
  const testSound = async () => {
    setNotice('');
    const played = await playNotificationSound(preferences.notificationTone, volume, { userGesture: true });
    setNotice(played ? 'Test sound played.' : 'Could not play the test sound. Check browser sound permissions and device volume.');
  };
  const updateQuietHours = (event, field) => {
    const time = event.target.value;
    if (time) update({ [field]: time });
  };

  return <div className="settings-personal-sections settings-notifications">
    <PreferenceSaveStatus syncState={syncState} retrySave={retrySave} />
    <SettingsGroup defaultOpen title="Notification display" description="Badges and banners while Studio X OS is open.">
      <SettingsToggle label="Unread badge" description="Show an unread indicator on the bell for your selected categories." value={preferences.notificationBadges !== false} onChange={notificationBadges => update({ notificationBadges })} />
      <SettingsToggle label="In-app banners" description="Show a brief banner for new notifications. Studio X OS checks for new activity about once a minute." value={preferences.notificationToasts !== false} onChange={notificationToasts => update({ notificationToasts })} />
      <p className="settings-help">The bell and Activity keep your full notification history. These controls apply to alerts inside Studio X OS.</p>
    </SettingsGroup>
    <SettingsGroup title="Sounds & volume" description="Choose an alert tone and test it on this device.">
      <SettingsToggle label="Notification sounds" description="Play a short sound for new notifications in your selected categories." value={preferences.notificationSound === true} onChange={notificationSound => update({ notificationSound })} />
      <div className="settings-personal-fields">
        <label className="studio-field">
          <span>Alert sound</span>
          <StudioSelect title="Alert sound" className="studio-input" value={preferences.notificationTone || 'chime'} onChange={event => update({ notificationTone: event.target.value })}>
            {NOTIFICATION_TONES.map(tone => <option key={tone.value} value={tone.value}>{tone.label}</option>)}
          </StudioSelect>
        </label>
        <label className="studio-field settings-notification-volume">
          <span>Volume <output>{volume}%</output></span>
          <input type="range" min="0" max="100" step="5" value={volume} aria-label="Notification volume" onChange={event => update({ notificationVolume: Number(event.target.value) })} />
        </label>
      </div>
      <div className="settings-personal-actions settings-notification-test">
        <StudioButton type="button" onClick={testSound} icon={Volume2} disabled={volume === 0}>Play test sound</StudioButton>
        <span>{volume === 0 ? 'Volume is muted.' : 'Plays once, even when sounds are off or quiet hours are active.'}</span>
      </div>
      <p className="settings-help">Team chat rings for direct calls and chimes for messages and group calls while Studio X OS is open and visible. Tap Test sound to enable audio in your browser. Your device’s volume and silent settings still apply.</p>
      {notice && <p className="settings-personal-note" role="status">{notice}</p>}
    </SettingsGroup>
    <SettingsGroup title="Alert categories" description="Choose which studio activity reaches you.">
      {NOTIFICATION_CATEGORIES.map(category => <SettingsToggle
        key={category.id}
        label={category.label}
        description={category.description}
        value={selected.includes(category.id)}
        onChange={enabled => update({ notificationCategories: enabled ? [...new Set([...selected, category.id])] : selected.filter(id => id !== category.id) })}
      />)}
      {!selected.length && <p className="settings-help">All categories are muted. Your history is still available.</p>}
    </SettingsGroup>
    <SettingsGroup title="Quiet hours" description="Schedule a break from banners and sounds.">
      <SettingsToggle label="Schedule quiet hours" description="Mute new banners and sounds during the selected hours." value={preferences.quietHoursEnabled === true} onChange={quietHoursEnabled => update({ quietHoursEnabled })} />
      <div className="settings-personal-fields settings-personal-time-range">
        <label className="studio-field"><span>Start time</span><input className="studio-input" type="time" value={preferences.quietHoursStart || '22:00'} onChange={event => updateQuietHours(event, 'quietHoursStart')} /></label>
        <label className="studio-field"><span>End time</span><input className="studio-input" type="time" value={preferences.quietHoursEnd || '08:00'} onChange={event => updateQuietHours(event, 'quietHoursEnd')} /></label>
      </div>
      <div className="settings-notification-timezone">
        <p className="settings-personal-note"><Moon size={15} aria-hidden="true" /><span><strong>{timezone}</strong> · Times can run overnight. Matching start and end times mute alerts all day.</span></p>
        <div className="settings-personal-actions"><Link className="settings-text-button" to="/admin/settings?section=language">Manage language &amp; region<ArrowUpRight size={14} aria-hidden="true" /></Link></div>
      </div>
    </SettingsGroup>
    {hasFullModuleAccess(user) && <div className="settings-personal-actions"><Link className="settings-text-button" to="/admin/settings?section=automation">Manage shared team reminders &amp; alerts<ArrowUpRight size={14} aria-hidden="true" /></Link></div>}
  </div>;
}
