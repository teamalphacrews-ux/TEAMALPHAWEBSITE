import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';

// The installed iOS shell supplies this attribute before the app mounts.
export const isIOSWorkspace = () => IS_COMMERCIAL_DEPLOYMENT && typeof document !== 'undefined' && document.documentElement.dataset.studioNative === 'ios';

export function workspaceMotionAllowed() {
  return IS_COMMERCIAL_DEPLOYMENT && document.documentElement.dataset.studioMotion !== 'reduced' &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches && typeof Element.prototype.animate === 'function';
}

