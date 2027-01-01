import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';

// Friday in the studio, still Thursday in UTC. Keep the clock local to the JSX sandbox.
const now = new Date('2026-12-31T18:45:00Z');
const timezone = 'Asia/Kolkata';
class StudioClock extends Date {
  constructor(...args) { super(...(args.length ? args : [now.getTime()])); }
  static now() { return now.getTime(); }
}

function component(name, imports = {}, globals = {}) {
  const file = new URL('../src/admin/components/overview/' + name + '.jsx', import.meta.url);
  const require = createRequire(file);
  const mocks = {
    '../../../context/AuthContext': { useAuth: () => ({}) },
    '../operations/operationsUtils': {},
    '../common/workspaceMotion': { isIOSWorkspace: () => false },
    '../common/StudioAppIcon': () => null,
    ...imports,
  };
  const { code } = transformSync(readFileSync(file, 'utf8'), { loader: 'jsx', jsx: 'automatic', format: 'cjs' });
  const module = { exports: {} };
  runInNewContext(code, { ...globals, module, Date: StudioClock, require: key => key.endsWith('.css') ? {} : mocks[key] ?? require(key) });
  return module.exports;
}

const Schedule = component('OverviewDaySchedule').default;
const NextActions = component('OverviewNextActions').default;
const shoot = { _id: 'shoot#2', title: 'Reception', start: '2026-12-31T18:40Z', end: '2026-12-31T19:15Z' };
const events = [shoot, { _id: 'travel', title: 'Travel', allDay: true, startDate: '2026-12-29', endDateExclusive: '2026-12-30' }];
const render = (view, props) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(view, { timezone, now, ...props })));
const destinations = html => [...html.matchAll(/href="([^"]+)"/g)].map(match => match[1].replaceAll('&amp;', '&'));
const shootLink = '/admin/calendar?event=shoot%232&returnTo=%2Fadmin';

