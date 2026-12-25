import { useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRight, ChevronDown, Headphones } from 'lucide-react';
import { connectSpotify, spotifyPlaylists, spotifyPlaylistUrl } from './spotify';
import './spotify.css';

const clientId = import.meta.env.VITE_SPOTIFY_CLIENT_ID?.trim();

export default function SpotifyConnection({ scope }) {
  return <PlaylistPicker key={scope} storageKey={'studio-focus:spotify:' + scope} />;
}

function PlaylistPicker({ storageKey }) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(() => {
    try { return spotifyPlaylistUrl(localStorage.getItem(storageKey)); } catch { return ''; }
  });
  const [draft, setDraft] = useState(saved);
  const [library, setLibrary] = useState(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(null);
  const session = useRef(null);
  const selected = library?.items.find(item => item.url === saved);

  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (!library) return;
    const timeout = setTimeout(() => {
      session.current = null;
      setLibrary(null);
      setNotice('Connect again to browse your Spotify playlists.');
    }, Math.max(0, library.expires - Date.now()));
    return () => clearTimeout(timeout);
  }, [library]);

  function save(value) {
    const url = spotifyPlaylistUrl(value);
    if (value !== '' && !url) {
      setError('Paste a full Spotify playlist link from Share → Copy link.');
      return;
    }
    setError('');
    try {
      if (url) localStorage.setItem(storageKey, url);
      else localStorage.removeItem(storageKey);
      setNotice(url ? 'Playlist link saved on this device.' : 'Playlist link removed.');
    } catch {
      if (!url) {
        setError('Couldn’t remove the link. Check browser storage permissions.');
        return;
      }
      setNotice('Storage unavailable. This link works until you close the panel.');
    }
    setDraft(url);
    setSaved(url);
  }

  function disconnect() {
    pending.current?.abort();
    session.current = null;
    setLibrary(null);
    setError('');
    setNotice('');
    setBusy(false);
  }

  async function browse() {
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const auth = session.current || await connectSpotify(clientId, signal);
      signal.throwIfAborted();
      const page = await spotifyPlaylists(auth, library?.next ?? 0, signal);
      signal.throwIfAborted();
      session.current = auth;
      setLibrary({ items: [...(library?.items || []), ...page.items], next: page.next, expires: auth.expires });
    } catch (err) {
      if (!signal.aborted) {
        disconnect();
        setError(err.message);
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  const submitLink = () => { if (draft.trim()) save(draft); };
  return <div className="sx-spotify">
    <div className="sx-spotify-summary">
      <button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
        <Headphones size={18} aria-hidden="true" />
        <span>Spotify<small>{selected?.name || (saved ? 'Playlist saved' : library ? 'Connected' : 'Add a playlist')}</small></span>
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      <a href={saved || 'https://open.spotify.com/'} target="_blank" rel="noopener noreferrer"
        aria-label={saved ? 'Open playlist in Spotify' : 'Open Spotify'}>
        {saved ? 'Open playlist' : 'Open'}<ArrowUpRight size={15} aria-hidden="true" />
      </a>
    </div>
    <div className="sx-spotify-content" id={panelId} hidden={!open}>
      {clientId && <div className="sx-spotify-library">
        {library ? <>
          {library.items.length ? <label>Choose a playlist
            <select value={selected?.url || ''} onChange={e => save(e.target.value)}>
              <option value="" disabled>Select a playlist</option>
              {library.items.map(({ url, name }) => <option key={url} value={url}>{name}</option>)}
            </select>
          </label> : <p>No playlists found in this library.</p>}
          {library.next !== null && !busy && <button type="button" onClick={browse}>Load more</button>}
        </> : !busy && <>
          <p>Connect to browse your playlists, including private ones.</p>
          <button type="button" onClick={browse}>Connect Spotify</button>
        </>}
        {busy && <p role="status">{library ? 'Loading playlists…' : 'Connecting to Spotify…'}</p>}
        {(busy || library) && <button type="button" onClick={disconnect}>{busy ? 'Cancel' : 'Disconnect'}</button>}
      </div>}
      <label>Spotify playlist link
        <input type="text" inputMode="url" autoComplete="off" spellCheck="false" autoCapitalize="off"
          placeholder="https://open.spotify.com/playlist/…" value={draft}
          onChange={e => { setDraft(e.target.value); setNotice(''); setError(''); }}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submitLink(); } }} />
      </label>
      <div className="sx-spotify-actions">
        <button type="button" disabled={!draft.trim() || saved === draft} onClick={submitLink}>Save link</button>
        {saved && <button type="button" onClick={() => save('')}>Remove link</button>}
      </div>
      {error ? <p role="alert">{error}</p> : <p role="status">{notice || 'This device saves only the link. Listen in Spotify.'}</p>}
    </div>
  </div>;
}
