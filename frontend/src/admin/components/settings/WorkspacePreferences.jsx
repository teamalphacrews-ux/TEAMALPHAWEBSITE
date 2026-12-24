import StudioSelect from '../common/StudioSelect';
import StudioButton from '../common/StudioButton';
import { createElement, useId, useState } from 'react';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';
import { Layers3, Sun, Moon, Monitor, SlidersHorizontal, RotateCcw, Check, Cloud, RefreshCw } from 'lucide-react';
import { useStudioPreferences } from '../common/StudioPreferences';
import OverviewCustomizerDialog from '../common/OverviewCustomizerDialog';
import { SettingsToggle } from './SettingsEditor';
import { SettingsGroup } from './SettingsDisclosures';
import { Link } from 'react-router-dom';
import { STUDIO_LANDING_PAGES, OVERVIEW_CARDS } from '../../../utils/overviewPreferences';
import { FONT_SIZE_MIN, FONT_SIZE_MAX, FONT_SIZE_STEP, FONT_SIZE_DEFAULT } from '../../../utils/personalPreferences';
import WorkspaceColorThemes from './WorkspaceColorThemes';
import './WorkspacePreferences.css';

const themes = [
  { value: 'light', label: IS_COMMERCIAL_DEPLOYMENT ? 'Day mode' : 'Daylight', description: 'White workspace surfaces', icon: Sun },
  { value: 'dark', label: 'Dark mode', description: 'Black workspace background', icon: Moon },
  ...(IS_COMMERCIAL_DEPLOYMENT ? [{ value: 'vision', label: 'Default mode', description: 'Navy and indigo', icon: Layers3 }] : []),
  { value: 'system', label: 'Device setting', description: 'Follows your device appearance', icon: Monitor },
];
const syncMessages = {
  loading: 'Loading your personal preferences…',
  saving: 'Saving your personal preferences…',
  frozen: 'Preference changes apply only to this session while your account is frozen.',
  saved: 'Saved to your Studio OS account.',
  local: 'Saved on this device. Account sync is unavailable.',
  preview: 'Saved on this device for this sample preview.',
  memory: 'Applied for now. Preferences could not be saved; keep this page open and retry.',
};

