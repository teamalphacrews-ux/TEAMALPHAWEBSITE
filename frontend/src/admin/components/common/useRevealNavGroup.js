import { useLayoutEffect, useRef } from 'react';

// The sidebar and phone More sheet scroll independently from the open workspace.
export default function useRevealNavGroup(expanded) {
  const trigger = useRef(null);
  useLayoutEffect(() => {
    const button = trigger.current;
    trigger.current = null;
    if (button?.getAttribute('aria-expanded') !== 'true') return;
    const panel = button.closest('.sx-desk-nav, .studio-more-content');
    const group = button.closest('section');
    if (!panel || !group) return;
    const viewport = panel.getBoundingClientRect();
    const bounds = group.getBoundingClientRect();
    // If a whole group cannot fit, keep the header and first links in view.
    const overflow = bounds.bottom - viewport.bottom + 4;
    if (overflow > 0) panel.scrollTop += Math.min(overflow, bounds.top - viewport.top - 4);
  }, [expanded]);
  return button => { trigger.current = button; };
}
