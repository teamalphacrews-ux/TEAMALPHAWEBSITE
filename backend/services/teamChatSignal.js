const { createHmac } = require('node:crypto');

// No third-party servers by default. Issue short-lived TURN credentials only
// to a joined participant. The shared relay secret stays on the API server.
function iceServers(participant) {
  const urls = (process.env.TEAM_CHAT_ICE_URLS || '').split(',').map(url => url.trim());
  const stun = urls.filter(url => /^stun:[^\s/@?#]+$/i.test(url));
  const turn = urls.filter(url => /^turns?:[^\s/@?#]+(?:\?transport=(?:tcp|udp))?$/i.test(url));
  const servers = stun.length ? [{ urls: stun }] : [];
  const secret = process.env.TEAM_CHAT_TURN_SECRET;
  if (turn.length && secret) {
    const username = (Math.floor(Date.now() / 1000) + 3600) + ':' + participant;
    const credential = createHmac('sha1', secret).update(username).digest('base64');
    servers.push({ urls: turn, username, credential });
  }
  return servers;
}

// Never wait on a provider unless this server is configured for managed
// relay. Direct calls remain available during a provider outage.
async function participantIceServers(seat) {
  if (process.env.TEAM_CHAT_TURN_KEY_ID || process.env.TEAM_CHAT_TURN_API_TOKEN) {
    try {
      return await require('./teamChatCloudflare').cloudflareIceServers(seat);
    } catch {
      console.warn('Team chat relay unavailable. Check provider configuration and connectivity.');
    }
  }
  return iceServers(seat.key);
}

const validRevision = value => Number.isSafeInteger(value) && value >= 0;

function changed(seat) {
  seat.revision++;
  seat.wake?.();
  return seat.revision;
}

// At most one short wait per authorized seat. Never deliver new information
// using a stale workspace or membership snapshot. A wake-up only tells the
// browser to repeat its heartbeat through all the normal access checks.
function heartbeat(seat, since, snapshot, onWait) {
  if (since !== seat.revision) return { ...snapshot(), revision: seat.revision };
  // No workspace access is needed beyond this point. The HTTP layer may
  // release its workspace lease while this signal-only wait is outstanding.
  onWait?.();
  seat.wake?.();
  return new Promise(resolve => {
    const timer = setTimeout(() => finish(false), 3000);
    const finish = wake => {
      clearTimeout(timer);
      delete seat.wake;
      resolve({ wake });
    };
    seat.wake = () => finish(true);
  });
}

module.exports = { iceServers, participantIceServers, changed, heartbeat, validRevision };
