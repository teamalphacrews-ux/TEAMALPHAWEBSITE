import { lazy, Suspense, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import './financeReports.css';

const FinanceInsights = lazy(() => import('./FinanceInsights'));

export default function FinanceAnalysis(props) {
  const [state, setState] = useState({ open: false, opened: false });
  return (
    <details className="studio-card finance-analysis-disclosure finance-report-disclosure" onToggle={event => {
      const open = event.currentTarget.open;
      setState(previous => ({ open, opened: previous.opened || open }));
    }}>
      <summary>Business insights &amp; trends <ChevronDown size={16} aria-hidden="true" /></summary>
      {state.opened && (
        <Suspense fallback={<p className="finance-report-feedback" role="status">Loading business insights…</p>}>
          <FinanceInsights {...props} active={state.open} />
        </Suspense>
      )}
    </details>
  );
}
