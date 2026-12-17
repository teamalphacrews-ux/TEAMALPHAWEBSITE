// One opaque random ID per browser profile or app installation, shared by tabs.
// It is independent of credentials, and deliberately survives sign-out.
const key = 'studio-x-os-device';
export function studioDeviceHeader() {
  try {
    let id = localStorage.getItem(key);
    if (!/^[0-9a-f]{32}$/.test(id || '')) {
      const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
      id = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
      localStorage.setItem(key, id);
    }
    return { 'X-Studio-Device': id };
  } catch {
    // Restricted storage still counts as a fresh device on the server.
    return {};
  }
}
