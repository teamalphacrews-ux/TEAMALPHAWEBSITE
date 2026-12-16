import { workspaceId } from './workspaceValues.js';

const key = 'studio-os-login-welcome';
const maxAge = 2 * 60 * 1000;

function scope(user) {
  const member = workspaceId(user);
  const studio = workspaceId(user?.workspace);
  return member && studio && !user.isPreview ? member + '/' + studio : '';
}

// Sign-in reloads the app. Only carry a short-lived marker across that navigation.
export function queueLoginWelcome(user) {
  try {
    const target = scope(user);
    if (target) sessionStorage.setItem(key, JSON.stringify({ target, createdAt: Date.now() }));
    else sessionStorage.removeItem(key);
  } catch { /* Optional feedback must never prevent sign-in. */ }
}

export function readLoginWelcome(user) {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return '';
    const marker = JSON.parse(raw);
    const age = Date.now() - marker.createdAt;
    if (!marker.target || marker.target !== scope(user) || !Number.isFinite(age) || age < 0 || age >= maxAge) return '';
  } catch { return ''; }

  const first = typeof user.firstName === 'string' ? user.firstName.trim() : '';
  const name = first || (typeof user.name === 'string' ? user.name.trim().split(/\s+/)[0] : '');
  return name && !name.includes('@') && name.length <= 40 ? `Welcome back, ${name}!` : 'Welcome back!';
}
