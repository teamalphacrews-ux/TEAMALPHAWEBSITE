import { ChevronRight } from 'lucide-react';
import { expenseAllocation } from '../operations/insightData';
import { rupees } from '../operations/workspaceData';
import './financeReports.css';

export default function ExpenseBreakdown({ entries, loading, unavailable, onCategory, showBreakdown }) {
  const rows = expenseAllocation(entries);
  const expenses = rows.reduce((sum, row) => sum + Math.round(row.amount * 100), 0) / 100;
  const income = entries.reduce((sum, entry) => {
    const amount = Math.round(Number(entry.amount) * 100);
    return entry.type === 'income' && ['Received', 'Paid'].includes(entry.status) && Number.isSafeInteger(amount)
      ? sum + amount
      : sum;
  }, 0) / 100;

  return (
    <section className="studio-card finance-ledger-report" aria-label="Cash ledger totals" aria-busy={loading}>
      <h2>Cash ledger totals</h2>
      {loading ? <p className="finance-report-feedback" role="status">Loading ledger totals…</p>
        : unavailable ? <p className="finance-report-feedback">Ledger totals are unavailable.</p> : <>
          <dl className="finance-report-values finance-ledger-totals">
            <div><dt>Received income</dt><dd>{rupees(income)}</dd></div>
            <div><dt>Paid expenses</dt><dd>{rupees(expenses)}</dd></div>
          </dl>
          {showBreakdown && (rows.length > 0 ? <>
            <h3>Expenses by category</h3>
            <ul className="finance-expense-list">
              {rows.map(row => (
                <li key={row.label}>
                  <button type="button" className="finance-expense-category" onClick={() => onCategory(row.label)}
                    aria-label={`View ${row.label} in the ledger, ${rupees(row.amount)}, ${Math.round(row.percent)}% of paid expenses`}>
                    <span>{row.label}</span>
                    <span className="finance-expense-amount"><strong>{rupees(row.amount)}</strong><small>{Math.round(row.percent)}%</small></span>
                    <ChevronRight size={15} aria-hidden="true" />
                    <span className="finance-expense-track" aria-hidden="true"><i style={{ inlineSize: `${row.percent}%` }} /></span>
                  </button>
                </li>
              ))}
            </ul>
          </> : <p className="finance-report-feedback">No paid expenses recorded yet.</p>)}
        </>}
    </section>
  );
}
