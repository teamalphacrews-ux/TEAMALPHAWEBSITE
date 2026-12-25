import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, BellOff, ChartNoAxesColumn, Check, ChevronDown, CircleAlert, Globe, Minus, Plus, Timer, X } from 'lucide-react';
import toast from 'react-hot-toast';
import useStudioDialog from '../components/studio/useStudioDialog';
import { countdown, duration, endSession, focusStats, startSession, useFocusSession, validMinutes } from './focusSession';
import { siteBlocker } from './focusBlocker';
import FocusWave from './FocusWave';
import SpotifyConnection from './SpotifyConnection';
import './focusPanel.css';

const clock = ms => new Date(ms).toLocaleTimeString(undefined, {hour:'numeric',minute:'2-digit'});

function FocusReport({ sessions, now }) {
  const { deep, quality, longest, bars, peak } = focusStats(sessions, now);
  return <div className="fc-report">
    <div><strong>Deep Work Time <b>{duration(deep)}</b></strong>
      Time spent in this workspace during focus sessions today.</div>
    <div><strong>Attention Quality <b>{quality === null ? '—' : quality + '%'}</b></strong>
      The percentage of focus time you spent with this tab in front over the last hour.</div>
    <div><strong>Focus Stability <b>{longest ? duration(longest) : '—'}</b></strong>
      Your longest uninterrupted stretch in the last 12 hours. Each bar shows time in this workspace by hour. Gold marks hours near your peak.</div>
    {peak && <ul aria-label="Focus time by hour">{bars.filter(bar => bar.time).map(bar => <li key={bar.start}>
      {clock(bar.start)}{bar === peak ? ' · Peak' : ''} <span>{duration(bar.time)}</span>
    </li>)}</ul>}
    <p>Session times stay in this browser. Times use your device clock.</p>
  </div>;
}

function SiteOption({ available, block, toggle, busy }) {
  return <div className="fc-sites">
    {available ? <button type="button" className="fc-option" role="switch" aria-checked={block} disabled={busy} onClick={() => toggle(!block)}>
      <Globe size={18} aria-hidden="true"/><span>Block social sites</span><i aria-hidden="true"/>
    </button> : <details><summary><Globe size={18} aria-hidden="true"/>Block social sites<ChevronDown size={15} aria-hidden="true"/><small>Set up</small></summary>
      <p>On desktop Chrome or Edge, install the optional Studio X OS Focus extension. It blocks new visits and reloads without reading your browsing history.</p>
      <a href="/studio-focus.zip" download>Download extension</a>
      <p>Unzip the download. In your browser’s Extensions page, enable Developer mode, select Load unpacked and choose the extracted folder. Reload Studio X OS.</p>
    </details>}
  </div>;
}

