import { PlanLock } from "../../saas/PlanLock";
import { hasFeature } from "../../saas/planAccess.js";
import { hasModuleAccess, hasFullModuleAccess } from '../../utils/moduleAccess';
import { canWriteWorkspaceModule } from '../../utils/workspaceActions';
import StudioButton from '../components/common/StudioButton';
import WorkspaceMotionTitle from '../components/common/WorkspaceMotionTitle';
import StudioSelect from '../components/common/StudioSelect';
import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Plus,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  CalendarDays,
} from "lucide-react";
import { io } from "socket.io-client";
import toast from "react-hot-toast";
import EventForm from "../components/calendar/EventForm";
import { CalendarEventDetails, CalendarEventRemoval } from "../components/calendar/CalendarEventDialogs";
import CalendarWeek from '../components/calendar/CalendarWeek';
import { CalendarAgenda, CalendarMonth } from '../components/calendar/CalendarRecords';
import SectionSelectionIndicator from './SectionSelectionIndicator';
import { useSectionArrival } from './useSectionArrival';
import CalendarInsights from "../components/calendar/CalendarInsights";
import { calendarAgendaGroups, calendarCreationRequest, calendarMonthGrid, calendarMonthLoad, calendarWeekDays, filterCalendarEvents, indexCalendarDays, shiftCalendarPeriod } from "../components/calendar/calendarData";
import { safeStudioReturn } from '../../utils/studioNavigation';
import { deriveCrewSchedule } from "../components/operations/crewSchedule";
import { operationAPI } from "../components/operations/operationsUtils";
import { useAuth } from "../../context/AuthContext";
import { IS_COMMERCIAL_DEPLOYMENT } from '../../saas/release';
import { upcomingCalendarSessions } from '../components/operations/nextScheduledWork';
import { useStudioIdentity } from "../../utils/studioIdentity";
import { eventStartDay, studioDayKey, studioDateTimeToISO, validStudioDay } from "../../utils/studioTime";
import { eventScheduleLabel } from "../../utils/eventSchedule";
import { useStudioPreferences } from '../components/common/StudioPreferences';
import { useWorkspaceModuleSearch } from '../components/common/WorkspaceModuleSearch';
import { formatWorkspaceDate, formatWorkspaceTime, resolveWorkspaceTimezone } from '../../utils/workspaceLocale';
import './schedulingRefinement.css';
import './calendarRegister.css';
import { GOOGLE_PREVIEW_MESSAGE, googleCalendarHandoff, googleConnectionError } from "../components/calendar/googleConnection";
import {
  WorkspaceError,
  WorkspaceSearch,
  WorkspaceEmpty,
  WorkspaceDialog,
} from "../components/operations/WorkspaceUI";
import {
  useWorkspaceData,
  workspaceRequest,
  recordError,
} from "../components/operations/workspaceData";
const emptyCalendarRecords = [];

function useCalendarSchedule(events, { query, crewFilter, month, selected, timezone, dateLabel, agendaScope, view }) {
  const visible = useMemo(() => filterCalendarEvents(events, { query, crew: crewFilter }), [events, crewFilter, query]);
  const days = useMemo(() => calendarMonthGrid(month), [month]);
  const weekDays = useMemo(() => calendarWeekDays(selected), [selected]);
  const dayLabels = useMemo(() => new Map(days.map(day => [day, dateLabel(day)])), [days, dateLabel]);
  const eventsByDay = useMemo(() => indexCalendarDays(visible, days, timezone), [visible, days, timezone]);
  const monthLoad = useMemo(() => calendarMonthLoad(visible, month, timezone, eventsByDay), [visible, month, timezone, eventsByDay]);
  const selectedEvents = eventsByDay.get(selected) || emptyCalendarRecords;
  const agendaEvents = agendaScope === 'day' ? selectedEvents : monthLoad.events;
  const agendaStart = agendaScope === 'day' ? selected : month + '-01';
  const agenda = useMemo(() => view === 'agenda'
    ? calendarAgendaGroups(agendaEvents, { startDay: agendaStart, timezone })
    : emptyCalendarRecords, [view, agendaEvents, agendaStart, timezone]);
  return { days, weekDays, eventsByDay, dayLabels, selectedEvents, monthLoad, agenda };

}

