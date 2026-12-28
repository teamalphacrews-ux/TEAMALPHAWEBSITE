import { studioText } from '../../../utils/studioTranslations';
import { findMenuPages } from './morePageSearch';

export default function MorePageResults({ sections, preferences, query, renderShortcut }) {
  const results = findMenuPages(sections, preferences, query);
  function moveFocus(event) {
    if (event.altKey || event.metaKey || event.ctrlKey || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    const links = Array.from(event.currentTarget.querySelectorAll('a[href]'));
    const index = links.indexOf(event.target);
    if (index === -1) return;
    event.preventDefault();
    if (!index && event.key === 'ArrowUp') {
      event.currentTarget.closest('.studio-more-panel').querySelector('input[type=search]')?.focus();
    } else {
      links[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
    }
  }
  return <nav className="sx-more-results" aria-label={studioText(preferences.language, 'Find a page')} onKeyDown={moveFocus}>
    {results.map(({ id, label, items }) => (
      <section key={id}>
        <h3>{label}</h3>
        <div>{items.map(item => renderShortcut(item))}</div>
      </section>
    ))}
    {!results.length && <p role="status">No matching pages.</p>}
  </nav>;
}
