import React from 'react';
import { createRoot } from 'react-dom/client';
import MetaInbox from './src/admin/pages/MetaInbox';

const root = document.getElementById('root');
const app = createRoot(root);
const sample = document.getElementById('fixture');
const scenes = sample && JSON.parse(sample.textContent);
const query = new URLSearchParams(location.search);
async function api(method, path, body) {
  if (scenes || !root.dataset.session || location.hostname !== '127.0.0.1') throw new Error('Open the local simulation.');
  const response = await fetch('/api/studio-connect' + path, {
    method, mode: 'same-origin', credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json', 'X-Demo-Session': root.dataset.session },
    body: body ? JSON.stringify(body) : undefined,
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || 'Review the connection and retry.');
  return value;
}

if (scenes) {
  const menu = document.getElementById('stage');
  const button = document.getElementById('next');
  scenes.forEach(({ label }, i) => menu.add(new Option((i + 1) + '. ' + label, String(i))));
  function draw() {
    const scene = scenes[menu.selectedIndex];
    button.textContent = menu.selectedIndex === scenes.length - 1 ? 'Restart' : 'Next →';
    const recorded = async (method, path, body) => {
      if (method === 'GET' && path === '/inbox') return scene.view;
      if (body?.action === 'read') return {};
      throw new Error('Read-only walkthrough. Use the stage menu to advance.');
    };
    app.render(<MetaInbox key={scene.label} api={recorded} replay={scene.view} />);
  }
  menu.onchange = draw;
  button.onclick = () => { menu.selectedIndex = (menu.selectedIndex + 1) % scenes.length; draw(); };
  draw();
} else {
  app.render(<MetaInbox api={api} initialSetup={query.has('setup')} theme={query.get('theme') === 'light' ? 'light' : 'dark'} />);
}
