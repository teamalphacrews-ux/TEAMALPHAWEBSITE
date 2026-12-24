import WorkspaceMotionTitle from '../components/common/WorkspaceMotionTitle';
import { hasFullModuleAccess } from '../../utils/moduleAccess';
import { canWriteWorkspaceModule } from '../../utils/workspaceActions';
import StudioButton from '../components/common/StudioButton';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useOutletContext, useSearchParams } from 'react-router-dom';
import {
  Save, Search, X, ArrowLeft, ChevronRight, RotateCcw, UserRound, UsersRound, CircleUserRound,
  SlidersHorizontal, Languages, Volume2, Smartphone, Building2,
  Palette, Wallet, Bell, Mail, ListChecks, Workflow,
  Eye, Plug, ShieldCheck, Database,
} from 'lucide-react';
import toast from 'react-hot-toast';
import axios from 'axios';
import { WorkspaceError, WorkspaceEmpty } from '../components/operations/WorkspaceUI';
import { OperationsModal } from '../components/operations/OperationsUI';
import { useWorkspaceData, recordError } from '../components/operations/workspaceData';
import { operationAuth } from '../components/operations/operationsUtils';
import API from '../../utils/apiConfig';
import { paymentChanges } from '../../utils/studioPaymentSettings';
import { useAuth } from '../../context/AuthContext';
import SettingsIcon from '../components/settings/SettingsIcon';
import SettingsEditor from '../components/settings/SettingsEditor';
import DocumentAutomationSummary from '../components/settings/DocumentAutomationSummary';
import { isWorkspaceSession, saasRequest, workspaceId } from '../../saas/api';
import { canReviewStudioSetup, STUDIO_SETUP_REVIEW_PATH } from '../../saas/studioSetupAccess';
import { IS_COMMERCIAL_DEPLOYMENT, SAAS_RELEASE_ENABLED } from '../../saas/release';
import { SettingsDisclosures } from '../components/settings/SettingsDisclosures';
import WorkspacePreferences from '../components/settings/WorkspacePreferences';
import LocalePreferences from '../components/settings/LocalePreferences';
import NotificationPreferences from '../components/settings/NotificationPreferences';
import { useStudioPreferences } from '../components/common/StudioPreferences';
import { studioText } from '../../utils/studioTranslations';
import { formatWorkspaceTime } from '../../utils/workspaceLocale';
import NativeDeviceSettings from '../../native/NativeDeviceSettings';
import SecurityRecoveryPanel from '../components/settings/SecurityRecoveryPanel';
import StudioStartFresh from '../components/settings/StudioStartFresh';
import AccountDetails from '../components/settings/AccountDetails';
import { canResetStudioData, resetCompletionNotice, studioResetNoticeKey } from '../../utils/studioDataReset';
import { settingsWithDefaults, changedSettingsSections, settingsSectionKeys, restoreSettingsSection } from '../../utils/settingsEditorState';
import { changedQuotePresetLists, quotePresetGroups, quotePresetListError } from '../../utils/quotePresets';
import { findSettingsTopic } from '../../utils/settingsTopics';
import { settingsSummaries } from '../../utils/settingsSummaries';
import { TopicTable } from '../components/settings/SettingsTables';
import { createSettingsActionGate } from '../../utils/settingsActionGate';
import './studioSettings.css';
import './settingsGrouped.css';
import SettingsDashboard from '../components/settings/SettingsDashboard';
import PreferenceSaveStatus from '../components/settings/PreferenceSaveStatus';
import '../components/settings/settingsDashboard.css';

const groupNames = ['Personal', 'Studio', 'Workflow', 'Workspace management'];
const personalSectionIds = ['account', 'workspace', 'language', 'notifications', 'device'];

// Keep the fuller descriptions in the editor and searchable from the directory.
const directoryHints = {
  account: 'Name, sign-in and account deletion',
  workspace: 'Appearance, text size and layout',
  language: 'Language, dates and time zone',
  notifications: 'Sounds, banners and quiet hours',
  device: 'Privacy lock, push alerts and drafts',
  profile: 'Business name and contact details',
  branding: 'Logo, colours and document styles',
  billing: 'UPI, bank details and payment plans',
  automation: 'Client reminders and team alerts',
  communication: 'Sender details and message defaults',
  'quote-presets': 'Items, digital copies and albums',
  production: 'Checklists and delivery stages',
  client: 'What clients can see in shared links',
  connections: 'Email, calendar and connected apps',
  security: 'Permissions and signed-in devices',
  backups: 'Restore records or reset your studio',
};

