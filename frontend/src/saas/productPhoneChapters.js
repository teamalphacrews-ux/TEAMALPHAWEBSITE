import './productChapterList.css';

export const homeChapters = {
  workflow: { label: 'Studio workflow', sections: ['for-photographers', 'workflow'] },
  mobile: { label: 'Mobile workspace', sections: ['on-the-go'] },
  client: { label: 'Client Smart Link', sections: ['smart-link'] },
  settings: { label: 'Settings & reminders', sections: ['features', 'reminders'] },
  connections: { label: 'Connections', sections: ['integrations'] },
  guides: { label: 'Studio X OS guides', sections: ['docs'] },
};

export function fragmentTarget(hash) {
  if (!hash || hash === '#') return null;
  try {
    return document.getElementById(decodeURIComponent(hash.slice(1)));
  } catch {
    return null;
  }
}

export function revealChapter(hash) {
  const target = fragmentTarget(hash);
  const chapter = target?.closest('.sx-home-chapter');
  if (!chapter) return null;
  chapter.open = true;
  return target;
}

// Open the disclosure before native or router fragment navigation measures the target.
export function connectChapterLinks(root) {
  const followClick = event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest?.('a[href^="#"]');
    if (link) revealChapter(link.hash);
  };
  let frame;
  const followHash = () => {
    cancelAnimationFrame(frame);
    const target = revealChapter(window.location.hash);
    if (target) frame = requestAnimationFrame(() => target.scrollIntoView({ block: 'start' }));
  };
  root.addEventListener('click', followClick, true);
  window.addEventListener('hashchange', followHash);
  followHash();
  return () => {
    cancelAnimationFrame(frame);
    root.removeEventListener('click', followClick, true);
    window.removeEventListener('hashchange', followHash);
  };
}

// The pinned homepage owns static markup around its React islands. Move their
// existing hosts together so the live demos keep their state on rotation.
export function installPinnedChapters(root) {
  const media = window.matchMedia('(max-width: 600px)');
  let restore = [];
  const applyLayout = () => {
    const active = document.activeElement;
    for (const undo of restore) undo();
    restore = [];
    if (!media.matches) return;

    for (const chapter of Object.values(homeChapters)) {
      const contents = chapter.sections.map(id =>
        root.querySelector('[data-home-anchor="' + id + '"]') || document.getElementById(id)
      );
      if (contents.some(section => !section)) continue;
      const first = contents[0];
      const row = document.createElement('details');
      row.className = 'sx-home-chapter';
      const title = document.createElement('summary');
      title.textContent = chapter.label;
      row.append(title);
      first.before(row);
      row.append(...contents);
      row.open = row.contains(active);
      restore.push(() => row.replaceWith(...contents));

      if (chapter === homeChapters.workflow) {
        const heading = document.createElement('h2');
        heading.className = 'sx-home-chapters-title';
        heading.textContent = 'Studio tools';
        row.before(heading);
        restore.push(() => heading.remove());
      }
    }
    revealChapter(location.hash);
  };
  applyLayout();
  media.addEventListener('change', applyLayout);
  connectChapterLinks(root);
}
