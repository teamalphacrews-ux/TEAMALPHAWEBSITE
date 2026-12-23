// Public policy and workflow pages have no React runtime. Keep the same HTML,
// storage key and access to all content when JavaScript or storage is disabled.
(() => {
  const key = 'studioxos.vision.mode';
  const root = document.documentElement;
  const color = document.querySelector('meta[name=theme-color]');
  const original = color?.content;
  function apply(value) {
    const mode = value === 'light' || value === 'dark' ? value : 'vision';
    root.dataset.visionMode = mode;
    if (color) color.content = mode === 'light' ? '#ffffff' : mode === 'dark' ? '#000000' : original;
    document.querySelectorAll('.vision-appearance button[data-mode]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
    });
  }
  try { apply(window.localStorage.getItem(key)); } catch { apply('vision'); }
  document.addEventListener('DOMContentLoaded', () => {
    const controls = document.querySelector('.vision-appearance');
    if (!controls) return;
    apply(root.dataset.visionMode);
    controls.addEventListener('click', event => {
      const button = event.target.closest('button[data-mode]');
      if (!button) return;
      apply(button.dataset.mode);
      try { window.localStorage.setItem(key, root.dataset.visionMode); } catch { /* Temporary preference. */ }
    });
    window.addEventListener('storage', event => { if (event.key === key) apply(event.newValue); });
  }, { once: true });
})();
