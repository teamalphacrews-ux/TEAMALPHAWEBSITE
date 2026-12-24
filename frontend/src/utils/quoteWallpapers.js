const wallpaperRoot = '/assets/quote-wallpapers';

export const LEGACY_DEFAULT_QUOTE_COVER = '/assets/banner.jpg';
export const DEFAULT_QUOTE_WALLPAPER = wallpaperRoot + '/teal-resin.webp';

// Older studio settings can still point to the retired stock photo presets.
const legacyStudioCovers = new Set([
  LEGACY_DEFAULT_QUOTE_COVER,
  '/assets/quote-wallpapers/classic-banner.webp',
  '/assets/services/wedding.jpg',
  '/assets/services/pre_wedding.jpg',
  '/assets/services/engagement.jpg',
  '/assets/services/haldi.jpg',
  '/assets/studio-wedding.webp',
  '/assets/studio-pre-wedding.webp',
  '/assets/studio-crew.webp',
]);

export function defaultDocumentCover(studioCover) {
  return !studioCover || legacyStudioCovers.has(studioCover) ? DEFAULT_QUOTE_WALLPAPER : studioCover;
}

export const quoteWallpapers = [
  ['teal-resin', 'Teal resin'],
  ['forest-canopy', 'Forest canopy'],
  ['fern-study', 'Fern study'],
  ['misty-valley', 'Misty valley'],
  ['desert-dunes', 'Desert dunes'],
  ['tidal-shore', 'Tidal shore'],
  ['coastal-dusk', 'Coastal dusk'],
  ['alpine-lake', 'Alpine lake'],
  ['first-light-peaks', 'First-light peaks'],
  ['ink-on-paper', 'Ink on paper'],
].map(([id, title]) => ({
  title,
  cover: wallpaperRoot + '/' + id + '.webp',
  thumbnail: wallpaperRoot + '/thumbs/' + id + '.webp',
}));

export function quotePreviewCover(cover) {
  return !cover || cover === LEGACY_DEFAULT_QUOTE_COVER ? DEFAULT_QUOTE_WALLPAPER : cover;
}

export function quoteWallpaperStyle(cover) {
  return {
    backgroundImage: `url(${JSON.stringify(quotePreviewCover(cover))})`,
    backgroundPosition: 'center',
    backgroundRepeat: 'no-repeat',
    backgroundSize: 'cover',
  };
}