function CalendarEventEditor({ timezone, ...props }) {
  // One editing session uses one resolved zone. Later settings refreshes must
  // not remount the form or reinterpret a time the user has already entered.
  const [editorTimezone] = useState(timezone);
  return <EventForm key={editorTimezone} timezone={editorTimezone} {...props} />;
}
export default function Calendar() {
  const { user } = useAuth();
  const canSchedule = !IS_COMMERCIAL_DEPLOYMENT || canWriteWorkspaceModule(user, 'calendar');
  const canRemove = canSchedule && (!IS_COMMERCIAL_DEPLOYMENT || (user?.workspaceRole || user?.workspace?.role) !== 'staff');
  const { identity, loading: identityLoading } = useStudioIdentity();
  const { preferences } = useStudioPreferences();
  const timezone = resolveWorkspaceTimezone(preferences, identity?.timezone);
  const time = value => formatWorkspaceTime(value, preferences, identity?.timezone);
  const dateLabel = useCallback((key, options) => formatWorkspaceDate(key, preferences, identity?.timezone, options), [preferences, identity?.timezone]);
  const eventTime = event => eventScheduleLabel(event, timezone, { date: dateLabel, time });
  const isPreview = user?.isPreview === true;
  const [sessionParams, setSessionParams]=useSearchParams();
  const canReadCrew = hasModuleAccess(user, 'crew') && hasFeature(user?.workspace, 'crew');
  const canSyncGoogle = hasFeature(user?.workspace, 'googleCalendar');
  const canReadEnquiries = hasModuleAccess(user, 'enquiries');
  const { data, loading, error, reload } = useWorkspaceData(['/api/calendar']);
  const crewSource = useWorkspaceData([canReadCrew ? '/api/photographers' : null]);
  const leadSource = useWorkspaceData([canReadEnquiries ? '/api/leads' : null]);
  const [events = emptyCalendarRecords] = data;
  const [crew = emptyCalendarRecords] = crewSource.data;
  const [leads = emptyCalendarRecords] = leadSource.data;
  const eventId = sessionParams.get('event');
  const linkedEvent = events.find(event => String(event._id) === eventId);
  const linkedDay = linkedEvent ? eventStartDay(linkedEvent, timezone) : '';
  const connection = useWorkspaceData([isPreview ? null : '/api/calendar/sync-status']);
  const { reload: reloadConnection } = connection;
  const sync = connection.data[0] || {};
  const [disconnecting, setDisconnecting] = useState(false);
  const [editingState, setEditing] = useState(undefined);
  const [detailState, setDetail] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [syncBusy, setSyncBusy] = useState(false);
  const [connectionError, setConnectionError] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [defaultView] = useState(() => window.innerWidth < 680 ? 'agenda' : IS_COMMERCIAL_DEPLOYMENT ? 'week' : 'month');
  const views = IS_COMMERCIAL_DEPLOYMENT ? ['week', 'month', 'agenda'] : ['month', 'agenda'];
  const requestedView = sessionParams.get('view');
  const view = views.includes(requestedView) ? requestedView : defaultView;
  const agendaScope = view === 'agenda' && sessionParams.get('scope') === 'day' ? 'day' : 'month';
  const query = sessionParams.get('search') || '';
  const crewFilter = canReadCrew ? sessionParams.get('crew') || 'all' : 'all';
  const filtered = Boolean(query.trim()) || crewFilter !== 'all';
  const changeCalendar = changes => {
    setSessionParams(current => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      return next;
    }, { replace: true, preventScrollReset: true });
  };
  const setQuery = search => changeCalendar({ search });
  const useTopbarSearch = useWorkspaceModuleSearch({ label: 'Search events or locations', query, onChange: setQuery });
  const callbackResult = sessionParams.get('sync');
  const todayKey = studioDayKey(now, timezone);
  const askedDay = sessionParams.get('date');
  const selected = linkedDay || (validStudioDay(askedDay) ? askedDay : todayKey);
  const month = selected.slice(0, 7);
  const creationRequest = !identityLoading && calendarCreationRequest(sessionParams, {
    day: selected, timezone, leads: leadSource.data[0], loading: leadSource.loading && !leadSource.error,
  });
  const editDraft = creationRequest?.event ?? editingState;
  const editing = editDraft && !editDraft.start ? { ...editDraft, start: studioDateTimeToISO(`${selected}T10:00`, timezone), end: studioDateTimeToISO(`${selected}T11:00`, timezone) } : editDraft;
  const detail = linkedEvent || detailState;
  const setupMessage = !canSyncGoogle
    ? 'Local scheduling stays available. Upgrade to sync studio events with Google.'
    : isPreview ? GOOGLE_PREVIEW_MESSAGE : sync.setupMessage || "";
  const googleStatus = !canSyncGoogle ? (sync.isSynced ? 'Sync paused' : 'Local only') : isPreview ? 'Sample preview' : connection.loading ? 'Checking connection…' : connection.error ? 'Connection unavailable' : sync.configured === false ? 'Setup required' : sync.isSynced ? sync.syncError ? 'Sync needs attention' : 'Connected' : 'Not connected';
  useEffect(() => {
    if (isPreview || !hasFullModuleAccess(user)) return;
    let socket, cancelled = false;
    const connect = () => { if (cancelled) return; socket = io(operationAPI + (user?.workspace?.id ? '/studio-' + user.workspace.id : ''), { auth: { token: localStorage.getItem('token') } }); socket.on('calendar_update', () => { reload(); reloadConnection(); }); };
    // The access check initializes the namespace before an authenticated studio connects.
    if (user?.workspace?.id) workspaceRequest('get', '/api/saas/workspace').then(connect).catch(() => {});
    else connect();
    return () => { cancelled = true; socket?.disconnect(); };
  }, [reload, reloadConnection, isPreview, user]);
  const { days, weekDays, eventsByDay, dayLabels, selectedEvents, monthLoad, agenda } = useCalendarSchedule(
    events, { query, crewFilter, month, selected, timezone, dateLabel, agendaScope, view },
  );
  const returnTo = safeStudioReturn(sessionParams.get('returnTo'), '');
  const closeDetail = () => {
    setDetail(null);
    if (eventId) changeCalendar({ event: '', ...(linkedDay ? { date: linkedDay } : {}) });
  };
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const schedule = useMemo(() => deriveCrewSchedule(crew, events, now), [crew, events, now]);
  const nextEvents = IS_COMMERCIAL_DEPLOYMENT && view === 'month' && !loading && !error
    ? upcomingCalendarSessions(monthLoad.events, now, timezone)
    : [];
  const calendarPanel = useRef(null);
  const dayAgendaFocus = useRef(false);
  const dayHeading = useRef(null);
  const selectDay = date => changeCalendar({ date });
  const focusDayHeading = () => {
    dayHeading.current?.scrollIntoView({ block: 'nearest' });
    dayHeading.current?.focus({ preventScroll: true });
  };
  const showEmptyAgenda = view === 'agenda' && !agenda.length && (data.length > 0 || (!loading && !error));
  const clearFilters = () => {
    changeCalendar({ search: '', crew: '' });
    if (view === 'agenda') focusDayHeading();
  };
  const openDayAgenda = date => {
    if (agendaScope === 'day' && selected === date) {
      focusDayHeading();
      return;
    }
    dayAgendaFocus.current = true;
    changeCalendar({ date, view: 'agenda', scope: 'day' });
  };
  useEffect(() => {
    if (!dayAgendaFocus.current || view !== 'agenda' || agendaScope !== 'day') return;
    dayAgendaFocus.current = false;
    focusDayHeading();
  }, [view, agendaScope, selected]);
  const unit = view === 'week' ? 'week' : agendaScope === 'day' ? 'day' : 'month';
  const period = unit === 'week' ? weekDays[0] : unit === 'day' ? selected : month;
  useSectionArrival(calendarPanel, view + '/' + period, '.sx-calendar-motion-surface');
  const rangeLabel = unit === 'week'
    ? dateLabel(weekDays[0], { month: 'short', day: 'numeric' }) + ' – ' + dateLabel(weekDays[6], { month: 'short', day: 'numeric', year: 'numeric' })
    : unit === 'day' ? dateLabel(selected, { month: 'short', day: 'numeric', year: 'numeric' })
      : dateLabel(month + '-01', { month: 'long', year: 'numeric' });
  const changePeriod = offset => selectDay(shiftCalendarPeriod(selected, { view, agendaScope, offset }));
  const goToday = () => changeCalendar({ date: todayKey, ...(view === 'agenda' ? { scope: 'day' } : {}) });
  const openNew = () => {
    const start = studioDateTimeToISO(selected + 'T10:00', timezone);
    const end = studioDateTimeToISO(selected + 'T18:00', timezone);
    setEditing({ start, end });
    setSaveError('');
  };
  const closeEditor = () => {
    setEditing(undefined);
    setSaveError('');
    if (creationRequest) changeCalendar({ new: '', contact: '', project: '' });
  };

  const save = async (values) => {
    if (busy || !canSchedule) return;
    setBusy(true);
    setSaveError("");
    try {
      const result = await workspaceRequest(
        editing?._id ? "patch" : "post",
        "/api/calendar" + (editing?._id ? "/" + editing._id : ""),
        values,
      );
      closeEditor();
      reload();
      if (result.syncWarning) toast(result.syncWarning);
      else toast.success("Studio event saved");
    } catch (err) {
      setSaveError(recordError(err));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (event) => {
    event.preventDefault();
    if (busy || !canRemove) return;
    setBusy(true);
    try {
      const result = await workspaceRequest("delete", "/api/calendar/" + deleting._id);
      setDeleting(null);
      setDetail(null);
      reload();
      if (result.warning) toast(result.warning);
      else toast.success("Event removed");
    } catch (err) {
      setSaveError(recordError(err));
    } finally {
      setBusy(false);
    }
  };
  const syncNow = async () => {
    if (syncBusy) return;
    setSyncBusy(true);
    setConnectionError("");
    try {
      const result = await workspaceRequest("get", "/api/calendar/sync-now");
      if (result?.success !== true) throw new Error("Google Calendar did not finish synchronizing. Please try again.");
      reload();
      connection.reload();
      toast.success("Calendar synchronization completed");
    } catch (err) {
      setConnectionError(googleConnectionError(err));
      connection.reload();
    } finally {
      setSyncBusy(false);
    }
  };
  const connect = async () => {
    if (isPreview || syncBusy) return;
    setSyncBusy(true);
    setConnectionError("");
    try {
      const result = IS_COMMERCIAL_DEPLOYMENT
        ? await workspaceRequest("post", "/api/calendar/connect")
        : await workspaceRequest("get", "/api/auth/google");
      window.location.assign(googleCalendarHandoff(result, operationAPI, window.location.origin));
    } catch (err) {
      setConnectionError(googleConnectionError(err));
    } finally {
      setSyncBusy(false);
    }
  };
  const disconnect = async () => {
    setSyncBusy(true);
    setConnectionError("");
    try {
      await workspaceRequest("post", "/api/calendar/disconnect-google");
      connection.reload();
      reload();
      toast.success("Google Calendar disconnected");
    } catch (error) {
      setConnectionError(googleConnectionError(error));
    } finally {
      setSyncBusy(false);
      setDisconnecting(false);
    }
  };
  const ownerAccess = !IS_COMMERCIAL_DEPLOYMENT || (canSchedule && (user?.workspaceRole || user?.workspace?.role) === 'owner' && sync.canManage !== false);
  const needsReconnect = sync.reconnectRequired || /reconnect/i.test(sync.syncError || '');
  const googleConnection = <>
      <section className="scheduling-connection" aria-label="Google Calendar connection">
        <div className="scheduling-connection-copy">
          <CalendarDays size={19} aria-hidden="true" />
          <div><strong>Google Calendar <span className={'scheduling-status' + (canSyncGoogle && sync.isSynced && !sync.syncError && !isPreview ? ' is-connected' : '')}>{googleStatus}</span></strong><p id="google-calendar-setup">{setupMessage || (sync.isSynced ? `${sync.email || 'Your Google account'} · Studio times use ${timezone}.` : !ownerAccess ? 'The studio owner manages this calendar connection.' : IS_COMMERCIAL_DEPLOYMENT ? 'Choose a Google account dedicated to this studio. Its primary calendar events will be visible to your team. New studio events sync back to Google.' : 'Connect your Google account to keep studio events in sync.' )}</p></div>
        </div>
        {ownerAccess && !isPreview && (!canSyncGoogle || sync.configured !== false) && <div className="scheduling-connection-actions">
        {!canSyncGoogle ? <PlanLock feature="googleCalendar">Sync Google Calendar</PlanLock> : <StudioButton type="button" icon={RefreshCw}
          onClick={connection.error ? reloadConnection : sync.isSynced && !needsReconnect ? syncNow : connect}
          disabled={syncBusy || connection.loading}
          aria-describedby={setupMessage ? "google-calendar-setup" : undefined}
        >
          {connection.error ? 'Retry connection' : syncBusy
            ? sync.isSynced ? "Syncing…" : "Connecting…"
            : sync.isSynced
              ? needsReconnect ? "Reconnect Google" : "Sync Google"
              : "Connect Google"}
        </StudioButton>}
        {IS_COMMERCIAL_DEPLOYMENT && sync.isSynced && <StudioButton type="button" variant="ghost" disabled={syncBusy} onClick={() => setDisconnecting(true)}>Disconnect</StudioButton>}
        </div>}
      </section>
      {disconnecting && <WorkspaceDialog title="Disconnect Google Calendar?" submitLabel="Disconnect" busy={syncBusy}
        onClose={() => setDisconnecting(false)} onSubmit={event => { event.preventDefault(); disconnect(); }}>
        <p>Events already in your studio stay here. Future changes will stop syncing with Google.</p>
      </WorkspaceDialog>}
      <WorkspaceError error={connectionError || (callbackResult === "calendar_in_use" ? "This Google calendar is connected to another studio. Use a dedicated account or disconnect it from that studio first." : callbackResult === "calendar_changed" ? "The connection changed or a sync is running. Disconnect the current calendar before choosing another account." : callbackResult === "error" ? "Google authorization was not completed. Please connect again and approve the calendar permissions." : "")} />
      {canSyncGoogle && callbackResult === "success" && sync.isSynced && !sync.syncError && <p className="workspace-info" role="status">Google Calendar is connected. Your events will synchronize with the studio calendar.</p>}
  </>;
  return (
    <div className="studio-calendar-page scheduling-workspace scheduling-calendar calendar-register" data-calendar-view={view}>
      <header className="calendar-page-heading">
        <WorkspaceMotionTitle>{IS_COMMERCIAL_DEPLOYMENT ? 'Calendar' : 'Studio calendar'}</WorkspaceMotionTitle>
        {canSchedule && <StudioButton type="button" variant="primary" icon={Plus} onClick={openNew} disabled={identityLoading}>Schedule event</StudioButton>}
      </header>
      {creationRequest && !canSchedule && <p className="workspace-info" role="status">Your workspace access allows you to view events. Ask a studio administrator to schedule this session.</p>}
      {returnTo && <Link className="studio-button small calendar-return-link" to={returnTo}><ChevronLeft size={15} aria-hidden="true" /> Back to previous page</Link>}
      <WorkspaceError error={error} retry={reload} />
      {eventId && !loading && !error && !linkedEvent && <WorkspaceError error="This event could not be found. It may have been removed or is no longer accessible." />}
      <div className={IS_COMMERCIAL_DEPLOYMENT && view === 'month' ? 'vision-month' : 'calendar-register-body'}>
      <section className="studio-card workspace-calendar calendar-panel" ref={calendarPanel} aria-label="Studio calendar">
        <div className="calendar-tools">
          <div className="calendar-period-bar">
            <div className="calendar-period-nav">
              <StudioButton type="button" variant="icon" label={'Previous ' + unit} icon={ChevronLeft} onClick={() => changePeriod(-1)} />
              <h2 aria-live="polite">{rangeLabel}</h2>
              <StudioButton type="button" variant="icon" label={'Next ' + unit} icon={ChevronRight} onClick={() => changePeriod(1)} />
            </div>
            <div className="calendar-view-bar">
              <div className="studio-tabs workspace-view-tabs" data-section-selector={IS_COMMERCIAL_DEPLOYMENT ? 'pill' : undefined} role="group" aria-label="Calendar view">
                {views.map(mode => (
                  <button key={mode} type="button" className={view === mode ? 'active' : ''} aria-pressed={view === mode}
                    onClick={() => { if (mode !== view) changeCalendar({ view: mode, scope: '' }); }}>
                    {mode[0].toUpperCase() + mode.slice(1)}
                  </button>
                ))}
                {IS_COMMERCIAL_DEPLOYMENT && <SectionSelectionIndicator selection={view} />}
              </div>
            </div>
          </div>
          <div className="calendar-filter-bar">
            {!useTopbarSearch && <WorkspaceSearch value={query} onChange={setQuery} placeholder="Search events or locations" maxLength={512} />}
            {canReadCrew && (crew.length > 0 || crewFilter !== 'all') && <StudioSelect
              aria-label="Filter calendar crew" value={crewFilter} onChange={event => changeCalendar({ crew: event.target.value === 'all' ? '' : event.target.value })}>
              <option value="all">All crew</option>
              {crewFilter !== 'all' && !crew.some(person => person.name === crewFilter) && <option value={crewFilter}>{crewFilter}</option>}
              {[...new Set(crew.map(person => person.name).filter(Boolean))].map(name => <option key={name} value={name}>{name}</option>)}
            </StudioSelect>}
            {useTopbarSearch && query.trim() && <span className="calendar-query-status" role="status">“{query.trim()}”</span>}
            {filtered && !showEmptyAgenda && <StudioButton type="button" variant="ghost" onClick={clearFilters}>Clear filters</StudioButton>}
            <StudioButton type="button" className="calendar-today" onClick={goToday}>Today</StudioButton>
          </div>
        </div>
        <WorkspaceError error={crewSource.error && 'Crew filters could not be loaded.'} retry={crewSource.reload} />
        <div className="sx-calendar-motion-surface" aria-busy={loading}>
          {loading && !data.length ? <WorkspaceEmpty loading /> : error && !data.length ? null : view === 'week' ? (
            <CalendarWeek days={weekDays} selected={selected} today={todayKey} eventsByDay={eventsByDay} timezone={timezone} time={time} dateLabel={dateLabel}
              filtered={filtered} openEvent={setDetail} onSelectDay={openDayAgenda} />
          ) : view === 'month' ? (
            <CalendarMonth days={days} month={month} selected={selected} today={todayKey} eventsByDay={eventsByDay} selectedEvents={selectedEvents}
              dateLabel={dateLabel} eventTime={eventTime} onSelect={selectDay} openEvent={setDetail} onOpenDay={openDayAgenda} />
          ) : (
            <CalendarAgenda groups={agenda} dayHeading={dayHeading} scope={agendaScope} selected={selected} timezone={timezone}
              dateLabel={dateLabel} eventTime={eventTime} openEvent={setDetail} showMonth={() => changeCalendar({ scope: '' })}
              canSchedule={canSchedule && !identityLoading} onSchedule={openNew} filtered={filtered} onClearFilters={clearFilters} />
          )}
        </div>
      </section>
      <div className="calendar-widgets">
        {nextEvents.length > 0 && <section className="vision-next-events" aria-label="Next events this month">
          <h2>Next events</h2>
          {nextEvents.map(event => {
            const day = eventStartDay(event, timezone);
            return <button type="button" key={event._id} onClick={() => { selectDay(day); setDetail(event); }}>
              <span><CalendarDays size={19} aria-hidden="true" /></span>
              <span><strong>{event.title}</strong><small>{[dateLabel(day), eventTime(event), event.location].filter(Boolean).join(' · ')}</small></span>
            </button>;
          })}
        </section>}
      <CalendarInsights key={month + timezone} monthLoad={monthLoad} dayLabels={dayLabels} onSelect={openDayAgenda}
        loading={loading} error={error} upcomingCount={schedule.upcomingEvents.length} conflictCount={schedule.conflicts.length} canReviewCrew={canReadCrew} />
      </div>
      </div>
      {googleConnection}
      {canSyncGoogle && sync.syncError && <WorkspaceError error={'Google sync: ' + sync.syncError} />}
      <p className="calendar-time-note">Times shown in {timezone}.{sync.lastSyncAt && ' Last Google sync ' + dateLabel(sync.lastSyncAt)}</p>
      {canSchedule && editing !== undefined && !identityLoading && (
        <CalendarEventEditor
          key={creationRequest?.key || editing?._id || editing?.contactId || 'new-event'}
          initialData={editing}
          timezone={timezone}
          crew={crew}
          leads={leads}
          crewLookup={crewSource}
          leadLookup={leadSource}
          busy={busy}
          error={saveError}
          onClose={closeEditor}
          onSave={save}
        />
      )}{" "}
      {detail && <CalendarEventDetails event={detail} timezone={timezone} dateLabel={dateLabel} eventTime={eventTime}
        showCrew={canReadCrew} shootDayLocked={!hasFeature(user?.workspace, 'shootDay')} onClose={closeDetail}
        onEdit={canSchedule && !detail.isReadOnly ? () => { setEditing(detail); closeDetail(); setSaveError(''); } : undefined}
        onRemove={canRemove && !detail.isReadOnly ? () => { setDeleting(detail); closeDetail(); setSaveError(''); } : undefined}
      />}
      {canRemove && deleting && <CalendarEventRemoval event={deleting} onClose={() => setDeleting(null)}
        onRemove={remove} busy={busy} error={saveError} />}
    </div>
  );
}
