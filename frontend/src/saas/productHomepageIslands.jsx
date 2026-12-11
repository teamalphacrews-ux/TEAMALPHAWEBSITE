import { createRoot } from 'react-dom/client';
import { useLayoutEffect } from 'react';
import { fragmentTarget, installPinnedChapters, revealChapter } from './productPhoneChapters';
import ProductAudience from './ProductAudience';
import ProductClientCapture from './ProductClientCapture';
import ProductDocsTeaser from './ProductDocsTeaser';
import ProductIntegrations from './ProductIntegrations';
import ProductJourney from './ProductJourney';
import ProductMobile from './ProductMobile';
import ProductReminders from './ProductReminders';
import ProductScreens from './ProductScreens';
import ProductWorkbench from './ProductWorkbench';

const sections = {
  tour: ProductScreens,
  audience: ProductAudience,
  workflow: ProductJourney,
  mobile: ProductMobile,
  client: ProductClientCapture,
  workbench: ProductWorkbench,
  reminders: ProductReminders,
  integrations: ProductIntegrations,
  docs: ProductDocsTeaser,
};

// The pinned optical hero stays independent. The product demos share the
// same components and state in the commercial document and the React page.
export function HomepageIsland({ Section, host }) {
  const View = Section;
  useLayoutEffect(() => {
    const anchor = host.dataset.homeAnchor;
    if (anchor) host.removeAttribute('id');
    // Deep links may point to a control nested inside a freshly mounted island.
    const hash = location.hash;
    if (!hash) return;
    const frame = requestAnimationFrame(() => {
      if (location.hash !== hash) return;
      const target = fragmentTarget(hash);
      if (!target || !host.contains(target)) return;
      revealChapter(hash);
      target.scrollIntoView();
    });
    return () => cancelAnimationFrame(frame);
  }, [host]);
  return <View scrollDriven={false} />;
}

const homepage = document.querySelector('.sos-scene-reference');
if (homepage) installPinnedChapters(homepage);

document.querySelectorAll('[data-home-island]').forEach(host => {
  const Section = sections[host.dataset.homeIsland];
  if (Section) createRoot(host).render(<HomepageIsland Section={Section} host={host} />);
});
