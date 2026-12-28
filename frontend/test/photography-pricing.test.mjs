import test from 'node:test';
import assert from 'node:assert/strict';
import { estimatePackage, pricingFields } from '../commercial-homepage/pricingMath.mjs';
import { studioSearchPages, studioSitemap } from '../commercial-homepage/search.mjs';

const example = Object.fromEntries(pricingFields.map(([id, , value]) => [id, value]));
const emptyCosts = Object.fromEntries(pricingFields.map(([id]) => [id, '0']));

test('example prices and the worked calculation match down to the paisa', () => {
  for (const price of ['150000', '₹1,50,000', '150,000.00']) {
    assert.deepEqual(estimatePackage({ ...example, price }), {
      price: 15_000_000, total: 10_500_000, profit: 4_500_000, margin: 30, target: 15_000_000,
    });
  }
});

test('small costs are exact and the target price rounds up to meet the margin', () => {
  assert.deepEqual(estimatePackage({ ...emptyCosts, price: '0.03', album: '0.01', margin: '50.01' }), {
    price: 3, total: 1, profit: 2, margin: 66.67, target: 3,
  });
  const maximum = Object.fromEntries(pricingFields.map(([id]) => [id, id === 'margin' ? '99.99' : '9,99,99,999.99']));
  assert.equal(estimatePackage(maximum).target, 599_999_999_940_000);
});

test('zero costs and negative profits are distinct from invalid inputs', () => {
  assert.equal(estimatePackage({ ...emptyCosts, price: '123' }).margin, 100);
  assert.deepEqual(estimatePackage({ ...example, price: '70000', margin: '0' }), {
    price: 7_000_000, total: 10_500_000, profit: -3_500_000, margin: -50, target: 10_500_000,
  });
  for (const input of ['', '0.123', '-2', '10,00', '1e5', '100000000', 'NaN', '1 2', undefined]) {
    assert.ok(estimatePackage({ ...example, owner: input }).errors.owner);
  }
  for (const margin of ['100', '99.999', '-1', '10,25', '', '₹30']) {
    assert.ok(estimatePackage({ ...example, margin }).errors.margin);
  }
  assert.ok(estimatePackage(emptyCosts).errors.price);
});

test('the calculator has its own public URL, accessible fields and a static worked example', () => {
  const route = studioSearchPages.routes.find(item => item.path === '/photography-pricing-calculator');
  assert.equal(route.template, 'workflow');
  assert.ok(studioSitemap().includes('https://studioxos.com' + route.path));
  assert.match(route.content, /₹45,000 before tax/);
  assert.match(route.content, /href="\/photography-quotations-invoices"/);
  assert.doesNotMatch(route.content, /<form|<iframe/);
  for (const [id] of pricingFields) {
    assert.ok(route.content.includes('for="price-' + id + '"'));
    assert.ok(route.content.includes('aria-describedby="price-' + id + '-error"'));
  }
});