export default function WorkspacePreferences() {
  const { preferences, update, resetPreferences, syncState, retrySave } = useStudioPreferences();
  const [customizing, setCustomizing] = useState(false), [confirmReset, setConfirmReset] = useState(false), [notice, setNotice] = useState('');
  const themeGroup = useId(), fontSizeId = useId(), viewGroup = useId();
  const fontSize = preferences.fontSizePercent;
  const fontProgress = (fontSize - FONT_SIZE_MIN) / (FONT_SIZE_MAX - FONT_SIZE_MIN) * 100;
  return <div className="settings-pref-panel">
    <div className="settings-pref-status" role="status"><Cloud size={17} aria-hidden="true" /><span>{syncMessages[syncState] || syncMessages.loading}</span>{['local', 'memory'].includes(syncState) && <button type="button" className="studio-button small" onClick={retrySave}><RefreshCw size={14} />Retry sync</button>}</div>
    <SettingsGroup defaultOpen className="settings-pref-section" title="Appearance & motion">
      <fieldset className="settings-display-modes">
        <legend>Display mode</legend>
        <div className="settings-display-grid">
          {themes.map(({ value, label, description, icon }) => (
            <label key={value} className="settings-display-option">
              <input type="radio" name={themeGroup} value={value} checked={preferences.theme === value} aria-label={label} aria-describedby={themeGroup + '-' + value} onChange={event => update({ theme: value }, { origin: event.currentTarget.closest('label') })} />
              {createElement(icon, { size: 17, 'aria-hidden': true })}
              <span><strong>{label}</strong><small id={themeGroup + '-' + value}>{description}</small></span>
              <Check className="settings-display-check" size={14} aria-hidden="true" />
            </label>
          ))}
        </div>
      </fieldset>
      <div className="settings-workspace-sizing">
        <div className="settings-font-size">
          <div className="settings-font-size-heading">
            <label htmlFor={fontSizeId}>Font size</label>
            <output htmlFor={fontSizeId} aria-hidden="true">{fontSize}%</output>
          </div>
          <p id={fontSizeId + '-hint'}>The default workspace text size is {FONT_SIZE_DEFAULT}%.</p>
          <input id={fontSizeId} type="range" min={FONT_SIZE_MIN} max={FONT_SIZE_MAX} step={FONT_SIZE_STEP}
            value={fontSize} aria-valuetext={fontSize + '%'} aria-describedby={fontSizeId + '-hint'}
            style={{ '--settings-font-progress': fontProgress + '%' }}
            onChange={event => update({ fontSizePercent: event.currentTarget.valueAsNumber })} />
          <div className="settings-font-size-scale">
            <span aria-hidden="true">{FONT_SIZE_MIN}%</span>
            <StudioButton type="button" variant="ghost" size="sm" aria-label={`Reset font size to ${FONT_SIZE_DEFAULT}%`}
              onClick={() => update({ fontSizePercent: FONT_SIZE_DEFAULT })} disabled={fontSize === FONT_SIZE_DEFAULT}>Reset</StudioButton>
            <span aria-hidden="true">{FONT_SIZE_MAX}%</span>
          </div>
        </div>
        <fieldset className="settings-view-size" aria-describedby={viewGroup + '-hint'}>
          <legend>Overall view</legend>
          <p id={viewGroup + '-hint'}>Spacing for cards, rows, and controls.</p>
          <div className="settings-view-options">
            {['Small', 'Default', 'Big'].map(label => (
              <label key={label}>
                <input type="radio" name={viewGroup} value={label.toLowerCase()}
                  checked={preferences.viewSize === label.toLowerCase()}
                  onChange={event => update({ viewSize: event.currentTarget.value })} />
                <span>{label}<Check size={14} aria-hidden="true" /></span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      <WorkspaceColorThemes current={preferences.colorTheme} onChange={colorTheme => update({ colorTheme })} />
      <SettingsToggle label="Reduce motion" description="Keep dashboard cards and transitions still. Your device’s reduced-motion preference is always respected." value={preferences.reduceMotion} onChange={reduceMotion => update({ reduceMotion })} />
    </SettingsGroup>
    <SettingsGroup className="settings-pref-section" title="Phone layout & overview" description="Keep your daily workspace focused.">
      <label className="studio-field">Bottom navigation<StudioSelect title="Bottom navigation" className="studio-input" value={preferences.mobileTab} onChange={event => update({mobileTab:event.target.value})}><option value="projects">Show Projects</option><option value="finance">Show Finance</option></StudioSelect></label>
      <label className="studio-field">Overview opens in<StudioSelect title="Overview opens in" className="studio-input" value={preferences.overviewMode} onChange={event => update({overviewMode:event.target.value})}><option value="today">Today · Work and next actions</option><option value="insights">Insights · Charts and custom cards</option></StudioSelect></label>
      <SettingsToggle label="Photography tips card" description="Show rotating tips and business encouragement in Overview." value={preferences.showInspiration} onChange={showInspiration=>update({showInspiration})}/>
      <SettingsToggle label="Weekly activity strip" description="Show your activity streak between insight cards." value={preferences.showActivityStreak} onChange={showActivityStreak=>update({showActivityStreak})}/>
      <Link className="studio-button" to="/admin/offline-drafts">Open offline drafts</Link>
    </SettingsGroup>
    <SettingsGroup className="settings-pref-section" title="Start page" description="Choose the page that opens after sign-in.">
      <div className="settings-pref-row"><label className="studio-field settings-pref-start"><span>Start page</span><StudioSelect title="Start page" className="studio-input" value={preferences.landingPage} onChange={event => update({ landingPage: event.target.value })}>{STUDIO_LANDING_PAGES.map(page => <option value={page.value} key={page.value}>{page.label}</option>)}</StudioSelect></label></div>
    </SettingsGroup>
    <SettingsGroup className="settings-pref-section" title="Overview cards" description="Show, hide and reorder your dashboard cards.">
      <div className="settings-pref-row"><div><p>{preferences.visibleCards.length} of {OVERVIEW_CARDS.length} cards visible. Show, hide or reorder your overview cards.</p></div><button type="button" className="studio-button" onClick={() => setCustomizing(true)}><SlidersHorizontal size={16} />Customize overview</button></div>
    </SettingsGroup>
    <SettingsGroup className="settings-pref-section settings-pref-reset" title="Reset preferences" description="Restore the default personal workspace.">
      <div className="settings-pref-row"><div><p>Restore {IS_COMMERCIAL_DEPLOYMENT ? 'Default' : 'Daylight'} mode, English, India region, default display formats and notification preferences, the Overview start page and all default cards. Studio settings and records are kept.</p></div><button type="button" className="studio-button" onClick={() => { setConfirmReset(true); setNotice(''); }}><RotateCcw size={15} />Reset personal preferences</button></div>
      {confirmReset && <div className="settings-pref-confirm" role="group" aria-label="Confirm preference reset"><p>Reset your personal workspace preferences?</p><div><button type="button" className="studio-button" onClick={() => setConfirmReset(false)}>Cancel</button><button type="button" className="studio-button primary" onClick={() => { resetPreferences(); setConfirmReset(false); setNotice('Default personal preferences applied.'); }}>Reset preferences</button></div></div>}
      {notice && <p className="settings-pref-notice" role="status">{notice}</p>}
    </SettingsGroup>
    {customizing && <OverviewCustomizerDialog onClose={() => setCustomizing(false)} />}
  </div>;
}
