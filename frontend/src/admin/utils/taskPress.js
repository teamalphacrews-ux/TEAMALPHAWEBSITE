// WebKit can drop the synthetic click if a large list commits while a finger is
// down. Let the native click finish before publishing reads. Never replay a tap.
export function watchTaskPress(page, pending) {
  let timer;
  let pointer;
  let resolve;
  function finish() {
    clearTimeout(timer);
    pointer = undefined;
    pending.current = null;
    resolve?.();
    resolve = undefined;
  }
  function start(event) {
    if (event.pointerType !== 'touch' || !event.isPrimary ||
        !event.target.closest?.('.task-register-header-actions button, .task-record-dialog button')) return;
    clearTimeout(timer);
    pointer = event.pointerId;
    pending.current ??= new Promise(done => { resolve = done; });
    // Also release if the WebView loses a pointer without a cancellation event.
    timer = setTimeout(finish, 1500);
  }
  function end(event) {
    if (pointer !== event.pointerId) return;
    if (event.type === 'pointercancel') return finish();
    clearTimeout(timer);
    // A scroll, an off-target release or a disabled control may have no click.
    timer = setTimeout(finish, 200);
  }
  function clicked() {
    if (pending.current) finish();
  }
  const capture = { passive: true, capture: true };
  page.addEventListener('pointerdown', start, capture);
  page.addEventListener('pointerup', end, capture);
  page.addEventListener('pointercancel', end, capture);
  page.addEventListener('click', clicked);
  page.addEventListener('visibilitychange', finish);
  return () => {
    page.removeEventListener('pointerdown', start, capture);
    page.removeEventListener('pointerup', end, capture);
    page.removeEventListener('pointercancel', end, capture);
    page.removeEventListener('click', clicked);
    page.removeEventListener('visibilitychange', finish);
    finish();
  };
}
