import { useId, useState } from 'react';
import { BarChart, Bar, CartesianGrid, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { bookingCollections, ledgerCashFlow } from '../operations/insightData';
import useReducedStudioMotion from '../operations/useReducedStudioMotion';
import { rupees } from '../operations/workspaceData';
import StudioButton from '../common/StudioButton';

const compactMoney = new Intl.NumberFormat('en-IN', {
  notation: 'compact',
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 1,
});
const series = [
  { key: 'income', label: 'Income', color: 'var(--finance-chart-in)' },
  { key: 'expenses', label: 'Expenses', color: 'var(--finance-chart-out)' },
];

function CashTooltip({ active, payload }) {
  const row = active && payload?.[0]?.payload;
  if (!row) return null;
  return (
    <div className="finance-trend-tooltip" role="status">
      <strong>{row.fullLabel}</strong>
      <dl>
        {series.map(({ key, label }) => <div key={key}><dt>{label}</dt><dd>{rupees(row[key])}</dd></div>)}
        <div><dt>Net cash flow</dt><dd>{rupees(row.net)}</dd></div>
      </dl>
    </div>
  );
}

function CashChart({ rows }) {
  const reducedMotion = useReducedStudioMotion();
  return (
    <div className="finance-trend-chart">
      <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
        <BarChart data={rows} margin={{ top: 9, right: 4, left: 0, bottom: 4 }} barGap={3}
          accessibilityLayer aria-label="Monthly ledger income and expenses. Use arrow keys to inspect values, or choose View data.">
          <CartesianGrid vertical={false} stroke="var(--studio-border)" strokeDasharray="3 4" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={12}
            tick={{ fill: 'var(--studio-muted)', fontSize: 11 }} />
          <YAxis tickFormatter={value => compactMoney.format(value)} tickLine={false} axisLine={false}
            tick={{ fill: 'var(--studio-muted)', fontSize: 11 }} width={52} tickCount={4} />
          <Tooltip content={<CashTooltip />} cursor={{ fill: 'var(--studio-surface-2)' }}
            isAnimationActive={!reducedMotion} animationDuration={160} />
          {series.map(({ key, label, color }) => (
            <Bar key={key} dataKey={key} name={label} fill={color} radius={[3, 3, 0, 0]} maxBarSize={22}
              isAnimationActive={!reducedMotion} animationBegin={0} animationDuration={420} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function CashData({ rows }) {
  const columns = [...series, { key: 'net', label: 'Net cash flow' }];
  return (
    <table className="finance-trend-data" role="table" aria-label="Monthly cash ledger values in rupees">
      <thead role="rowgroup"><tr role="row">
        <th scope="col" role="columnheader">Month</th>
        {columns.map(({ key, label }) => <th key={key} scope="col" role="columnheader">{label}</th>)}
      </tr></thead>
      <tbody role="rowgroup">{rows.map(row => (
        <tr key={row.key} role="row">
          <th scope="row" role="rowheader">{row.fullLabel}</th>
          {columns.map(({ key, label }) => <td key={key} role="cell">
            <span className="finance-trend-cell-label" aria-hidden="true">{label}</span>
            {rupees(row[key])}
          </td>)}
        </tr>
      ))}</tbody>
    </table>
  );
}

export default function FinanceInsights({ entries, leads, loading, unavailable, active, now, timezone, showBookings = true }) {
  const [period, setPeriod] = useState(6);
  const [showData, setShowData] = useState(false);
  const id = useId();
  const rows = ledgerCashFlow(entries, period, now, timezone);
  const collections = bookingCollections(leads);
  const income = rows.reduce((sum, row) => sum + row.incomePaise, 0) / 100;
  const expenses = rows.reduce((sum, row) => sum + row.expensesPaise, 0) / 100;
  const collected = collections.total ? Math.round(100 * collections.received / collections.total) : 0;

  return (
    <div className="finance-report-panels" data-single={!showBookings || undefined}>
      <section className="finance-report-cash" aria-labelledby={id + '-cash'} aria-busy={loading}>
        <header className="finance-trend-heading">
          <h2 id={id + '-cash'}>Cash flow</h2>
          <div className="finance-report-period" role="group" aria-label="Cash flow period">
            {[3, 6, 12].map(months => (
              <button key={months} type="button" aria-pressed={period === months} aria-label={`Last ${months} months`}
                onClick={() => setPeriod(months)}>{months} mo</button>
            ))}
          </div>
        </header>
        {loading ? <p className="finance-report-feedback" role="status">Loading cash flow…</p>
          : unavailable ? <p className="finance-report-feedback">Cash flow is unavailable.</p> : <>
            <dl className="finance-report-values finance-trend-values" aria-live="polite">
              <div><dt>Income</dt><dd>{rupees(income)}</dd></div>
              <div><dt>Paid expenses</dt><dd>{rupees(expenses)}</dd></div>
              <div><dt>Net cash flow</dt><dd className={income < expenses ? 'finance-trend-negative' : undefined}>{rupees(income - expenses)}</dd></div>
            </dl>
            {showData ? <CashData rows={rows} />
              : income || expenses ? active && <CashChart rows={rows} />
                : <p className="finance-report-feedback">No received income or paid expenses in this period.</p>}
            <footer className="finance-trend-footer">
              {!showData && Boolean(income || expenses) && (
                <div className="finance-trend-legend">
                  {series.map(({ key, label, color }) => <span key={key}><i style={{ background: color }} aria-hidden="true" />{label}</span>)}
                </div>
              )}
              <StudioButton type="button" variant="ghost" aria-pressed={showData}
                onClick={() => setShowData(value => !value)}>{showData ? 'Show chart' : 'View data'}</StudioButton>
            </footer>
          </>}
      </section>
      {showBookings && <section className="finance-report-collections" aria-labelledby={id + '-collections'} aria-busy={loading}>
        <h2 id={id + '-collections'}>Booking collections</h2>
        {loading ? <p className="finance-report-feedback" role="status">Loading booking collections…</p>
          : unavailable ? <p className="finance-report-feedback">Booking collections are unavailable.</p> : <>
            {collections.total > 0 && <div className="finance-booking-progress">
              <span>{collected}% collected</span>
              <progress aria-label="Confirmed booking value collected" max={collections.total} value={collections.received} />
            </div>}
            <dl className="finance-report-values">
              <div><dt>Received</dt><dd>{rupees(collections.received)}</dd></div>
              <div><dt>Outstanding</dt><dd>{rupees(collections.remaining)}</dd></div>
            </dl>
            <p className="finance-report-feedback">{collections.count} confirmed {collections.count === 1 ? 'booking' : 'bookings'} · CRM payment records</p>
          </>}
      </section>}
    </div>
  );
}