const sections = [
  ['account', 'Account details', 'Manage your name and review your sign-in and studio access.', CircleUserRound, 'indigo', 'Personal', 'email first last name profile password Google Apple membership delete account permanently close remove'],
  ['workspace', 'My workspace', 'Appearance, text size, layout and overview.', SlidersHorizontal, 'violet', 'Personal', 'dark light daylight system device setting mode theme accent color colour palette font text size slider overall view small default big spacing density animations reduced motion homepage landing dashboard cards order reset' + (IS_COMMERCIAL_DEPLOYMENT ? ' vision navy indigo' : '')],
  ['language', 'Language & region', 'Choose your language, date formats and time zone.', Languages, 'blue', 'Personal', 'Indian Hindi Bengali Marathi Telugu Tamil Gujarati Urdu Kannada Odia Malayalam English country region locale timezone date time numbers'],
  ['notifications', 'Sound & notifications', 'Your in-app sounds, banners and quiet hours.', Volume2, 'rose', 'Personal', 'sound volume tone chime bell notification badge banner quiet hours do not disturb alerts mute'],
  ['device', 'App & device', 'Privacy lock, push alerts and offline drafts.', Smartphone, 'blue', 'Personal', 'Face ID Touch ID passcode offline drafts push iPhone app privacy'],
  ['profile', 'Studio profile', 'Your business identity and contact details.', Building2, 'blue', 'Studio', 'name legal GSTIN tax photo address phone email website whatsapp instagram facebook social'],
  ['branding', 'Brand & documents', 'Make every client document feel like your studio.', Palette, 'violet', 'Studio', 'logo cover image colour color typography font preview'],
  ['billing', 'Billing & payments', 'UPI ID, bank details, invoice defaults and payment plans.', Wallet, 'green', 'Studio', 'client smart link account holder number IFSC banking transfer PhonePe Google Pay GPay instructions quotation numbering prefix discount tax GST installments milestones financial year due date'],
  ['automation', 'Reminders & alerts', 'Shared rules for client reminders and team alerts.', Bell, 'amber', 'Workflow', 'auto create invoice approval quotation validity expiry notifications briefing daily digest payment reminder'],
  ['communication', 'Email & messages', 'Shared sender details and client message defaults.', Mail, 'cyan', 'Workflow', 'sender reply subject support hours terms deliverables mail test SMTP'],
  ['quote-presets', 'Quote presets', 'Manage item requirements, soft copies, and album choices.', ListChecks, 'indigo', 'Workflow', 'quotation presets photography video photos album sizes covers requirements deliverables digital copies binding paper finishes presentation boxes'],
  ['production', 'Production templates', 'Reusable checklists for thoughtful delivery.', Workflow, 'indigo', 'Workflow', 'photos album traditional video cinematic film stages tasks deadlines'],
  ['client', 'Client smart links', 'Choose what clients see in new shared documents.', Eye, 'rose', 'Workflow', 'visibility crew progress deliverables payment invoice schedule support chat expire link'],
  ['connections', 'Connections', 'Writing assistants, Google Drive and your connected studio services.', Plug, 'violet', 'Workspace management', `${IS_COMMERCIAL_DEPLOYMENT ? '' : 'OpenClaw '}ChatGPT OpenAI Claude Anthropic assistants drafts Google Drive backups Gmail Google Calendar integrations website enquiry webhook whatsapp team`],
  ['security', 'Security & access', 'Control access and manage signed-in devices.', ShieldCheck, 'slate', 'Workspace management', 'permissions password sessions devices sign out timeout owner policy'],
  ['backups', IS_COMMERCIAL_DEPLOYMENT ? 'Data management' : 'Backups & recovery',
    IS_COMMERCIAL_DEPLOYMENT ? 'Restore deleted records or reset your studio.' : 'Back up, restore or reset your studio data.',
    Database, 'blue', 'Workspace management', IS_COMMERCIAL_DEPLOYMENT ? 'reset start fresh delete remove all workspace data recovery bin restore' : 'master reset delete all data backup restore export download retention bin trash'],
].map(([id, title, description, icon, tone, group, keywords]) => ({
  id, title, description, icon, tone, group, keywords,
  hint: IS_COMMERCIAL_DEPLOYMENT ? directoryHints[id] || description : description,
}));

