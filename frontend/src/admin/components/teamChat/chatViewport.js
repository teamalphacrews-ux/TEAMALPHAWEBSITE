// Phones in landscape can be wider than a tablet.
export const phoneQuery = '(max-width: 768px), (pointer: coarse) and (max-height: 500px) and (max-width: 1024px)';
export const isPhone = () => window.matchMedia(phoneQuery).matches;
