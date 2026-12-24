import test from 'node:test';
import assert from 'node:assert/strict';
import { transformDeploymentHtml } from '../src/saas/releaseConfig.js';
import { installStudioBrowserTheme, studioAccountTheme } from '../src/utils/studioBrowserTheme.js';

function fakeDocument() {
  const attr = new Map(), css = new Map(), metaAttr = new Map([['content','#F6F3ED']]);
  const meta = { getAttribute: key => metaAttr.get(key) ?? null, setAttribute: (key,value) => metaAttr.set(key,value), removeAttribute: key => metaAttr.delete(key) };
  const viewportAttr = new Map([['content','width=device-width, initial-scale=1.0']]);
  const viewport = { getAttribute: key => viewportAttr.get(key), setAttribute: (key,value) => viewportAttr.set(key,value) };
  return { querySelector: selector => selector.includes('viewport') ? viewport : meta, documentElement: { style: { colorScheme: '', getPropertyValue: key => css.get(key) || '', setProperty: (key,value) => css.set(key,value), removeProperty: key => css.delete(key) }, setAttribute:(key,value)=>attr.set(key,value), removeAttribute:key=>attr.delete(key) }, meta, attr };
}
test('browser chrome tracks dark and light workspace themes and restores the public color', () => {
  const doc = fakeDocument();
  const restoreDark = installStudioBrowserTheme(doc, 'dark');
  assert.equal(doc.meta.getAttribute('content'), '#131416');
  assert.equal(doc.querySelector('meta[name="viewport"]').getAttribute('content'), 'width=device-width, initial-scale=1.0');
  assert.equal(doc.documentElement.style.colorScheme, 'dark');
  assert.equal(doc.attr.get('data-studio-browser-theme'), 'dark');
  restoreDark();
  assert.equal(doc.meta.getAttribute('content'), '#F6F3ED');
  assert.equal(doc.attr.has('data-studio-browser-theme'), false);
  const restoreLight = installStudioBrowserTheme(doc, 'light');
  assert.equal(doc.meta.getAttribute('content'), '#ffffff');
  restoreLight();
  assert.equal(doc.documentElement.style.getPropertyValue('--studio-browser-canvas'), '');
});

test('browser chrome uses the neutral workspace canvas across appearance changes', () => {
  const doc = fakeDocument();
  const root = doc.documentElement;
  const restoreLight = installStudioBrowserTheme(doc, 'light', { canvasColor: '#ffffff' });
  assert.equal(doc.meta.getAttribute('content'), '#ffffff');
  assert.equal(root.style.getPropertyValue('--studio-browser-canvas'), '#ffffff');
  assert.equal(root.style.colorScheme, 'light');

  restoreLight();
  const restoreDark = installStudioBrowserTheme(doc, 'dark', { canvasColor: '#000000' });
  assert.equal(doc.meta.getAttribute('content'), '#000000');
  assert.equal(root.style.getPropertyValue('--studio-browser-canvas'), '#000000');
  assert.equal(root.style.colorScheme, 'dark');

  restoreDark();
  assert.equal(doc.meta.getAttribute('content'), '#F6F3ED');
  assert.equal(root.style.getPropertyValue('--studio-browser-canvas'), '');
  assert.equal(root.style.colorScheme, '');
});

test('an unavailable palette or a public account surface uses the route color', () => {
  const doc = fakeDocument();
  const restoreDark = installStudioBrowserTheme(doc, 'dark', { canvasColor: '' });
  assert.equal(doc.meta.getAttribute('content'), '#131416');
  restoreDark();

  const restoreAuth = installStudioBrowserTheme(doc, 'product-auth', { canvasColor: '#e5eeed' });
  assert.equal(doc.meta.getAttribute('content'), '#000000');
  restoreAuth();
});

