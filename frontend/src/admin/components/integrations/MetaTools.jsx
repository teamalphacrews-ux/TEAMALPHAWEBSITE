import { useState } from 'react';
import { FileText, Image, Paperclip, X } from 'lucide-react';
import { campaignAudience, previewAttachment } from '../../../utils/metaInbox';

export function Attachment({ api, threadId, now, select, close }) {
  const [asset, setAsset] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function choose(type) {
    setBusy(true);
    setError('');
    setAsset(null);
    try {
      const grant = await api('POST', '/media/grant', { threadId, type });
      const file = await api('POST', '/media/preview', { threadId, grantId: grant.grantId });
      setAsset(previewAttachment(grant, file, now));
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <div className="mc-stack">
    <div className="mc-row"><h2>Test attachment</h2><button className="mc-icon" onClick={close} aria-label="Close attachments"><X size={16} /></button></div>
    <p>Choose a synthetic file from the simulator. Personal files stay on your device.</p>
    <div className="mc-options">
      <button disabled={busy} onClick={() => choose('image')}><Image size={16} />Sample image</button>
      <button disabled={busy} onClick={() => choose('document')}><FileText size={16} />Sample PDF</button>
    </div>
    {busy && <p role="status">Checking file…</p>}
    {error && <p className="mc-alert" role="alert">{error}</p>}
    {asset && <>
      {asset.type === 'image' && <img src={asset.dataUrl} className="mc-sample" alt="Synthetic studio sample" />}
      <strong>{asset.filename} · {Math.ceil(asset.size / 1024)} KB</strong>
      <p>{asset.caption}</p>
      <button className="mc-primary" disabled={asset.expiresAt <= now} onClick={() => select(asset)}>
        <Paperclip size={15} />{asset.expiresAt <= now ? 'Preview expired' : 'Attach to draft'}
      </button>
    </>}
  </div>;
}

const cost = amount => Number.isSafeInteger(amount) ? '₹' + (amount / 100).toFixed(2) : 'Unpriced';
function Plan({ campaign, perform, now, busy }) {
  const [ack, setAck] = useState(false);
  const { id, name, status, estimatedMinor, text, threadIds, suppressed } = campaign;
  const done = ['cancelled', 'collected'].includes(status);
  return <section className="mc-plan">
    <div className="mc-row"><strong>{name}</strong><span>{status}</span></div>
    <p>{text}</p>
    <p>{threadIds?.length || 0} eligible · {suppressed || 0} suppressed · {cost(estimatedMinor)}</p>
    {['planned', 'paused'].includes(status) && estimatedMinor == null && <label>
      <input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} />I understand the simulated cost is unknown.
    </label>}
    {!done && <div className="mc-actions">
      <button disabled={busy} onClick={() => perform({ action: 'cancel', id })}>Cancel</button>
      {['planned', 'paused'].includes(status) && <button disabled={busy || (estimatedMinor == null && !ack)} onClick={() => perform({ action: 'approve', id, acceptUnknownCost: ack })}>Approve</button>}
      {status === 'scheduled' && <button disabled={busy} onClick={() => perform({ action: 'pause', id })}>Pause</button>}
      {status === 'approved' && <button className="mc-primary" disabled={busy} onClick={() => perform({ action: 'schedule', id, scheduledAt: now + 60000 })}>Schedule in 1 minute</button>}
    </div>}
  </section>;
}

export function Campaigns({ api, data, close, refresh }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [selected, setSelected] = useState([]);
  const [budget, setBudget] = useState('');
  const [notice, setNotice] = useState('');
  const eligible = campaignAudience(data.threads, data.now);
  const threadIds = eligible.filter(t => selected.includes(t.id)).map(t => t.id);
  const [choice, setChoice] = useState('');
  const available = data.templates.filter(t => t.status === 'APPROVED' && t.category === 'MARKETING' && !/{{/.test(t.body));
  const template = available.find(t => t.name + '.' + t.language === choice) || available[0];
  async function perform(body) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api('POST', '/campaigns', body);
      await refresh();
      if (body.action === 'plan') { setSelected([]); setName(''); }
      if (body.action === 'budget') setNotice(body.limitMinor == null ? 'Budget cap removed.' : 'Budget updated to ' + cost(body.limitMinor));
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <div className="mc-stack">
    <div className="mc-row"><h2>Campaign simulation</h2><button className="mc-icon" onClick={close} aria-label="Close campaigns"><X size={16} /></button></div>
    <p>Only clients with recorded marketing consent appear here. No real sends or charges.</p>
    {error && <p className="mc-alert" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <div className="mc-plan">
      <h3>Studio spending limit</h3>
      <p>Estimate {cost(data.usage?.estimatedMinor)} · {data.usage?.unpriced || 0} unpriced · {data.usage?.limitMinor == null ? 'No cap' : 'Cap ' + cost(data.usage.limitMinor)}</p>
      <p>A cap pauses sending when costs cannot be verified.</p>
      <div className="mc-actions">
        <input aria-label="INR cap" type="number" step="1" min="0" placeholder="₹ per month" value={budget} onChange={e => setBudget(e.target.value)} />
        <button disabled={busy || !/^\d{1,8}$/.test(budget)} onClick={() => perform({ action: 'budget', currency: 'INR', limitMinor: Number(budget) * 100 })}>Set cap</button>
        <button disabled={busy} onClick={() => perform({ action: 'budget', currency: 'INR', limitMinor: null })}>Remove cap</button>
      </div>
    </div>
    {data.campaigns?.map(c => <Plan key={c.id} campaign={c} perform={perform} busy={busy} now={data.now} />)}
    <h3>New campaign</h3>
    {!eligible.length || !template ? <p>No eligible audience or approved marketing template.</p> : <>
      <input placeholder="Campaign name" aria-label="Campaign name" maxLength={60} value={name} onChange={e => setName(e.target.value)} />
      <label>Template<select value={template.name + '.' + template.language} onChange={e => setChoice(e.target.value)}>
        {available.map(t => <option key={t.name + '.' + t.language} value={t.name + '.' + t.language}>{t.name.replaceAll('_', ' ')}</option>)}
      </select></label>
      <p>{template.body} · {template.language}</p>
      {eligible.map(t => <label key={t.id}><input type="checkbox" checked={selected.includes(t.id)}
        onChange={e => setSelected(e.target.checked ? [...selected, t.id] : selected.filter(id => id !== t.id))} />{t.name}</label>)}
      <button className="mc-primary" disabled={busy || !name.trim() || !threadIds.length} onClick={() => perform({
        action: 'plan', name: name.trim(), threadIds, template: { name: template.name, language: template.language, parameters: [] },
      })}>Review plan · {threadIds.length}</button>
    </>}
  </div>;
}
