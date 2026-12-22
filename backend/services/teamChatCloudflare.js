// Server only. Use the TURN key's secret, never a Cloudflare account API token.
// https://developers.cloudflare.com/realtime/turn/generate-credentials/
const ttl = 21600;
const refreshMs = (ttl - 300) * 1000;
const credentials = new WeakMap();
const unavailable = () => new Error('TURN credentials unavailable.');

const stun = new Set(['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:443']);
const udp = 'turn:turn.cloudflare.com:3478?transport=udp';
const tls = 'turns:turn.cloudflare.com:443?transport=tcp';
const turn = new Set([
  udp, tls, 'turn:turn.cloudflare.com:3478?transport=tcp', 'turns:turn.cloudflare.com:5349?transport=tcp',
  'turn:turn.cloudflare.com:443?transport=udp', 'turn:turn.cloudflare.com:80?transport=tcp',
]);

// Copy only browser-safe URLs and ephemeral fields. In particular, never
// forward port 53, arbitrary hostnames, response metadata or echoed secrets.
function sanitize(data, id, token) {
  const servers = [];
  const seen = new Set();
  if (!Array.isArray(data?.iceServers) || data.iceServers.length > 12) throw unavailable();
  for (const item of data.iceServers) {
    const urls = Array.isArray(item?.urls) ? item.urls : [item?.urls];
    const allowed = urls.filter(url => (stun.has(url) || turn.has(url)) && !seen.has(url));
    const direct = allowed.filter(url => stun.has(url));
    if (direct.length) servers.push({ urls: direct });
    const relays = allowed.filter(url => turn.has(url));
    if (relays.length) {
      const { username, credential } = item;
      for (const value of [username, credential]) {
        if (typeof value !== 'string' || !/^[!-~]{1,512}$/.test(value) ||
            value.includes(token) || value === id) throw unavailable();
      }
      servers.push({ urls: relays, username, credential });
    }
    for (const url of allowed) seen.add(url);
  }
  if (!seen.has(udp) || !seen.has(tls)) throw unavailable();
  return servers;
}

async function generate(id, token) {
  const response = await fetch('https://rtc.live.cloudflare.com/v1/turn/keys/' + id + '/credentials/generate-ice-servers', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ttl }),
  });
  if (!response.ok || response.redirected) throw unavailable();
  return sanitize(await response.json(), id, token);
}

// The caller has already authorized a seat. Share one pending request across
// concurrent lookups for that seat only. A rejoin creates a fresh seat.
async function cloudflareIceServers(seat) {
  const id = process.env.TEAM_CHAT_TURN_KEY_ID;
  const token = process.env.TEAM_CHAT_TURN_API_TOKEN;
  if (!id && !token) return null;
  if (!seat || typeof seat !== 'object' || !id || !/^[a-z0-9_-]{1,128}$/i.test(id) ||
      !token || !/^[a-z0-9._~+/-]{1,512}={0,2}$/i.test(token)) throw unavailable();

  const cached = credentials.get(seat);
  if (cached && cached.id === id && Date.now() < cached.refreshAt) return cached.pending;

  const entry = { id, refreshAt: Date.now() + refreshMs };
  entry.pending = generate(id, token).catch(() => {
    if (credentials.get(seat) === entry) credentials.delete(seat);
    // Fetch errors may contain the URL or response body. Drop the cause.
    throw unavailable();
  });
  credentials.set(seat, entry);
  return entry.pending;
}

module.exports = { cloudflareIceServers };
