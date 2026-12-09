import { createRoot } from 'react-dom/client';
import { useLayoutEffect } from 'react';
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
    if (!anchor) return;
    host.removeAttribute('id');
    const hash = '#' + anchor;
    if (location.hash === hash) requestAnimationFrame(() => {
      if (location.hash === hash) document.getElementById(anchor)?.scrollIntoView();
    });
  }, [host]);
  return <View scrollDriven={false} />;
}

document.querySelectorAll('[data-home-island]').forEach(host => {
  const Section = sections[host.dataset.homeIsland];
  if (Section) createRoot(host).render(<HomepageIsland Section={Section} host={host} />);
});
