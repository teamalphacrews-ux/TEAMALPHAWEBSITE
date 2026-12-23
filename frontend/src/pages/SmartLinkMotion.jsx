import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';

const reduceMotion = '(prefers-reduced-motion: reduce)';
const palettes = {
  vision: [['#1054ff', '#0abaff', '#88ebff', '#4862ff'], ['#3145ff', '#695bff', '#d3adff', '#ff90d9']],
  dark: [['#053683', '#287cff', '#8adfff', '#3675ff'], ['#181b6b', '#6448df', '#adb2ff', '#be83ff']],
  light: [['#6195ff', '#1263eb', '#0999f2', '#00bee5'], ['#91adff', '#434de8', '#9851ff', '#ed76cf']],
};

// Each family of Bézier curves folds around a moving waist. Draw in a fixed
// coordinate system so the composition also fits a tall, narrow project card.
function drawLight(canvas, context, mode, time) {
  const { width, height } = canvas;
  context.setTransform(width / 1000, 0, 0, height / 440, 0, 0);
  context.clearRect(0, 0, 1000, 440);
  const light = mode === 'light';
  const [ocean, iris] = palettes[mode] || palettes.vision;
  const flow = Math.sin(time * .72), lift = Math.cos(time * .84), turn = Math.sin(time * .46);
  const gradient = colors => {
    const paint = context.createLinearGradient(0, 0, 1000, 0);
    const stops = [0, .51 + turn * .13, .78 + flow * .08, 1];
    colors.forEach((color, i) => paint.addColorStop(stops[i], color));
    return paint;
  };

  context.globalCompositeOperation = light ? 'source-over' : 'lighter';
  const sweep = (palette, rising) => {
    context.strokeStyle = gradient(palette);
    for (let i = 0; i <= 68; i++) {
      const t = i / 68;
      const edge = Math.sin(t * Math.PI / 2);
      const depth = Math.sin(t * Math.PI);
      const twist = Math.sin(time + t * 3.6);
      context.beginPath();
      // Reflect both handles across the join to keep the tangent continuous.
      if (rising) {
        const x = 645 + flow * 45, y = 212 + 152 * edge + 36 * twist;
        const dx = 164 + lift * 32 - turn * 20, dy = 115 + 177 * edge - twist * 15 + 12 * flow;
        context.moveTo(120, 530 + 180 * edge);
        context.bezierCurveTo(400 + lift * 44, 460, x - dx * .8, y + dy * .8, x, y);
        context.bezierCurveTo(x + dx, y - dy, 915 + 64 * turn, 6 + 305 * edge, 1100, 120 - 235 * edge + flow * 70);
      } else {
        const x = 520 + 70 * flow, y = 132 - 62 * depth + edge * 56 + 36 * lift;
        const dx = 180 + turn * 27, dy = 84 + 155 * edge - 70 * depth + 20 * lift - 25 * twist;
        context.moveTo(-90, 175 - 156 * edge);
        context.bezierCurveTo(222, 28 + edge * 297, x - dx * .72, y + dy * .72, x, y);
        context.bezierCurveTo(x + dx * 1.17, y - dy * 1.17,
          762 + 64 * lift, 535 - 170 * depth + 30 * twist, 1110, 223 + 265 * edge - flow * 70);
      }
      context.lineWidth = i % 9 === 0 ? 1.55 : .9;
      context.globalAlpha = (.19 + .20 * edge + .13 * twist) * (light ? 1.2 : .88);
      context.stroke();
    }
  };
  sweep(iris, false);
  sweep(ocean, true);
  context.fillStyle = light ? '#1856ce' : '#dbf7ff';
  for (let i = 0; i < 52; i++) {
    const x = (i * 163.1 + time * (4 + i % 6)) % 1000;
    const y = (i * i * 27.37 + 12 * Math.cos(i + time * .63) + 440) % 440;
    const glow = .5 + .5 * Math.cos(i * 3.72 + time * 1.24);
    context.globalAlpha = .12 + glow * (light ? .34 : .74);
    context.beginPath();
    context.arc(x, y, (i % 7 === 0 ? 2.15 : 1.1) * (.6 + .4 * glow), 0, 2 * Math.PI);
    context.fill();
  }
}

export default function SmartLinkMotion({ mode }) {
  const canvasRef = useRef(null);
  const elapsed = useRef(0);
  const [paused, setPaused] = useState(() => typeof window === 'undefined' || window.matchMedia(reduceMotion).matches);

  useEffect(() => {
    const preference = window.matchMedia(reduceMotion);
    const update = () => setPaused(preference.matches);
    preference.addEventListener('change', update);
    return () => preference.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas.getContext('2d');
    if (!context) return;
    let frame, previous = 0, visible = false;
    const draw = () => drawLight(canvas, context, mode, elapsed.current);
    const resize = () => {
      const scale = Math.min(window.devicePixelRatio || 1, 2, 1600 / Math.max(canvas.clientWidth, 1));
      canvas.width = Math.round(canvas.clientWidth * scale);
      canvas.height = Math.round(canvas.clientHeight * scale);
      draw();
    };
    const tick = timestamp => {
      if (timestamp - previous >= 32) {
        if (previous) elapsed.current += Math.min(80, timestamp - previous) / 1000;
        previous = timestamp;
        draw();
      }
      frame = requestAnimationFrame(tick);
    };
    const sync = () => {
      cancelAnimationFrame(frame);
      previous = 0;
      if (!paused && visible && !document.hidden) frame = requestAnimationFrame(tick);
    };
    const viewport = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    const size = new ResizeObserver(resize);
    viewport.observe(canvas);
    size.observe(canvas);
    document.addEventListener('visibilitychange', sync);
    resize();
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', sync);
      viewport.disconnect();
      size.disconnect();
    };
  }, [mode, paused]);

  return (
    <>
      <canvas className="sl-light" aria-hidden="true" ref={canvasRef} />
      <button type="button" className="sl-motion" aria-label={paused ? 'Play animation' : 'Pause animation'}
        onClick={() => setPaused(value => !value)}>
        {paused ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}
      </button>
    </>
  );
}
