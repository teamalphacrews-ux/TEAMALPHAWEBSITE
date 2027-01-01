// Only short-lived, read-only lists and Overview summaries opt in. Keep one
// instance per authenticated workspace, never in storage or shared across tabs.
const maxAge = 30000;
const freshFor = 8000;

export function createTabReads(now = Date.now) {
  const entries = new Map();
  const clear = () => entries.clear();
  return {
    clear,
    get(key) {
      const entry = entries.get(key);
      if (!entry || entry.until <= now()) return undefined;
      return entry.value;
    },
    // A quick return can paint immediately. Recheck in the background once
    // the record is eight seconds old, even if the user stays on this tab.
    revalidate(key, load) {
      const entry = entries.get(key);
      const wait = entry?.until - maxAge + freshFor - now();
      if (!(wait > 0)) { load(); return; }
      const timer = setTimeout(() => {
        // A manual refresh may have already started or replaced this read.
        if (!entries.has(key) || entries.get(key) === entry) load();
      }, wait);
      return () => clearTimeout(timer);
    },
    // An explicit refresh replaces the entry. Late reads cannot refill it
    // after a mutation, session change, newer request or backgrounding.
    begin(key) {
      const entry = { until: 0 };
      entries.delete(key);
      if (entries.size >= 12) entries.delete(entries.keys().next().value);
      entries.set(key, entry);
      return value => {
        if (entries.get(key) !== entry) return;
        entry.value = value;
        entry.until = now() + maxAge;
      };
    },
  };
}

export function watchTabReads(reads, client, page, win) {
  const { clear } = reads;
  function invalidate(config) {
    if (config?.method && config.method.toLowerCase() !== 'get') clear();
    return config;
  }
  // Invalidate on both sides of a write in case a read overlaps the save.
  const request = client.interceptors.request.use(invalidate, undefined, { synchronous: true });
  const response = client.interceptors.response.use(result => {
    invalidate(result.config);
    return result;
  }, error => {
    invalidate(error.config);
    if ([401, 403].includes(error.response?.status)) clear();
    return Promise.reject(error);
  });
  page.addEventListener('visibilitychange', clear);
  win.addEventListener('pagehide', clear);
  win.addEventListener('storage', clear);
  return () => {
    clear();
    client.interceptors.request.eject(request);
    client.interceptors.response.eject(response);
    page.removeEventListener('visibilitychange', clear);
    win.removeEventListener('pagehide', clear);
    win.removeEventListener('storage', clear);
  };
}
