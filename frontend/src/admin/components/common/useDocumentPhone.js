import { useSyncExternalStore } from 'react';

const phoneQuery = '(max-width: 768px)';

function subscribe(onChange) {
  const media = window.matchMedia(phoneQuery);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

export default function useDocumentPhone() {
  return useSyncExternalStore(subscribe, () => window.matchMedia(phoneQuery).matches, () => false);
}