export default function Settings() {
  const { data, loading, error, reload } = useWorkspaceData(['/api/studio/settings']);
  const { user, token } = useAuth();
  const fullAccess = hasFullModuleAccess(user);
  const canManageSettings = !IS_COMMERCIAL_DEPLOYMENT || canWriteWorkspaceModule(user, 'settings');
  const canManageQuotePresets = fullAccess && canManageSettings;
  const hasAccount = SAAS_RELEASE_ENABLED && !user?.isPreview && user?.accountId && (user._id || user.id) && isWorkspaceSession({ user, token });
  const managedSections = sections.filter(section =>
    (section.id !== 'account' || hasAccount)
    && (section.id !== 'backups' || !IS_COMMERCIAL_DEPLOYMENT || canResetStudioData(user))
    && (section.id !== 'quote-presets' || canManageQuotePresets));
  const availableSections = fullAccess ? managedSections : managedSections.filter(section => personalSectionIds.includes(section.id) || ['profile', 'branding', 'connections', 'security'].includes(section.id));
  const { preferences, syncState, retrySave } = useStudioPreferences();
  const [entries, setEntries] = useState([]);
  const registerTopic = useCallback(entry => {
    setEntries(previous => [...previous, entry]);
    return () => setEntries(previous => previous.filter(item => item.id !== entry.id));
  }, []);
  const register = IS_COMMERCIAL_DEPLOYMENT ? registerTopic : undefined;
  const [selectedGroup, setSelectedGroup] = useState(groupNames[0]);
  const t = text => studioText(preferences.language, text);
  const { state } = useLocation();
  const [params, setParams] = useSearchParams(), navigate = useNavigate();
  const [draft, setDraft] = useOutletContext().settingsDraft;
  const [baseline, setBaseline] = useState(null);
  const busy = draft?.saving === true;
  const saveError = draft?.error || '';
  const setSaveError = message => setDraft(previous => previous ? { ...previous, error: message } : previous);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [confirmation, setConfirmation] = useState(null), [savedAt, setSavedAt] = useState(null);
  const saveBar = useRef(null);
  const saveLock = useRef(false), heading = useRef(null), pageTop = useRef(null), searchInput = useRef(null);
  const actionGate = useRef(createSettingsActionGate());
  const reviewRequest = useRef(null);
  const resetConfirmed = useRef(false);
  useEffect(() => () => reviewRequest.current?.abort(), []);
  const beginProfilePhotoUpload = () => {
    if (!canManageSettings || busy) return null;
    const release = actionGate.current.begin('photo');
    if (!release) return null;
    setPhotoUploading(true);
    return () => {
      if (!actionGate.current.pending('photo')) return;
      release();
      if (!actionGate.current.pending('photo')) setPhotoUploading(false);
    };
  };
  useEffect(() => {
    const accept = event => setBaseline(settingsWithDefaults(event.detail));
    window.addEventListener('studio-settings-updated', accept);
    return () => window.removeEventListener('studio-settings-updated', accept);
  }, []);
  const saved = data[0];
  const original = draft?.original || baseline || (saved ? settingsWithDefaults(saved) : null);
  const values = draft?.values || original;
  const changed = values && original ? changedSettingsSections(values, original) : [];
  const dirty = changed.length > 0;
  const current = availableSections.find(section => section.id === params.get('section'));
  const tab = current?.id;
  const query = params.get('search') || '';
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const searching = words.length > 0;
  const browsing = !current || searching;
  const commercialData = IS_COMMERCIAL_DEPLOYMENT && tab === 'backups';
  const personalSection = current?.group === 'Personal';
  const sharedEditor = Boolean(tab && settingsSectionKeys[tab] && !commercialData);
  const showSetupAction = IS_COMMERCIAL_DEPLOYMENT && canReviewStudioSetup(user);
  const matching = searching ? availableSections.flatMap(section => {
    const setupKeywords = showSetupAction && section.id === 'profile' ? 'restart studio setup' : '';
    const text = [section.title, t(section.title), section.description, section.hint, section.keywords, setupKeywords].join(' ').toLocaleLowerCase();
    const topic = IS_COMMERCIAL_DEPLOYMENT ? findSettingsTopic(section.id, words) : undefined;
    return topic || words.every(word => text.includes(word)) ? [{ ...section, topic }] : [];
  }) : [];
  const edit = updateValues => {
    if (!canManageSettings || saveLock.current) return;
    setDraft(previous => {
      if (previous?.saving) return previous;
      const savedSettings = previous?.original || original;
      const updated = updateValues(previous?.values || savedSettings);
      return changedSettingsSections(updated, savedSettings).length
        ? { original: savedSettings, values: updated }
        : null;
    });
  };
  const change = (key, value) => edit(previous => ({ ...previous, [key]: value }));
  const changeNested = (group, key, value) => edit(previous => ({ ...previous, [group]: { ...previous[group], [key]: value } }));
  const sectionLocation = id => {
    const next = new URLSearchParams(params);
    next.delete('search');
    if (id) next.set('section', id);
    else next.delete('section');
    return { pathname: '/admin/settings', search: next.toString() };
  };
  // Wait for the destination to mount. A frame scheduled by the click can
  // still see the outgoing page during a router transition.
  const visibleSection = browsing ? null : tab;
  const previousSection = useRef(visibleSection);
  const rail = useRef(null);
  useLayoutEffect(() => {
    if (!visibleSection || !IS_COMMERCIAL_DEPLOYMENT) return;
    const list = rail.current;
    const link = list?.querySelector('[aria-current="page"]');
    if (!link) return;
    const center = () => {
      if (list.scrollWidth > list.clientWidth) {
        list.scrollLeft = link.offsetLeft - (list.clientWidth - link.offsetWidth) / 2;
      }
    };
    center();
    const observer = new ResizeObserver(center);
    observer.observe(list);
    observer.observe(link);
    return () => observer.disconnect();
  }, [visibleSection]);
  useLayoutEffect(() => {
    if (visibleSection === previousSection.current) return;
    previousSection.current = visibleSection;
    heading.current?.focus({ preventScroll: true });
    pageTop.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [visibleSection]);
  // The first edit adds a sticky footer after the browser has focused the field.
  // Recheck on focus and when the list of unsaved sections changes height.
  useLayoutEffect(() => {
    const footer = saveBar.current;
    const page = pageTop.current;
    if (!IS_COMMERCIAL_DEPLOYMENT || !footer || !page) return;
    const revealField = () => {
      const field = document.activeElement;
      if (!page.contains(field) || !field.matches('input, textarea, select')) return;
      if (field.getBoundingClientRect().bottom + 12 > footer.getBoundingClientRect().top) {
        field.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
    };
    const observer = new ResizeObserver(revealField);
    observer.observe(footer);
    page.addEventListener('focusin', revealField);
    return () => {
      observer.disconnect();
      page.removeEventListener('focusin', revealField);
    };
  }, [dirty, canManageSettings]);
  const updateSearch = value => {
    const next = new URLSearchParams(params);
    if (value) next.set('search', value);
    else {
      next.delete('search');
      next.delete('section');
    }
    setParams(next, { replace: true });
  };
  const clearSearch = () => {
    updateSearch('');
    searchInput.current?.focus();
  };
  useEffect(() => {
    if (!dirty) return;
    const warn = event => { if (!resetConfirmed.current) { event.preventDefault(); event.returnValue = ''; } };
    const guardLink = event => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event.target.closest?.('a[href]');
      if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === '/admin/settings') return;
      event.preventDefault(); event.stopPropagation();
      if (!busy && !saveLock.current) setConfirmation({ kind: 'leave', destination: url.pathname + url.search + url.hash });
    };
    window.addEventListener('beforeunload', warn);
    document.addEventListener('click', guardLink, true);
    return () => { window.removeEventListener('beforeunload', warn); document.removeEventListener('click', guardLink, true); };
  }, [busy, dirty]);
  const saveSettings = async event => {
    event?.preventDefault();
    if (!canManageSettings || busy || saveLock.current || actionGate.current.pending() || !values) return false;
    if (!dirty) return values;
    const payment = paymentChanges(values, original);
    if (payment.error) {
      setSaveError(payment.error);
      return false;
    }
    const presetChanges = changed.includes('quote-presets') ? changedQuotePresetLists(values.quotePresets, original.quotePresets) : {};
    for (const { key, label } of quotePresetGroups.flatMap(group => group.lists)) {
      if (!presetChanges[key]) continue;
      const problem = quotePresetListError(presetChanges[key]);
      if (problem) {
        setSaveError(label + ' presets. ' + problem);
        return false;
      }
    }
    const release = actionGate.current.begin('save');
    if (!release) return false;
    saveLock.current = true;
    setDraft(previous => ({ ...previous, saving: true, error: '' }));
    try {
      const payload = { ...values, quotationValidityDays: Number(values.quotationValidityDays) };
      for (const key of ['upiId', 'bankDetails', 'paymentInstructions']) delete payload[key];
      Object.assign(payload, payment.changes);
      if (!changed.includes('production')) delete payload.productionDefaults;
      if (Object.keys(presetChanges).length) payload.quotePresets = presetChanges;
      else delete payload.quotePresets;
      if (!fullAccess) { const allowed = [...settingsSectionKeys.profile, ...settingsSectionKeys.branding]; Object.keys(payload).forEach(key => { if (!allowed.includes(key)) delete payload[key]; }); }
      // Never silently drop edited policies. The server authorizes protected groups.
      for (const group of ['security', 'backups']) if (!changed.includes(group)) delete payload[group];
      const { data: result } = await axios.put(API + '/api/studio/settings', payload, { ...operationAuth(), timeout: 30000 });
      if (typeof result?.studioName !== 'string') throw new Error('The studio did not confirm your settings. Please retry.');
      if (localStorage.getItem('token') !== token) return false;
      setDraft(null);
      setSavedAt(new Date());
      window.dispatchEvent(new CustomEvent('studio-settings-updated', { detail: result }));
      toast.success(user?.isPreview ? 'Saved in this sample session' : 'Studio settings saved');
      return result;
    } catch (failure) { setSaveError(['ECONNABORTED', 'ETIMEDOUT'].includes(failure.code) ? 'The studio did not confirm your save in time. Reload settings to check whether it was saved before retrying.' : recordError(failure)); throw failure; }
    finally {
      release();
      saveLock.current = false;
      setDraft(previous => previous?.saving ? { ...previous, saving: false } : previous);
    }
  };
  const finishReset = useCallback(result => {
    if (result?.success !== true || result.workspaceId !== workspaceId(user?.workspace) || result.phase !== 'complete' || result.setupRequired !== false) return;
    try { sessionStorage.setItem(studioResetNoticeKey(result.workspaceId), JSON.stringify(resetCompletionNotice(result))); } catch { /* Reset is already confirmed; dashboard reload still proceeds. */ }
    resetConfirmed.current = true;
    // Re-verify the session and let the workspace epoch invalidate old browser drafts and preferences.
    window.location.replace('/admin');
  }, [user?.workspace]);
  const restartSetup = async () => {
    const release = actionGate.current.begin('restart');
    if (!release) return;
    const controller = new AbortController();
    reviewRequest.current = controller;
    setRestarting(true);
    setConfirmation(null);
    try {
      const result = await saasRequest('/setup/restart', { method: 'POST', body: {}, expectedToken: token, signal: controller.signal });
      if (controller.signal.aborted || localStorage.getItem('token') !== token) return;
      if (!result.reviewActive || workspaceId(result.workspace) !== workspaceId(user.workspace)) {
        throw new Error('Your studio could not open setup. Try again.');
      }
      setDraft(null);
      navigate(STUDIO_SETUP_REVIEW_PATH);
    } catch (failure) { if (!controller.signal.aborted) toast.error(failure.message || 'Studio setup could not be opened. Try again.'); }
    finally { release(); reviewRequest.current = null; if (!controller.signal.aborted) setRestarting(false); }
  };
  const discard = () => {
    if (busy || actionGate.current.pending()) return;
    if (confirmation.kind === 'setup') { void restartSetup(); return; }
    if (confirmation.kind === 'section') edit(currentValues => restoreSettingsSection(currentValues, original, confirmation.section));
    else { setDraft(null); if (confirmation.kind === 'leave') navigate(confirmation.destination); }
    setSaveError(''); setConfirmation(null);
  };
  const appearanceLabels = {
    light: IS_COMMERCIAL_DEPLOYMENT ? 'Day mode' : 'Daylight',
    dark: 'Dark mode',
    vision: 'Default mode',
    system: 'Device setting',
  };
  const rowValues = {
    workspace: appearanceLabels[preferences.theme],
    notifications: preferences.notificationSound ? 'Sound on' : 'Silent',
  };
  const ScopeIcon = personalSection ? UserRound : UsersRound;
  const scopeNote = <span className="settings-scope-note">
    {IS_COMMERCIAL_DEPLOYMENT && <ScopeIcon size={16} aria-hidden="true" />}
    {personalSection ? 'Applies to you' : 'Shared with your studio'}
  </span>;
  const summaries = IS_COMMERCIAL_DEPLOYMENT ? settingsSummaries(preferences, values) : null;
  const sectionLink = (section, compact = false, inTable = false) => {
    const value = !compact && rowValues[section.id] && <span className="settings-row-value">{rowValues[section.id]}</span>;
    return (
      <Link key={section.id} to={sectionLocation(section.id)}
        state={section.topic ? { settingsTopic: section.topic } : undefined}
        onClick={() => setSelectedGroup(section.group)}
        className={'settings-directory-link' + (compact ? ' is-compact' : '') + (!browsing && tab === section.id ? ' is-current' : '')}
        aria-current={!browsing && tab === section.id ? 'page' : undefined}>
        {(!compact || IS_COMMERCIAL_DEPLOYMENT) && (
          <SettingsIcon id={section.id} icon={section.icon} tone={section.tone}
            size={compact ? 28 : IS_COMMERCIAL_DEPLOYMENT ? 40 : 32} />
        )}
        <span className="settings-row-label">
          <strong lang={preferences.language} dir="auto">{t(section.title)}</strong>
          {IS_COMMERCIAL_DEPLOYMENT && !inTable && value}
          {!compact && (!inTable || summaries.sections[section.id]) && <small>{section.topic || section.hint}</small>}
        </span>
        {!IS_COMMERCIAL_DEPLOYMENT && value}
        {changed.includes(section.id) && <span className="settings-unsaved-dot" role="img" aria-label="Unsaved changes" />}
        {!compact && !inTable && <ChevronRight size={15} aria-hidden="true" />}
      </Link>
    );
  };
  const saveAll = () => {
    const activeForm = document.getElementById('studio-settings-form');
    if (activeForm && !activeForm.reportValidity()) return;
    if (!activeForm) {
      for (const input of document.querySelectorAll('.settings-content .settings-edit-fields :is(input, select, textarea)')) if (!input.reportValidity()) return;
    }
    saveSettings().catch(() => {});
  };
  const unsavedLabel = changed.length === 1
    ? (IS_COMMERCIAL_DEPLOYMENT ? 'Unsaved changes' : '1 section with unsaved changes')
    : changed.length + ' sections with unsaved changes';
  const sectionStatus = changed.includes(tab)
    ? 'Unsaved changes in this section'
    : savedAt && values ? 'Saved at ' + formatWorkspaceTime(savedAt, preferences, values.timezone) : 'Changes apply after saving';

  return <div className={'studio-settings-page settings-grouped' + (browsing ? ' is-browsing' : ' is-editing')} ref={pageTop}>
    {browsing ? <>
      <header className="settings-page-title">
        <WorkspaceMotionTitle>{t('Settings')}</WorkspaceMotionTitle>
        {IS_COMMERCIAL_DEPLOYMENT && !searching
          ? <PreferenceSaveStatus syncState={syncState} retrySave={retrySave} />
          : <p>Manage your preferences and studio defaults.</p>}
        {IS_COMMERCIAL_DEPLOYMENT && !searching && (
          <button type="button" className="sx-browse-jump" onClick={() => {
            const directory = document.getElementById('settings-directory');
            directory?.focus({ preventScroll: true });
            directory?.scrollIntoView({ block: 'start' });
          }}>{t('All settings')} <ChevronRight size={16} /></button>
        )}
      </header>
      <form className="settings-search-row" role="search" aria-label="Settings" onSubmit={event => {
        event.preventDefault();
        if (searching && matching.length === 1) {
          const { id, group, topic } = matching[0];
          setSelectedGroup(group);
          navigate(sectionLocation(id), { state: { settingsTopic: topic } });
        }
      }}>
        <div className="settings-search">
          <Search size={19} aria-hidden="true" />
          <input ref={searchInput} type="search" aria-label="Find a setting" placeholder="Search settings"
            autoComplete="off" maxLength={120} value={query} onChange={event => updateSearch(event.target.value)}
            onKeyDown={event => { if (event.key === 'Escape' && query) { event.preventDefault(); clearSearch(); } }} />
          {query && <button type="button" aria-label="Clear settings search" onClick={clearSearch}><X size={18} aria-hidden="true" /></button>}
        </div>
      </form>
      {IS_COMMERCIAL_DEPLOYMENT && !searching ? (
        <div className="sx-dashboard-frame" ref={heading} tabIndex={-1}>
          <SettingsDashboard sections={availableSections} groups={groupNames} sectionLocation={sectionLocation}
            sectionLink={sectionLink} summaries={summaries} t={t} changed={changed} selected={selectedGroup} onSelect={setSelectedGroup} />
        </div>
      ) : <section className="settings-directory" aria-label="All settings" ref={heading} tabIndex={-1}>
        {searching ? <div className="settings-results">
          <div className="settings-results-heading">
            <h2>Search results</h2>
            <span role="status">{matching.length} {matching.length === 1 ? 'section' : 'sections'} found</span>
          </div>
          {matching.length ? <div className="settings-results-list">{matching.map(section => sectionLink(section))}</div> : (
            <div className="settings-search-empty">
              <Search size={22} aria-hidden="true" />
              <h3>No matching settings</h3>
              <p>Try “payments”, “logo”, “text size” or “language”.</p>
              <button type="button" className="studio-button" onClick={clearSearch}>Clear search</button>
            </div>
          )}
        </div> : (
          <div className="settings-directory-grid">
            {groupNames.map(group => {
              const groupSections = availableSections.filter(section => section.group === group);
              return groupSections.length > 0 && <section className="settings-category" key={group}>
                <header><h2>{t(group)}</h2></header>
                <div className="settings-grouped-rows">{groupSections.map(section => sectionLink(section))}</div>
              </section>;
            })}
          </div>
        )}
      </section>}
    </> : <>
      <div className="settings-detail-toolbar">
        <Link className="settings-back-button" to={sectionLocation()}><ArrowLeft size={17} aria-hidden="true" />{t('All settings')}</Link>
        {IS_COMMERCIAL_DEPLOYMENT && scopeNote}
      </div>
      <div className="settings-layout">
        <aside className="settings-rail">
          <nav ref={rail} aria-label={current.group + ' settings'}>
            <p className="settings-rail-title">{t(current.group)}</p>
            {availableSections.filter(section => section.group === current.group).map(section => sectionLink(section, true))}
          </nav>
          {summaries && <TopicTable key={tab} entries={entries} summaries={summaries.topics} busy={busy || photoUploading} />}
        </aside>
        <div className="settings-content">
          <header className="settings-section-heading">
            <SettingsIcon id={current.id} icon={current.icon} tone={current.tone}
              size={IS_COMMERCIAL_DEPLOYMENT ? 44 : 40} />
            <div>
              <h1 tabIndex={-1} ref={heading} lang={preferences.language} dir="auto">{t(current.title)}</h1>
              <p>{current.description}</p>
            </div>
            {!IS_COMMERCIAL_DEPLOYMENT && scopeNote}
          </header>
          {!personalSection && !commercialData && <WorkspaceError error={error} retry={reload} />}
          {tab === 'account' ? <AccountDetails disabled={busy || photoUploading} /> : personalSection ? <SettingsDisclosures key={tab} register={register} initialTitle={state?.settingsTopic}>
            {tab === 'device' ? <NativeDeviceSettings /> :
              tab === 'workspace' ? <WorkspacePreferences /> :
                tab === 'language' ? <LocalePreferences studioTimezone={values?.timezone} /> : <NotificationPreferences />}
          </SettingsDisclosures> : commercialData ? (
            <div className="settings-studio-data">
              <StudioStartFresh disabled={busy || photoUploading} onComplete={finishReset} />
              <SettingsDisclosures register={register} initialTitle={state?.settingsTopic}><SecurityRecoveryPanel mode="recovery" /></SettingsDisclosures>
            </div>
          ) : values ? <>
            {sharedEditor && !canManageSettings && <p className="settings-read-only">You can view these settings. An owner or admin with editing access can make changes.</p>}
            <SettingsDisclosures key={tab} register={register} initialTitle={state?.settingsTopic}>
              {['security', 'backups'].includes(tab) ? (
                <fieldset className="settings-edit-fields" disabled={busy}>
                  <SecurityRecoveryPanel mode={tab} settings={values} onChange={changeNested} />
                </fieldset>
              ) : (
                <form id="studio-settings-form" onSubmit={event => { saveSettings(event).catch(() => {}); }} className="settings-editor">
                  <fieldset className="settings-edit-fields" disabled={busy || (sharedEditor && !canManageSettings)}>
                    <SettingsEditor tab={tab} values={values} change={change} changeNested={changeNested} beginProfilePhotoUpload={beginProfilePhotoUpload} saving={busy} />
                  </fieldset>
                </form>
              )}
            </SettingsDisclosures>
            {IS_COMMERCIAL_DEPLOYMENT && tab === 'automation' && original?.automation &&
              <DocumentAutomationSummary automation={original.automation} />}
            {tab === 'profile' && showSetupAction && (
              <div className="settings-setup-review">
                <div><strong>Studio setup</strong><p>Review your saved profile, contact details and document defaults.</p></div>
                <button type="button" className="studio-button" disabled={busy || photoUploading || restarting}
                  onClick={() => dirty ? setConfirmation({ kind: 'setup' }) : restartSetup()}>
                  <RotateCcw size={16} aria-hidden="true" />{restarting ? 'Opening setup…' : 'Restart setup'}
                </button>
              </div>
            )}
            {sharedEditor && canManageSettings && !(user?.isPreview && tab === 'security') && <div className="settings-section-tools">
              <span>{sectionStatus}</span>
              {changed.includes(tab) && <button type="button" className="settings-text-button" disabled={busy || photoUploading}
                onClick={() => setConfirmation({ kind: 'section', section: tab })}><RotateCcw size={14} aria-hidden="true" />Revert section</button>}
            </div>}
          </> : loading || !error ? (
            <WorkspaceEmpty loading={loading} title="Settings unavailable" description="Retry loading your studio settings.">
              <button type="button" className="studio-button" onClick={reload}>Retry</button>
            </WorkspaceEmpty>
          ) : null}
        </div>
      </div>
    </>}
    {dirty && canManageSettings && (
      <footer ref={saveBar} className="settings-save-bar has-changes">
        <div className="settings-save-status" role="status">
          <span className="settings-unsaved-dot" aria-hidden="true" />
          <span>
            <strong>{busy ? 'Saving studio settings…' : photoUploading ? 'Uploading photo…' : unsavedLabel}</strong>
            <small>{changed.map(id => availableSections.find(section => section.id === id)?.title).filter(Boolean).join(' · ')}</small>
          </span>
        </div>
        <div className="settings-save-actions">
          <button type="button" className="studio-button" disabled={busy || photoUploading} onClick={() => setConfirmation({ kind: 'all' })}>{t('Discard')}</button>
          <StudioButton type="button" variant="primary" icon={Save} loading={busy} disabled={photoUploading}
            onClick={saveAll} loadingLabel="Saving all studio settings">Save changes</StudioButton>
        </div>
        {saveError && <WorkspaceError error={saveError} />}
      </footer>
    )}
    {confirmation && <OperationsModal title={confirmation.kind === 'setup' ? 'Discard unsaved changes and open setup?' : confirmation.kind === 'leave' ? 'Leave without saving?' : confirmation.kind === 'section' ? 'Revert this section?' : 'Discard unsaved changes?'} onClose={() => setConfirmation(null)} footer={<><button type="button" className="studio-button" onClick={() => setConfirmation(null)}>Keep editing</button><button type="button" className="studio-button primary" onClick={discard}>{confirmation.kind === 'setup' ? 'Discard and open setup' : confirmation.kind === 'leave' ? 'Discard & leave' : 'Discard changes'}</button></>}><p className="studio-muted">{confirmation.kind === 'section' ? 'Restore ' + (availableSections.find(section => section.id === confirmation.section)?.title || 'this section').toLowerCase() + ' to its last saved values. Changes in other sections will stay.' : 'Only unsaved studio settings will be discarded. Your saved settings, personal preferences and project records will stay.'}</p></OperationsModal>}
  </div>;
}
