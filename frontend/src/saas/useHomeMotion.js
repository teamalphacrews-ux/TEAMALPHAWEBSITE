import { useEffect } from 'react';

const unit = x => Math.max(0, Math.min(1, x)).toFixed(4);

// Each scene samples its own position, so reversing direction, following an
// anchor or restoring a scroll position all land on the same frame.
export default function useHomeMotion(root) {
  useEffect(() => {
    const page = root.current;
    if (!page || !('IntersectionObserver' in window)) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const scenes = page.querySelectorAll('[data-scene], .xh-plans, .xh-docs, .xh-split, .xh-plan-heading');
    const visible = new Set();
    const header = page.querySelector('.fx-head');
    const line = page.querySelector('.fx-progress');
    let frame = 0;

    function render() {
      frame = 0;
      const height = window.innerHeight;
      const progress = unit(window.scrollY / Math.max(1, document.documentElement.scrollHeight - height));
      // Read all layout values before updating styles. Never change scroll position.
      const headerHeight = header.offsetHeight;
      const positions = Array.from(visible, node => [node, node.getBoundingClientRect()]);
      if (line) line.style.transform = 'scaleX(' + progress + ')';
      for (const [node, { top, bottom, height: size }] of positions) {
        const distance = Math.max(1, Math.min(height * .47, size * .8));
        if (node.dataset.scene === 'hero') node.style.setProperty('--sweep', unit((headerHeight - top) / Math.min(size, height)));
        node.style.setProperty('--enter', unit((height - top) / distance));
        node.style.setProperty('--leave', unit((distance - bottom) / distance));
      }
    }
    function request() {
      if (!frame && !reduced.matches) frame = requestAnimationFrame(render);
    }
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      request();
    }, { rootMargin: '160px' });
    const resize = new ResizeObserver(request);
    function stop() {
      observer.disconnect();
      resize.disconnect();
      visible.clear();
      cancelAnimationFrame(frame);
      frame = 0;
      window.removeEventListener('scroll', request);
      window.removeEventListener('resize', request);
      line?.style.removeProperty('transform');
      for (const node of scenes) {
        for (const key of ['--enter', '--leave', '--sweep']) node.style.removeProperty(key);
      }
    }
    function sync() {
      stop();
      if (reduced.matches) return;
      for (const node of scenes) observer.observe(node);
      resize.observe(page);
      window.addEventListener('scroll', request, { passive: true });
      window.addEventListener('resize', request);
      request();
    }
    sync();
    reduced.addEventListener('change', sync);
    return () => {
      reduced.removeEventListener('change', sync);
      stop();
    };
  }, [root]);
}
