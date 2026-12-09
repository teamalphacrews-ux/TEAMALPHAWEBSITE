const assetRoot = '/assets/studio-x-os/mobile-tour/';

const publicCaptures = [
  ['overview', 'Overview', 'Daily studio overview with work status and upcoming payments', 'overview'],
  ['projects', 'Projects', 'Wedding project with its documents, crew and delivery checklist'],
  ['tasks', 'Tasks', 'Production tasks grouped by client and stage', 'production'],
  ['calendar', 'Calendar', 'Monthly calendar and the selected day’s schedule'],
  ['finance', 'Finance', 'Studio account summary and booking payments', 'finance'],
  ['client-link', 'Client Smart Link', 'Client project with quotation, invoice, payments and production updates'],
  ['settings', 'Settings', 'Personal preferences and studio settings'],
  ['navigation', 'Studio menu', 'More menu with shortcuts grouped by area'],
].map(([id, name, alt, tour]) => ({
  name, alt, tour, theme: 'dark', src: `${assetRoot}${id}.webp`, width: 880, height: 1908,
}));

function readLocalPreviewScreens() {
  const manifest = import.meta.env.VITE_STUDIO_PREVIEW_PHONE_GALLERY;
  if (!manifest || window.location.origin !== 'http://127.0.0.1:5233') return null;
  try {
    const captures = JSON.parse(manifest);
    return Array.isArray(captures) && captures.length ? captures : null;
  } catch {
    return null;
  }
}

const originals = readLocalPreviewScreens();
export const hasOriginalPhoneCaptures = Boolean(originals);
export const phoneGalleryScreens = originals || publicCaptures;

export function originalPhoneCapture(screen, theme) {
  const available = originals?.filter(capture => capture.tour === screen) || [];
  return available.find(capture => capture.theme === theme) || available[0];
}

export function workspacePhoneCaptures(screen) {
  const available = phoneGalleryScreens.filter(capture => capture.tour === screen);
  return available.length ? available : publicCaptures.filter(capture => capture.tour === screen);
}
