import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import ProductFullPhoneCapture from './ProductFullPhoneCapture';
import ProductTourOverview from './ProductTourOverview';
import PhoneTourHardware from './PhoneTourHardware';
import { workspacePhoneCaptures } from './productPhoneCaptures';

const turnDuration = 1250;

export default function PhoneTourStage({ screens, selected, theme, expanded }) {
  const rotor = useRef(null);
  const [controls, setControls] = useState(null);
  const [front, setFront] = useState(selected);
  const destination = useRef(selected);
  const [turn, setTurn] = useState(null);
  const [warmHardware, setWarmHardware] = useState(false);

  useEffect(() => {
    if (!window.IntersectionObserver || navigator.connection?.saveData ||
        window.matchMedia('(prefers-reduced-motion: reduce), (prefers-reduced-data: reduce)').matches) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setWarmHardware(true);
        observer.disconnect();
      }
    }, { rootMargin: '200px' });
    observer.observe(rotor.current);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    // A tab or scroll destination can change in flight. Land on the latest one
    // without queuing another revolution.
    destination.current = selected;
    if (turn || front === selected) return;
    if (!rotor.current.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setFront(selected);
      return;
    }
    setTurn({ sign: selected > front ? -1 : 1 });
  }, [front, selected, turn]);

  useLayoutEffect(() => {
    if (!turn) return;
    const element = rotor.current;
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const finish = () => {
      setFront(destination.current);
      setTurn(null);
    };
    const timing = { duration: turnDuration, fill: 'both' };
    const rotation = element.animate([
      { transform: 'var(--phone-rest-pose) rotateY(0deg)' },
      { transform: `var(--phone-rest-pose) rotateY(${turn.sign * 360}deg)` },
    ], { ...timing, easing: 'cubic-bezier(.32, 0, .68, 1)' });
    const swap = (selector, before, after) => element.querySelector(selector).animate([
      { visibility: before, easing: 'steps(1, end)' },
      { offset: .5, visibility: after },
      { visibility: after },
    ], timing);
    const outgoing = swap('.sx-turn-from', 'visible', 'hidden');
    const incoming = swap('.sx-turn-to', 'hidden', 'visible');
    const reflection = element.querySelector('.sx-rear-light')?.animate([
      { opacity: 0 }, { opacity: .65, offset: turn.sign < 0 ? .42 : .58 }, { opacity: 0 },
    ], timing);
    rotation.onfinish = finish;
    preference.addEventListener('change', finish);
    return () => {
      preference.removeEventListener('change', finish);
      rotation.onfinish = null;
      rotation.cancel();
      outgoing.cancel();
      incoming.cancel();
      reflection?.cancel();
    };
  }, [turn]);

  const faces = turn ? [front, selected] : [front];
  return <div className="sx-tour-stage sx-tour-photo-stage sx-phone-tour-stage" data-turning={turn ? '' : undefined}
    data-direction={turn && (turn.sign < 0 ? 'forward' : 'backward')} style={{ '--phone-turn-duration': turnDuration + 'ms' }}>
    <div className="sx-phone-body-size">
      <div ref={rotor} className="sx-phone-rotor">
        <PhoneTourHardware includeRear={warmHardware || Boolean(turn)} />
        {faces.map((index, slot) => {
          const screen = screens[index];
          const captures = screen.capture ? [screen.capture] : workspacePhoneCaptures(screen.id);
          const frame = screen.capture ? 'always' : true;
          const capture = captures.find(item => item.theme === theme) || captures[0];
          const outgoing = turn && slot === 0;
          return <div key={slot === 0 ? 'front' : 'incoming'} className={'sx-phone-turn-face ' + (outgoing ? 'sx-turn-from' : 'sx-turn-to')}
            aria-hidden={outgoing || undefined}>
            {screen.id === 'overview'
              ? <ProductTourOverview key={capture.mode} capture={capture} framed={frame} className="sx-tour-screenshot"
                active={!turn && !expanded} controlsHost={controls} />
              : <ProductFullPhoneCapture capture={capture} framed={frame} className="sx-tour-screenshot" loading="eager" />}
          </div>;
        })}
      </div>
    </div>
    <div ref={setControls} className="sx-phone-tour-controls" />
  </div>;
}
