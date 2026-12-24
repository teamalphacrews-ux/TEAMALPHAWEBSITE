import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  ArrowRight, ArrowUpRight, Check, ChevronLeft, ChevronRight, Layers3, List, MonitorSmartphone, MoonStar, Play, Sun, VolumeX,
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { studioImageUrl, useStudioIdentity } from '../../../utils/studioIdentity';
import { studioBadgeImage } from '../../../utils/studioProfileImage';
import { initials } from '../studio/leadUtils';
import { roleLabel } from '../../../saas/workspaceValues';
import { FONT_SIZE_MAX, FONT_SIZE_MIN, FONT_SIZE_STEP } from '../../../utils/personalPreferences';
import { STUDIO_COLOR_THEMES } from '../../../utils/studioColorThemes';
import { NOTIFICATION_CATEGORIES, NOTIFICATION_TONES, notificationVolume, playNotificationSound } from '../../../utils/studioNotifications';
import { useStudioPreferences } from '../common/StudioPreferences';
import { SettingsToggle } from './SettingsEditor';
import VolumeDial from './VolumeDial';
import { SettingsTable } from './SettingsTables';

const modes = [
  ['vision', 'Default', <Layers3 />],
  ['light', 'Day', <Sun />],
  ['dark', 'Dark', <MoonStar />],
  ['system', 'Device', <MonitorSmartphone />],
];

function Appearance({ location }) {
  const { preferences, update } = useStudioPreferences();
  const { theme, fontSizePercent, colorTheme } = preferences;
  const currentColor = STUDIO_COLOR_THEMES.find(color => color.value === colorTheme);
  const id = useId();
  const progress = (fontSizePercent - FONT_SIZE_MIN) / (FONT_SIZE_MAX - FONT_SIZE_MIN);
  return <section className="sx-preference-card sx-appearance" aria-label="Appearance">
    <div className="sx-preference-head">
      <h2>Appearance</h2>
      <Link to={location} aria-label="All workspace settings">Customize <ArrowUpRight size={16} /></Link>
    </div>
    <fieldset className="sx-display-choices" aria-label="Display mode">
      {modes.map(([mode, label, icon]) => <label key={mode}>
        <input type="radio" name={id + '-mode'} checked={theme === mode} value={mode}
          aria-label={mode === 'system' ? 'Device setting' : label + ' mode'}
          onChange={event => update({ theme: mode }, { origin: event.currentTarget.closest('label') })} />
        <span className="sx-display-preview" data-mode={mode} aria-hidden="true">
          {icon}
          {mode === 'system' && <MonitorSmartphone className="sx-device-dark" />}
          {theme === mode && <span className="sx-mode-check"><Check size={12} strokeWidth={3} /></span>}
        </span>
        <span>{label}</span>
      </label>)}
    </fieldset>
    <div className="sx-type-control">
      <div><label htmlFor={id}>Text size</label><output htmlFor={id}>{fontSizePercent}%</output></div>
      <div className="sx-type-range">
        <span aria-hidden="true">A</span>
        <input id={id} type="range" min={FONT_SIZE_MIN} max={FONT_SIZE_MAX} step={FONT_SIZE_STEP}
          aria-valuetext={fontSizePercent + '%'} value={fontSizePercent}
          style={{ '--sx-fill': (100 * progress) + '%' }}
          onChange={event => update({ fontSizePercent: event.target.valueAsNumber })} />
        <span aria-hidden="true">A</span>
      </div>
    </div>
    <div className="sx-accent-row">
      <div className="sx-accent-name"><span>Accent color</span><span>{currentColor?.label}</span></div>
      <fieldset aria-label="Accent color">
        {STUDIO_COLOR_THEMES.map(({ value, label }) => <label key={value} title={label} data-studio-palette-preview={value}>
          <input type="radio" name={id + '-color'} checked={colorTheme === value} value={value}
            aria-label={label} onChange={() => update({ colorTheme: value })} />
          <span>{colorTheme === value && <Check size={16} strokeWidth={3} aria-hidden="true" />}</span>
        </label>)}
      </fieldset>
    </div>
  </section>;
}

