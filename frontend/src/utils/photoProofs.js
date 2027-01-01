// Never renumber a partial set. A selection must refer to the same original
// positions the studio published, even while browsing only the favourites.
export const proofNumber = index => String(index + 1).padStart(2, '0');

export function proofHost(folder, photos) {
  if (!Array.isArray(photos) || !photos.length || photos.length > 24) return '';
  try {
    const base = new URL(folder);
    if (base.protocol !== 'https:' || base.username || base.password || base.port ||
        !base.hostname.replace(/\.$/, '').includes('.') || /^\d+\.\d+\.\d+\.\d+$/.test(base.hostname) ||
        /\.(?:localhost|local|internal)\.?$/i.test(base.hostname)) return '';
    const seen = new Set();
    for (const source of photos) {
      if (typeof source !== 'string') return '';
      const url = new URL(source);
      if (url.origin !== base.origin || url.username || url.password || url.hash ||
          !/\.(?:jpe?g|png|webp|avif)$/i.test(url.pathname) || seen.has(url.href)) return '';
      seen.add(url.href);
    }
    return base.hostname;
  } catch { return ''; }
}

export function toggleProof({ current, picked, reviewing }) {
  if (!picked.includes(current)) return { current, reviewing, picked: [...picked, current].sort((a, b) => a - b) };
  const remaining = picked.filter(index => index !== current);
  const next = remaining.find(index => index > current) ?? remaining[0];
  return {
    picked: remaining,
    reviewing: reviewing && remaining.length > 0,
    current: reviewing && remaining.length ? next : current,
  };
}

export function proofStep(sequence, current, by) {
  return sequence[(sequence.indexOf(current) + by + sequence.length) % sequence.length];
}

export function swipeStep(dx, dy) {
  if (Math.abs(dx) < 44 || Math.abs(dx) < Math.abs(dy) * 1.5) return 0;
  return dx < 0 ? 1 : -1;
}

export function proofMessage(title, picked) {
  return 'My photo selection for ' + title + ' · ' + picked.map(proofNumber).join(', ');
}
