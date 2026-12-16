import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import postcss from 'postcss';
import { STUDIO_COLOR_THEMES } from '../src/utils/studioColorThemes.js';

const themes = postcss.parse(readFileSync(new URL('../src/admin/studio-color-themes.css', import.meta.url), 'utf8'));

test('choosing a workspace accent leaves display-mode and status colors alone', () => {
  const protectedTokens = [
    'studio-canvas', 'studio-surface', 'studio-surface-2', 'studio-text', 'studio-muted',
    'studio-border', 'studio-control-border', 'studio-selected', 'studio-hover',
    'studio-glass-bg', 'studio-glass-elevated', 'studio-glass-strong', 'studio-glass-border',
    'studio-field-surface', 'studio-field-border', 'studio-nav-surface', 'studio-nav-active',
    'studio-success-ink', 'studio-danger-ink', 'studio-warning-ink', 'studio-warning-surface',
    'desk-panel', 'desk-control', 'desk-ink', 'desk-line', 'desk-well', 'desk-selected',
    'palette-surface', 'palette-raised', 'palette-border', 'palette-ink', 'palette-muted', 'palette-selection',
  ];
  themes.walkRules(rule => {
    if (!rule.selector.includes('data-studio-color-theme')) return;
    rule.walkDecls(decl => {
      assert.ok(!protectedTokens.includes(decl.prop.slice(2)), decl.prop + ' overridden by ' + rule.selector);
    });
  });
});

test('each custom accent supplies matching foreground and fill colors for its preview and workspace in both modes', () => {
  for (const { value } of STUDIO_COLOR_THEMES.filter(item => item.value !== 'default')) {
    const modes = new Set();
    themes.walkRules(rule => {
      if (!rule.selector.includes(`[data-studio-color-theme="${value}"]`)) return;
      assert.ok(rule.selector.includes(`[data-studio-palette-preview="${value}"]`));
      const props = new Set(rule.nodes.map(node => node.prop));
      for (const prop of ['--palette-accent', '--palette-on-accent', '--palette-sheen', '--palette-focus']) {
        assert.ok(props.has(prop), value + ' missing ' + prop);
      }
      modes.add(rule.selector.includes('data-studio-appearance="dark"') ? 'dark' : 'light');
    });
    assert.deepEqual(modes, new Set(['light', 'dark']), value);
  }
});
