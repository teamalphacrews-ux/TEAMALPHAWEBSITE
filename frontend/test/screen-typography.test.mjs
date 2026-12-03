import test from 'node:test';
import assert from 'node:assert/strict';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import { scaleTypographyCss } from '../styles/screenTypography.js';

const scale = 'var(--sx-screen-type-scale, 1)';

test('scales authored sizes, including shorthand and fluid sizes, once', () => {
  const css = '.card{font:600 clamp(16px,3vw,2rem)/1.4 "Studio Sans";font-size:var(--heading, 16px)!important;padding:2rem;min-height:44px}';
  const result = scaleTypographyCss(css);
  const [font, size, padding, height] = postcss.parse(result).first.nodes;
  assert.equal(font.value, `600 calc(clamp(16px,3vw,2rem) * ${scale})/1.4 "Studio Sans"`);
  assert.equal(size.value, `calc(var(--heading, 16px) * ${scale})`);
  assert.ok(size.important);
  assert.equal(padding.value, '2rem');
  assert.equal(height.value, '44px');
  assert.equal(scaleTypographyCss(result), result);
});

test('inherits relative text sizes without shrinking the root or scaling line heights', () => {
  const unchanged = 'html{font-size:16px}small{font-size:80%}label{font:inherit}b{font:600 1em/24px Arial}';
  assert.equal(scaleTypographyCss(unchanged), unchanged);
  const [size] = postcss.parse(scaleTypographyCss('.field{font-size:max(16px, 1em)}')).first.nodes;
  assert.equal(size.value, `max(calc(16px * ${scale}), 1em)`);
});

test('scales Tailwind-generated utilities and @apply declarations through the configured pipeline', async () => {
  const { default: config } = await import('../postcss.config.js');
  const input = '@tailwind utilities; .target { @apply text-sm; }';
  const plugins = config.plugins.map(plugin => plugin.postcssPlugin === 'tailwindcss'
    ? tailwindcss({ content: [{ raw: '<p class="text-sm">' }] }) : plugin);
  const { css } = await postcss(plugins).process(input, { from: undefined });
  const selectors = new Set();
  postcss.parse(css).walkRules(rule => {
    if (rule.selector === '.text-sm' || rule.selector === '.target') {
      rule.walkDecls('font-size', decl => {
        assert.equal(decl.value, `calc(0.875rem * ${scale})`);
        selectors.add(rule.selector);
      });
    }
  });
  assert.deepEqual([...selectors].sort(), ['.target', '.text-sm']);
});
