import { useContext } from 'react';
import { Play, Timer, TimerReset } from 'lucide-react';
import { countdown, duration, FocusPanelContext, focusStats, useFocusSession } from './focusSession';
import FocusWave from './FocusWave';
import './focusTiles.css';

export function FocusClock() {
  const { active, now } = useFocusSession();
  const open = useContext(FocusPanelContext);
  if (!active) return null;
  const left = countdown(active.end - now);
  return <div className="studio-notification-wrap">
    <button type="button" className="studio-icon-button studio-notification-button sx-focus-clock" aria-haspopup="dialog"
      onClick={open} title="Manage Focus mode" aria-label={'Focus mode, ' + left + ' remaining'}>
      <Timer size={15} aria-hidden="true"/><span>{left}</span>
    </button>
  </div>;
}

const hourLabel = stamp => new Date(stamp).toLocaleTimeString(undefined, { hour: 'numeric' });

export function FocusTiles() {
  const { now, active, sessions } = useFocusSession();
  const { deep, bars, quality, peak, longest } = focusStats(sessions, now);
  const open = useContext(FocusPanelContext);
  const info = event => open(event, 'stats');
  return <>
    <div className="fc-backdrop" aria-hidden="true" data-running={!!active}>
      <FocusWave panoramic running={!!active}/>
      {active && <span className="fc-elapsed" style={{transform:'scaleX(' + (now - active.start) / (active.end - active.start) + ')'}}/>}
    </div>
    <section className="sx-focus-row" aria-label="Focus mode">
      <div className="sx-focus-tiles">
        <button type="button" className="sx-focus-tile sx-focus-launch fc-spot" aria-haspopup="dialog"
          aria-label={active ? 'Focus mode, ' + countdown(active.end - now) + ' remaining' : 'Focus mode'}
          aria-describedby="sx-focus-readout" onClick={open}>
          <span className="fc-caption">{active ? 'Focusing' : 'Focus mode'}</span>
          <span className="fc-light" aria-hidden="true">{active ? <TimerReset size={18}/> : <Play size={16} fill="currentColor"/>}</span>
          <span className="fc-readout" id="sx-focus-readout">
            <span className="fc-value" role={active ? 'timer' : undefined}>{active ? countdown(active.end - now) : duration(deep)}</span>
            <span className="fc-note">{active ? 'Time left' : 'Deep work today'}</span>
          </span>
        </button>
        <button type="button" className="sx-focus-tile fc-attention" aria-haspopup="dialog" onClick={info}>
          <span className="fc-caption">Attention Quality</span>
          <span className="fc-readout">
            <span className="fc-value">{quality === null ? '—' : quality + '%'}</span>
            <span className="fc-note">Last 60 min</span>
          </span>
        </button>
        <button type="button" className="sx-focus-tile fc-stability" aria-haspopup="dialog" onClick={info}>
          <span className="fc-chart-head">
            <span className="fc-caption">Focus Stability</span>
            <span className="fc-streak">{longest ? 'Best streak ' + duration(longest) : 'Last 12 hours'}</span>
          </span>
          <span className="fc-chart" aria-hidden="true">
            {bars.map((bar,i) => <span key={i} className="fc-track">
              <span data-gold={bar.time > 0 && bar.time >= peak.time * .75 || undefined}
                style={{height: bar.time ? Math.max(9, bar.time * 96 / peak.time) + '%' : '0%'}}/>
            </span>)}
            <span className="fc-line"><span>{peak ? 'Peak ' + hourLabel(peak.start) : 'No data yet'}</span></span>
          </span>
          <span className="sr-only">{peak ? 'Peak at ' + hourLabel(peak.start) + '. ' : ''}View focus statistics</span>
        </button>
      </div>
    </section>
  </>;
}
