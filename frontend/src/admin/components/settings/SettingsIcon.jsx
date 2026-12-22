import { useId } from 'react';
import {
  BellRing, Camera, Clapperboard, FilePenLine, Globe, Link2, PanelsTopLeft,
  PlugZap, SwatchBook, UserRound,
} from 'lucide-react';
import StudioAppIcon from '../common/StudioAppIcon';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';

// Use the workspace's Lucide family. The gradients follow the two ribbons of the X.
// Sections with a suitable default symbol only need a colour pair.
const symbols = {
  account: ['blue', UserRound],
  workspace: ['violet'],
  language: ['ocean', Globe],
  notifications: ['coral'],
  device: ['indigo'],
  profile: ['sunset', Camera],
  branding: ['orchid', SwatchBook],
  billing: ['blue'],
  automation: ['sunset', BellRing],
  communication: ['blue'],
  'quote-presets': ['orchid', FilePenLine],
  production: ['violet', Clapperboard],
  client: ['ocean', Link2],
  connections: ['coral', PlugZap],
  security: ['indigo'],
  backups: ['violet'],
  website: ['indigo', PanelsTopLeft],
  team: ['ocean'],
};

export default function SettingsIcon({ id, icon, tone, size }) {
  // A section can appear in the rail and in the heading at the same time.
  const gradientId = useId();
  if (!IS_COMMERCIAL_DEPLOYMENT) return <StudioAppIcon icon={icon} tone={tone} size={size} />;

  const [palette, Glyph = icon] = symbols[id] || ['blue'];
  return (
    <span className={`studio-app-icon settings-symbol ribbon-${palette} settings-icon-${id}`}
      style={{ '--app-icon-size': `${size}px` }} aria-hidden="true">
      <Glyph color={`url(#${gradientId}) currentColor`} focusable="false">
        <defs>
          <linearGradient id={gradientId} gradientUnits="userSpaceOnUse" x1="4" y1="21" x2="20" y2="3">
            <stop stopColor="var(--ribbon-start)" />
            <stop offset="1" stopColor="var(--ribbon-end)" />
          </linearGradient>
        </defs>
      </Glyph>
    </span>
  );
}
