import { useSyncExternalStore } from 'react';
import { nativeDeviceAvailable } from './deviceFeatures';

function subscribe(notify) {
  window.addEventListener('studio-native:device-change', notify);
  return () => window.removeEventListener('studio-native:device-change', notify);
}

// Android receives its origin-bound port after the initial web document loads.
export function useNativeDevice() {
  return useSyncExternalStore(subscribe, nativeDeviceAvailable, () => false);
}
