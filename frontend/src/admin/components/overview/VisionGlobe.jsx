import { useEffect, useRef } from 'react';
import useReducedStudioMotion from '../operations/useReducedStudioMotion';

// Decorative, deliberately simplified continent silhouettes in longitude/latitude.
// Rasterize them once into dots. The canvas never receives studio or location data.
const land = [
  'M-17 15L-11 28 -5 36 11 37 11 33 24 31 34 32 43 12 51 12 41 -3 40 -13 33 -20 32 -27 24 -35 17 -34 11 -19 13 -6 9 1 9 4 -6 5Z',
  'M43 -25L45 -15 50 -12 47 -25Z M-9 36L-9 44 0 44 -5 49 5 51 8 55 21 55 28 60 21 65 14 56 5 58 7 63 22 71 36 69 41 65 36 62 46 66 58 69 66 68 67 72 73 67 85 73 100 77 114 73 113 70 128 71 147 72 155 69 170 70 180 66 174 62 161 60 157 51 153 57 142 60 138 53 129 42 127 34 124 40 119 38 123 30 116 23 109 21 108 16 109 12 105 9 100 14 101 5 96 16 92 21 88 22 83 18 78 7 73 16 71 21 60 25 56 27 51 30 48 29 53 23 57 23 59 19 52 15 44 12 39 20 34 30 35 36 29 36 26 40 33 42 40 41 36 45 30 46 27 42 23 40 24 37 21 37 17 44 13 45 18 40 16 38 12 43 7 44 2 42 0 37Z',
  'M-8 58L-3 59 1 52 -4 50 -6 54Z M-10 55L-7 55 -7 52 -10 52Z M-23 66L-14 66 -16 64 -24 64Z M79 10L82 8 80 5Z M131 31L134 35 141 41 144 44 141 36 138 34Z M120 19L124 13 126 7 122 11Z M95 5L102 1 106 -7 112 -8 116 -9 106 -8 100 -3Z M109 2L117 7 120 -2 115 -4 109 -3Z M130 0L142 -3 151 -9 144 -9Z',
  'M113 -22L124 -15 130 -12 137 -16 142 -10 147 -18 153 -26 151 -34 146 -39 140 -36 134 -32 125 -33 116 -35Z M167 -46L174 -40 178 -37 174 -42Z',
  'M-168 65L-155 71 -130 69 -116 68 -104 72 -91 71 -77 73 -63 65 -77 63 -85 56 -82 52 -75 56 -63 60 -53 51 -67 46 -76 37 -80 26 -83 30 -95 29 -97 23 -90 18 -87 21 -88 15 -81 8 -83 8 -91 14 -101 18 -110 25 -114 32 -118 33 -125 47 -136 56 -147 61 -159 56 -165 60Z M-73 77L-61 82 -27 83 -12 75 -30 69 -43 59 -54 65 -57 75Z',
  'M-81 -5L-76 7 -71 12 -59 9 -49 1 -35 -6 -39 -17 -47 -24 -54 -35 -64 -42 -68 -54 -73 -50 -74 -35 -70 -17Z'
];

const rad = Math.PI / 180;
let cachedLandPoints;
function landPoints(context) {
  if (cachedLandPoints) return cachedLandPoints;
  const mask = new Path2D(land.join(' '));
  const points = [];
  for (let lat = -55; lat < 85; lat += 1.85) {
    const y = Math.sin(lat * rad);
    const ring = Math.cos(lat * rad);
    for (let lon = -180; lon <= 180; lon += 1.85 / ring) {
      if (context.isPointInPath(mask, lon, lat)) {
        points.push([Math.sin(lon * rad) * ring, y, Math.cos(lon * rad) * ring]);
      }
    }
  }
  // Reuse the same unit sphere across Overview visits and motion changes.
  // Keep only coordinates so the original canvas can be garbage collected.
  cachedLandPoints = points;
  return points;
}

function draw(context, points, size, longitude) {
  const radius = size * .49;
  const sin = Math.sin(longitude), cos = Math.cos(longitude);
  const tiltSin = Math.sin(27 * rad), tiltCos = Math.cos(27 * rad);
  context.clearRect(0, 0, size, size);
  context.beginPath();
  for (const [x, y, z] of points) {
    const tilted = z * cos + x * sin;
    const depth = tilted * tiltCos + y * tiltSin;
    if (depth < 0) continue;
    const px = size / 2 + radius * (x * cos - z * sin);
    const py = size / 2 - radius * (y * tiltCos - tilted * tiltSin);
    const dot = radius * (.0034 + depth * .003);
    context.moveTo(px + dot, py);
    context.arc(px, py, dot, 0, Math.PI * 2);
  }
  context.fill();
}

export default function VisionGlobe() {
  const canvas = useRef(null);
  const reduced = useReducedStudioMotion();

  useEffect(() => {
    const element = canvas.current;
    const context = element.getContext('2d');
    if (!context || typeof Path2D === 'undefined') return;
    const points = landPoints(context);
    const size = 1080;
    element.width = element.height = size;
    const blue = context.createLinearGradient(0, 0, 0, size);
    blue.addColorStop(0, '#55b4ff');
    blue.addColorStop(.55, '#349dff');
    blue.addColorStop(1, '#348aff9c');
    context.fillStyle = blue;

    // One short entrance, then a static frame. Skip the animation if hidden.
    let frame, start;
    let last = -Infinity;
    function paint(now) {
      start ??= now;
      const progress = reduced || document.hidden ? 1 : Math.min(1, (now - start) / 4000);
      if (progress === 1 || now - last >= 32) {
        draw(context, points, size, (61 - 42 * (1 - progress) ** 3) * rad);
        last = now;
      }
      if (progress < 1) frame = requestAnimationFrame(paint);
    }
    paint(performance.now());
    return () => cancelAnimationFrame(frame);
  }, [reduced]);
  return <canvas ref={canvas} className="sx-vision-globe" aria-hidden="true" />;
}
