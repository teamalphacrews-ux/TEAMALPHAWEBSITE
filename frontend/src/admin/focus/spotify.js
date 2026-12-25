const playlistBase = 'https://open.spotify.com/playlist/';
const requiredScope = 'playlist-read-private';

// Accept a shared playlist link or an app URI, never a user-supplied redirect.
export function spotifyPlaylistUrl(input) {
  const value = String(input ?? '').trim();
  const match = /^(?:https:\/\/open\.spotify\.com\/(?:intl-[a-z]{2}\/)?playlist\/|spotify:playlist:)([a-zA-Z0-9]{22})\/?(?:[?#].*)?$/.exec(value);
  return match ? playlistBase + match[1] : '';
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function spotifyAuthorization(clientId, origin) {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(48)));
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const redirectUri = origin + '/spotify-callback.html';
  const params = new URLSearchParams({
    client_id: clientId, response_type: 'code', redirect_uri: redirectUri, state,
    scope: requiredScope, code_challenge_method: 'S256', code_challenge: base64url(new Uint8Array(digest)),
  });
  return { url: 'https://accounts.spotify.com/authorize?' + params, clientId, state, redirectUri, verifier };
}

// Return the code only to this request's same-origin channel. No credentials in storage.
function requestConsent(popup, request, signal) {
  return new Promise((resolve, reject) => {
    const channel = new BroadcastChannel('sx-spotify-' + request.state);
    const finish = (error, data) => {
      channel.close();
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve(data);
    };
    const abort = () => finish(signal.reason);
    const timeout = setTimeout(() => finish(new Error('Spotify sign-in timed out. Please try again.')), 180000);
    signal.addEventListener('abort', abort, { once: true });
    channel.onmessage = event => finish(null, event.data);
    try { popup.location.replace(request.url); } catch (error) { finish(error); }
  });
}

async function spotifyJson(url, options) {
  let response;
  try {
    response = await fetch(url, { ...options, referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store', credentials: 'omit' });
  } catch {
    throw new Error('Couldn’t reach Spotify. Try again or paste a playlist link.');
  }
  if (response.status === 429) throw new Error('Spotify is busy. Try again later or paste a playlist link.');
  if (response.status === 403) throw new Error('Spotify hasn’t granted playlist access. You can paste a playlist link instead.');
  if (!response.ok) throw new Error('Couldn’t connect to Spotify. Try connecting again.');
  return response.json();
}

export async function spotifyToken(request, response, signal) {
  if (!request.state || request.state !== response?.state) throw new Error('Couldn’t verify the Spotify response. Try again.');
  if (response.error || !response.code) throw new Error('Spotify sign-in was cancelled.');
  const { access_token: token, scope, expires_in: lifetime } = await spotifyJson('https://accounts.spotify.com/api/token', {
    signal, method: 'POST', body: new URLSearchParams({
      grant_type: 'authorization_code', code: response.code, redirect_uri: request.redirectUri,
      client_id: request.clientId, code_verifier: request.verifier,
    }),
  });
  if (!token || !scope?.split(' ').includes(requiredScope) || !(lifetime > 0)) {
    throw new Error('Spotify hasn’t granted playlist access. Try connecting again.');
  }
  return { token, expires: Date.now() + lifetime * 1000 };
}

export async function spotifyPlaylists(session, offset, signal) {
  if (Date.now() >= session.expires) throw new Error('Spotify access expired. Connect again to browse playlists.');
  const page = await spotifyJson('https://api.spotify.com/v1/me/playlists?limit=50&offset=' + offset, {
    signal, headers: { Authorization: 'Bearer ' + session.token },
  });
  if (!Array.isArray(page.items)) throw new Error('Couldn’t read your Spotify playlists. Try again.');
  const items = page.items.map(item => ({
    url: spotifyPlaylistUrl(playlistBase + item?.id), name: item?.name || 'Untitled playlist',
  })).filter(item => item.url);
  // Keep the API origin pinned even for subsequent pages.
  return { items, next: page.next && page.items.length ? offset + page.items.length : null };
}

export async function connectSpotify(clientId, signal) {
  if (!window.BroadcastChannel || !crypto.subtle || location.hostname === 'localhost') {
    throw new Error('Spotify sign-in is unavailable here. Paste a playlist link instead.');
  }
  // Open synchronously in the click handler, before the async PKCE digest.
  const popup = window.open('about:blank', '_blank', 'popup,width=480,height=720');
  if (!popup) throw new Error('Allow pop-ups for Spotify sign-in or paste a playlist link.');
  popup.opener = null;
  try {
    const request = await spotifyAuthorization(clientId, location.origin);
    signal.throwIfAborted();
    const response = await requestConsent(popup, request, signal);
    return await spotifyToken(request, response, signal);
  } finally {
    if (!popup.closed) popup.close();
  }
}