function Sound() {
  const { preferences, update } = useStudioPreferences();
  const volume = notificationVolume(preferences.notificationVolume);
  const id = useId();
  const play = async () => {
    try {
      if (await playNotificationSound(preferences.notificationTone, volume, { userGesture: true })) {
        toast.success('Test sound played.', { id: 'settings-test-tone', duration: 1800 });
        return;
      }
    } catch { /* The browser can block audio playback. */ }
    toast.error('Check sound permissions and device volume.', { id: 'settings-test-tone' });
  };
  return <section className="sx-preference-card sx-sound" aria-label="Sound">
    <SettingsToggle label="Alert sounds" value={preferences.notificationSound}
      onChange={notificationSound => update({ notificationSound })} />
    <VolumeDial value={volume} onChange={notificationVolume => update({ notificationVolume })} />
    <fieldset aria-label="Alert sound" className="sx-tone-choices">
      {NOTIFICATION_TONES.map(({ value, label }) => <label key={value}>
        <input type="radio" name={id} value={value} checked={preferences.notificationTone === value}
          onChange={() => update({ notificationTone: value })} />
        <span>{label}</span>
      </label>)}
    </fieldset>
    <button type="button" className="sx-play-tone" disabled={!volume} onClick={play}>
      {volume ? <Play size={14} fill="currentColor" /> : <VolumeX size={16} />}
      {volume ? 'Play test sound' : 'Volume muted'}
    </button>
  </section>;
}

function Notifications({ location }) {
  const { preferences, update } = useStudioPreferences();
  const quiet = preferences.quietHoursStart === preferences.quietHoursEnd
    ? 'Mute alerts all day' : preferences.quietHoursStart + ' – ' + preferences.quietHoursEnd;
  return <section className="sx-preference-card sx-alerts" aria-label="Quick preferences">
    <div className="sx-preference-head">
      <h2>Notifications</h2>
      <Link to={location} aria-label="All notification settings">More <ArrowUpRight size={16} /></Link>
    </div>
    {[
      ['notificationToasts', 'In-app banners'],
      ['notificationBadges', 'Unread badge'],
      ['quietHoursEnabled', 'Quiet hours', quiet],
    ].map(([key, label, description]) =>
      <SettingsToggle key={key} label={label} description={description} value={preferences[key]}
        onChange={enabled => update({ [key]: enabled })} />)}
    <Link to={location} state={{ settingsTopic: 'Quiet hours' }} className="sx-open-topic">
      Edit quiet hours <ChevronRight size={16} />
    </Link>
    <Link to={location} state={{ settingsTopic: 'Alert categories' }} className="sx-open-topic">
      Alert categories <span>{preferences.notificationCategories?.length ?? NOTIFICATION_CATEGORIES.length} of {NOTIFICATION_CATEGORIES.length}</span>
      <ChevronRight size={16} />
    </Link>
  </section>;
}

function StudioBadge({ image, name }) {
  const [failed, setFailed] = useState(false);
  return <span className="sx-studio-badge" aria-hidden="true">
    {image && !failed
      ? <img src={studioImageUrl(image.url)} alt="" data-kind={image.kind} onError={() => setFailed(true)} />
      : initials(name)}
  </span>;
}

function StudioPanel({ sectionLocation, t }) {
  const { user } = useAuth();
  const { identity, name } = useStudioIdentity();
  const studioName = user?.workspace?.name || name;
  const image = studioBadgeImage(identity);
  const person = [user?.firstName, user?.lastName].filter(Boolean).join(' ') || user?.name;
  return <section className="sx-preference-card sx-studio-portrait" aria-label="Current studio">
    <StudioBadge key={image?.url} image={image} name={studioName} />
    <h2 dir="auto">{studioName}</h2>
    <p>{person && <><bdi>{person}</bdi> · </>}{roleLabel(user?.workspaceRole)}</p>
    <Link to={sectionLocation('profile')}>{t('Studio profile')} <ArrowRight size={17} aria-hidden="true" /></Link>
  </section>;
}

