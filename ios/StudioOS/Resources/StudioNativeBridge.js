(() => {
  'use strict';
  if (window.top !== window || location.protocol !== 'https:' ||
      location.origin !== 'https://studioxos.com' || window.StudioOSNative?.available) return;
  const handler = window.webkit?.messageHandlers?.studioOS;
  if (!handler) return;
  let epoch = 0;
  let workspaceContext = null;
  const send = message => {
    try { return Promise.resolve(handler.postMessage(message)); }
    catch (error) { return Promise.reject(error); }
  };
  const encode = blob => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error('This file could not be read.'));
    reader.readAsDataURL(blob);
  });
  const showFailure = failure => {
    if (failure?.name !== 'AbortError') window.alert(failure?.message || 'This action could not be completed.');
  };
  async function saveFile(blob, filename = 'Studio-X-OS-file') {
    if (!(blob instanceof Blob) || blob.size > 50 * 1024 * 1024) throw new Error('Choose a file of 50 MB or less.');
    const id = crypto.randomUUID(), identity = epoch;
    try {
      await send({ type: 'documentStart', id, filename: String(filename), size: blob.size, mime: blob.type });
      for (let offset = 0, index = 0; offset < blob.size; offset += 192 * 1024, index++) {
        if (identity !== epoch) throw new DOMException('Your workspace changed. Download cancelled.', 'AbortError');
        const data = await encode(blob.slice(offset, offset + 192 * 1024));
        if (identity !== epoch) throw new DOMException('Your workspace changed. Download cancelled.', 'AbortError');
        await send({ type: 'documentChunk', id, index, data });
      }
      if (identity !== epoch) throw new DOMException('Your workspace changed. Download cancelled.', 'AbortError');
      await send({ type: 'documentEnd', id });
    } catch (error) {
      await send({ type: 'documentAbort', id }).catch(() => {});
      throw error;
    }
  }
  const loginPath = '/studio-os/login';
  const socialKey = 'studio-os-social-signin';
  const socialCode = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  let signingIn = false;
  async function signInWithGoogle() {
    if (signingIn || location.pathname !== loginPath || workspaceContext ||
        (navigator.userActivation && !navigator.userActivation.isActive)) {
      throw new Error('Tap Continue with Google on the sign-in screen.');
    }
    const identity = epoch;
    const started = Date.now();
    signingIn = true;
    try {
      sessionStorage.removeItem(socialKey);
      const result = await send({ type: 'googleSignIn' });
      if (epoch !== identity || workspaceContext || location.pathname !== loginPath ||
          !socialCode(result?.browserProof) || !socialCode(result?.ticket)) {
        throw new Error('Google sign-in could not be verified. Please try again.');
      }
      if (Date.now() - started >= 600000) throw new Error('Google sign-in expired. Please start again.');
      // Use the existing one-time exchange in this same tab. The proof and
      // ticket stay out of the URL, browser history and the Google session.
      sessionStorage.setItem(socialKey, JSON.stringify({
        browserProof: result.browserProof, ticket: result.ticket,
        purpose: 'login', provider: 'google', createdAt: started,
      }));
      location.replace('/studio-os/auth/callback');
    } catch (error) {
      signingIn = false;
      try { sessionStorage.removeItem(socialKey); } catch { /* Storage unavailable. */ }
      throw error;
    }
  }
  Object.defineProperty(window, 'StudioOSNative', { value: Object.freeze({
    available: true,
    platform: 'ios',
    signInWithGoogle,
    saveFile,
    deviceStatus() { return send({type:'deviceStatus'}); },
    setPrivacyLock(enabled) { return typeof enabled==='boolean'?send({type:'privacyLock',enabled}):Promise.reject(new TypeError('Choose a valid privacy setting.')); },
    disconnectNotifications() { return send({type:'disconnectNotifications'}); },
    requestNotifications() { return send({type:'requestNotifications'}); },
    async openConnectionSettings(service) {
      if (!workspaceContext || !navigator.userActivation?.isActive || !['gmail', 'drive'].includes(service)) {
        throw new Error('Tap the connection button in your signed-in workspace.');
      }
      return send({ type: 'connectionSettings', service });
    },
    openSystemSettings() { return send({type:'openSystemSettings'}); },
    setWorkspaceContext(value) {
      const userId=String(value?.userId||''),workspaceKey=String(value?.workspaceKey||'');
      if(!/^[a-f\d]{24}$/i.test(userId)||!(workspaceKey==='legacy'||/^[a-f\d]{24}$/i.test(workspaceKey)))return Promise.reject(new TypeError('A signed-in studio is required.'));
      const nextContext = userId + ':' + workspaceKey;
      if (workspaceContext !== nextContext) {
        epoch++;
        if (workspaceContext !== null) void send({type:'contextChanged'}).catch(() => {});
        workspaceContext = nextContext;
      }
      return send({type:'workspaceContext',userId,workspaceKey});
    },
    contextChanged() { epoch++; workspaceContext = null; void send({ type: 'contextChanged' }).catch(() => {}); },
  }), configurable: false });
  // Older web releases can still offer browser-only identity providers.
  function matchWebControls() {
    if (!document.head || !document.createElement || document.getElementById?.('studio-mobile-presentation')) return;
    const style = document.createElement('style');
    style.id = 'studio-mobile-presentation';
    style.textContent = `
      .xh-account[data-entry="login"] :is(.xh-create-studio,a[href^="/signup"]),
      .xh-account[data-entry="login"] .saas-social-auth:not([data-studio-native-google]),
      .saas-social-auth:not([data-studio-native-google]) + .saas-auth-divider { display:none !important; }
      #studio-ios-login .saas-social-button { width: 100%; min-height: 48px; }
      .xh-account :is(#studio-ios-login, [data-studio-native-google]) .saas-error {
        color: var(--entry-error, inherit); background: transparent; border: 0;
        margin: 8px 0 0; padding: 0; line-height: 1.5;
      }
      #studio-ios-login [role="alert"]:empty { display: none; }

      /* WebKit already reports the home gesture area. Use it once, for both
         the workspace and the More portal, and reserve the same scroll tail. */
      html[data-studio-native=ios]:not([data-studio-keyboard]):has(#sx-workspace-shell.studio-native-phone:not(.studio-focus-mode)) {
        --workspace-dock-lift: 0px;
        --workspace-dock-safe: max(12px, var(--studio-native-bottom, 0px), env(safe-area-inset-bottom, 0px));
      }
      /* Scroll direction must not move the hit targets or animate grid layout. */
      html[data-studio-native=ios] .studio-mobile-navigation.studio-phone-dock {
        --dock-height: clamp(54px, 15vw, 60px) !important;
        width: min(100%, calc((var(--dock-tab-count) + 1) * 64px + var(--dock-gap) + 8px)) !important;
        transition-property: transform, opacity !important;
      }
      /* Keep the rim, highlight and gradients. Avoid repeatedly sampling the
         scrolling page through three overlapping fixed backdrop filters. */
      html[data-studio-native=ios] :is(.studio-phone-dock, .sx-dir-rail)::before,
      html[data-studio-native=ios] .studio-phone-dock::after,
      html[data-studio-native=ios] .sx-dir-pages::before,
      html[data-studio-native=ios] #sx-workspace-shell.studio-native-phone .studio-topbar,
      html[data-studio-native=ios] #sx-workspace-shell.studio-native-phone .studio-iphone-navigation::before {
        -webkit-backdrop-filter: none !important;
        backdrop-filter: none !important;
      }
      html[data-studio-native=ios] #sx-workspace-shell .studio-phone-dock {
        --dock-glass: color-mix(in srgb, var(--dock-surface) 98%, transparent) !important;
      }
      html[data-studio-native=ios] #sx-workspace-shell.studio-native-phone .studio-iphone-navigation::before {
        content: "";
        position: absolute;
        inset: -22px calc(-1 * max(16px, env(safe-area-inset-right, 0px))) calc(-1 * var(--workspace-dock-clearance, 0px)) calc(-1 * max(16px, env(safe-area-inset-left, 0px)));
        margin: 0;
        -webkit-mask-image: none;
        mask-image: none;
        background: linear-gradient(transparent, color-mix(in srgb, var(--vision-canvas) 87%, transparent) 44px, var(--vision-canvas) 78px);
      }
      html[data-studio-native=ios] .studio-iphone-more-overlay .studio-more-scrim::before {
        content: "";
        position: absolute;
        inset: 0 0 auto;
        height: 90px;
        pointer-events: none;
        background: linear-gradient(var(--vision-menu), transparent);
      }
      @media (forced-colors: active) {
        html[data-studio-native=ios] #sx-workspace-shell.studio-native-phone .studio-iphone-navigation::before { content: none; }
      }
      @media (prefers-reduced-motion: no-preference) {
        html[data-studio-native=ios]:not([data-studio-motion=reduced]) #sx-workspace-shell.studio-native-phone .studio-title-glyph {
          animation-duration: 360ms;
          animation-delay: calc(var(--glyph-delay, 0ms) * .4);
        }
      }
    `;
    document.head.appendChild(style);
  }
  const decorate = () => {
    matchWebControls();
    document.documentElement?.setAttribute('data-studio-native', 'ios');
    let viewport = document.querySelector('meta[name="viewport"]');
    if (!viewport && document.head) {
      viewport = document.createElement('meta'); viewport.name = 'viewport'; document.head.appendChild(viewport);
    }
    if (viewport && !viewport.content.includes('viewport-fit')) viewport.content = (viewport.content || 'width=device-width, initial-scale=1') + ', viewport-fit=cover';
  };
  // Compatibility with the hosted login from before the native button was
  // added. Prefer the React implementation as soon as it is deployed.
  function installLegacyLogin() {
    if (typeof MutationObserver === 'undefined' || !document.body) return;
    const sync = () => {
      if (location.pathname !== loginPath) {
        observer?.disconnect();
        return;
      }
      const container = document.querySelector('.xh-account[data-entry="login"] .xh-account-body');
      const previous = document.getElementById('studio-ios-login');
      if (!container) { previous?.remove(); return; }
      if (container.querySelector('[data-studio-ios-login], [data-studio-native-google]')) {
        previous?.remove();
        observer?.disconnect();
        return;
      }
      if (previous || !container.querySelector('form')) return;
      const block = document.createElement('div');
      block.id = 'studio-ios-login';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'saas-social-button is-google';
      const icon = document.createElement('img');
      icon.src = '/assets/studio-x-os/google-signin-g-80.png';
      icon.width = icon.height = 20;
      icon.alt = '';
      icon.onerror = () => icon.remove();
      const title = document.createElement('span');
      title.textContent = 'Continue with Google';
      button.append(icon, title);
      const message = document.createElement('p');
      message.className = 'saas-error';
      message.setAttribute('role', 'alert');
      const divider = document.createElement('div');
      divider.className = 'saas-auth-divider';
      const label = document.createElement('span');
      label.textContent = 'or sign in with email';
      divider.append(label);
      button.addEventListener('click', async () => {
        if (signingIn || container.querySelector('form fieldset:disabled, form [aria-busy="true"]')) return;
        const controls = Array.from(container.children).filter(node => node !== block && !node.inert);
        button.disabled = true;
        button.setAttribute('aria-busy', 'true');
        title.textContent = 'Opening Google…';
        message.textContent = '';
        controls.forEach(node => { node.inert = true; });
        try { await signInWithGoogle(); }
        catch (error) {
          message.textContent = error?.message || 'Google sign-in could not open. Please try again.';
          controls.forEach(node => { node.inert = false; });
          title.textContent = 'Continue with Google';
          button.disabled = false;
          button.removeAttribute('aria-busy');
        }
      });
      block.append(button, message, divider);
      container.prepend(block);
    };
    let observer;
    const watch = () => {
      observer?.disconnect();
      if (location.pathname === loginPath) {
        observer = new MutationObserver(sync);
        observer.observe(document.body, { childList: true, subtree: true });
        sync();
      }
    };
    watch();
    window.addEventListener('pageshow', watch);
    window.addEventListener('popstate', watch);
  }
  document.addEventListener('DOMContentLoaded', installLegacyLogin, { once: true });
  decorate();
  document.addEventListener('DOMContentLoaded', decorate, { once: true });
  // A document-start script can run before <html> exists. Observe only theme
  // attributes, including a switch to Device with no visible color change.
  function watchAppearance() {
    const root = document.documentElement;
    if (!root || typeof MutationObserver === 'undefined') return;
    let lastMode, shell;
    const sync = () => {
      const workspace = document.getElementById('sx-workspace-shell');
      if (shell !== workspace) {
        preference.disconnect();
        shell = workspace;
        if (shell) preference.observe(shell, { attributeFilter: ['data-studio-theme'] });
      }
      const choice = shell?.getAttribute('data-studio-theme');
      const vision = root.getAttribute('data-vision-mode');
      const resolved = root.getAttribute('data-studio-appearance') || vision;
      let mode = 'system';
      if (choice !== 'system') {
        if (vision === 'vision') mode = shell ? 'vision' : 'loginVision';
        else if (resolved === 'dark') mode = shell ? 'dark' : 'loginDark';
        else if (resolved === 'light') mode = 'light';
      }
      if (mode === lastMode) return;
      lastMode = mode;
      void send({ type: 'appearance', mode }).catch(() => { lastMode = undefined; });
    };
    const preference = new MutationObserver(sync);
    new MutationObserver(sync).observe(root, { attributeFilter: ['data-studio-appearance', 'data-vision-mode'] });
    sync();
  }
  document.addEventListener('DOMContentLoaded', watchAppearance, { once: true });
  document.addEventListener('click', event => {
    const link = event.target?.closest?.('a[download]');
    if (!link || !link.href.startsWith('blob:')) return;
    let source;
    try { source = new URL(link.href.slice(5)); } catch { return; }
    if (source.origin !== location.origin) return;
    const identity = epoch;
    event.preventDefault();
    const filename = link.download || 'Studio-X-OS-file';
    void fetch(link.href).then(result => {
      if (!result.ok) throw new Error('This download is unavailable. Please retry.');
      return result.blob();
    }).then(blob => {
      if (identity !== epoch) throw new DOMException('Your workspace changed. Download cancelled.', 'AbortError');
      return saveFile(blob, filename);
    }).catch(showFailure);
  }, true);
  window.print = () => { void send({ type: 'print' }).catch(showFailure); };
  try {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: value => !!value && !value.files?.length && !!(value.url || value.text || value.title) });
    Object.defineProperty(navigator, 'share', { configurable: true, value: value => {
      if (!value || value.files?.length) return Promise.reject(new TypeError('Share a link or text from this screen.'));
      if (navigator.userActivation && !navigator.userActivation.isActive) return Promise.reject(new DOMException('Tap Share to continue.', 'NotAllowedError'));
      return send({ type: 'share', title: String(value.title || ''), text: String(value.text || ''), url: String(value.url || '') }).then(() => undefined);
    } });
  } catch { /* Existing browser sharing remains available if these properties are fixed. */ }
})();
