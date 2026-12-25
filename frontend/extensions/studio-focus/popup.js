/* global chrome */
const button = document.querySelector('button');
const statusText = document.getElementById('status');
const details = document.getElementById('details');
let sessionId;

async function update(type) {
  if (type === "stop") button.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({ type, sessionId });
    if (!result.ok) throw new Error();
    sessionId = result.sessionId;
    button.hidden = !result.active;
    statusText.textContent = result.active
      ? 'Blocked until ' + new Date(result.endsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      : 'Sites are available';
    details.textContent = result.active
      ? 'New visits to YouTube and social sites are paused in this browser. Unblocking keeps your studio timer running.'
      : 'Start a session from Focus mode in Studio X OS to pause visits to social sites.';
  } catch {
    statusText.textContent = 'Couldn’t check site access';
    details.textContent = 'You can turn off this extension in your browser’s extension settings to restore access.';
  } finally {
    button.disabled = false;
  }
}

button.addEventListener('click', () => update('stop'));
update('status');
setInterval(() => { if (!button.disabled) update('status'); }, 2000);