// Let native scroll snapping handle trackpads and swipes. Buttons provide the same
// navigation on a keyboard, with a mouse, or when a group label is off screen.
function SettingsDirectory({ groups, sections, sectionLink, sectionLocation, summaries, t, changed, selected, onSelect }) {
  const rail = useRef(null);
  const labels = useRef(null);
  const [expanded, setExpanded] = useState(false);
  const visible = groups.filter(group => sections.some(section => section.group === group));
  const index = Math.max(0, visible.indexOf(selected));
  const active = visible[index];
  const move = (next, instant = false) => {
    const track = rail.current;
    const target = track.children[next];
    if (!target) return;
    track.scrollTo({ left: target.offsetLeft, behavior: instant ? 'instant' : 'auto' });
  };
  // Restore the last category when returning from a detail page or search.
  const restoreIndex = useRef(index);
  useLayoutEffect(() => {
    if (!expanded) move(restoreIndex.current, true);
  }, [expanded]);
  useLayoutEffect(() => {
    const bar = labels.current;
    const button = bar?.children[index];
    if (button) bar.scrollTo({ left: button.offsetLeft - (bar.clientWidth - button.offsetWidth) / 2 });
  }, [index, expanded]);
  const follow = event => {
    const track = event.currentTarget;
    if (!expanded && track.clientWidth) {
      const next = visible[Math.round(track.scrollLeft / track.clientWidth)];
      if (next && next !== active) {
        restoreIndex.current = visible.indexOf(next);
        onSelect(next);
      }
    }
  };
  return <section className="settings-directory sx-preference-card sx-settings-browser" aria-label="All settings" id="settings-directory" tabIndex={-1}>
    <div className="sx-preference-head">
      <h2>{t('All settings')}</h2>
      {visible.length > 1 && <div className="sx-browse-actions">
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <List size={17} />{expanded ? 'Group view' : 'Show all'}
        </button>
        {!expanded && <>
          <button type="button" aria-label="Previous settings group" disabled={!index} onClick={() => move(index - 1)}><ChevronLeft size={18} /></button>
          <button type="button" aria-label="Next settings group" disabled={index === visible.length - 1} onClick={() => move(index + 1)}><ChevronRight size={18} /></button>
        </>}
      </div>}
    </div>
    {!expanded && <div className="sx-group-choices" role="group" aria-label="Settings groups" ref={labels}>
      {visible.map((group, i) => <button type="button" key={group} aria-pressed={i === index} onClick={() => move(i)}>
        {t(group)}
        {sections.some(section => section.group === group && changed.includes(section.id)) &&
          <span className="settings-unsaved-dot" role="img" aria-label="Unsaved changes" />}
      </button>)}
    </div>}
    <div className={'sx-setting-groups' + (expanded ? ' is-expanded' : '')} ref={rail} onScroll={follow}>
      {visible.map(group => <section className="settings-category" data-current={group === active} key={group} aria-label={t(group)}>
        {expanded && <header><h2>{t(group)}</h2></header>}
        <SettingsTable title={t(group)} sections={sections.filter(section => section.group === group)}
          changed={changed} sectionLocation={sectionLocation} summaries={summaries} onSelect={onSelect} sectionLink={sectionLink} />
      </section>)}
    </div>
  </section>;
}

export default function SettingsDashboard({ sections, groups, sectionLocation, ...directory }) {
  const { t } = directory;
  const has = id => sections.some(section => section.id === id);
  return <div className="sx-settings-dashboard">
    {has('profile') && <StudioPanel sectionLocation={sectionLocation} t={t} />}
    {has('workspace') && <Appearance location={sectionLocation('workspace')} />}
    {has('notifications') && <>
      <Sound />
      <Notifications location={sectionLocation('notifications')} />
    </>}
    <SettingsDirectory sections={sections} sectionLocation={sectionLocation} groups={groups} {...directory} />
  </div>;
}
