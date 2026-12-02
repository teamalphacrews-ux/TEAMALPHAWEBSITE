// The commercial HTML and React homepage both use this progressive enhancement.
// Each capture keeps its ordinary full-resolution link as a fallback.
const captureSelector = '.sos-screen-panel, .sos-workspace-capture, .sos-client-capture, .sos-phone-preview';
const fullSizeSelector = 'a[href$=".webp"]';

function visibleFullSizeLink(capture) {
  return Array.from(capture.querySelectorAll(fullSizeSelector)).find(link => link.getClientRects().length);
}

function captureName(capture) {
  const tab = document.getElementById(capture.getAttribute('aria-labelledby'));
  if (tab) return tab.querySelector('span')?.firstChild?.textContent.trim() || tab.textContent.trim();
  const clientTab = capture.querySelector('.sos-client-capture-tabs [aria-selected="true"]');
  if (clientTab) return 'Client Smart Link · ' + clientTab.textContent.trim();
  return capture.querySelector('figcaption > span')?.textContent.trim()
    || capture.querySelector('.sos-phone-preview-screen')?.getAttribute('aria-label')?.split('. ')[0]
    || 'Studio screenshot';
}

// Keep hover previews outside the homepage's clipped and transformed frames.
// The original picture stays in the layout and its link still owns activation.
function mountHoverPreview(root) {
  const mouse = matchMedia('(any-hover: hover) and (any-pointer: fine)');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const events = new AbortController();
  const options = { signal: events.signal };
  const proof = document.createElement('a');
  proof.className = 'sos-hover-proof';
  proof.tabIndex = -1;
  proof.hidden = true;
  const photo = new Image();
  photo.alt = '';
  photo.draggable = false;
  proof.append(photo);
  document.body.append(proof);
  let original, destination, timer, pointerX, pointerY;
  let dismissed;

  function hide() {
    clearTimeout(timer);
    original = destination = null;
    proof.removeAttribute('data-open');
    proof.hidden = true;
    for (const animation of proof.getAnimations()) animation.cancel();
  }

  function reveal() {
    if (!original?.isConnected || !original.naturalWidth || !original.getClientRects().length) return;
    const hovered = document.elementFromPoint(pointerX, pointerY);
    if (!original.parentElement.contains(hovered)) {
      hide();
      return;
    }
    const frame = original.closest('.sos-phone-preview-screen, .sos-client-capture-panel, .sos-docs-path-image') || original.parentElement;
    const rect = frame.getBoundingClientRect();
    const ratio = original.naturalWidth / original.naturalHeight;
    const margin = 12;
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const width = Math.floor(Math.min(Math.max(rect.width * 1.32, 500), vw - 2 * margin, (vh - 2 * margin) * ratio));
    const height = width / ratio;
    const centerX = (Math.max(0, rect.left) + Math.min(vw, rect.right)) / 2;
    const centerY = (Math.max(0, rect.top) + Math.min(vh, rect.bottom)) / 2;
    const left = Math.max(margin, Math.min(vw - margin - width, centerX - width / 2));
    const top = Math.max(margin, Math.min(vh - margin - height, centerY - height / 2));
    proof.style.width = width + 'px';
    proof.style.height = height + 'px';
    proof.style.left = left + 'px';
    proof.style.top = top + 'px';
    proof.href = destination.href;
    proof.target = destination.target;
    proof.rel = destination.rel;
    proof.setAttribute('aria-label', destination.getAttribute('aria-label') || destination.textContent.trim());
    photo.src = original.currentSrc || original.src;
    proof.hidden = false;
    proof.setAttribute('data-open', '');
    if (!reducedMotion.matches) {
      const scale = Math.min(rect.width / width, rect.height / height, 1);
      const dx = centerX - left - width / 2;
      const dy = centerY - top - height / 2;
      proof.animate([
        { transform: 'translate(' + dx + 'px,' + dy + 'px) scale(' + scale + ')' },
        { transform: 'none' },
      ], { duration: 210, easing: 'cubic-bezier(.2,.75,.25,1)' });
    }
  }

  function trackPointer(event) {
    if (event.pointerType !== 'mouse' || !mouse.matches || event.buttons) return;
    pointerX = event.clientX;
    pointerY = event.clientY;
    const picture = event.target.closest('picture');
    const image = picture?.querySelector('img');
    if (!image || image === original || image === dismissed) return;
    const capture = picture.closest(captureSelector);
    const link = capture ? visibleFullSizeLink(capture) : picture.closest('a.sos-docs-path');
    if (!link) return;
    hide();
    original = image;
    destination = link;
    if (image.complete && image.naturalWidth) timer = setTimeout(reveal, 110);
    else image.addEventListener('load', () => {
      if (original === image) timer = setTimeout(reveal, 110);
    }, { ...options, once: true });
  }
  // Actual movement expresses intent; layout changes under a stationary cursor
  // must not reopen a preview after Escape, scrolling, or closing the dialog.
  root.addEventListener('pointermove', trackPointer, options);

  function leave(event) {
    const next = event.relatedTarget;
    if (next instanceof Node && (proof.contains(next) || original?.parentElement.contains(next))) return;
    hide();
  }
  root.addEventListener('pointerout', leave, options);
  proof.addEventListener('pointerout', leave, options);
  proof.addEventListener('click', event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const link = destination;
    hide();
    link?.click();
  }, options);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && original) dismissed = original;
    hide();
  }, options);
  // WebKit may dispatch a synthetic move to the image underneath a dismissed
  // layer. Require the pointer to leave that image before offering it again.
  document.addEventListener('pointermove', event => {
    if (dismissed && !dismissed.parentElement?.contains(event.target) && !proof.contains(event.target)) dismissed = null;
  }, options);
  document.addEventListener('focusin', event => {
    if (!proof.contains(event.target)) hide();
  }, options);
  root.addEventListener('pointerdown', hide, options);
  document.addEventListener('scroll', () => {
    if (!proof.hidden) hide();
    else if (original) {
      clearTimeout(timer);
      timer = setTimeout(reveal, 110);
    }
  }, { ...options, capture: true, passive: true });
  window.addEventListener('resize', hide, options);
  window.addEventListener('blur', hide, options);
  mouse.addEventListener('change', hide, options);
  return () => {
    hide();
    events.abort();
    proof.remove();
  };
}

