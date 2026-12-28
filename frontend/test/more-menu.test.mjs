import test from 'node:test';
import assert from 'node:assert/strict';
import { moreMenuSections } from '../src/utils/sidebarOrder.js';
import { currentMenuCard, matchesMenuView, menuCards, menuLayout, pagePull, swipeStep, wrapIndex } from '../src/admin/components/common/moreMenuModel.js';

test('only the right-side menu and dial can be restored', () => {
  assert.equal(menuLayout('dial'), 'dial');
  for (const value of ['directory', 'collage', 'index', 'deck', 'prism', 'unknown', '', null, undefined]) {
    assert.equal(menuLayout(value), 'directory');
  }
});

test('sections wrap in both directions without duplicating destinations', () => {
  for (const count of [1, 2, 3, 4, 6, 7]) {
    assert.equal(wrapIndex(-1, count), count - 1);
    assert.equal(wrapIndex(count, count), 0);
    for (const pos of [-15, -1, 0, count - 1, 22]) {
      const stops = Array.from({ length: count }, (_, i) => wrapIndex(pos + i, count));
      assert.equal(new Set(stops).size, count);
      assert.ok(stops.every(stop => stop >= 0 && stop < count));
    }
  }
});

test('a short flick advances one card, a slow nudge snaps back', () => {
  assert.equal(swipeStep(0, 220, 50), 0);
  assert.equal(swipeStep(-10, 220, 40), 0);
  assert.equal(swipeStep(-26, 220, 120), -1);
  assert.equal(swipeStep(26, 220, 400), 0);
  assert.equal(swipeStep(55, 220, 500), 1);
  assert.equal(swipeStep(-460, 220, 500), -1);
});

test('recent release motion distinguishes a flick after a hold from a reversed swipe', () => {
  for (const sign of [1, -1]) {
    assert.equal(swipeStep(28 * sign, 220, 820, .5 * sign), sign);
    assert.equal(swipeStep(28 * sign, 220, 820, 0), 0);
    assert.equal(swipeStep(70 * sign, 220, 300, -.45 * sign), 0);
    assert.equal(swipeStep(70 * sign, 220, 300, -.05 * sign), sign);
    assert.equal(swipeStep(16 * sign, 220, 40, 1 * sign), 0);
  }
});

test('drag follows one card of travel and resists only unavailable directions', () => {
  assert.equal(pagePull(100, 200, 0, 1), 0);
  assert.equal(pagePull(100, 200, 0, 2), .5);
  assert.equal(pagePull(-100, 200, 1, 2), -.5);
  assert.ok(pagePull(-100, 200, 0, 2) > -.16 && pagePull(-100, 200, 0, 2) < 0);
  assert.ok(pagePull(100, 200, 1, 2) < .16 && pagePull(100, 200, 1, 2) > 0);
  assert.equal(pagePull(-200, 200, 0, 3), -1);
  assert.equal(pagePull(600, 200, 2, 3), 1);
  assert.equal(pagePull(180, 360, 1, 6), .5);
  assert.equal(pagePull(-165, 660, 2, 6), -.25);
});

const page = (name, path) => ({ name, path: '/admin/' + path });
const crm = page('Enquiries', 'crm');
const contacts = page('Contacts', 'contacts');
const projects = page('Projects', 'studio-projects');
const finance = page('Finance', 'finance');
const quotes = page('Quotations', 'quotations');
const invoices = page('Invoices', 'invoices');
const sections = [
  { id: 'workspace', items: [crm, contacts, projects] },
  { id: 'billing', label: 'Billing & payments', items: [quotes, invoices, finance] },
];

test('both menus show the same authorized destinations after dock changes', () => {
  for (const dock of [[projects], [finance], [projects, finance]]) {
    const cards = menuCards(moreMenuSections(sections, dock), {}, '/admin');
    assert.deepEqual(cards.filter(card => card.path).map(card => card.path),
      sections[0].items.filter(item => !dock.includes(item)).map(item => item.path));
    assert.deepEqual(cards.at(-1).links, dock.includes(finance) ? [quotes, invoices] : [quotes, invoices, finance]);
  }
});

test('the selected section survives switching layouts and reordering', () => {
  const menu = moreMenuSections(sections, [finance]);
  const cards = menuCards(menu, {}, '/admin/invoices');
  const selected = currentMenuCard(cards, contacts.path);
  assert.equal(selected.path, contacts.path);
  const reordered = menuCards(menu, { sidebarSort: 'custom', sidebarOrder: [contacts.path] }, '/admin/invoices');
  assert.equal(currentMenuCard(reordered, selected.key), reordered[0]);
  assert.equal(currentMenuCard(cards, null).currentPage, invoices);
  assert.equal(currentMenuCard(cards, '/removed').currentPage, invoices);
});

test('both layouts default to Studio when available and handle limited access', () => {
  const studio = { id: 'studio', key: 'studio' };
  const cards = [{ key: 'only' }, studio];
  assert.equal(currentMenuCard(cards, null), studio);
  assert.equal(currentMenuCard(cards.slice(0, 1), studio.key), cards[0]);
  assert.equal(currentMenuCard(menuCards([], {}, '/admin'), null), undefined);
});

test('the full register and its matching shortcut do not both appear active', () => {
  const cards = menuCards(moreMenuSections(sections, [finance]), {}, '/admin');
  for (const card of cards.filter(item => item.path)) {
    const targets = [card, ...card.links];
    for (const target of targets) {
      const params = new URLSearchParams(target.query);
      params.set('page', '2');
      assert.deepEqual(targets.filter(item => matchesMenuView(item, params)), [target]);
    }
  }
});

test('Organize moves both groups and their authorized pages, preserving the current route', () => {
  const menu = moreMenuSections(sections, [projects]);
  const order = ['/admin/more-group-billing', invoices.path, '/admin/missing', quotes.path, contacts.path];
  const cards = menuCards(menu, { sidebarSort: 'custom', sidebarOrder: order }, '/admin/invoices/edit');
  assert.deepEqual(cards.map(c => c.key), ['/admin/more-group-billing', contacts.path, crm.path]);
  assert.deepEqual(cards[0].links, [invoices, quotes, finance]);
  assert.equal(cards[0].currentPage, invoices);
  assert.deepEqual(menuCards(moreMenuSections(sections, [finance]), {}, '/admin').at(-1).links, [quotes, invoices]);
});

test('filters only target their parent register and leave the original card destination intact', () => {
  const cards = menuCards(moreMenuSections(sections, [finance]), {}, crm.path);
  assert.equal(cards[0].currentPage, crm);
  for (const [index, filters] of [
    ['?stage=Active', '?stage=Attention', '?stage=Follow-up', '?stage=Meeting'],
    ['?type=Client', '?type=Lead', '?type=Other', '?view=list'],
    ['?status=Pinned', '?status=Booked', '?status=Completed', '?view=timeline'],
  ].entries()) {
    assert.equal(cards[index].path, sections[0].items[index].path);
    assert.ok(cards[index].links.every(item => item.path === cards[index].path));
    assert.deepEqual(cards[index].links.map(item => item.query), filters);
  }
});
