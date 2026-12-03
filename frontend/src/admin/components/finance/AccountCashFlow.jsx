import { ChevronDown } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { ledgerCashFlow } from '../operations/insightData';
import { rupees } from '../operations/workspaceData';

const chartViewport = '(min-width: 1024px)';
const compactAmount = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', notation: 'compact', maximumFractionDigits: 1,
});

export default function AccountCashFlow({ entries, loading, unavailable, timezone, now }) {
  const id = useId();
  const [expanded, setExpanded] = useState(() => window.matchMedia(chartViewport).matches);
  useEffect(() => {
    const viewport = window.matchMedia(chartViewport);
    const resize = event => setExpanded(event.matches);
    viewport.addEventListener('change', resize);
    return () => viewport.removeEventListener('change', resize);
  }, []);

  const months = ledgerCashFlow(entries, 6, now, timezone);
  const maximum = Math.max(0, ...months.flatMap(month => [month.income, month.expenses]));
  const height = amount => `${amount / maximum * 100}%`;

  return <section className="finance-cash-flow" aria-labelledby={id}>
    <details open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary className="finance-cash-flow-heading">
        <span><strong id={id}>Ledger cash flow</strong><small>Last six months</small></span>
        <ChevronDown size={18} aria-hidden="true" />
      </summary>
      <div className="finance-cash-body">
        {loading ? <p className="finance-cash-message" role="status">Loading ledger activity…</p>
          : unavailable ? <p className="finance-cash-message">Ledger activity could not be loaded.</p>
          : maximum === 0 ? <p className="finance-cash-message">No received income or paid expenses in this period.</p>
          : <>
            <div className="finance-cash-legend" aria-hidden="true">
              <span><i />Received income</span><span><i />Paid expenses</span>
            </div>
            <div className="finance-cash-chart" aria-hidden="true">
              <div className="finance-cash-axis"><span>{compactAmount.format(maximum)}</span><span>₹0</span></div>
              <div className="finance-cash-months">
                {months.map(month => <div className="finance-cash-month" key={month.key}>
                  <div className="finance-cash-bars">
                    <i data-empty={!month.income || undefined} style={{ height: height(month.income) }} />
                    <i data-empty={!month.expenses || undefined} style={{ height: height(month.expenses) }} />
                  </div>
                  <span>{month.label}</span>
                </div>)}
              </div>
            </div>
            <details className="finance-cash-figures">
              <summary>Monthly figures <ChevronDown size={14} aria-hidden="true" /></summary>
              <table>
                <caption className="sr-only">Monthly ledger cash flow</caption>
                <thead><tr><th scope="col">Month</th><th scope="col">Received</th><th scope="col">Paid out</th></tr></thead>
                <tbody>{months.map(month => <tr key={month.key}>
                  <th scope="row">{month.fullLabel}</th><td>{rupees(month.income)}</td><td>{rupees(month.expenses)}</td>
                </tr>)}</tbody>
              </table>
            </details>
          </>}
      </div>
    </details>
  </section>;
}
