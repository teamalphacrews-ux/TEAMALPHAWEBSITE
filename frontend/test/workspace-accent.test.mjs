import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import postcss from 'postcss';
import { STUDIO_COLOR_THEMES } from '../src/utils/studioColorThemes.js';

const themes = postcss.parse(readFileSync(new URL('../src/admin/studio-color-themes.css', import.meta.url), 'utf8'));

test('existing gold preferences select McLaren Orange without adding a seventh accent', () => {
  const orange = STUDIO_COLOR_THEMES.find(theme => theme.value === 'sahara-gold');
  assert.equal(orange?.label, 'McLaren Orange');
  assert.equal(STUDIO_COLOR_THEMES.filter(theme => theme.label === orange.label).length, 1);
  assert.equal(STUDIO_COLOR_THEMES.length, 6);
});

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

test('each custom accent shares one fill across display modes with mode-specific link and focus contrast', () => {
  for (const { value } of STUDIO_COLOR_THEMES.filter(item => item.value !== 'default')) {
    const modes = new Set();
    themes.walkRules(rule => {
      if (!rule.selector.includes(`[data-studio-color-theme="${value}"]`)) return;
      assert.ok(rule.selector.includes(`[data-studio-palette-preview="${value}"]`));
      const props = new Set(rule.nodes.map(node => node.prop));
      const dark = rule.selector.includes('data-studio-appearance="dark"');
      for (const prop of ['--palette-focus', '--palette-on-tint']) {
        assert.ok(props.has(prop), value + ' missing ' + prop);
      }
      for (const prop of ['--palette-accent', '--palette-on-accent', '--palette-sheen', '--palette-tail']) {
        assert.equal(props.has(prop), !dark, value + ' must define ' + prop + ' once for both modes');
      }
      modes.add(dark ? 'dark' : 'light');
    });
    assert.deepEqual(modes, new Set(['light', 'dark']), value);
  }
});

test('no display-mode selector replaces the gradient or any of its stops', () => {
  for (const sheet of [themes, ...['foundation', 'modules'].map(name =>
    postcss.parse(readFileSync(new URL(`../src/admin/vision/${name}.css`, import.meta.url), 'utf8'))
  )]) {
    sheet.walkRules(rule => {
      if (!/data-(studio-appearance=|studio-vision\]|vision-mode=)/.test(rule.selector)) return;
      rule.walkDecls(/^--(palette-(accent|sheen|tail|on-accent|gradient)|vision-gradient|studio-signature-gradient)$/, decl => {
        assert.fail(decl.prop + ' changed by ' + rule.selector);
      });
    });
  }
});

function luminance(rgb) {
  const [r, g, b] = rgb.map(byte => {
    const channel = byte / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test('all six workspace gradients keep their labels readable across the full blend', () => {
  const checked = new Set();
  themes.walkRules(rule => {
    const choice = rule.selector.match(/\[data-studio-palette-preview="([\w-]+)"\]/);
    if (!choice || !rule.selector.includes('[data-studio-color-theme="') || rule.selector.includes('data-studio-appearance')) return;
    const id = choice[1];
    const palette = Object.fromEntries(rule.nodes.map(({ prop, value }) => [prop, value]));
    const rgb = name => {
      const hex = palette['--palette-' + name];
      assert.match(hex, /^#[a-f0-9]{6}$/i, id + ' ' + name);
      return hex.slice(1).match(/../g).map(pair => parseInt(pair, 16));
    };
    const stops = ['sheen', 'accent', 'tail'].map(rgb);
    assert.equal(new Set(stops.map(String)).size, 3, id + ' needs distinct stops');
    const ink = luminance(rgb('on-accent'));
    for (const [from, to] of [[stops[0], stops[1]], [stops[1], stops[2]]]) {
      for (let step = 0; step <= 20; step++) {
        const fill = luminance(from.map((start, i) => start + (to[i] - start) * step / 20));
        const ratio = (Math.max(ink, fill) + 0.05) / (Math.min(ink, fill) + 0.05);
        assert.ok(ratio >= 4.5, id + ' has contrast ' + ratio);
      }
    }
    checked.add(id);
  });
  assert.deepEqual(checked, new Set(STUDIO_COLOR_THEMES.map(theme => theme.value)));
});
