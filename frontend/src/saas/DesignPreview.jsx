import { ChevronLeft, ChevronRight, Check } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { Lightbox } from './HomeGallery';
import { homeImage, openingImageSet, openingScreens } from './homeScreens';
import { ChapterTitle } from './FutureChapter';
import './designPreview.css';

const themes = [['light', 'Light'], ['dark', 'Dark'], ['vision', 'Vision']];

// Keep the artwork vector-based. Only its outer layer moves on scroll.
function LightTrail() {
  const id = useId();
  return <svg className="fx-trail" viewBox="0 0 900 660" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="1" y2=".26">
        <stop stopColor="var(--trail-start)" />
        <stop offset=".43" stopColor="var(--trail-mid)" />
        <stop offset="1" stopColor="var(--trail-end)" />
      </linearGradient>
    </defs>
    <g fill="none" stroke={'url(#' + id + ')'}>
      {Array.from({ length: 60 }, (_, i) => <path key={i}
        d={`M-8 ${132 + i * 4} C194 ${60 + i * 8} 264 ${555 + i * 2.5} 466 ${346 + i * .6} S687 ${114 + i * 2.8} 910 ${203 + i * 5}`}
        strokeOpacity={.7 - i * .008} strokeWidth={i === 0 ? 2 : 1} />)}
    </g>
  </svg>;
}

function PhonePreview({ mode }) {
  const [index, setIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const touch = useRef(null);
  const { key, title, alt } = openingScreens[index];
  const src = homeImage(key, 'phone', mode);
  const srcSet = openingImageSet(key, 'phone', mode);
  const step = direction => setIndex(i => (i + direction + openingScreens.length) % openingScreens.length);
  function navigate(event) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    step(event.key === 'ArrowRight' ? 1 : -1);
  }
  function swipe(event) {
    const start = touch.current;
    touch.current = null;
    if (!start || event.touches.length) return;
    const end = event.changedTouches[0];
    const distance = start.clientX - end.clientX;
    if (Math.abs(distance) > Math.max(44, Math.abs(start.clientY - end.clientY) * 1.5)) step(Math.sign(distance));
  }

  return <div className="fx-look" data-preview={mode} data-scene="">
    <div className="fx-look-stage">
      <LightTrail />
      <button type="button" className="fx-look-phone xh-open-shot" aria-label={'Enlarge ' + title}
        aria-haspopup="dialog" onKeyDown={navigate} onClick={() => setExpanded(true)}
        onTouchStart={event => { touch.current = event.touches.length === 1 ? event.touches[0] : null; }}
        onTouchCancel={() => { touch.current = null; }} onTouchEnd={swipe}>
        <span className="fx-look-glass">
          <img key={src} src={src} width="393" height="852" alt={alt} loading="lazy" draggable="false"
            srcSet={srcSet} sizes={srcSet && '(max-width: 760px) 210px, min(24vw, 285px)'} />
        </span>
      </button>
    </div>
    <div className="fx-look-nav" role="group" aria-label="Studio previews" onKeyDown={navigate}>
      <button type="button" aria-label="Previous studio preview" onClick={() => step(-1)}><ChevronLeft size={19} /></button>
      <span aria-live="polite" aria-atomic="true">
        {title}
        <span className="fx-look-steps" aria-hidden="true">
          {openingScreens.map((screen, i) => <i key={screen.key} data-current={i === index}/>)}
        </span>
      </span>
      <button type="button" aria-label="Next studio preview" onClick={() => step(1)}><ChevronRight size={19} /></button>
    </div>
    {expanded && <Lightbox src={src} device="phone" title={title} mode={mode} close={() => setExpanded(false)} />}
  </div>;
}

export function FutureDesign({ mode, onModeChange }) {
  return <section className="fx-design" id="experience" aria-labelledby="fx-personal">
    <div className="fx-frame fx-design-layout">
      <div className="fx-design-copy" data-scene="">
        <ChapterTitle number="02" label="Design without compromise" headingId="fx-personal"
          title={['Extraordinary outside.', 'Exceptional inside.']}
          description={['Sophisticated design meets effortless functionality.', 'A workspace that feels as refined as your craft.']}/>
        <div className="fx-samples" role="group" aria-label="Preview a theme on the phone">
          {themes.map(([id, label]) => <button type="button" key={id} data-preview={id}
            aria-pressed={mode === id} onClick={() => onModeChange(id)}>
            <span className="fx-swatch" aria-hidden="true">{mode === id && <Check size={16} strokeWidth={3}/>}</span>
            {label}
          </button>)}
        </div>
      </div>
      <PhonePreview mode={mode} />
    </div>
    <div className="fx-frame fx-footnote">Intuitive interface / Custom dashboard / Light &amp; dark experience</div>
  </section>;
}
