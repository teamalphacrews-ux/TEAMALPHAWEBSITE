import { createElement, useState, useEffect, useRef, useCallback } from 'react';
import {
  Activity,
  ArrowUpRight,
  Ban,
  Building2,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock3,
  Gauge,
  KeyRound,
  LayoutDashboard,
  Megaphone,
  Tickets,
  LogOut,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  UserCheck,
  Users,
  X,
  Pause,
} from 'lucide-react';
import API from '../utils/apiConfig';
import { PlanName } from '../saas/PlanEmblem';
import { SIGNUP_PLAN_NAMES, signupPlanId } from '../saas/signupIntent';
import { safeAuthorizationUrl, validSocialCode, callbackParameters } from '../saas/socialAuthFlow';
import { AccessBadge, AccountAccess, ChangeHistory, ConfirmChange } from './AccountControls';
import SupportConsole from './SupportConsole';
import StudioReviews from './StudioReviews';
import { VisionAppearance } from '../saas/VisionAppearance';
import './platform.css';
import './visionPlatform.css';

const proofKey = 'sx-platform-google-proof';
const policies = {
  open: ['Open', 'Allow new studios through the enabled signup methods.', UserCheck],
  approval: ['Approval required', 'Review new Google registrations before creating a studio.', Clock3],
  paused: ['Signup paused', 'Stop public signups until you reopen registration.', Pause],
};
const sections = { overview: 'Overview', tickets: 'Tickets', reviews: 'Reviews', updates: 'Updates & offers' };
const sectionIcons = { overview: LayoutDashboard, tickets: Tickets, reviews: CircleCheck, updates: Megaphone };
const states = {
  registered: 'Registered',
  active: 'Active now',
  pending: 'Pending',
  approved: 'Approved',
  declined: 'Declined',
};
const dateText = (value, withTime = false) =>
  value
    ? new Date(value).toLocaleString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        ...(withTime && { hour: '2-digit', minute: '2-digit' }),
      })
    : '—';
const utcDate = (value) =>
  new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const duration = (n) => Math.floor(n / 60) + 'h ' + (n % 60) + 'm';
const percent = (n, d) => (d ? Number(((100 * n) / d).toFixed(2)) + '%' : '—');
const since = (value) => {
  if (!value) return '—';
  const n = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
  return n === 0
    ? 'Just now'
    : n < 60
      ? n + ' min ago'
      : n < 1440
        ? Math.floor(n / 60) + ' hr ago'
        : dateText(value);
};

