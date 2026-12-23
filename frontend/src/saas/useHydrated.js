import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};
const client = () => true;
const server = () => false;

// Keep the first render compatible with the public HTML before reading browser state.
export default function useHydrated() {
  return useSyncExternalStore(subscribe, client, server);
}
