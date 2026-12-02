// Shared by the standalone commercial homepage and the React product page.
export const PRODUCT_POLISH_SCREEN_ROOT = '/assets/studio-x-os/screens/20261202-phone-polish/';
export const explorerScreens = [
  { id: 'overview', name: 'Overview', label: 'Studio activity', description: 'Projects, schedules and studio activity at a glance.' },
  { id: 'finance', name: 'Finance', label: 'Income & payments', description: 'Review receipts and upcoming payments in one place.' },
  { id: 'production', name: 'Production', label: 'Editing & delivery', description: 'Follow each edit from the task board through delivery.' },
];

export const explorerSizes = '(min-width: 1200px) 840px, (min-width: 851px) 66vw, 92vw';
export function explorerFiles(view, dark) {
  const base = PRODUCT_POLISH_SCREEN_ROOT + view + (dark ? '-dark-' : '-light-');
  return {
    desktop: base + 'desktop.webp',
    desktop2x: base + 'desktop@2x.webp',
    srcset: base + 'desktop.webp 1440w, ' + base + 'desktop@2x.webp 2880w',
    mobile: base + 'mobile@2x.webp',
  };
}

export function explorerAlt(screen, dark) {
  return screen.name + ' in ' + (dark ? 'dark' : 'daylight') + ' mode. ' + screen.description + ' Fictional studio records.';
}

export function mountScreenExplorer(root) {
  if (!root) return;
  const panel = root.querySelector('.sos-screen-panel');
  const photo = panel.querySelector('img');
  const source = panel.querySelector('source');
  const tabs = [...root.querySelectorAll('[role="tab"]')];
  const theme = root.querySelector('.sos-preview-theme');
  const retry = root.querySelector('[data-screen-retry]');
  const status = root.querySelector('[data-screen-status]');
  const prefersLessMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let desired = { screen: explorerScreens[0], dark: false };
  let cancelLoad;
  let reveal;

  function showFailure() {
    panel.setAttribute('aria-busy', 'false');
    status.textContent = desired.screen.name + ' could not load.';
    retry.hidden = false;
  }

  function choose(screen, dark, force = false) {
    if (!force && desired.screen === screen && desired.dark === dark && retry.hidden) return;
    cancelLoad?.();
    desired = { screen, dark };
    const files = explorerFiles(screen.id, dark);
    const pending = new Image();
    const timeout = window.setTimeout(() => {
      cancel();
      showFailure();
    }, 15000);
    const cancel = () => {
      window.clearTimeout(timeout);
      pending.onload = null;
      pending.onerror = null;
      cancelLoad = null;
    };
    cancelLoad = cancel;
    if (document.activeElement === retry) panel.focus({ preventScroll: true });
    retry.hidden = true;
    panel.setAttribute('aria-busy', 'true');
    status.textContent = 'Opening ' + screen.name + '…';
    pending.onerror = () => {
      cancel();
      showFailure();
    };
    pending.onload = async () => {
      try {
        await pending.decode?.();
      } catch {
        if (cancelLoad === cancel) pending.onerror();
        return;
      }
      if (cancelLoad !== cancel) return;
      cancel();
      source.srcset = files.mobile;
      photo.srcset = files.srcset;
      photo.src = files.desktop;
      photo.alt = explorerAlt(screen, dark);
      root.classList.toggle('is-dark', dark);
      tabs.forEach(tab => {
        const active = tab.dataset.screenTab === screen.id;
        tab.tabIndex = active ? 0 : -1;
        tab.setAttribute('aria-selected', String(active));
      });
      panel.setAttribute('aria-labelledby', 'sos-demo-tab-' + screen.id);
      panel.setAttribute('aria-busy', 'false');
      theme.setAttribute('aria-pressed', String(dark));
      root.querySelector('.sos-screen-caption p').textContent = screen.description;
      root.querySelector('.sos-screen-expand.desktop').href = files.desktop2x;
      root.querySelector('.sos-screen-expand.mobile').href = files.mobile;
      status.textContent = screen.name + ' · ' + (dark ? 'Dark' : 'Daylight') + ' preview';
      reveal?.cancel();
      if (!prefersLessMotion.matches && !document.hidden) {
        reveal = photo.animate([{ opacity: .65 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
      }
    };
    if (matchMedia('(max-width: 600px)').matches) {
      pending.src = files.mobile;
    } else {
      pending.sizes = explorerSizes;
      pending.srcset = files.srcset;
      pending.src = files.desktop;
    }
  }

  function handleClick(event) {
    const button = event.target.closest('button');
    if (button === theme) choose(desired.screen, !desired.dark);
    else if (button === retry) choose(desired.screen, desired.dark, true);
    else if (button?.dataset.screenTab) {
      choose(explorerScreens.find(screen => screen.id === button.dataset.screenTab), desired.dark);
    }
  }

  const desktopRail = matchMedia('(min-width: 851px)');
  const tablist = tabs[0].parentElement;
  const orientTabs = () => tablist.setAttribute('aria-orientation', desktopRail.matches ? 'vertical' : 'horizontal');
  function handleKeys(event) {
    const index = tabs.indexOf(event.target);
    if (index === -1) return;
    const previous = desktopRail.matches ? 'ArrowUp' : 'ArrowLeft';
    const next = desktopRail.matches ? 'ArrowDown' : 'ArrowRight';
    const destinations = { Home: 0, End: tabs.length - 1, [previous]: (index + tabs.length - 1) % tabs.length, [next]: (index + 1) % tabs.length };
    if (!Object.hasOwn(destinations, event.key)) return;
    event.preventDefault();
    const dest = destinations[event.key];
    tabs[dest].focus();
    choose(explorerScreens[dest], desired.dark);
  }

  const stopReveal = () => { if (prefersLessMotion.matches) reveal?.cancel(); };
  orientTabs();
  desktopRail.addEventListener('change', orientTabs);
  prefersLessMotion.addEventListener('change', stopReveal);
  root.addEventListener('click', handleClick);
  root.addEventListener('keydown', handleKeys);
  photo.addEventListener('error', showFailure);
  if (photo.complete && !photo.naturalWidth) showFailure();
  return () => {
    cancelLoad?.();
    reveal?.cancel();
    root.removeEventListener('click', handleClick);
    root.removeEventListener('keydown', handleKeys);
    photo.removeEventListener('error', showFailure);
    desktopRail.removeEventListener('change', orientTabs);
    prefersLessMotion.removeEventListener('change', stopReveal);
  };
}
