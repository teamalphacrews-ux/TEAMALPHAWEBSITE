import { createElement, useLayoutEffect, useState } from 'react';
import { Sun, Moon, Layers3 } from 'lucide-react';
import useHydrated from './useHydrated';
import './visionAppearance.css';

const key = 'studioxos.vision.mode';
const modes = [
  { id: 'light', label: 'Day mode', Icon: Sun },
  { id: 'dark', label: 'Dark mode', Icon: Moon },
  { id: 'vision', label: 'Default mode', Icon: Layers3 },
];
function savedMode() {
  try {
    const value = window.localStorage.getItem(key);
    if (modes.some(mode => mode.id === value)) return value;
  } catch { /* SSR or disabled local storage */ }
  return 'vision';
}

// Public pages keep a device preference. Signed-in screens supply the account value.
export function VisionAppearance({ value, onChange, onPublicMode }) {
  const interactive = useHydrated();
  const [selection, setMode] = useState(null);
  const mode = selection ?? (interactive && !onChange ? savedMode() : 'vision');
  useLayoutEffect(() => {
    if (onChange) return;
    const html = document.documentElement;
    const previous = html.dataset.visionMode;
    html.dataset.visionMode = mode;
    onPublicMode?.(mode);
    const meta = document.querySelector('meta[name="theme-color"]');
    const previousColor = meta?.content;
    if (meta) meta.content = { light: '#ffffff', dark: '#000000', vision: '#060b25' }[mode];
    const sync = event => { if (event.key === key) setMode(savedMode()); };
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('storage', sync);
      if (meta) meta.content = previousColor;
      if (previous) html.dataset.visionMode = previous;
      else delete html.dataset.visionMode;
    };
  }, [mode, onChange, onPublicMode]);

  function choose(id, origin) {
    if (onChange) return onChange(id, origin);
    // Re-selecting the current site theme also resets independent homepage previews.
    if (id === mode) onPublicMode?.(mode);
    setMode(id);
    try { window.localStorage.setItem(key, id); } catch { /* Keep the in-memory choice. */ }
  }
  return <div className="vision-appearance" role="group" aria-label="Appearance">
    {modes.map(({ id, label, Icon }) => <button key={id} data-mode={id} type="button" aria-label={label} title={label}
      aria-pressed={(value ?? mode) === id} onClick={event => choose(id, event.currentTarget)}>{createElement(Icon, { 'aria-hidden': true, size: 16 })}</button>)}
  </div>;
}
