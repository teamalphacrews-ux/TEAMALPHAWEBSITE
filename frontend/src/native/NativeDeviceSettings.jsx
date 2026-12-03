import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, Bell, CloudOff, RefreshCw, ArrowUpRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { canAccessStudioPath } from '../utils/moduleAccess';
import StudioButton from '../admin/components/common/StudioButton';
import { SettingsToggle } from '../admin/components/settings/SettingsEditor';
import { SettingsGroup } from '../admin/components/settings/SettingsDisclosures';
import { nativeDeviceAvailable, deviceRequest, pushPreferenceKey } from './deviceFeatures';
import '../admin/components/settings/personalPreferenceSections.css';

const offlineDraftsPath = '/admin/offline-drafts';

function refreshDeviceStatus() {
  window.dispatchEvent(new Event('studio-device-refresh'));
}

function pushStatus(status, checking, error) {
  if (checking) return 'Checking this iPhone…';
  if (error && !status) return 'Device status is unavailable. Try refreshing.';
  if (status?.notifications === 'denied') return 'Notifications are turned off in iPhone Settings.';
  if (!status?.pushConfigured || !status?.serverConfigured) return 'Push notifications require Apple push configuration for this build and server.';
  return status.registered ? 'This iPhone is connected.' : 'Connect this iPhone to receive studio updates.';
}

export default function NativeDeviceSettings() {
  const { user, token } = useAuth();
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const native = nativeDeviceAvailable();
  const checking = native && (refreshing || (!status && !error));
  const denied = status?.notifications === 'denied';
  const canEnablePush = status?.pushConfigured && status?.serverConfigured && !status?.registered && !denied;

  useEffect(() => {
    if (!native) return;
    const receive = event => {
      if (event.detail.error) setError(event.detail.error);
      else {
        setStatus(event.detail);
        setError('');
      }
      setRefreshing(false);
    };
    window.addEventListener('studio-device-status', receive);
    refreshDeviceStatus();
    return () => window.removeEventListener('studio-device-status', receive);
  }, [native]);

  const change = async action => {
    setBusy(true);
    setError('');
    try {
      await action();
      refresh();
    } catch (failure) {
      setError(failure?.message || 'The device setting could not be changed.');
    } finally {
      setBusy(false);
    }
  };

  const refresh = () => {
    setRefreshing(true);
    refreshDeviceStatus();
  };

  const enablePush = () => change(async () => {
    const result = await window.StudioOSNative.requestNotifications();
    if (['authorized', 'provisional', 'ephemeral'].includes(result?.notifications)) localStorage.setItem(pushPreferenceKey(user), 'true');
  });

  const disconnectPush = () => change(async () => {
    localStorage.setItem(pushPreferenceKey(user), 'false');
    window.dispatchEvent(new Event('studio-device-disconnect'));
    await window.StudioOSNative.disconnectNotifications();
    await deviceRequest('/' + encodeURIComponent(status.installationId), token, 'DELETE');
    setStatus(previous => ({ ...previous, registered: false }));
  });

  return <div className="settings-personal-sections">
    {error && <p className="studio-error" role="alert">{error}</p>}
    <SettingsGroup defaultOpen title="App privacy" description="Lock Studio X OS when the iPhone app returns from the background.">
      <p className="settings-personal-note"><ShieldCheck size={16} aria-hidden="true" /><span>Use Face ID, Touch ID or your device passcode to unlock the app.</span></p>
      {native
        ? <SettingsToggle
            label="Lock Studio X OS"
            description={status && !status.canAuthenticate ? 'Set an iPhone passcode before enabling app lock.' : 'Your iPhone asks you to authenticate before changing this setting.'}
            disabled={!status || busy || checking || (!status.canAuthenticate && !status.privacyLockEnabled)}
            value={Boolean(status?.privacyLockEnabled)}
            onChange={value => change(() => window.StudioOSNative.setPrivacyLock(value))}
          />
        : <p className="settings-personal-note">App lock is available in the installed iPhone app.</p>}
      {checking && <p className="settings-personal-note" role="status">Checking this iPhone…</p>}
    </SettingsGroup>
    <SettingsGroup title="Push notifications" description="Open an enquiry, event or document directly from an alert.">
      <p className="settings-personal-note"><Bell size={16} aria-hidden="true" /><span>Notification previews show a generic studio update. Client information stays inside the app.</span></p>
      <p className="settings-personal-note" role="status">{native ? pushStatus(status, checking, error) : 'Push notifications are available in the installed iPhone app.'}</p>
      {(denied || canEnablePush || status?.registered) && <div className="settings-personal-actions">
        {denied && <StudioButton type="button" disabled={busy || checking} onClick={() => change(() => window.StudioOSNative.openSystemSettings())}>Open iPhone Settings</StudioButton>}
        {canEnablePush && <StudioButton type="button" variant="primary" disabled={busy || checking} onClick={enablePush}>Enable notifications</StudioButton>}
        {status?.registered && <StudioButton type="button" disabled={busy || checking} onClick={disconnectPush}>Disconnect this iPhone</StudioButton>}
      </div>}
    </SettingsGroup>
    <SettingsGroup title="Offline drafts" description="Prepare work when your connection drops.">
      <p className="settings-personal-note"><CloudOff size={16} aria-hidden="true" /><span>Keep new enquiries, quotation drafts and project notes on this device. Review and submit them when you reconnect.</span></p>
      <p className="settings-help">Reconnect to open the app from fully closed or browse existing client records.</p>
      {canAccessStudioPath(user, offlineDraftsPath) && <div className="settings-personal-actions">
        <Link className="studio-button" to={offlineDraftsPath}>Open offline drafts<ArrowUpRight size={16} aria-hidden="true" /></Link>
      </div>}
    </SettingsGroup>
    {native && <div className="settings-personal-actions">
      <StudioButton type="button" icon={RefreshCw} disabled={busy} loading={checking} onClick={refresh}>Refresh device status</StudioButton>
    </div>}
  </div>;
}