export function mountProductImageViewer(root) {
  if (!root || typeof HTMLDialogElement === 'undefined' || !HTMLDialogElement.prototype.showModal) return;

  const dialog = document.createElement('dialog');
  dialog.className = 'sos-image-viewer';
  dialog.setAttribute('aria-labelledby', 'sos-viewer-title');
  dialog.innerHTML = `
    <header class="sos-viewer-toolbar">
      <h2 id="sos-viewer-title"></h2>
      <button type="button" class="sos-viewer-zoom" aria-label="Zoom in">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 5.5 5.5M7 10h6"/><path class="sos-zoom-plus" d="M10 7v6"/></svg>
        <span>Zoom in</span>
      </button>
      <button type="button" class="sos-viewer-close" aria-label="Close screenshot" autofocus>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
      </button>
    </header>
    <div class="sos-viewer-stage" tabindex="0" role="region" aria-label="Screenshot">
      <div class="sos-viewer-mat"><img alt="" draggable="false"></div>
    </div>
    <p class="sos-viewer-message" role="status" hidden></p>`;
  document.body.append(dialog);
  const stage = dialog.querySelector('.sos-viewer-stage');
  const image = dialog.querySelector('img');
  const zoom = dialog.querySelector('.sos-viewer-zoom');
  const close = dialog.querySelector('.sos-viewer-close');
  const message = dialog.querySelector('.sos-viewer-message');
  let returnFocus;
  let fallback;
  let zoomed = false;

  function sizeImage() {
    if (!dialog.open || !image.naturalWidth || !stage.clientHeight) return;
    const fit = Math.min(stage.clientWidth / image.naturalWidth, stage.clientHeight / image.naturalHeight, 1);
    // Preserve letterboxing when fitted. Magnified pixels can be scrolled in both axes.
    const scale = zoomed ? Math.min(1, Math.max(fit * 2, 0.5)) : fit;
    image.style.width = Math.floor(image.naturalWidth * scale) + 'px';
    zoom.disabled = fit >= 1;
  }

  function setZoom(next) {
    zoomed = next;
    dialog.toggleAttribute('data-zoomed', next);
    const label = next ? 'Zoom out' : 'Zoom in';
    zoom.setAttribute('aria-label', label);
    zoom.querySelector('span').textContent = label;
    sizeImage();
  }

  function toggleZoom(event) {
    if (zoom.disabled || !image.naturalWidth) return;
    const bounds = image.getBoundingClientRect();
    const pointX = event.target === image ? (event.clientX - bounds.left) / bounds.width : 0.5;
    const pointY = event.target === image ? (event.clientY - bounds.top) / bounds.height : 0.5;
    setZoom(!zoomed);
    stage.scrollLeft = zoomed ? image.clientWidth * pointX - stage.clientWidth / 2 : 0;
    stage.scrollTop = zoomed ? image.clientHeight * pointY - stage.clientHeight / 2 : 0;
  }

  function open(event) {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const capture = event.target.closest(captureSelector);
    const link = event.target.closest('a');
    if (!capture || (link ? !link.matches(fullSizeSelector) : !event.target.closest('picture'))) return;
    const preview = capture.querySelector('picture img');
    const fullSize = link || visibleFullSizeLink(capture);
    if (!preview || !fullSize) return;
    event.preventDefault();
    returnFocus = fullSize;
    fallback = preview.currentSrc || preview.src;
    dialog.querySelector('h2').textContent = captureName(capture);
    image.alt = preview.alt;
    image.hidden = true;
    message.textContent = 'Loading screenshot…';
    message.hidden = false;
    dialog.showModal();
    document.documentElement.classList.add('sos-viewer-open');
    setZoom(false);
    zoom.disabled = true;
    image.src = fullSize.href;
  }

  image.addEventListener('load', () => {
    if (!dialog.open) return;
    image.hidden = false;
    message.hidden = true;
    sizeImage();
  });
  image.addEventListener('error', () => {
    if (!dialog.open) return;
    if (fallback && image.src !== fallback) {
      image.src = fallback;
      fallback = '';
      return;
    }
    image.hidden = true;
    zoom.disabled = true;
    message.textContent = 'This screenshot couldn’t load. Close it and try again.';
    message.hidden = false;
  });
  image.addEventListener('click', toggleZoom);
  zoom.addEventListener('click', toggleZoom);
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const first = zoom.disabled ? close : zoom;
    const from = event.shiftKey ? first : stage;
    if (document.activeElement !== from) return;
    event.preventDefault();
    (event.shiftKey ? stage : first).focus();
  });
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => {
    document.documentElement.classList.remove('sos-viewer-open');
    returnFocus?.focus({ preventScroll: true });
    image.removeAttribute('src');
  });
  const removeHoverPreview = mountHoverPreview(root);
  const observer = new ResizeObserver(sizeImage);
  observer.observe(stage);
  root.addEventListener('click', open);
  root.classList.add('sos-has-viewer');
  return () => {
    removeHoverPreview();
    root.removeEventListener('click', open);
    root.classList.remove('sos-has-viewer');
    observer.disconnect();
    if (dialog.open) dialog.close();
    document.documentElement.classList.remove('sos-viewer-open');
    dialog.remove();
  };
}
