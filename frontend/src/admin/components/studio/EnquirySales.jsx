import { useEffect, useState } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { studioApi, studioAuth } from './leadUtils';
import { sourceReport } from './enquirySources';
import './enquirySales.css';

export function SalesOwner({ lead, update }) {
  const [members, setMembers] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    axios.get(studioApi + '/api/leads/sales-owners', { ...studioAuth(), signal:controller.signal, timeout:10000 })
      .then(({data}) => { if (Array.isArray(data)) setMembers(data); })
      .catch(() => { if (!controller.signal.aborted) setError('Sales owners unavailable. Reopen to retry.'); });
    return () => controller.abort();
  }, []);
  async function assign(ownerId) {
    setBusy(true); setError('');
    try {
      const { data } = await axios.patch(studioApi + '/api/leads/' + lead._id + '/sales-owner',
        { ownerId:ownerId || null, previous:lead.salesOwner || null }, { ...studioAuth(), timeout:12000 });
      update({ _id:lead._id, salesOwner:data.salesOwner });
      toast.success('Sales owner updated');
    } catch(e) {
      setError(e.response?.data?.error || 'Could not confirm the assignment. Refresh to check.');
    } finally { setBusy(false); }
  }
  return <div className="sx-sales-owner">
    <label>Sales owner
      <select className="studio-input" disabled={busy || !members} onChange={e=>assign(e.target.value)} value={lead.salesOwner || ''}>
        <option value="">Unassigned</option>
        {members && lead.salesOwner && !members.some(m=>m.id===lead.salesOwner) && <option disabled value={lead.salesOwner}>Reassignment needed</option>}
        {members?.map(member=><option key={member.id} value={member.id}>{member.name}</option>)}
      </select>
    </label>
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function EnquirySources({ leads, canAssign, view, onView, source, onSource }) {
  return <div className="sx-sales-tools">
    {canAssign && <select className="studio-input" aria-label="Sales owner filter" value={view} onChange={e=>onView(e.target.value)}>
      <option value="all">All owners</option><option value="mine">My enquiries</option><option value="unassigned">Unassigned</option>
    </select>}
    <details>
      <summary>Enquiry sources{source && ' · ' + source}</summary>
      <p>Bookings as a share of all enquiries in this owner view, including archived enquiries. Select a source to filter the list.</p>
      <div className="sx-source-report">
        {sourceReport(leads).map(row=><button type="button" key={row.source} aria-pressed={source === row.source}
          onClick={() => onSource(source === row.source ? '' : row.source)}>
          <strong>{row.source}</strong><small>{row.booked} of {row.count} booked · {row.open} open</small>
          <span>{row.rate}%</span>
        </button>)}
        {!leads.length && <p>No enquiries for this owner.</p>}
      </div>
    </details>
  </div>;
}
