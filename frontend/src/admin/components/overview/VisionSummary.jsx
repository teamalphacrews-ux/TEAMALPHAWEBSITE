import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, ChartBar, Table2 } from 'lucide-react';
import WorkdeskNumber from './WorkdeskNumber';
import './overviewMetrics.css';

// Three decorative prints, independent of private client images or storage access.
function FolderArt() {
  return <span className="sx-folder-art" aria-hidden="true">
    <span className="sx-print-left" />
    <span className="sx-print-right" />
    <span className="sx-print-centre" />
    <span className="sx-folder-pocket" />
    <span className="sx-folder-arrow"><ArrowUpRight strokeWidth={2.5}/></span>
  </span>;
}

const folderLabels = {
  'Open enquiries': { name: 'Enquiries', status: 'open' },
  'Booked projects': { name: 'Projects', status: 'booked' },
};

function MetricArt({ children }) {
  return <span className="sx-metric-art" aria-hidden="true">
    <span className="sx-metric-sheet">{children}</span>
    <span className="sx-folder-arrow"><ArrowUpRight strokeWidth={2.5}/></span>
  </span>;
}

function OverviewMetric({ metric, phone, numberFormat }) {
  const { id, title, path, value, alert, note, icon: Icon } = metric;
  const folder = id === 'openEnquiries' || id === 'bookedProjects';
  const compact = phone && !folder;
  // Desktop and translated labels keep the full status in the title.
  const label = phone && folderLabels[title];
  return <Link to={path} className={compact ? 'sx-metric-link' : 'sx-glass-metric'} data-metric={id}>
    {compact && <Icon size={18} aria-hidden="true" />}
    <span className="sx-metric-label" dir="auto">{label?.name || title}</span>
    <span className="sx-metric-count" data-large={value >= 1000 || undefined}>
      <WorkdeskNumber value={value} numberFormat={numberFormat}/>
      {label && ' ' + label.status}
    </span>
    {alert && <small>{note}</small>}
    {folder && <FolderArt/>}
    {!phone && !folder && <MetricArt><Icon strokeWidth={1.6}/></MetricArt>}
  </Link>;
}

export function VisionMetrics({ metrics, numberFormat, phone = false }) {
  if (!metrics.length) return null;
  return <nav className={phone ? 'sx-phone-totals' : 'sx-vision-metrics'} aria-label="Studio totals">
    {metrics.map(metric => <OverviewMetric key={metric.id} metric={metric} phone={phone} numberFormat={numberFormat}/>)}
  </nav>;
}

export default function VisionSummary({ rows, format, retry, children }) {
  const [showChart, setShowChart] = useState(false);
  if (!rows.length) return null;
  const viewLabel = showChart ? 'Show work totals as a table' : 'Show work totals as a chart';
  return (
      <section className="sx-desk-card sx-vision-progress" aria-labelledby="desk-work-heading">
        <header>
          <h2 id="desk-work-heading">Where the work stands</h2>
          <button type="button" onClick={() => setShowChart(value => !value)} aria-label={viewLabel} title={viewLabel}>
            {showChart ? <Table2 size={18} aria-hidden="true"/> : <ChartBar size={18} aria-hidden="true"/>}
          </button>
        </header>
        {showChart ? children : <div className="sx-vision-table-scroll" role="group" aria-label="Work totals" tabIndex={0}><table aria-labelledby="desk-work-heading">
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
        </table></div>}
        {rows.some(row => row.failed) && <button type="button" className="sx-desk-text-button" onClick={retry}>Retry work totals</button>}
      </section>
  );
}
