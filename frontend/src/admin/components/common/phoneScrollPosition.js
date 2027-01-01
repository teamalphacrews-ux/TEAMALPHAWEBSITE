// Capture the last position before the router swaps pages, including a tap
// or Back gesture that interrupts deceleration before scrollend can fire.
// Older WebViews still use the passive scroll listener.
export function watchPhonePosition(viewport, remember, nativeIOS) {
  const doc = viewport.ownerDocument;
  const win = doc.defaultView;
  if (nativeIOS && 'onscrollend' in doc && win.navigation?.addEventListener) {
    doc.addEventListener('scrollend', remember);
    win.navigation.addEventListener('navigate', remember);
    return () => {
      doc.removeEventListener('scrollend', remember);
      win.navigation.removeEventListener('navigate', remember);
    };
  }
  win.addEventListener('scroll', remember, { passive: true });
  return () => win.removeEventListener('scroll', remember);
}
