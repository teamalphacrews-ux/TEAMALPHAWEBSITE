import { useEffect, useRef } from 'react';
import useReducedStudioMotion from '../components/operations/useReducedStudioMotion';

// One continuous edge, with the light falling off into the space above it.
export default function FocusWave({ running = false, panoramic = false }) {
  const canvas = useRef(null);
  const phase = useRef(0);
  const reduced = useReducedStudioMotion();
  useEffect(() => {
    const element = canvas.current;
    const ctx = element.getContext('2d');
    if (!ctx) return;
    let frame, last = 0, visible = true;
    const frameInterval = 1000 / (panoramic ? 20 : 60);
    const speed = panoramic ? .16 : running ? 1.52 : 1.05;
    const steps = 96;
    function draw(t) {
      const w = element.width, h = element.height;
      const shimmer = .5 + .5 * Math.sin(1.32*t);
      const amplitude = running ? 1 : .78;
      const edge = [];
      for (let i=0; i<=steps; i++) {
        const u=i/steps, a=u*Math.PI, wave = Math.sin(a);
        // Keep the overview glow near the lower rim. Only its height drifts slightly.
        const y = panoramic
          ? .93 + .045*Math.cos(4*a) + .024*Math.sin(3*a-t)
          : .41 + .31*Math.sin(a + .16) + amplitude*(.14*Math.sin(2*a - t)
            + .08*Math.sin(3*a + t*.77) + .065*Math.cos(4*a - t*1.3)*shimmer);
        const width = panoramic
          ? wave*(.68 + .12*Math.cos(4*a))
          : (wave**.7)*(.4 + .17*Math.cos(a*3+t*1.3) + .1*Math.sin(a*4-t*.7));
        edge.push([u*w,y*h,Math.max(.025,width)*h]);
      }
      ctx.clearRect(0,0,w,h);
      const fill = ctx.createLinearGradient(0,0,w,0);
      if (panoramic) {
        fill.addColorStop(0,'#528aff00');
        fill.addColorStop(.34,'#528aff');
        fill.addColorStop(.63,'#9973ff');
        fill.addColorStop(1,'#9973ff00');
      } else {
        fill.addColorStop(0,'#772fff00');
        fill.addColorStop(.16,'#883aff');
        fill.addColorStop(.45+.14*Math.sin(t*.7),'#d123ff');
        fill.addColorStop(.68,'#ff34c9');
        fill.addColorStop(.83,'#ff3f77');
        fill.addColorStop(1,'#ff4a2200');
      }
      ctx.fillStyle=fill;
      // Overlapping layers follow the same moving contour, with a sharp lower lip.
      for (let band=25; band>0; band--) {
        const f=band/25;
        ctx.beginPath();
        for (const [x,y] of edge) ctx.lineTo(x,y);
        for (let i=edge.length-1;i>=0;i--) {
          const [x,y,spread]=edge[i];
          ctx.lineTo(x,y-spread*f);
        }
        ctx.closePath();
        ctx.globalAlpha=.21*(1-f)**1.5;
        ctx.fill();
      }
      ctx.globalAlpha=1;
      if (panoramic) return;
      ctx.beginPath();
      for (const [x,y] of edge) ctx.lineTo(x,y);
      const stroke=ctx.createLinearGradient(0,0,w,0);
      for (const [at,c] of [[0,'#7539ff00'],[.24,'#bc76ff'],[.47,'#ffa2fc'],[.68,'#ffd7ff'],[.83,'#ff657e'],[1,'#fa430000']]) stroke.addColorStop(at,c);
      ctx.strokeStyle=stroke;
      ctx.shadowColor='#d83fff';
      ctx.shadowBlur=13;
      ctx.lineWidth=1.8;
      ctx.stroke();
      ctx.shadowBlur=0;
    }
    if (reduced || (panoramic && !running)) {
      draw(phase.current);
      return;
    }
    function animate(stamp) {
      if (stamp-last >= frameInterval - 1) {
        phase.current += Math.min(.06,(stamp-last)/1000)*speed;
        last=stamp;
        draw(phase.current);
      }
      frame=requestAnimationFrame(animate);
    }
    function sync() {
      cancelAnimationFrame(frame);
      if (!visible || document.hidden) return;
      draw(phase.current);
      frame=requestAnimationFrame(animate);
    }
    const view = new IntersectionObserver(([entry]) => { visible=entry.isIntersecting; sync(); });
    view.observe(element);
    document.addEventListener('visibilitychange',sync);
    sync();
    return () => {
      cancelAnimationFrame(frame);
      view.disconnect();
      document.removeEventListener('visibilitychange',sync);
    };
  },[running,reduced,panoramic]);
  return <canvas ref={canvas} className="sx-focus-wave" aria-hidden="true" width={panoramic ? 1600 : 960} height="240"/>;
}
