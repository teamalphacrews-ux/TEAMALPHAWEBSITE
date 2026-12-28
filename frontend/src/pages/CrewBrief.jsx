import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { API_BASE_URL } from '../utils/apiConfig';
import CrewCallSheet from '../components/CrewCallSheet';

function GuestBrief({ fragment }) {
  const [sheet,setSheet] = useState(null);
  const [notice,setNotice] = useState('Opening call sheet…');
  const [refresh,setRefresh] = useState(0);
  useEffect(() => {
    const parts = /^#([a-f0-9]{24}\.[a-f0-9]{64})\.([a-f0-9]{64})$/.exec(fragment);
    const unavailable = 'This link is unavailable. Ask the studio for a current call sheet.';
    const controller = new AbortController();
    let timer, busy = false;
    const hide = message => { setSheet(null); setNotice(message); };
    async function load() {
      if (busy || controller.signal.aborted) return;
      if (!parts) return hide(unavailable);
      clearTimeout(timer);
      busy = true;
      try {
        const response = await fetch(API_BASE_URL + '/api/quotes/' + parts[1] + '/crew-brief', {
          method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({proof:parts[2]}),
          cache:'no-store', credentials:'omit', redirect:'error', referrerPolicy:'no-referrer', signal:controller.signal,
        });
        if (controller.signal.aborted) return;
        if (response.status === 404) return hide(unavailable);
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (controller.signal.aborted) return;
        const remaining = Date.parse(data.expiresAt) - Date.now();
        if (!(remaining > 0)) return hide(unavailable);
        setSheet(data);
        setNotice('');
        timer = window.setTimeout(() => {
          if (Date.now() >= Date.parse(data.expiresAt)) hide(unavailable);
          else if (!document.hidden) load();
        }, Math.min(remaining,60000));
      } catch {
        if (!controller.signal.aborted) hide('Unable to refresh your call sheet. Check your connection and retry.');
      } finally { busy = false; }
    }
    const resume = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange',resume);
    load();
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange',resume);
    };
  }, [fragment, refresh]);
  return <main className="sx-call-page">
    {sheet && <CrewCallSheet sheet={sheet} />}
    <p role="status">{notice || 'Keep this link private. Confirm changes with your studio.'}</p>
    {sheet ? <button onClick={() => window.print()}>Print call sheet</button>
      : notice.startsWith('Unable') && <button onClick={() => setRefresh(n => n + 1)}>Retry</button>}
  </main>;
}

export default function CrewBrief() {
  const { hash } = useLocation();
  return <GuestBrief key={hash} fragment={hash} />;
}
