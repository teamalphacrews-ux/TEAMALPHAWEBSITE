import { useState } from 'react';
import { saasRequest } from './api';
import './clientDomain.css';

export default function ClientDomain({ studioId, token, frozen }) {
  const [data, setData] = useState(null);
  const [host, setHost] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const challenge = data?.challenge;
  const request = async (method, body, verify = false) => {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const path = '/workspaces/' + studioId + '/client-domain' + (verify ? '/verify' : '');
      const result = await saasRequest(path, { method, body, expectedToken: token });
      if (localStorage.getItem('token') !== token || !Object.hasOwn(result, 'challenge')) {
        setData(null);
        throw new Error('Reopen your studio to check this domain.');
      }
      setData(result);
      if (method === 'DELETE') {
        setHost('');
        setNotice('Domain check removed. Your active links are unchanged.');
      }
    } catch (err) {
      if ([401, 403, 409].includes(err.status) || localStorage.getItem('token') !== token) setData(null);
      setError(err.message);
    } finally { setBusy(false); }
  };

  return <details className="studio-card sx-domain" onToggle={event => {
    if (event.currentTarget.open && !busy) request('GET');
  }}>
    <summary>Branded client domain</summary>
    {data && <p>Quotes and invoices currently use <strong>{data.active || 'the standard Studio X OS address'}</strong>.</p>}
    {data && !challenge && !frozen && <form onSubmit={event => {
      event.preventDefault();
      if (host.trim()) request('POST', { host });
    }}>
      <label className="studio-field">Client subdomain
        <input className="studio-input" type="text" autoComplete="off" autoCapitalize="none" spellCheck={false}
          placeholder="clients.yourstudio.com" required maxLength={240} value={host} disabled={busy}
          onChange={event => setHost(event.target.value)} />
      </label>
      <p>Use a dedicated host you control. You'll need access to its DNS settings. Creating a record here leaves your active links unchanged.</p>
      <button className="studio-button primary" type="submit" disabled={busy || !host.trim()}>Get TXT record</button>
    </form>}
    {challenge && <div>
      {challenge.verifiedAt
        ? <p role="status"><strong>DNS ownership verified.</strong> The platform team still needs to check hosting and HTTPS before activating this address. Keep the TXT record until setup is complete.</p>
        : <p>Add this TXT record at your DNS provider, then verify ownership. Some providers append your domain automatically.</p>}
      <dl>
        <dt>TXT name</dt><dd>{challenge.name}</dd>
        <dt>TXT value</dt><dd>{challenge.value}</dd>
      </dl>
      <p>This check expires on {new Date(challenge.expiresAt).toLocaleString()}. Removing it leaves your current links unchanged.</p>
      {!frozen && <div className="sx-domain-actions">
        {!challenge.verifiedAt && <button className="studio-button primary" type="button" disabled={busy}
          onClick={() => request('POST', { value: challenge.value }, true)}>Verify ownership</button>}
        <button className="studio-button" type="button" disabled={busy}
          onClick={() => request('DELETE', { value: challenge.value })}>Remove check</button>
      </div>}
    </div>}
    {busy && <p role="status">Checking domain settings…</p>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    <button className="studio-button" type="button" disabled={busy} onClick={() => request('GET')}>Refresh status</button>
  </details>;
}
