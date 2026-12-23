import { Play } from 'lucide-react';
import { useRef, useState } from 'react';
import useHydrated from './useHydrated';
import './homeShowreel.css';

const film = '/assets/studio-x-os/film/studio-x-os-showreel-v2';

export default function HomeShowreel() {
  const interactive = useHydrated();
  const player = useRef(null);
  const [started, setStarted] = useState(false);

  function play() {
    player.current.focus({ preventScroll: true });
    player.current.play().catch(() => setStarted(true));
  }

  return (
    <section className="xh-showreel fx-frame" id="showreel" aria-labelledby="showreel-heading">
      <h2 id="showreel-heading">Studio X OS in 60 seconds</h2>
      <div className="xh-showreel-media">
        <video
          ref={player}
          aria-labelledby="showreel-heading"
controls={!interactive || started}
          playsInline
          preload="none"
tabIndex={started || !interactive ? undefined : -1}
          poster={film + '.webp'}
          width={1920}
          height={1080}
          onPlay={() => setStarted(true)}
        >
          <source src={film + '.mp4'} type="video/mp4" />
          <a href={film + '.mp4'}>Watch the Studio X OS film</a>
        </video>
{interactive && !started && (
          <button type="button" className="xh-showreel-play" aria-label="Play Studio X OS film" onClick={play}>
            <Play aria-hidden="true" fill="currentColor" />
          </button>
        )}
      </div>
    </section>
  );
}
