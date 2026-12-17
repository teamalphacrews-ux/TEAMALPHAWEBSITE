import StudioAppIcon from '../common/StudioAppIcon';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';

// Keep the shared StudioAppIcon frame and accessibility props. These glyphs also
// need to be legible on the 28px rail, where the artwork is only 16px across.
function symbol(art) {
  return function SettingsSymbol({ size, ...props }) {
    return (
      <svg {...props} width={size} height={size}>
        <g stroke="none" fill="currentColor" fillRule="evenodd">{art}</g>
      </svg>
    );
  };
}

const studioSymbols = {
  account: symbol(<>
    <circle cx="12" cy="7.6" r="4.6" />
    <path d="M3.3 19.4c0-3.4 3.8-5.6 8.7-5.6s8.7 2.2 8.7 5.6c0 1-.7 1.6-1.8 1.6H5.1c-1.1 0-1.8-.6-1.8-1.6Z" />
  </>),
  workspace: symbol(<>
    <path d="M3 7h18M3 17h18" fill="none" stroke="currentColor" strokeWidth="2.6" opacity=".56" />
    <circle cx="8" cy="7" r="3.8" />
    <circle cx="16" cy="17" r="3.8" />
  </>),
  language: symbol(<g stroke="currentColor" strokeWidth="1.85" fill="none">
    <circle cx="12" cy="12" r="9.5" />
    <ellipse cx="12" cy="12" rx="4.1" ry="9.5" />
    <path d="M2.5 12h19" />
  </g>),
  notifications: symbol(<>
    <path d="M2 10q0-1.5 1.5-1.5H6l4.5-4q1.7-1.4 1.7.9v13.2q0 2.3-1.7.9l-4.5-4H3.5Q2 15.5 2 14Z" />
    <path d="M15.5 8.5a5.2 5.2 0 0 1 0 7m3-10a9.4 9.4 0 0 1 0 13" fill="none" stroke="currentColor" strokeWidth="2.1" />
  </>),
  device: symbol(<>
    <rect x="6" y="2.5" width="12" height="19" rx="2.6" fillOpacity=".23" stroke="currentColor" strokeWidth="2.1" />
    <rect x="9.6" y="3" width="4.8" height="2" rx="1" />
    <rect x="9" y="17.8" width="6" height="1.5" rx=".75" />
  </>),
  profile: symbol(<>
    <path d="M5 6.5h2l1.4-2.2q.45-.8 1.6-.8h4q1.15 0 1.6.8L17 6.5h2a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3v-8a3 3 0 0 1 3-3ZM12 8.6a4.8 4.8 0 1 0 0 9.6 4.8 4.8 0 1 0 0-9.6Z" />
    <circle cx="12" cy="13.4" r="2.8" opacity=".55" />
  </>),
  branding: symbol(<>
    <path d="M18.3 14.2H20q1.5 0 1.5 1.5v3.8Q21.5 21 20 21h-8.5Z" opacity=".55" />
    <path d="m11.5 8.5 2.8-2.8q1.4-1.4 2.8 0l2.2 2.2q1.4 1.4 0 2.8l-7.8 7.8Z" opacity=".8" />
    <path d="M5 2.5h3a2 2 0 0 1 2 2v13a3.5 3.5 0 1 1-7 0v-13a2 2 0 0 1 2-2ZM6.5 16a1.5 1.5 0 1 0 0 3 1.5 1.5 0 1 0 0-3Z" />
  </>),
  billing: symbol(<>
    <path d="M2.2 10V8a2.4 2.4 0 0 1 2-2.5l11.3-2.7q2.7-.6 2.7 2.1V10Z" opacity=".62" />
    <path d="M2.2 8h17.3Q22 8 22 10.5v1h-5a2.8 2.8 0 0 0 0 5.6h5v1Q22 21 19.5 21h-14a3.3 3.3 0 0 1-3.3-3.3Z" />
    <circle cx="17.2" cy="14.3" r="1.1" />
  </>),
  automation: symbol(<>
    <path d="M5.7 10.2c0-3.8 1.9-6 4.8-6.6a1.5 1.5 0 0 1 3 0c2.9.6 4.8 2.8 4.8 6.6 0 2.4.7 3.8 1.9 5.6.7 1 .1 2.2-1.3 2.2H5.1c-1.4 0-2-1.2-1.3-2.2 1.2-1.8 1.9-3.2 1.9-5.6Z" />
    <path d="M9.3 19.5a2.7 2.7 0 0 0 5.4 0Z" />
  </>),
  communication: symbol(<>
    <path d="M2.5 6.3Q3.3 5 5 5h14q1.7 0 2.5 1.3L12 13Z" />
    <path d="M2 8.5l8.8 6.2q1.2.9 2.4 0L22 8.5V17a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3Z" />
  </>),
  'quote-presets': symbol(<>
    <path d="M4 4.5A2.5 2.5 0 0 1 6.5 2h8A2.5 2.5 0 0 1 17 4.5v4.2l-6.8 6.8L9 21H6.5A2.5 2.5 0 0 1 4 18.5ZM7 6v1.8h7V6Zm0 4v1.8h5V10Z" />
    <path d="m12 16.4 7.5-7.5a1.6 1.6 0 0 1 2.3 2.3l-7.5 7.5-3.1.8Z" />
  </>),
  production: symbol(<>
    <path d="M2.5 10h19v8.5A2.5 2.5 0 0 1 19 21H5a2.5 2.5 0 0 1-2.5-2.5Zm7.2 2.1v6.8l6-3.4Z" />
    <path d="m2.4 8.5-.4-2q-.4-2 1.6-2.4L6 3.7l3 3.6Zm9-1.7-3-3.6 5.1-1 3 3.6Zm7.5-1.5-3-3.6 2.3-.4q2-.4 2.4 1.6l.4 2Z" />
  </>),
  client: symbol(<g stroke="currentColor" strokeWidth="2.65" fill="none">
    <path d="m7.4 9.9-3 3a4.72 4.72 0 0 0 6.7 6.7l3-3m-4.2-9.2 3-3a4.72 4.72 0 0 1 6.7 6.7l-3 3" />
    <path d="m8.6 15.4 6.8-6.8" />
  </g>),
  connections: symbol(<>
    <path d="m6 16 6-11 6 11Z" fill="none" stroke="currentColor" strokeWidth="2.1" />
    <circle cx="12" cy="5.5" r="3.6" />
    <circle cx="5.5" cy="17" r="3.6" />
    <circle cx="18.5" cy="17" r="3.6" />
  </>),
  security: symbol(<path d="M12 1.6c-2.9 1.9-5.7 3-8.6 3.6v5.6c0 5.6 3.2 9.1 8.6 11.6 5.4-2.5 8.6-6 8.6-11.6V5.2c-2.9-.6-5.7-1.7-8.6-3.6ZM7 12l3.7 3.7 6.6-6.6-1.6-1.6-5 5L8.6 10.4Z" />),
  backups: symbol(<>
    <ellipse cx="12" cy="5.6" rx="8.6" ry="3.3" />
    <path d="M3.4 9c4.2 2.4 13 2.4 17.2 0v3q0 3-8.6 3t-8.6-3Z" opacity=".8" />
    <path d="M3.4 15c4.2 2.4 13 2.4 17.2 0v3q0 3.5-8.6 3.5T3.4 18Z" />
  </>),
};

export default function SettingsIcon({ id, icon, tone, size }) {
  const glyph = IS_COMMERCIAL_DEPLOYMENT ? studioSymbols[id] || icon : icon;
  return <StudioAppIcon icon={glyph} tone={tone} size={size} className={`settings-symbol settings-icon-${id}`} />;
}
