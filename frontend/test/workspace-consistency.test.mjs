import assert from 'node:assert/strict';
import test from 'node:test';
import postcss from 'postcss';
import { workspaceRhythm } from '../styles/workspaceRhythm.js';
import { screenTypography } from '../styles/screenTypography.js';
import { isFirstInvalid } from '../src/admin/components/common/fieldValidation.js';
import { documentMoney } from '../src/admin/utils/documentMoney.js';

function transform(css, from = 'src/admin/fixture.css') {
  return postcss([workspaceRhythm(), screenTypography()]).process(css, { from }).css;
}

test('commercial caption sizes keep the original fallback and scale exactly once', () => {
  const output = transform('.note{font-size:11px;line-height:1.2;font:600 .625rem/1.1 Urbanist}');
  const [size, leading, font] = postcss.parse(output).first.nodes;
  assert.equal(size.value, 'calc(var(--sx-caption-size, 11px) * var(--sx-screen-type-scale, 1))');
  assert.equal(leading.value, 'var(--sx-compact-leading, 1.2)');
  assert.equal(font.value, '600 calc(var(--sx-caption-size, .625rem) * var(--sx-screen-type-scale, 1))/var(--sx-compact-leading, 1.1) Urbanist');
  assert.equal(transform(output), output);
});

test('spacing maps fixed row and column gaps without rewriting other geometry', () => {
  const input = '.row{gap:6px 13px;row-gap:.625rem;column-gap:2px;grid-gap:0 20px;padding:6px 13px}';
  const output = transform(input);
  assert.deepEqual(postcss.parse(output).first.nodes.map(n => n.value), [
    'var(--sx-gap-2, 6px) var(--sx-gap-3, 13px)',
    'var(--sx-gap-3, .625rem)',
    'var(--sx-gap-1, 2px)',
    '0 20px',
    '6px 13px',
  ]);
  assert.equal(transform(output), output);
});

test('variable spacing, fluid dimensions, relative type and custom properties stay authored', () => {
  const css = '.row{--gap:6px;gap:var(--gap) clamp(8px,1vw,20px);row-gap:1em;column-gap:5%;font-size:1em;line-height:1.5}';
  assert.equal(transform(css), css);
  const external = '.row{gap:7px;line-height:1.1}';
  assert.equal(transform(external, 'vendor/fixture.css'), external);
});

test('read-only or valid fields do not steal focus from the first invalid editor field', () => {
  const elements = [false, true, true, true].map((willValidate, index) => ({
    willValidate, validity: { valid: index === 1 },
  }));
  for (const field of elements) field.form = { elements };
  assert.equal(isFirstInvalid(elements[2]), true);
  assert.equal(isFirstInvalid(elements[3]), false);
  elements[2].validity.valid = true;
  assert.equal(isFirstInvalid(elements[3]), true);
  assert.equal(isFirstInvalid({ form: null }), true);
});

test('quote and invoice display grouping and paise consistently', () => {
  assert.equal(documentMoney(159300), '₹1,59,300.00');
  assert.equal(documentMoney('47790.5'), '₹47,790.50');
  assert.equal(documentMoney(0), '₹0.00');
});