test('both phone schedules show the studio week with the correct selected date and event markers', () => {
  for (const compact of [true, false]) {
    const html = render(Schedule, { phone: true, compact, calendarResult: { events } });
    const days = [...html.matchAll(/<button\b([^>]*)>(.*?)<\/button>/gs)]
      .map(([, attrs, body]) => ({ attrs, date: body.match(/datetime="([^"]+)"/i)?.[1] }))
      .filter(day => day.date);
    assert.deepEqual(days.map(day => day.date), ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
    const marked = attribute => days.filter(day => day.attrs.includes(attribute)).map(day => day.date);
    assert.deepEqual(marked('aria-current="date"'), ['2027-01-01']);
    assert.deepEqual(marked('aria-pressed="true"'), ['2027-01-01']);
    assert.deepEqual(marked('events scheduled'), ['2026-12-29', '2027-01-01']);
    assert.deepEqual(destinations(html), [shootLink, '/admin/calendar']);
  }
});

test('calendar failures do not present stale event markers or event links', () => {
  const html = render(Schedule, { phone: true, calendarResult: { events, error: true } });
  assert.match(html, /role="alert"/);
  assert.doesNotMatch(html, /events scheduled|event=shoot/);
});

test('desktop schedules retain the event and day controls without the phone week', () => {
  for (const compact of [true, false]) {
    const html = render(Schedule, { compact, calendarResult: { events } });
    assert.doesNotMatch(html, /aria-label="Schedule dates"/);
    assert.match(html, /Previous schedule day/);
    assert.match(html, /Next schedule day/);
    assert.deepEqual(destinations(html), [shootLink, '/admin/calendar']);
  }
});

test('phone action navigation and desktop disclosure open the same three priority records', () => {
  const overview = {
    upcomingEvents: [shoot],
    actionQueue: [{ _id: 'edit+1', title: 'Album edit', status: 'pending', dueDate: '2027-01-01' }],
    recentEnquiries: [{ _id: 'lead&4', name: 'Mira', status: 'New', followUpDate: '2027-01-01' }],
    draftInvoices: [{ _id: 'draft', clientName: 'Mira' }],
  };
  const phone = render(NextActions, { compact: true, overview });
  const desktop = render(NextActions, { overview });
  assert.deepEqual(destinations(phone), [shootLink, '/admin/crm?lead=lead%264&returnTo=%2Fadmin', '/admin/post-production?task=edit%2B1']);
  assert.deepEqual(destinations(desktop), destinations(phone));
  assert.match(phone, /Previous action/);
  assert.match(phone, /Next action/);
  assert.doesNotMatch(desktop, /Next action/);
  assert.match(desktop, /<summary\b/);
});

test('single and empty phone actions omit paging and respect enquiry creation access', () => {
  const single = render(NextActions, { compact: true, overview: { draftInvoices: [{ _id: 'draft/1', clientName: 'Mira' }] } });
  assert.deepEqual(destinations(single), ['/admin/invoices/draft%2F1']);
  assert.doesNotMatch(single, /Previous action|Next action/);
  for (const canCreateEnquiry of [true, false]) {
    const html = render(NextActions, { compact: true, overview: {}, canCreateEnquiry });
    assert.deepEqual(destinations(html), canCreateEnquiry ? ['/admin/crm?new=1'] : []);
  }
});

const { VisionMetrics } = component('VisionSummary', { './WorkdeskNumber': component('WorkdeskNumber') });
const metrics = [
  { id: 'openEnquiries', title: 'नई पूछताछ', path: '/admin/crm', value: 17 },
  { id: 'bookedProjects', title: 'बुक की गई परियोजनाएँ', path: '/admin/studio-projects', value: 23 },
  { id: 'upcomingEvents', title: 'आगामी कार्यक्रम', path: '/admin/calendar', value: 31 },
  { id: 'pendingTasks', title: 'लंबित कार्य', path: '/admin/post-production', value: 42, alert: true, note: '3 overdue' },
].map(metric => ({ ...metric, icon: () => createElement('svg', { 'data-icon': metric.id }) }));

function checkTotals(html, metrics) {
  assert.deepEqual(destinations(html), metrics.map(metric => metric.path));
  const links = html.match(/<a\b[^>]*>.*?<\/a>/gs) || [];
  assert.equal(links.length, metrics.length);
  for (const { id, title, path, value, note } of metrics) {
    const link = links.find(item => destinations(item)[0] === path);
    assert.ok(link, id);
    const text = link.replace(/<[^>]+>/g, ' ');
    assert.ok(text.includes(title) && text.includes(String(value)), id);
    if (note) assert.ok(text.includes(note));
    const folders = link.match(/<[^>]*\bsx-folder-art\b[^>]*>/g) || [];
    assert.equal(folders.length, ['openEnquiries', 'bookedProjects'].includes(id) ? 1 : 0, id);
    for (const art of folders) assert.match(art, /aria-hidden="true"/);
    if (!folders.length) assert.ok(link.includes('data-icon="' + id + '"'), id);
  }
}

test('phone totals keep their destinations, localized titles, counts and deadline warning', () => {
  checkTotals(render(VisionMetrics, { phone: true, metrics }), metrics);
});

test('phone totals honor hidden metrics', () => {
  const subset = [metrics[1], metrics[3]];
  const html = render(VisionMetrics, { phone: true, metrics: subset });
  assert.deepEqual(destinations(html), subset.map(metric => metric.path));
  assert.equal((html.match(/\bsx-folder-art\b/g) || []).length, 1);
  assert.equal(render(VisionMetrics, { phone: true, metrics: [] }), '');
});

test('desktop folders preserve full titles and leave the calendar and task icons intact', () => {
  const titles = ['Open enquiries', 'Booked projects', 'Upcoming events', 'Pending tasks'];
  const desktop = metrics.map((metric, index) => ({ ...metric, title: titles[index] }));
  checkTotals(render(VisionMetrics, { phone: false, metrics: desktop }), desktop);
});

test('desktop artwork follows the metric ID when totals are hidden or reordered', () => {
  const subset = [metrics[3], { ...metrics[1], value: 0 }];
  checkTotals(render(VisionMetrics, { metrics: subset }), subset);
  assert.equal(render(VisionMetrics, { metrics: [] }), '');
});

test('phone folder summaries keep zero counts and the two different statuses', () => {
  const folders = [
    { ...metrics[0], title: 'Open enquiries', value: 0 },
    { ...metrics[1], title: 'Booked projects', value: 7 },
  ];
  const html = render(VisionMetrics, { phone: true, metrics: folders });
  const names = [...html.matchAll(/<a\b[^>]*>(.*?)<\/a>/gs)].map(([, body]) => body
    .replace(/<span aria-hidden="true">[^<]*<\/span>/g, '')
    .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
  assert.deepEqual(names, ['Enquiries 0 open', 'Projects 7 booked']);
});

test('iOS draws the initial workload in one pass, keeping subsequent filter transitions', () => {
  for (const ios of [true, false]) {
    let frames = 0;
    let height;
    const bar = { style: { setProperty: (_, value) => { height = value; } } };
    const field = { children: [bar], setAttribute() {} };
    const frame = { levels: [], started: false };
    const Plot = component('WorkloadPlot', {
      '../common/workspaceMotion': { isIOSWorkspace: () => ios },
      '../operations/useReducedStudioMotion': () => false,
      react: { useId: () => 'id', useRef: initial => ({ current: initial ? frame : field }), useLayoutEffect: effect => effect() },
    }, {
      document: { hidden: false, addEventListener() {} },
      requestAnimationFrame: () => ++frames, cancelAnimationFrame() {},
    }).default;
    const draw = value => Plot({ buckets: [{ start: 'day', tasks: 2, sessions: 0 }], values: [value], label: String, format: String });
    draw(2);
    assert.equal(height, ios ? .85 : 0);
    assert.equal(frames, ios ? 0 : 1);
    if (ios) {
      draw(1);
      assert.equal(frames, 1);
      assert.equal(height, .85);
    }
  }
});
