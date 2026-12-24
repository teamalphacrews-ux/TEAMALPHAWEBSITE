import { useId } from 'react';
import { CalendarDays, ChevronDown, ChevronRight, Clock3, Inbox, PanelsTopLeft, Users } from 'lucide-react';
import { studioText } from '../../../utils/studioTranslations';
import { formatWorkspaceDate } from '../../../utils/workspaceLocale';
import { useStudioIdentity } from '../../../utils/studioIdentity';
import { useStudioPreferences } from './StudioPreferences';
import './moreTileFace.css';

// Each small glyph has a moving part. Keep the rest of the card still so its
// label and the preview remain readable throughout the animation.
function TileIcon({ tile }) {
  const id = useId();
  const paint = `url(#${id})`;
  const kind = tile.path ?? tile.id;
  let drawing;
  switch (kind) {
    case '/admin/calendar':
      return <span className="sx-tile-icon" aria-hidden="true"><CalendarDays color="var(--more-accent)" /></span>;
    case '/admin/crm':
      drawing = <g className="sx-plane">
        <path fill={paint} d="M2 11.5 24 2Q26-.1 25.2 3.6l-6.3 21q-.4 1.5-1.8.4l-6.8-7.5-8.1-4.1Q.1 12.4 2 11.5Z"/>
        <path fill="#1548a2" d="m9 16 1.7 7.5 3-5.2L23 5Z"/>
        <path fill="#d6f8ff" d="m9 16 1.7 7.5.8-6.8L23 5Z"/>
      </g>;
      break;
    case '/admin/contacts':
      drawing = <>
        <rect x="4" y="2" width="19" height="24" rx="5" fill={paint}/>
        <path d="M3 9h3M3 14h3M3 19h3" stroke="#dfd4ff" strokeWidth="2.3" strokeLinecap="round"/>
        <g className="sx-person" fill="white">
          <circle cx="14" cy="10" r="3.25"/><path d="M8.7 19.3a5.3 4.5 0 0 1 10.6 0q-5.3 2.4-10.6 0Z"/>
        </g>
      </>;
      break;
    case 'billing':
      drawing = <>
        <rect x="2" y="7" width="23" height="18" rx="4.5" fill="#036065"/>
        <g className="sx-card-slip"><rect x="4" y="4.5" width="18" height="11" rx="2.5" fill="#ffae45" transform="rotate(-11 13 10)"/><rect x="7" y="6" width="16" height="10" rx="2" fill="#ffe6ae"/></g>
        <rect x="2" y="9" width="23" height="16" rx="4" fill={paint}/>
        <path d="M26 14h-6a3.2 3.2 0 0 0 0 6.4h6Z" fill="#06595e"/><circle cx="20.4" cy="17.2" r="1.2" fill="white"/>
      </>;
      break;
    case 'operations':
      drawing = <>
        <rect x="3" y="10" width="23" height="15" rx="3.8" fill={paint}/>
        <path fill="#fff" d="M12 14v7l6-3.5Z"/>
        <g className="sx-clap">
          <rect x="2" y="5" width="24" height="5.5" rx="1.8" fill={paint}/>
          <path d="m5 5 3 5.5h3L8 5Zm8 0 3 5.5h3L16 5Zm8 0 3 5.5Q26 10.5 26 9L24 5Z" fill="#f8fbff"/>
        </g>
      </>;
      break;
    case 'communication':
      drawing = <>
        <path fill={paint} d="M14 2C7 2 1.5 6.7 1.5 13.1c0 3.3 1.7 6.4 4.6 8.5l-1.5 4.9 6.6-2.7a14 14 0 0 0 2.8.3c7 0 12.5-4.6 12.5-11S21 2 14 2Z"/>
        {[9,14,19].map(cx => <circle key={cx} cx={cx} cy="13" r="1.65" className="sx-typing-dot" fill="#f4fffc"/>)}
      </>;
      break;
    case 'studio':
      drawing = <g fill={paint}>
        {[9,4.5,0].map(y => <g key={y} transform={`translate(0 ${y})`}><path className="sx-layer" d="M2 7.6 12.8 2q1.2-.6 2.4 0L26 7.6q1.5.9 0 1.8L15.2 15q-1.2.6-2.4 0L2 9.4q-1.5-.9 0-1.8Z" stroke="#fff9" strokeWidth=".8"/></g>)}
      </g>;
      break;
    default:
      drawing = <path className="sx-folder" fill={paint} d="M2 7q0-3 3-3h5l3 3h10q3 0 3 3v11q0 3-3 3H5q-3 0-3-3Z"/>;
  }
  return <span className="sx-tile-icon" aria-hidden="true">
    <svg viewBox="0 0 28 28" width="23" height="23">
      <defs><linearGradient id={id} x2=".25" y2="1"><stop stopColor="var(--glyph-top)"/><stop offset="1" stopColor="var(--glyph-base)"/></linearGradient></defs>
      {drawing}
    </svg>
  </span>;
}

