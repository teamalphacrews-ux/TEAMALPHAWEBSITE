import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChartBar, Table2 } from 'lucide-react';
import WorkdeskNumber from './WorkdeskNumber';
import VisionGlobe from './VisionGlobe';

export default function VisionSummary({ rows, metrics, format, numberFormat, retry, children, showGlobe = true }) {
  const [showChart, setShowChart] = useState(false);
  if (!rows.length) return null;
  const viewLabel = showChart ? 'Show work totals as a table' : 'Show work totals as a chart';
  return <div className="sx-vision-summary">
    {showGlobe && <VisionGlobe />}
    <div className="sx-vision-stats">
      <div className="sx-vision-metrics">
        {metrics.map(metric =>
          <Link to={metric.path} key={metric.id}>
            <div>
              <span dir="auto">{metric.title}</span>
              <strong><WorkdeskNumber value={metric.value} numberFormat={numberFormat}/></strong>
              {metric.alert && <small>{metric.note}</small>}
            </div>
            <i aria-hidden="true"><metric.icon size={20} strokeWidth={2.25}/></i>
          </Link>
        )}
      </div>
      <section className="sx-desk-card sx-vision-progress" aria-labelledby="desk-work-heading">
        <header>
          <h2 id="desk-work-heading">Where the work stands</h2>
          <button type="button" onClick={() => setShowChart(value => !value)} aria-label={viewLabel} title={viewLabel}>
            {showChart ? <Table2 size={18} aria-hidden="true"/> : <ChartBar size={18} aria-hidden="true"/>}
          </button>
        </header>
        {showChart ? children : <table aria-labelledby="desk-work-heading">
          <thead><tr><th scope="col">Work</th><th scope="col">Total</th><th scope="col">Done</th><th scope="col">Moving</th><th scope="col">Waiting</th></tr></thead>
          <tbody>{rows.map(row => {
            const { id, label, counts, to, failed } = row;
            return <tr key={id}>
              <th scope="row"><Link to={to}><row.icon size={16} aria-hidden="true"/>{label}</Link></th>
              {counts
                ? <><td>{format(counts[0] + counts[1] + counts[2])}</td>
                  {counts.map((count, i) => <td key={i}>{format(count)}</td>)}</>
                : <td colSpan={4}>{failed ? 'Unavailable' : 'Loading…'}</td>}
            </tr>;
          })}</tbody>
        </table>}
        {rows.some(row => row.failed) && <button type="button" className="sx-desk-text-button" onClick={retry}>Retry work totals</button>}
      </section>
    </div>
  </div>;
}
