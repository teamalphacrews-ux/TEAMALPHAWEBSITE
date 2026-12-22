// One wait per visible Team Chat page, independent of the selected room,
// searches and manual refreshes. The normal conversation poll is a fallback.
export function watchChatUpdates(request, refresh) {
  let controller, timer;
  let supported = true;
  const visible = () => !document.hidden && window.navigator.onLine !== false;

  async function listen() {
    if (!supported || !visible()) return;
    controller = new AbortController();
    const { signal } = controller;
    const start = Date.now();
    try {
      const data = await request('get', '/updates', { signal });
      if (signal.aborted) return;
      if (typeof data?.wake !== 'boolean') {
        supported = false;
        return;
      }
      // Let a burst settle before loading once. Re-arm the wait alongside
      // the authorized read so an update during that read isn't discarded.
      const delay = data.wake ? 200 : Math.max(0, 2000 - (Date.now() - start));
      timer = setTimeout(() => {
        if (!visible()) return;
        listen();
        if (data.wake) refresh();
      }, delay);
    } catch (error) {
      if (signal.aborted) return;
      if ([401, 403, 404, 405].includes(error.response?.status)) supported = false;
      else timer = setTimeout(listen, 20000);
    }
  }

  function stop() {
    clearTimeout(timer);
    controller?.abort();
  }
  function resume() {
    stop();
    listen();
  }
  listen();
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('offline', stop);
  window.addEventListener('online', resume);
  return () => {
    stop();
    document.removeEventListener('visibilitychange', resume);
    window.removeEventListener('offline', stop);
    window.removeEventListener('online', resume);
  };
}