async function call(path, { method = 'GET', body, signal } = {}, token) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort);
  const timer = setTimeout(abort, 30000);
  try {
    const result = await fetch(API + '/api/platform' + path, {
      method,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
      headers: {
        ...(token && { Authorization: 'Bearer ' + token }),
        ...(method === 'POST' && { 'Content-Type': 'application/json' }),
      },
      ...(method === 'POST' && { body: JSON.stringify(body ?? {}) }),
    });
    const data = await result.json().catch(() => null);
    if (!result.ok || !data)
      throw Object.assign(new Error(data?.msg || 'The platform service is unavailable. Try again.'), {
        status: result.status,
      });
    return data;
  } catch (e) {
    if (signal?.aborted) throw e;
    if (!e.status) throw new Error('Could not reach the platform service. Check your connection and try again.');
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

function Brand() {
  return (
    <div className="brand">
      <img src="/assets/studio-x-os/mark-pack-20261104.png" alt="" />
      <strong>Studio X OS</strong> <span>Platform</span>
    </div>
  );
}
function Notice({ children }) {
  return (
    <div role="alert" className="notice">
      {children}
    </div>
  );
}
function Login({ onSession, message }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(message),
    [challenge, setChallenge] = useState(null),
    [code, setCode] = useState('');
  const attempted = useRef(false);
  const complete = useCallback(
    async (body) => {
      setBusy(true);
      setError('');
      try {
        const result = await call('/complete', { method: 'POST', body });
        if (result.needsCode) {
          setChallenge(body);
          return;
        }
        if (!validSocialCode(result.token) || !(new Date(result.expiresAt) > new Date()))
          throw new Error('Session expired. Try again.');
        onSession(result);
      } catch (e) {
        setError(e.message);
        if (e.status !== 400) setChallenge(null);
      } finally {
        setBusy(false);
      }
    },
    [onSession],
  );
  useEffect(() => {
    if (attempted.current) return;
    attempted.current = true;
    const { ticket, error: failure } = callbackParameters(window.location.hash);
    if (!ticket && !failure) return;
    window.history.replaceState(window.history.state, '', '/platform');
    try {
      const browserProof = sessionStorage.getItem(proofKey);
      sessionStorage.removeItem(proofKey);
      if (failure || !validSocialCode(browserProof)) throw new Error(failure || 'Sign in again from this tab.');
      queueMicrotask(() => complete({ ticket, browserProof }));
    } catch (e) {
      queueMicrotask(() => setError(e.message));
    }
  }, [complete]);
  async function start() {
    setBusy(true);
    setError('');
    try {
      const result = await call('/start', { method: 'POST' });
      const href = safeAuthorizationUrl(result.authorizationUrl, 'google');
      if (!href || !validSocialCode(result.browserProof)) throw new Error('Could not start Google sign-in.');
      sessionStorage.setItem(proofKey, result.browserProof);
      window.location.assign(href);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <>
      <header>
        <div className="wrap between">
          <Brand />
          <div className="platformActions">
            <VisionAppearance />
            <a className="home" href="/" aria-label="Back to site" title="Back to site">
              <span>Back to site</span> <ArrowUpRight size={16} />
            </a>
          </div>
        </div>
      </header>
      <main className="loginPanel wrap">
        <section className="panel">
          <div className="secure">
            <ShieldCheck size={26} />
          </div>
          <h1>{challenge ? 'Check your email' : 'Platform admin'}</h1>
          <p>
            {challenge
              ? 'Enter the six-digit code sent to your administrator email.'
              : 'Manage studio registrations, help users and check service performance.'}
          </p>
          {error && <Notice>{error}</Notice>}
          {challenge ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                complete({ ...challenge, code });
              }}
            >
              <label>
                Email code
                <input
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  required
                />
              </label>
              <button disabled={busy} className="primary">
                {busy ? 'Checking…' : 'Verify code'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setError('');
                  setCode('');
                  setChallenge(null);
                }}
              >
                Start again
              </button>
            </form>
          ) : (
            <>
              <button className="primary" disabled={busy} onClick={start}>
                {busy ? 'Connecting…' : 'Sign in with Google'} <ArrowUpRight size={18} />
              </button>
              <small>Only the designated platform administrator can sign in here.</small>
            </>
          )}
        </section>
      </main>
    </>
  );
}
export default function PlatformPage() {
  const [session, setSession] = useState(null),
    [message, setMessage] = useState('');
  const clear = useCallback((reason = '') => {
    setMessage(reason);
    setSession(null);
  }, []);
  useEffect(() => {
    const title = document.title;
    document.title = 'Platform admin · Studio X OS';
    const noIndex = document.createElement('meta');
    noIndex.name = 'robots';
    noIndex.content = 'noindex, nofollow';
    document.head.append(noIndex);
    const restore = (e) => {
      if (e.persisted) window.location.reload();
    };
    window.addEventListener('pageshow', restore);
    return () => {
      document.title = title;
      noIndex.remove();
      window.removeEventListener('pageshow', restore);
    };
  }, []);
  useEffect(() => {
    if (!session) return;
    const timer = setTimeout(
      () => clear('Session expired. Sign in again.'),
      new Date(session.expiresAt).getTime() - Date.now(),
    );
    return () => clearTimeout(timer);
  }, [session, clear]);
  const request = useCallback(
    async (path, opts) => {
      try {
        return await call(path, opts, session.token);
      } catch (e) {
        if (e.status === 401 || e.status === 403) clear(e.message);
        throw e;
      }
    },
    [session, clear],
  );
  return (
    <div className="sxPlatform">
      {session ? <Dashboard request={request} clear={clear} /> : <Login onSession={setSession} message={message} />}
    </div>
  );
}
function Modal({ title, close, children, busy = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="dialogTitle"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      onClick={(e) => e.target === ref.current && !busy && close()}
    >
      <div className="dialog">
        <div className="between">
          <h2 id="dialogTitle">{title}</h2>
          <button className="icon" aria-label="Close" onClick={close} disabled={busy}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
function Trend({ daily, range, setRange }) {
  const [point, setPoint] = useState(null);
  const data = daily.slice(-range).map((d, i) => ({ ...d, age: range - i - 1 }));
  const total = data.reduce((v, d) => v + d.count, 0),
    max = Math.max(8, Math.ceil(Math.max(...data.map((d) => d.count)) / 4) * 4);
  const step = 100 / (range - 1),
    x = (i) => step * i,
    y = (d) => 100 - (100 * d.count) / max;
  // Horizontal tangents at the observations keep smoothing inside each day's range.
  const path = data.map((d, i) => {
    if (!i) return `M0 ${y(d)}`;
    const mid = x(i) - step / 2;
    return `C${mid} ${y(data[i - 1])} ${mid} ${y(d)} ${x(i)} ${y(d)}`;
  }).join(' ');
  const chosen = point != null && point < range ? point : range - 1;
  return (
    <section className="panel trend">
      <div className="between">
        <h2>New accounts</h2>
        <div className="switch">
          {[7, 30].map((n) => (
            <button
              key={n}
              onClick={() => {
                setPoint(null);
                setRange(n);
              }}
              aria-pressed={n === range}
            >
              {n} days
            </button>
          ))}
        </div>
      </div>
      <div className="chartStat">
        <strong>{total}</strong> registrations in {range} days · UTC
      </div>
      <div
        className="chart"
        style={{ '--axis-digits': String(max).length }}
        onPointerLeave={() => setPoint(null)}
      >
        {[0, 1, 2, 3, 4].map((n) => (
          <div className="gridline" key={n} style={{ bottom: n * 25 + '%' }}>
            <span>{(n * max) / 4}</span>
          </div>
        ))}
        <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
          <defs>
            <linearGradient id="sxPlatformFill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--sx-plot)" stopOpacity=".3" />
              <stop offset="100%" stopColor="var(--sx-plot)" stopOpacity=".02" />
            </linearGradient>
          </defs>
          <path d={path + ' L100 100 L0 100 Z'} fill="url(#sxPlatformFill)" />
          <path
            d={path}
            stroke="var(--sx-plot)"
            strokeWidth="3.5"
            strokeLinejoin="round"
            strokeLinecap="round"
            fill="none"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {data.map((d, i) => (
          <div key={d.age} className="point" style={{ left: x(i) + '%', top: y(d) + '%' }}>
            {(range === 7 || chosen === i) && <i className={chosen === i ? 'chosen' : ''} />}
          </div>
        ))}
        <div className="hit">
          {data.map((d, i) => (
            <button
              key={d.age}
              style={{
                left: Math.max(x(i) - step / 2, 0) + '%',
                width: (i === 0 || i === range - 1 ? step / 2 : step) + '%',
              }}
              aria-label={utcDate(d.date) + ', ' + d.count + ' new accounts'}
              onPointerEnter={() => setPoint(i)}
              onClick={() => setPoint(i)}
              onFocus={() => setPoint(i)}
              onBlur={() => setPoint(null)}
            />
          ))}
        </div>
        {point !== null && (
          <div
            className="tooltip"
            style={{ left: 'clamp(43px,' + x(chosen) + '%,100% - 43px)', top: y(data[chosen]) + '%' }}
          >
            {utcDate(data[chosen].date)} · {data[chosen].count}
          </div>
        )}
        {data.map(
          (d, i) =>
            (range === 7 || [0, 6, 12, 18, 24, 29].includes(i)) && (
              <span className="date" key={i} style={{ left: x(i) + '%' }}>
                {!d.age ? 'Today' : utcDate(d.date)}
              </span>
            ),
        )}
      </div>
    </section>
  );
}
function Details({ person, request, close, onChanged }) {
  const [data, setData] = useState(null),
    [error, setError] = useState(''),
    [refresh, setRefresh] = useState(0),
    [change, setChange] = useState(null),
    [busy, setBusy] = useState(false),
    [saved, setSaved] = useState('');
  const grant = change?.kind === 'days' ? change : null;
  const submitting = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    request('/accounts/' + person.id, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [person.id, request, refresh]);
  const { history, studios, account } = data || {};
  const daily =
    history?.daily.filter((day) => !person.createdAt || day.date >= person.createdAt.slice(0, 10)) ?? [];
  function begin(draft) {
    setSaved('');
    setChange({ ...draft, requestId: crypto.randomUUID() });
  }
  function refreshDetails() {
    setData(null);
    setError('');
    setSaved('');
    setRefresh((n) => n + 1);
    onChanged();
  }
  async function save() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    const { kind, studio, requestId, days, planId, state } = change;
    const payload = grant
      ? { days: Number(days), workspaceId: studio.workspaceId, revision: studio.revision }
      : kind === 'plan'
        ? { workspaceId: studio.workspaceId, planId, revision: studio.planRevision }
        : { state, revision: account.revision };
    try {
      const result = await request('/accounts/' + person.id + '/' + kind, {
        method: 'POST',
        body: { ...payload, requestId },
      });
      if (grant) {
        setData({ ...data, studios: studios.map((s) => (s.workspaceId === studio.workspaceId ? result.studio : s)) });
        setSaved(
          days +
            (Number(days) === 1 ? ' extra day ' : ' extra days ') +
            (result.studio.queuedDays ? 'queued' : 'added') +
            ' for ' +
            studio.name +
            '.',
        );
      } else {
        const applied = kind === 'plan'
          ? result.studios?.some((s) => s.workspaceId === studio.workspaceId && s.planId === planId)
          : result.account?.state === state;
        if (result.account?.id !== person.id || !applied) {
          throw new Error('Account access changed again. Refresh to review the current settings.');
        }
        setData({ ...data, account: result.account, studios: result.studios });
        setSaved(
          kind === 'plan'
            ? `${studio.name} now has ${SIGNUP_PLAN_NAMES[planId]} access.`
            : state === 'active'
              ? 'Account access restored.'
              : `Account ${state}.`,
        );
      }
      onChanged();
    } catch (e) {
      // A timeout can follow a successful write. Require fresh revisions before another attempt.
      setData(null);
      setError(e.message);
    } finally {
      submitting.current = false;
      setChange(null);
      setBusy(false);
    }
  }
  return (
    <Modal key={change?.kind || 'details'} title={change?.title || 'Account details'} busy={busy} close={close}>
      <div className="between">
        <p>
          <b>{person.name}</b>
          <br />
          {person.email}
        </p>
        {data && !change && (
          <button className="icon" aria-label="Refresh details" title="Refresh details" onClick={refreshDetails}>
            <RefreshCw size={16} />
          </button>
        )}
      </div>
      {error && (
        <>
          <Notice>{error}</Notice>
          <button className="primary" onClick={refreshDetails}>
            <RefreshCw size={16} /> Refresh details
          </button>
        </>
      )}
      {saved && (
        <p className="accountSaved" role="status">
          <CircleCheck size={16} /> {saved}
        </p>
      )}
      {!data && !error && <p role="status">Loading account history…</p>}
      {grant ? (
        <form
          className="grant"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) {
              if (!grant.confirm) setChange({ ...grant, confirm: true });
              else save();
            }
          }}
        >
          <h2>{grant.studio.name}</h2>
          <p>
            {grant.studio.subscriptionStatus === 'active'
              ? 'These days will be available after the paid subscription ends.'
              : 'These days extend access from today or the current expiry, whichever is later.'}{' '}
            All members of this studio benefit. Charges and renewal dates stay the same.
          </p>
          {grant.confirm ? (
            <p>
              <b>
                Grant {grant.days} extra {Number(grant.days) === 1 ? 'day' : 'days'} to {grant.studio.name}?
              </b>
            </p>
          ) : (
            <label>
              Days to grant (1–365)
              <input
                type="number"
                inputMode="numeric"
                min="1"
                max="365"
                step="1"
                required
                value={grant.days}
                onChange={(e) => setChange({ ...grant, days: e.target.value })}
              />
            </label>
          )}
          <div className="actions">
            <button type="button" disabled={busy} onClick={() => setChange(null)}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={busy}>
              {busy ? 'Saving…' : grant.confirm ? 'Confirm grant' : 'Review'}
            </button>
          </div>
        </form>
      ) : change ? (
        <ConfirmChange
          change={change}
          account={account}
          select={(planId) => setChange({ ...change, planId })}
          cancel={() => setChange(null)}
          save={save}
          busy={busy}
        />
      ) : (
        data && (
          <>
            {account && (
              <div className="line accountAccess">
                <AccountAccess account={account} begin={begin} />
                <ChangeHistory changes={account.changes} formatDate={dateText} />
              </div>
            )}
            <div className="between line">
              <span>Joined</span>
              <b>{dateText(person.createdAt)}</b>
            </div>
            <div className="between line">
              <span>Last sign-in</span>
              <b>{dateText(history.lastLoginAt, true)}</b>
            </div>
            <div className="between line">
              <span>Last activity</span>
              <b>{dateText(history.lastSeenAt, true)}</b>
            </div>
            <h3>Subscription access</h3>
            {!studios.length && <p>Manage plans and extra days through the studio owner’s account.</p>}
            {studios.map((s) => (
              <div className="line accountStudio" key={s.workspaceId}>
                <div className="between studioPlan">
                  <b>{s.name}</b>
                  <small>
                    <PlanName planId={s.planId} /> · {s.subscriptionStatus}
                  </small>
                </div>
                {signupPlanId(s.billedPlanId) && s.billedPlanId !== s.planId && (
                  <small>
                    {['active', 'past_due'].includes(s.subscriptionStatus)
                      ? 'Razorpay billing remains on '
                      : 'Previous Razorpay plan was '}
                    {SIGNUP_PLAN_NAMES[s.billedPlanId]}.
                  </small>
                )}
                {s.queuedDays > 0 && <small>{s.queuedDays} extra days queued</small>}
                {(s.bonusUntil || s.subscriptionStatus === 'trialing') && (
                  <small>Access until {dateText(s.bonusUntil || s.trialEndsAt, true)}</small>
                )}
                {s.planReason && <small>{s.planReason}</small>}
                {!s.eligible && s.reason && s.reason !== s.planReason && <small>{s.reason}</small>}
                <div className="accountActions">
                  {s.planRevision && !s.planReason && signupPlanId(s.planId) && (
                    <button onClick={() => begin({ kind: 'plan', title: 'Change plan', studio: s })}>
                      Change plan
                    </button>
                  )}
                  {s.eligible && (
                    <button onClick={() => begin({ kind: 'days', title: 'Extra access days', studio: s, days: '' })}>
                      Grant extra days
                    </button>
                  )}
                </div>
                <ChangeHistory changes={s.planChanges} plans formatDate={dateText} />
                {s.grants?.length > 0 && (
                  <details>
                    <summary>Recent grants</summary>
                    {s.grants.map((g) => (
                      <small key={g.at}>
                        {dateText(g.at, true)} · {g.days} days
                      </small>
                    ))}
                  </details>
                )}
              </div>
            ))}
            <div className="between line">
              <h2>Daily activity</h2>
              <small>UTC</small>
            </div>
            <small>
              Each minute with recorded activity counts once across devices. Zero means no activity was recorded.
              Earlier data may be unavailable.
            </small>
            <div className="activityGrid">
              <b>Date</b>
              <b>Logins</b>
              <b>Active time</b>
            </div>
            {daily
              .slice(-7)
              .reverse()
              .map((day) => (
                <Day key={day.date} day={day} />
              ))}
            {daily.length > 7 && (
              <details>
                <summary>Show earlier days</summary>
                {daily
                  .slice(0, -7)
                  .reverse()
                  .map((day) => (
                    <Day key={day.date} day={day} />
                  ))}
              </details>
            )}
            <details>
              <summary>Sign-in times · last 30 days</summary>
              <small>Up to 50 recent sign-ins in your local time.</small>
              {history.logins.length ? (
                history.logins.map((at, i) => (
                  <div className="line" key={i}>
                    {dateText(at, true)}
                  </div>
                ))
              ) : (
                <p>No sign-ins recorded.</p>
              )}
            </details>
          </>
        )
      )}
    </Modal>
  );
}
function Day({ day }) {
  return (
    <div className="activityGrid">
      <span>{utcDate(day.date)}</span>
      <span>{day.signIns}</span>
      <span>{duration(day.activeMinutes)}</span>
    </div>
  );
}
function History({ items }) {
  return items.length ? (
    <ol className="history">
      {items.map(({ name, event, at }, i) => {
        const Icon =
          {
            'Signed in': KeyRound,
            'Finished setup': CircleCheck,
            Registered: Building2,
            'Request approved': UserCheck,
            'Request declined': Ban,
          }[event] || Clock3;
        return (
          <li key={i}>
            <span className="eventIcon">
              <Icon size={17} />
            </span>
            <div>
              <b>{name}</b>
              <small>{event}</small>
            </div>
            <time title={dateText(at, true)}>{since(at)}</time>
          </li>
        );
      })}
    </ol>
  ) : (
    <p className="empty">No activity recorded in the last 24 hours.</p>
  );
}
function Directory({ asOf, request, view, setView, refresh, open }) {
  const [term, setTerm] = useState(''),
    [page, setPage] = useState(1),
    [data, setData] = useState(null),
    [error, setError] = useState('');
  const isAccount = view === 'registered' || view === 'active';
  const query = new URLSearchParams({
    q: term,
    page,
    ...(isAccount ? { active: view === 'active' } : { status: view }),
  });
  const path = (isAccount ? '/accounts?' : '/requests?') + query;
  useEffect(() => {
    const ctrl = new AbortController();
    const timer = setTimeout(
      () => {
        request(path, { signal: ctrl.signal })
          .then((result) => {
            if (ctrl.signal.aborted) return;
            setError('');
            setData({ ...result, path });
            if (result.page > 1 && !result.accounts.length) setPage(1);
          })
          .catch((e) => {
            if (!ctrl.signal.aborted) setError(e.message);
          });
      },
      term ? 260 : 0,
    );
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [path, request, refresh, term]);
  const rows = data?.path === path ? data : null;
  return (
    <section className="panel directory" id="platformDirectory">
      <div className="between tableHead">
        <h2>
          {isAccount ? 'Accounts' : 'Requests'} <span>{rows?.total}</span>
        </h2>
        <div className="tools searchGroup">
          <label className="field">
            <Search size={17} />
            <input
              type="search"
              maxLength={254}
              aria-label="Search by name, email or studio"
              placeholder="Search"
              value={term}
              onChange={(e) => {
                setTerm(e.target.value);
                setPage(1);
              }}
            />
          </label>
          <label className="field">
            <select aria-label="Filter directory" value={view} onChange={(e) => setView(e.target.value)}>
              {Object.entries(states).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            <ChevronDown size={16} />
          </label>
        </div>
      </div>
      {error && <Notice>{error}</Notice>}
      <div className="row labels">
        <span>Person</span>
        <span>Studio</span>
        <span>Status</span>
        <span>{isAccount ? 'Last active' : 'Requested'}</span>
        <span />
      </div>
      {!rows && !error && (
        <p role="status" className="empty">
          Loading…
        </p>
      )}
      {rows?.accounts.map((p, i) => {
        const label = states[p.state];
        return (
          <button
            className="row record"
            key={p.id}
            onClick={() => open({ kind: isAccount ? 'account' : 'review', person: p })}
          >
            <span className="person">
              <span className={'avatar a' + (i % 5)}>
                {p.name
                  .split(' ')
                  .slice(0, 2)
                  .map((w) => w[0])
                  .join('')}
              </span>
              <span>
                <b>{p.name}</b>
                <small>{p.email}</small>
              </span>
            </span>
            <span className="studio">{p.studio || 'No studio'}</span>
            {isAccount ? (
              <AccessBadge state={p.state} registered />
            ) : (
              <span className="badge">
                <span className={label}>{label}</span>
              </span>
            )}
            <span className="seen">
              {isAccount &&
                ['active', 'frozen'].includes(p.state) &&
                p.lastSeenAt &&
                new Date(asOf) - new Date(p.lastSeenAt) < 300000 && <i className="dot" />}
              {since(isAccount ? p.lastSeenAt : p.createdAt)}
            </span>
            <span className="end">
              {p.state === 'pending' ? 'Review' : ''}
              <ChevronRight size={17} />
            </span>
          </button>
        );
      })}
      {rows && !rows.total && (
        <div className="empty">
          No matching {isAccount ? 'accounts' : 'requests'}.{' '}
          {term && (
            <button className="quiet" onClick={() => setTerm('')}>
              Clear search
            </button>
          )}
        </div>
      )}
      {rows && (
        <div className="paginator between">
          <small>
            {rows.total
              ? (page - 1) * rows.pageSize +
                1 +
                '–' +
                Math.min(page * rows.pageSize, rows.total) +
                ' of ' +
                rows.total
              : '0 results'}
          </small>
          <div className="tools">
            <button
              className="icon"
              aria-label="Previous page"
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeft size={19} />
            </button>
            <button
              className="icon"
              aria-label="Next page"
              disabled={page * rows.pageSize >= rows.total}
              onClick={() => setPage(page + 1)}
            >
              <ChevronRight size={19} />
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
function Dashboard({ request, clear }) {
  const [data, setData] = useState(null),
    [error, setError] = useState(''),
    [section, setSection] = useState('overview');
  const [range, setRange] = useState(7),
    [view, setView] = useState('registered'),
    [refresh, setRefresh] = useState(0);
  const [dialog, setDialog] = useState(null),
    [modalError, setModalError] = useState(''),
    [busy, setBusy] = useState(false),
    [msg, setMsg] = useState('');
  const [temp, setTemp] = useState('open'),
    [generation, setGeneration] = useState(0);
  const open = (next) => {
    setModalError('');
    setDialog(next);
  };
  const close = () => {
    if (!busy) open(null);
  };
  const reload = useCallback(() => setRefresh((n) => n + 1), []);
  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) reload();
    };
    const timer = setInterval(onVisible, 30000);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [reload]);
  useEffect(() => {
    const ctrl = new AbortController();
    request('/summary', { signal: ctrl.signal })
      .then((result) => {
        if (!ctrl.signal.aborted) {
          setData(result);
          setError('');
        }
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(e.message);
      });
    return () => ctrl.abort();
  }, [refresh, request]);
  useEffect(() => {
    if (!msg) return;
    const id = setTimeout(() => setMsg(''), 4000);
    return () => clearTimeout(id);
  }, [msg]);
  async function save(path, body, success) {
    if (busy) return;
    setBusy(true);
    setModalError('');
    try {
      await request(path, { method: 'POST', body });
      open(null);
      setMsg(success);
      reload();
    } catch (e) {
      setModalError(e.message);
      reload();
    } finally {
      setBusy(false);
    }
  }
  const filter = (next) => {
    if (next === 'setup') {
      open({ kind: 'setup' });
      return;
    }
    setView(next);
    setGeneration((n) => n + 1);
    document.getElementById('platformDirectory')?.scrollIntoView({ block: 'start' });
  };
  const { policy, setup, service } = data || {};
  const cards = data && [
    ['Registered', data.registered, data.joinedToday + ' joined today', Users, 'registered'],
    ['Active now', data.activeNow, 'Seen in the last 5 min', Activity, 'active'],
    ['Awaiting review', data.pending, 'Signup requests', Clock3, 'pending'],
    [
      'Setup completed',
      percent(setup.completed, setup.total),
      setup.completed + ' of ' + setup.total + ' new studios',
      Building2,
      'setup',
    ],
  ];
  const title =
    section === 'overview'
      ? 'Registration overview'
      : section === 'tickets'
        ? 'Support tickets'
        : section === 'reviews' ? 'Studio reviews and domains' : 'Updates & offers';
  const person = dialog?.person;
  const policyLabel =
    policy &&
    (policy.deployment === 'closed'
      ? 'Signup disabled'
      : policy.mode === 'open' && policy.deployment === 'google'
        ? 'Google signup open'
        : policies[policy.mode][0]);
  return (
    <>
      <header className="platformHead">
        <div className="platformRail">
          <Brand />
          <nav aria-label="Platform">
            {Object.entries(sections).map(([id, label]) => (
              <button key={id} aria-current={section === id ? 'page' : undefined} onClick={() => setSection(id)}>
                {createElement(sectionIcons[id], { size: 17, 'aria-hidden': true })}
                {label}
                {id === 'tickets' && !!data?.tickets && <b>{data.tickets}</b>}
              </button>
            ))}
          </nav>
        </div>
        <div className="platformBar between">
          <div className="platformTrail" aria-hidden="true">
            <ShieldCheck size={16} /> Platform <ChevronRight size={14} /> <b>{sections[section]}</b>
          </div>
          <div className="platformActions">
            <VisionAppearance />
            {section === 'overview' && (
              <button className="icon" onClick={reload} aria-label="Refresh dashboard">
                <RefreshCw size={17} />
              </button>
            )}
            <button
              className="platformLogout"
              aria-label="Sign out"
              title="Sign out"
              onClick={async () => {
                try {
                  await request('/logout', { method: 'POST' });
                  clear('');
                } catch {
                  clear('This tab was cleared. Server sign-out could not be confirmed.');
                }
              }}
            >
              <LogOut size={17} />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </header>
      <main className="wrap">
        <div className="intro between">
          <div>
            <h1>{title}</h1>
            {section === 'overview' && <p>Accounts and activity across Studio X OS</p>}
          </div>
          {section === 'overview' && data && (
            <button
              className="primary policy"
              onClick={() => {
                setTemp(policy.mode);
                open({ kind: 'policy', revision: policy.revision });
              }}
            >
              <SlidersHorizontal size={18} />
              {policyLabel}
              <ChevronDown size={17} />
            </button>
          )}
        </div>
        {error && (
          <Notice>
            {error} {data ? 'Showing the last successful update.' : ''} <button onClick={reload}>Retry</button>
          </Notice>
        )}
        {!data && !error && <p role="status">Loading platform data…</p>}
        {section === 'reviews' && <StudioReviews request={request} />}
        {['tickets', 'updates'].includes(section) && (
          <SupportConsole key={section} section={section} request={request} refresh={refresh} onChanged={reload} />
        )}
        {section === 'overview' && data && (
          <>
            <div className="metrics panel">
              {cards.map(([label, count, desc, Icon, action]) => (
                <button key={label} onClick={() => filter(action)}>
                  <span className="metricLabel">
                    {createElement(Icon, { size: 17 })}
                    {label}
                  </span>
                  <span className="stat">
                    {count}
                    {action === 'active' && count > 0 && <i className="dot" />}
                  </span>
                  <small>{desc}</small>
                </button>
              ))}
            </div>
            <div className="columns">
              <Trend daily={data.daily} range={range} setRange={setRange} />
              <section className="panel feed">
                <div className="between">
                  <h2>Recent activity</h2>
                  <button className="quiet" onClick={() => open({ kind: 'history' })}>
                    View all <ArrowUpRight size={15} />
                  </button>
                </div>
                <History items={data.activity.slice(0, 4)} />
              </section>
            </div>
            <button className="panel health" onClick={() => open({ kind: 'performance' })}>
              <span>
                <Gauge size={19} />
                Service performance
              </span>
              <span className="healthTime">Last hour</span>
              <span>
                API p95 <b>{service.p95Ms == null ? '—' : service.p95Ms + ' ms'}</b>
              </span>
              <span>
                Error rate <b>{percent(service.serverErrors, service.requests)}</b>
              </span>
              <span>
                Sign-in success <b>{percent(service.successfulSignIns, service.signIns)}</b>
              </span>
              <ChevronRight size={18} />
            </button>
            <Directory
              asOf={data.asOf}
              key={view + generation}
              request={request}
              view={view}
              setView={setView}
              refresh={refresh}
              open={open}
            />
            <div className="foot">
              <ShieldCheck size={17} />
              Updated {new Date(data.asOf).toLocaleTimeString()} · Refreshes every 30 seconds
            </div>
          </>
        )}
      </main>
      {msg && (
        <div className="toast" role="status">
          <Check size={18} />
          {msg}
          <button className="icon" aria-label="Dismiss" onClick={() => setMsg('')}>
            <X size={17} />
          </button>
        </div>
      )}
      {dialog?.kind === 'account' && <Details person={person} request={request} close={close} onChanged={reload} />}
      {dialog?.kind === 'review' && (
        <Modal title={person.state === 'pending' ? 'Review request' : 'Registration request'} close={close}>
          <p>
            <b>{person.name}</b>
            <br />
            {person.email}
          </p>
          <div className="line between">
            <span>Studio</span>
            <b>{person.studio}</b>
          </div>
          <div className="line between">
            <span>Requested</span>
            <b>{dateText(person.createdAt, true)}</b>
          </div>
          <div className="line between">
            <span>Decision</span>
            <b>{states[person.state]}</b>
          </div>
          <div className="line between">
            <span>Expires</span>
            <b>{dateText(person.expiresAt, true)}</b>
          </div>
          {modalError && <Notice>{modalError}</Notice>}
          {person.state === 'pending' && (
            <>
              <p>
                Approval allows signup with this Google account within 30 days while registration is open. A decline
                blocks the request for 30 days. No email will be sent.
              </p>
              <div className="actions">
                {['declined', 'approved'].map((decision) => (
                  <button
                    disabled={busy}
                    className={decision === 'approved' ? 'primary' : ''}
                    key={decision}
                    onClick={() => save('/requests/' + person.id, { decision }, 'Request ' + decision)}
                  >
                    {decision === 'approved' ? 'Approve request' : 'Decline'}
                  </button>
                ))}
              </div>
            </>
          )}
        </Modal>
      )}
      {dialog?.kind === 'policy' && (
        <Modal title="Public registration" close={close}>
          <p>
            Existing members can still sign in and team invitations stay available. Pending requests still need a
            decision.
          </p>
          {policy.deployment === 'closed' && <p>New registrations are currently disabled on this server.</p>}
          <div className="radioGroup">
            {Object.entries(policies).map(([key, [label, desc, Icon]]) => (
              <label key={key}>
                {createElement(Icon, { size: 20 })}
                <span>
                  <b>{label}</b>
                  <small>
                    {key === 'open' && policy.deployment === 'google'
                      ? 'Verified Google accounts can create studios.'
                      : desc}
                  </small>
                </span>
                <input
                  type="radio"
                  name="registration"
                  checked={temp === key}
                  disabled={busy || (policy.deployment === 'closed' && key !== 'paused')}
                  onChange={() => setTemp(key)}
                />
              </label>
            ))}
          </div>
          {modalError && <Notice>{modalError}</Notice>}
          <div className="actions">
            <button disabled={busy} onClick={close}>
              Cancel
            </button>
            <button
              className="primary"
              disabled={busy || temp === policy.mode || policy.revision !== dialog.revision}
              onClick={() => save('/policy', { mode: temp, revision: dialog.revision }, 'Registration updated')}
            >
              Save changes
            </button>
          </div>
        </Modal>
      )}
      {dialog?.kind === 'performance' && (
        <Modal title="Service performance" close={close}>
          <p>Current API instance since {dateText(service.since, true)}. Shows up to one hour of activity.</p>
          <div className="line between">
            <span>Requests</span>
            <b>{service.requests}</b>
          </div>
          <div className="line between">
            <span>API response (p95)</span>
            <b>{service.p95Ms == null ? '—' : service.p95Ms + ' ms'}</b>
          </div>
          <small>95% of requests finished within this time.</small>
          <div className="line between">
            <span>Server errors</span>
            <b>{service.serverErrors}</b>
          </div>
          <div className="line between">
            <span>Successful sign-ins</span>
            <b>
              {service.successfulSignIns} of {service.signIns}
            </b>
          </div>
        </Modal>
      )}
      {dialog?.kind === 'history' && (
        <Modal title="Recent activity" close={close}>
          <small>Up to 20 events from the last 24 hours</small>
          <History items={data.activity} />
        </Modal>
      )}
      {dialog?.kind === 'setup' && (
        <Modal title="Studio setup" close={close}>
          <p>
            {setup.completed} of {setup.total} active studios created in the last 30 days finished guided setup.
            Only studios with setup tracking are counted.
          </p>
        </Modal>
      )}
    </>
  );
}
