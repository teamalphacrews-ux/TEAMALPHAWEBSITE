import { useSyncExternalStore } from 'react';

const phoneQuery = '(max-width: 600px)';
const atPhoneWidth = () => window.matchMedia(phoneQuery).matches;
const skipSubscription = () => () => {};
const notPhone = () => false;

function watchPhoneWidth(onChange) {
  const media = window.matchMedia(phoneQuery);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

export default function useProductPhoneWidth(enabled = true) {
  return useSyncExternalStore(enabled ? watchPhoneWidth : skipSubscription, enabled ? atPhoneWidth : notPhone, notPhone);
}
