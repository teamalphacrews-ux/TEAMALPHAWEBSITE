import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import './studioStories.css';

// Real, anonymous submissions only. Leave no empty strip or sample quote on
// prerendered pages, when an owner withdraws, or if the feed is unavailable.
export default function StudioStories() {
  const [entries, setEntries] = useState([]);
  const [selected, select] = useState(0);
  useEffect(() => {
    let current;
    const refresh = async () => {
      current?.abort();
      if (document.hidden) return setEntries([]);
      const request = new AbortController();
      current = request;
      const timer = setTimeout(() => request.abort(), 12000);
      try {
        const { default: api } = await import('../utils/apiConfig');
        const response = await fetch(api + '/api/saas/studio-stories', { signal: request.signal, cache: 'no-store',
          credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
        const data = response.ok ? await response.json() : null;
        if (current === request) setEntries(Array.isArray(data?.entries) ? data.entries : []);
      } catch { if (current === request) setEntries([]); }
      finally { clearTimeout(timer); }
    };
    refresh();
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, 60000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      current?.abort();
      current = null;
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  if (!entries.length) return null;
  const index = selected % entries.length;
  const entry = entries[index];
  return <section className="xh-wrap xh-section sx-stories" aria-label="Studio owner reviews">
    <div>
      <h2>From studio owners</h2>
      <p>Selected reviews from verified workspace owners, shared anonymously with permission.</p>
      {entries.length > 1 && <div className="sx-stories-controls">
        <button type="button" aria-label="Previous review" onClick={() => select((index + entries.length - 1) % entries.length)}><ArrowLeft size={18} /></button>
        <span>{index + 1} / {entries.length}</span>
        <button type="button" aria-label="Next review" onClick={() => select(index + 1)}><ArrowRight size={18} /></button>
      </div>}
    </div>
    <article aria-live="polite">
      <strong>{entry.rating} out of 5</strong>
      <blockquote>{entry.message}</blockquote>
      {entry.story && <dl>
        <dt>The challenge</dt><dd>{entry.story.challenge}</dd>
        <dt>What changed</dt><dd>{entry.story.change}</dd>
        <dt>The result</dt><dd>{entry.story.outcome}</dd>
      </dl>}
    </article>
  </section>;
}
