import { useEffect, useState } from 'react';
import './studioReviews.css';

const queues = {
  pending: ['Pending', '/feedback'],
  approved: ['Approved', '/feedback?status=approved'],
  domains: ['Client domains', '/client-domains'],
};

export default function StudioReviews({ request }) {
  const [queue, selectQueue] = useState('pending');
  return <section className="panel sx-review-desk">
    <div className="sx-review-actions" role="group" aria-label="Review queues">
      {Object.entries(queues).map(([key, [label]]) =>
        <button key={key} type="button" aria-pressed={queue === key} onClick={() => selectQueue(key)}>{label}</button>)}
    </div>
    <ReviewList key={queue} queue={queue} request={request} />
  </section>;
}

function ReviewList({ request, queue }) {
  const [page, setPage] = useState(null);
  const [selection, select] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [query, load] = useState({ after: '' });
  const domains = queue === 'domains';
  useEffect(() => {
    const abort = new AbortController();
    const base = queues[queue][1];
    const cursor = query.after ? (base.includes('?') ? '&' : '?') + 'after=' + encodeURIComponent(query.after) : '';
    request(base + cursor, { signal: abort.signal })
      .then(result => { if (!abort.signal.aborted) setPage(result); })
      .catch(err => { if (!abort.signal.aborted) setError(err.message); });
    return () => abort.abort();
  }, [request, queue, query]);

  function refresh(after = '') {
    select(null);
    setError('');
    setPage(null);
    load({ after });
  }
  async function confirm(entry) {
    if (saving || selection?.id !== entry.id) return;
    setSaving(true);
    const { id, revision, version } = entry;
    const publishing = queue === 'approved';
    try {
      await request('/feedback/' + id + (publishing ? '/publication' : ''), { method: 'POST', body: publishing
        ? { revision, version, publish: !entry.published }
        : { revision, decision: selection.action === 'Approve' ? 'approved' : 'declined' } });
      refresh();
    } catch (err) {
      setError(err.message);
      select(null);
      setPage(null);
    } finally { setSaving(false); }
  }

  return <>
    <p>{domains ? 'These owners verified a DNS record. Recheck DNS, hosting and HTTPS before adding a domain to the server configuration.'
      : queue === 'pending' ? 'Check for personal information and unsupported claims, regardless of rating. Approval leaves a review private until a separate publication step.'
      : 'Only publish reviews with current consent. Edits and withdrawals remove them from the public feed.'}</p>
    {error && <p role="alert">{error}</p>}
    {!page && !error && <p role="status">Loading…</p>}
    {page?.entries.length === 0 && <p role="status">No entries in this queue.</p>}
    {page?.entries.map(entry => <article key={entry.id}>
      {domains ? <>
        <h2>{entry.host}</h2>
        <p>Workspace <code>{entry.id}</code></p>
        <p>TXT name <code>{entry.name}</code><br />TXT value <code>{entry.value}</code></p>
        <p>Valid until {new Date(entry.expiresAt).toLocaleString()}</p>
      </> : <>
        <h2>{entry.rating} / 5 · {new Date(entry.submittedAt).toLocaleDateString()}</h2>
        <blockquote>{entry.message}</blockquote>
        {entry.story && <dl>{['challenge','change','outcome'].map(field => <div key={field}>
          <dt>{field}</dt><dd>{entry.story[field]}</dd></div>)}</dl>}
        {queue === 'approved' && !entry.publishingEnabled && <p>Public reviews are disabled.</p>}
        {selection?.id === entry.id ?
          <div className="sx-review-actions">
            <strong>{selection.action} this review{entry.story ? ' and its case study' : ''}?</strong>
            <button type="button" className="primary" disabled={saving} onClick={() => confirm(entry)}>Confirm {selection.action.toLowerCase()}</button>
            <button type="button" disabled={saving} onClick={() => select(null)}>Cancel</button>
          </div> :
          <div className="sx-review-actions">
            {(queue === 'pending' ? ['Approve','Decline'] : [entry.published ? 'Unpublish' : 'Publish']).map(action =>
              <button type="button" key={action} disabled={saving || (action === 'Publish' && !entry.publishingEnabled)}
                onClick={() => select({ id: entry.id, action })}>{action}</button>)}
          </div>}
      </>}
    </article>)}
    <div className="sx-review-actions">
      <button type="button" disabled={saving} onClick={() => refresh()}>Refresh queue</button>
      {page?.next && <button type="button" disabled={saving} onClick={() => refresh(page.next)}>Next page</button>}
    </div>
  </>;
}
