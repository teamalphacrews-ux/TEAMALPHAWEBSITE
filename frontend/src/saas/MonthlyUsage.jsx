import { moduleLimit } from './planAccess';
import { useRecordAllowance } from './RecordAllowance';

const labels = { enquiries: 'Enquiries', clients: 'Client contacts', projects: 'Projects', quotations: 'Quotations', invoices: 'Invoices' };

export function MonthlyUsage({ workspace }) {
  const { usage, error, refresh } = useRecordAllowance(workspace);
  const modules = Object.keys(labels).filter(key => Number.isFinite(usage?.used?.[key]));
  if (usage && !modules.length) return null;
  const reset = usage && new Date(usage.resetsAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: usage.timeZone });
  return <section className="studio-card sx-monthly-usage" aria-label="Monthly usage">
    <h2>Created this month</h2>
    {error ? <div role="alert">{error} <button type="button" className="studio-button small" onClick={() => refresh()}>Try again</button></div>
      : !usage ? <p role="status">Checking usage…</p> : <>
        <p>Each count resets on {reset} ({usage.timeZone}). Your records stay in your studio.</p>
        <dl>{modules.map(key => {
          const limit = moduleLimit(usage, key);
          return <div key={key}>
          <dt>{labels[key]}</dt>
          <dd><strong>{usage.used[key]}</strong>{limit === null ? ' · Unlimited' : ' / ' + limit}</dd>
          {limit !== null && <progress aria-label={labels[key]} max={limit} value={Math.min(usage.used[key], limit)} />}
        </div>;
        })}</dl>
        {usage.limit !== null && <small>Deleting a record won’t free a slot this month.</small>}
      </>}
  </section>;
}