function CalendarLeaf() {
  const { preferences } = useStudioPreferences();
  const { identity } = useStudioIdentity();
  const today = new Date();
  const date = options => formatWorkspaceDate(today, preferences, identity?.timezone, options);
  return <span className="sx-calendar-leaf">
    <span>{date({ month: 'short' })}</span>
    <strong>{date({ day: 'numeric' })}</strong>
  </span>;
}

function OperationsPreview({ items, language }) {
  const showDate = items.some(item => item.path === '/admin/shoot-day');
  const crew = items.find(item => item.path === '/admin/crew');
  return <span className="sx-ops-preview">
    {showDate && <CalendarLeaf />}
    {crew && <span className="sx-ops-crew"><crew.icon size={17} />{studioText(language, 'Crew')}</span>}
  </span>;
}

function Preview({ tile, language }) {
  const t = text => studioText(language, text);
  switch (tile.path ?? tile.id) {
    case '/admin/calendar':
      return <span className="sx-ops-preview"><CalendarLeaf /></span>;
    case '/admin/crm':
      return <span className="sx-pipeline-art"><Inbox /><Clock3 /><CalendarDays /></span>;
    case '/admin/contacts':
      return <span className="sx-contact-cards">
        <span><Users size={17} />{t('Clients')}</span>
      </span>;
    case 'billing':
      return <span className="sx-payment-art">
        <svg viewBox="0 0 140 60" preserveAspectRatio="none">
          {Array.from({ length: 11 }, (_, i) => <path key={i} d={`M-4 ${6 + i * 2.6}Q56 ${98 - i * 3} 92 ${32 + i * 1.6}T151 ${6 + i * 4}`} fill="none" stroke="#fff" strokeOpacity=".48" strokeWidth=".75" />)}
        </svg>
        <span className="sx-payment-chip" />
        <span className="sx-payment-mark" />
      </span>;
    case 'operations':
      return <OperationsPreview items={tile.items} language={language} />;
    case 'communication':
      return <span className="sx-channels">
        {tile.items.map(item => <span key={item.path} data-channel={item.path}><item.icon size={17} /></span>)}
      </span>;
    case 'studio':
      return <span className="sx-stack-art">
        <span>
          {tile.items.slice(0, 3).map(item => <item.icon key={item.path} size={17} />)}
          {tile.items.length > 3 && <small>+{tile.items.length - 3}</small>}
        </span>
      </span>;
    default:
      return <span className="sx-stack-art"><span><PanelsTopLeft size={17} /></span></span>;
  }
}

const directTileCaptions = {
  '/admin/crm': 'Pipeline',
  '/admin/contacts': 'People',
  '/admin/calendar': 'Schedule',
  '/admin/studio-projects': 'Timeline',
};

export default function MoreTileFace({ tile, label, language }) {
  const caption = directTileCaptions[tile.path] ?? tile.items?.[0]?.name ?? 'Workspace';
  return <>
    <span className="sx-tile-heading">
      <span className="sx-tile-label" lang={language} dir="auto">{label}</span>
      <TileIcon tile={tile} />
    </span>
    <span className="sx-tile-detail" aria-hidden="true">
      <span className="sx-mini-caption" lang={language} dir="auto">{studioText(language, caption)}</span>
      {tile.path ? <ChevronRight className="sx-tile-cue" size={13} /> : <ChevronDown className="sx-tile-cue" size={13} />}
    </span>
    <span className="sx-tile-preview" lang={language} aria-hidden="true"><Preview tile={tile} language={language} /></span>
  </>;
}
