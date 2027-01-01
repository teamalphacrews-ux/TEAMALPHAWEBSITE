import { useId, useLayoutEffect, useRef } from 'react';
import useReducedStudioMotion from '../operations/useReducedStudioMotion';
import { workloadTransition } from './workloadTransition';
import { isIOSWorkspace } from '../common/workspaceMotion';

function linePath(levels) {
  // Horizontal tangents keep the curve between the measured adjacent values.
  const step = 100 / levels.length;
  const height = i => 100 - levels[i] * 100;
  return levels.map((_, i) => i === 0 ? `M${step / 2} ${height(i)}` :
    `C${step * i} ${height(i - 1)} ${step * i} ${height(i)} ${step * (i + .5)} ${height(i)}`).join(' ');
}

// Bars, markers and the line share one coordinate system. The only animated
// values are measured-data heights; polling with identical values is a no-op.
export default function WorkloadPlot({ buckets, values, label, format, series }) {
  const reduced = useReducedStudioMotion();
  const field = useRef(null);
  const line = useRef(null);
  const area = useRef(null);
  const gradient = useId();
  const frame = useRef({ levels: [], started: false });
  // Keep the same scale across series so a session can be compared with a task deadline.
  const peak = Math.max(1, ...buckets.map(row => row.tasks + row.sessions));
  const levels = values.map(value => value / peak * .85);
  const levelKey = levels.join(',');
  useLayoutEffect(() => {
    const targets = levelKey.split(',').map(Number);
    const bars = field.current.children;
    const path = line.current;
    const initial = !frame.current.started;
    const from = targets.map((_, i) => frame.current.levels[i] || 0);
    let animation = 0;
    function paint(next) {
      frame.current.levels = next;
      next.forEach((height, index) => bars[index].style.setProperty('--desk-level', height));
      const d = linePath(next);
      path.setAttribute('d', d);
      const inset = 50 / next.length;
      area.current?.setAttribute('d', `${d} L${100 - inset} 100 H${inset} Z`);
    }
    function finish() {
      cancelAnimationFrame(animation);
      paint(targets);
      frame.current.started = true;
    }
    // The initial plot sits below the phone fold. Paint it once instead
    // of rebuilding two SVG paths during the first swipe down Overview.
    if (reduced || document.hidden || (initial && isIOSWorkspace()) || from.every((x, i) => x === targets[i])) {
      finish();
      return;
    }
    paint(from);
    let start;
    const transition = workloadTransition(from, targets, initial);
    function step(time) {
      if (document.hidden) { finish(); return; }
      start ??= time;
      const elapsed = time - start;
      if (elapsed >= transition.end) { finish(); return; }
      if (elapsed >= transition.delay) {
        frame.current.started = true;
        paint(transition.sample(elapsed));
      }
      animation = requestAnimationFrame(step);
    }
    const onVisibility = () => { if (document.hidden) finish(); };
    document.addEventListener('visibilitychange', onVisibility);
    animation = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(animation);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [levelKey, reduced]);

  return <div className="sx-desk-plot">
    <div className="sx-desk-plot-field" aria-hidden="true">
      <div className="sx-desk-plot-bars" ref={field}>
        {buckets.map((row, i) => <div key={i} className="sx-desk-column" style={{ '--desk-step': i, '--desk-level': levels[i] }}
          title={label(row.start) + ' · ' + format(values[i]) + ' ' + series}>
          <div className="sx-desk-column-track"><div className="sx-desk-column-value" data-current={i === 0}/></div>
          <span className="sx-desk-marker"><b>{format(values[i])}</b></span>
        </div>)}
      </div>
      <svg aria-hidden="true" className="sx-desk-plot-line" viewBox="0 0 100 100" preserveAspectRatio="none">
        <defs><linearGradient x2="0" y2="1" id={gradient}>
          <stop stopColor="var(--vision-blue, #0075ff)" stopOpacity=".58"/>
          <stop offset="1" stopColor="var(--vision-blue, #0075ff)" stopOpacity=".03"/>
        </linearGradient></defs>
        <path ref={area} className="sx-vision-area" style={{ fill: `url(#${gradient})` }}/>
        <path ref={line} d={linePath(levels)} pathLength="1" vectorEffect="non-scaling-stroke"/>
      </svg>
    </div>
    <div className="sx-desk-plot-axis" role="list" aria-label="Upcoming studio workload">
      {buckets.map((row, i) => <small role="listitem" key={row.start}>
        {label(row.start)}<span className="sr-only">, {format(values[i])} {series}</span>
      </small>)}
    </div>
  </div>;
}
