import './phoneTourHardware.css';
import './productPhoneGlass.css';

// Wall coordinates are measured on the 389 × 800 front artwork. Each quad
// follows the outline and spans the depth between its two rounded faces.
function roundedOutline(x, y, width, height, radius, steps) {
  const corners = [
    [x + width - radius, y + radius, -90], [x + width - radius, y + height - radius, 0],
    [x + radius, y + height - radius, 90], [x + radius, y + radius, 180],
  ];
  return corners.flatMap(([cx, cy, start]) => Array.from({ length: steps + 1 }, (_, i) => {
    const angle = (start + i * 90 / steps) * Math.PI / 180;
    return [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)];
  }));
}

// Keep the generated styles identical across runtimes and the HTML parser.
const precise = value => Math.round(value * 10000) / 10000;

function wallSegments(points, width, height) {
  return points.map(([x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length];
    const dx = nextX - x, dy = nextY - y;
    const angle = Math.atan2(dy, dx);
    return {
      left: precise((x + dx / 2) / width * 100) + '%',
      top: precise((y + dy / 2) / height * 100) + '%',
      width: 'calc(' + precise(Math.hypot(dx, dy) / width * 100) + '% + 0.55px)',
      transform: 'translate(-50%, -50%) rotateZ(' + precise(angle) + 'rad) rotateX(90deg)',
      '--metal-lightness': (31 + 10 * Math.cos(angle + .65)).toFixed(1) + '%',
    };
  });
}

const chassis = wallSegments(roundedOutline(3, 0, 383, 800, 68, 6), 389, 800);
const plateau = wallSegments(roundedOutline(0, 0, 348, 209, 46, 5), 348, 209);
const lens = wallSegments(Array.from({ length: 16 }, (_, i) => {
  const angle = i * 2 * Math.PI / 16;
  return [50 + 50 * Math.cos(angle), 50 + 50 * Math.sin(angle)];
}), 100, 100);

function Walls({ segments }) {
  return segments.map((style, index) => <i key={index} className="sx-handset-wall" style={style} />);
}

function Camera({ position }) {
  return <span className={'sx-handset-lens sx-lens-' + position}>
    <Walls segments={lens} />
    <i className="sx-lens-glass"><span className="sx-lens-aperture" /></i>
  </span>;
}

export default function PhoneTourHardware({ includeRear = true }) {
  return <span className="sx-tour-hardware" aria-hidden="true">
    <Walls segments={chassis} />
    <span className="sx-handset-keys sx-keys-left"><i /><i /><i /></span>
    <span className="sx-handset-keys sx-keys-right"><i /><i /></span>
    {includeRear && <span className="sx-handset-back">
      <span className="sx-handset-finish"><i className="sx-rear-light" /></span>
      <span className="sx-handset-plateau">
        <Walls segments={plateau} />
        <span className="sx-plateau-cap">
          <span className="sx-plateau-surface" />
          <Camera position="upper" /><Camera position="lower" /><Camera position="central" />
        </span>
      </span>
    </span>}
  </span>;
}
