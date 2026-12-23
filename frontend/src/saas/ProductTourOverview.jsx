import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Pause, Play, RotateCcw } from 'lucide-react';
import ProductFullPhoneCapture from './ProductFullPhoneCapture';
import './productTourOverview.css';
import { overviewVideo } from './homeScreens';
import useHydrated from './useHydrated';

const mediaPath = '/assets/studio-x-os/mobile-tour/';
const sampleOverview = {
  src: mediaPath + 'overview.webp', alt: 'Studio Overview with work status and upcoming payments',
  width: 880, height: 1908, theme: 'dark',
};
const originalPoster = {
  src: mediaPath + 'overview-demo-poster.webp', alt: 'Studio X OS sign-in before opening Overview',
  width: 780, height: 1688, theme: 'dark',
};

export default function ProductTourOverview({ active = true, framed = true, className = '', capture = sampleOverview, controlsHost }) {
  const overviewClip = overviewVideo(capture.mode);
  const overviewDemoPoster = capture.mode ? capture : originalPoster;
  const container = useRef(null);
  const video = useRef(null);
  const userPaused = useRef(false);
  const interactive = useHydrated();
  const [mediaStatus, setStatus] = useState(null);
  const limited = !interactive || navigator.connection?.saveData
    || window.matchMedia('(prefers-reduced-motion: reduce), (prefers-reduced-data: reduce)').matches;
  const status = mediaStatus ?? (limited ? 'still' : 'ready');

  useEffect(() => {
    const media = video.current;
    if (!media) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const data = window.matchMedia('(prefers-reduced-data: reduce)');
    const connection = navigator.connection;
    let inView = false;
    let mounted = true;

    function sync() {
      if (!active || !inView || document.hidden) {
        media.pause();
        return;
      }
      if (motion.matches || data.matches || connection?.saveData || userPaused.current || media.ended || !media.paused) return;
      media.play().catch(error => {
        if (mounted && error.name !== 'AbortError') {
          userPaused.current = true;
          setStatus(old => old === 'error' ? old : 'still');
        }
      });
    }

    function preferencesChanged() {
      if (motion.matches || data.matches || connection?.saveData) {
        media.pause();
        setStatus(old => old === 'error' ? old : 'still');
      } else {
        sync();
      }
    }

    const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting && entry.intersectionRatio >= 0.35;
      sync();
    }, { threshold: [0, 0.35] }) : null;

    observer?.observe(container.current);
    document.addEventListener('visibilitychange', sync);
    motion.addEventListener('change', preferencesChanged);
    data.addEventListener('change', preferencesChanged);
    connection?.addEventListener('change', preferencesChanged);
    return () => {
      mounted = false;
      media.pause();
      observer?.disconnect();
      document.removeEventListener('visibilitychange', sync);
      motion.removeEventListener('change', preferencesChanged);
      data.removeEventListener('change', preferencesChanged);
      connection?.removeEventListener('change', preferencesChanged);
    };
  }, [active]);

  function togglePlayback() {
    const media = video.current;
    if (!media || !active) return;
    if (!media.paused) {
      userPaused.current = true;
      media.pause();
    } else {
      userPaused.current = false;
      if (media.ended || status === 'still') media.currentTime = 0;
      media.play().catch(error => {
        if (error.name !== 'AbortError') {
          userPaused.current = true;
          setStatus(old => old === 'error' ? old : 'still');
        }
      });
    }
  }

  const still = status === 'still' || status === 'error';
  const Icon = status === 'playing' ? Pause : status === 'ended' ? RotateCcw : Play;
  const action = status === 'playing' ? 'Pause' : status === 'ended' ? 'Replay' : 'Play';
  const control = active && status !== 'error' && <button type="button" className="sx-overview-play"
    aria-label={action + ' Overview demo'} title={action + ' Overview demo'} onClick={togglePlayback}>
    <Icon size={17} aria-hidden="true" />
  </button>;
  return <div ref={container} className="sx-tour-overview">
    <ProductFullPhoneCapture capture={still ? capture : overviewDemoPoster} framed={framed} className={className} loading="eager">
      <video ref={video} src={overviewClip} poster={overviewDemoPoster.src}
        width={786} height={1704} muted playsInline preload="none" disablePictureInPicture
        aria-label="Studio overview and the Studio pulse chart switching from 7 days to 8 weeks" aria-hidden={still}
        onPlaying={() => setStatus('playing')}
        onPause={() => setStatus(old => old === 'playing' ? 'paused' : old)}
        onEnded={() => setStatus('ended')} onError={() => setStatus('error')} />
      {still && <img className="sx-overview-still" src={capture.src} width={capture.width}
        height={capture.height} alt={capture.alt} decoding="async" />}
    </ProductFullPhoneCapture>
    {controlsHost ? createPortal(control, controlsHost) : controlsHost === undefined && control}
  </div>;
}