export default function FocusPanel({ initialPage, close }) {
  const session = useFocusSession();
  const { scope, active, now, persistent } = session;
  const [minutes, setMinutes] = useState(String(session.minutes));
  const value = Number(minutes);
  const valid = validMinutes(value);
  const [step, setStep] = useState(initialPage);
  const [extension, setExtension] = useState(null);
  const [block, setBlock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const scroll = useRef(null);
  const dialog = useStudioDialog(close, { canClose: !busy });
  const warning = !active && step === 'warning';
  const ending = active && step === 'end';
  const report = step === 'stats';
  const title = report ? 'Focus insights' : ending ? 'End focus early?' : warning ? 'Before you start' : active ? 'Focus is on' : 'Focus mode';

  useEffect(() => {
    let disposed = false;
    const refresh = () => siteBlocker('status').then(status => { if (!disposed) setExtension(status); });
    refresh();
    window.addEventListener('focus', refresh);
    return () => { disposed = true; window.removeEventListener('focus', refresh); };
  }, [active?.id]);

  function change(next) {
    setError('');
    setStep(next);
    scroll.current?.scrollTo(0,0);
    dialog.current?.focus({preventScroll:true});
  }
  async function begin() {
    if (busy || !valid || !warning) return;
    const start = Date.now();
    const run = { id: crypto.randomUUID(), start, end: start + value * 60000, blockSites: block };
    setBusy(true);
    if (block) {
      const result = await siteBlocker('start', run);
      if (!result?.ok || !result.active || result.sessionId !== run.id) {
        if (!result) void siteBlocker('stop', run);
        setBusy(false);
        setBlock(false);
        change('timer');
        setError('Site blocking couldn’t start. Check the extension or start without it.');
        return;
      }
    }
    if (!startSession(run, value)) {
      if (block) void siteBlocker('stop', run);
      setBusy(false);
      change('timer');
      setError('Couldn’t start this timer. Check for a session in another tab.');
      return;
    }
    close();
  }
  async function finish() {
    if (!ending || busy) return;
    setBusy(true);
    endSession(active.id);
    if (active.blockSites) {
      const status = await siteBlocker('stop', active);
      if (!status?.ok) toast.error('Check the Focus extension to unblock sites early.');
    }
    close();
  }

  return createPortal(<div className="sx-fc-overlay" onClick={e => { if (!busy && e.target === e.currentTarget) close(); }}>
    <section className="sx-fc-dialog" ref={dialog} role="dialog" aria-modal="true" aria-labelledby="fc-heading" tabIndex={-1}>
      <header>
        <h2 id="fc-heading" aria-live="polite">{title}</h2>
        <button className="fc-round" aria-label="Close Focus mode" type="button" onClick={close} disabled={busy}><X size={19}/></button>
      </header>
      <div className="fc-scroll" ref={scroll}>
        {report ? <FocusReport {...session}/> : ending ? <div className="fc-review">
          <p>You still have <strong>{countdown(active.end - now)}</strong> left. Ending now restores your usual studio alerts{active.blockSites ? ' and releases the site block' : ''}.</p>
        </div> : warning ? <div className="fc-review" role="alert">
          <h3><CircleAlert size={21} aria-hidden="true"/>Focus for {value} {value === 1 ? 'minute' : 'minutes'}?</h3>
          <p>Studio chat, call alerts and notification badges will go quiet in this browser. You can catch up on unread messages later.</p>
          {block ? <p><strong>The extension will block new visits</strong> to YouTube, Instagram, Snapchat, Facebook, Messenger, TikTok, X, Threads, Reddit, WhatsApp Web and Discord in this browser profile. Close existing tabs first.</p>
            : <p><strong>Other websites remain available.</strong> Close distracting tabs before starting.</p>}
          <p>Your browser may warn you before closing this tab. You can still leave or switch tabs. Use Do Not Disturb to silence other apps.</p>
          <p>The timer keeps running if you leave. You can end early from the countdown.</p>
          {!persistent && <p>Browser storage is unavailable. Reloading may reset your session.</p>}
        </div> : <>
          <div className="fc-stage">
          <FocusWave running={!!active}/>
          {active ? <div className="fc-counting">
            <span role="timer">{countdown(active.end - now)}</span>
            <div role="progressbar" aria-label="Focus session elapsed" aria-valuenow={Math.round((now-active.start)/(active.end-active.start)*100)}>
              <i style={{transform:'scaleX(' + (now-active.start)/(active.end-active.start) + ')'}}/>
            </div>
            <p>Ends at {clock(active.end)}</p>
          </div> : <div className="fc-minutes">
              <button type="button" className="fc-round" aria-label="Subtract one minute" disabled={value <= 1} onClick={() => setMinutes(String(Math.min(240, value - 1)))}><Minus size={18}/></button>
              <label><input value={minutes} inputMode="numeric" autoComplete="off" maxLength={3} aria-label="Focus time in minutes"
                aria-invalid={!valid} onFocus={e => e.target.select()} onChange={e => { if (/^\d{0,3}$/.test(e.target.value)) setMinutes(e.target.value); }}/>
                <span>{value === 1 ? 'minute' : 'minutes'}</span></label>
              <button type="button" className="fc-round" aria-label="Add one minute" disabled={value >= 240} onClick={() => setMinutes(String(value+1))}><Plus size={18}/></button>
            </div>}
          </div>
          {!active && <>
            <div className="fc-presets" role="group" aria-label="Timer presets">{[15,25,45,60].map(n =>
              <button key={n} type="button" aria-pressed={value === n} onClick={() => setMinutes(String(n))}>{n} min</button>)}</div>
            <p className="fc-hint" role="status">{valid ? 'Tap the number to set a custom time.' : 'Enter 1 to 240 minutes.'}</p>
          </>}
          <div className="fc-settings">
            <div className="fc-option"><BellOff size={18} aria-hidden="true"/><span>Mute studio alerts</span><Check size={18} aria-label="Included"/></div>
            {active ? <div className="fc-option"><Globe size={18} aria-hidden="true"/>Social sites
              <small>{active.blockSites && extension?.sessionId === active.id ? 'Blocking new visits' : 'Unblocked'}</small></div>
              : <SiteOption available={extension?.ok} block={block} toggle={setBlock} busy={busy}/>}
            <SpotifyConnection scope={scope}/>
          </div>
          {error && <p className="fc-error" role="alert">{error}</p>}
        </>}
      </div>
      <footer>
        {report ? <button className="fc-primary" type="button" onClick={() => change('timer')}><Timer size={18}/>{active ? 'View timer' : 'Set focus timer'}</button> :
          warning || ending ? <>
            <button className="fc-secondary" type="button" disabled={busy} onClick={() => change('timer')}><ArrowLeft size={16}/>{ending ? 'Keep focusing' : 'Back'}</button>
            <button className={'fc-primary' + (ending ? ' fc-danger' : '')} type="button" disabled={busy} onClick={ending ? finish : begin}>
              {busy ? 'Please wait…' : ending ? 'End now' : 'Start focus'}</button>
          </> : <>
            <button className="fc-secondary" type="button" onClick={() => change('stats')}><ChartNoAxesColumn size={17}/>Insights</button>
            {active ? <button className="fc-primary" type="button" onClick={() => change('end')}>End session</button> :
              <button className="fc-primary" disabled={!valid} type="button" onClick={() => change('warning')}><Timer size={17}/>Focus on</button>}
          </>}
      </footer>
    </section>
  </div>, document.body);
}