test('sign-in uses a white safe-area canvas rather than the public ivory theme, then restores it', () => {
  const doc = fakeDocument();
  const restore = installStudioBrowserTheme(doc, 'auth');
  assert.equal(doc.meta.getAttribute('content'), '#ffffff');
  assert.equal(doc.documentElement.style.getPropertyValue('--studio-browser-canvas'), '#ffffff');
  assert.equal(doc.documentElement.style.colorScheme, 'light');
  assert.equal(doc.attr.get('data-studio-browser-theme'), 'auth');
  restore();
  assert.equal(doc.meta.getAttribute('content'), '#F6F3ED');
  assert.equal(doc.attr.has('data-studio-browser-theme'), false);
});


test('commercial sign-in starts navy while legacy account pages retain the white theme', () => {
  const html = '<html><head><meta name="theme-color" content="#F6F3ED" /></head><body></body></html>';
  assert.equal(transformDeploymentHtml(html), html);
  const shell = transformDeploymentHtml(html, { VITE_STUDIO_DEPLOYMENT: 'commercial' });
  assert.match(shell, /<meta name="theme-color" content="#060b25"/);
  const commercial = fakeDocument();
  const release = installStudioBrowserTheme(commercial, 'vision');
  assert.equal(commercial.meta.getAttribute('content'), '#060b25');
  assert.equal(commercial.documentElement.style.colorScheme, 'dark');
  assert.match(commercial.querySelector('meta[name="viewport"]').getAttribute('content'), /viewport-fit=cover/);
  release();
  assert.equal(commercial.meta.getAttribute('content'), '#F6F3ED');
  for (const pathname of ['/studio-os/login', '/studio-os/login/', '/AUTH', '/auth/']) {
    const doc = fakeDocument();
    const restore = installStudioBrowserTheme(doc, studioAccountTheme(pathname));
    assert.equal(doc.meta.getAttribute('content'), '#ffffff');
    assert.equal(doc.documentElement.style.colorScheme, 'light');
    assert.equal(doc.documentElement.style.getPropertyValue('--studio-browser-canvas'), '#ffffff');
    assert.equal(doc.querySelector('meta[name="viewport"]').getAttribute('content'), 'width=device-width, initial-scale=1.0');
    restore();
    assert.equal(doc.meta.getAttribute('content'), '#F6F3ED');
  }
});

test('other commercial account routes keep their existing theme', () => {
  for (const path of ['/signup', '/join/token', '/invite/token', '/studio-os/auth/callback', '/studio-os/forgot-password', '/studio-os/reset-password']) {
    assert.equal(studioAccountTheme(path), 'product-auth');
  }
});

test('dark commercial account routes use a dark edge-to-edge canvas and restore the previous viewport', () => {
  const doc = fakeDocument();
  const viewport = doc.querySelector('meta[name="viewport"]');
  const previous = 'width=device-width, initial-scale=1.0, viewport-fit=contain';
  viewport.setAttribute('content', previous);
  const restore = installStudioBrowserTheme(doc, 'product-auth');
  assert.equal(doc.meta.getAttribute('content'), '#000000');
  assert.equal(doc.documentElement.style.colorScheme, 'dark');
  assert.equal(doc.documentElement.style.getPropertyValue('--studio-browser-canvas'), '#000000');
  assert.equal(viewport.getAttribute('content'), 'width=device-width, initial-scale=1.0, viewport-fit=cover');
  restore();
  assert.equal(viewport.getAttribute('content'), previous);
  assert.equal(doc.meta.getAttribute('content'), '#F6F3ED');
  assert.equal(doc.attr.has('data-studio-browser-theme'), false);
});

test('commercial workspace appearances retain safe-area access and restore the page viewport', () => {
  const doc = fakeDocument();
  const viewport = doc.querySelector('meta[name="viewport"]');
  for (const theme of ['vision', 'light', 'dark']) {
    const restore = installStudioBrowserTheme(doc, theme, { viewportCover: true });
    assert.equal(viewport.getAttribute('content'), 'width=device-width, initial-scale=1.0, viewport-fit=cover');
    restore();
    assert.equal(viewport.getAttribute('content'), 'width=device-width, initial-scale=1.0');
  }
});
