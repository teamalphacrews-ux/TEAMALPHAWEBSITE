import { useSyncExternalStore } from 'react';

const phoneQuery = '(max-width: 600px)';
const atPhoneWidth = () => window.matchMedia(phoneQuery).matches;

function watchPhoneWidth(onChange) {
  const media = window.matchMedia(phoneQuery);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

export default function useProductPhoneWidth() {
  return useSyncExternalStore(watchPhoneWidth, atPhoneWidth);
}
