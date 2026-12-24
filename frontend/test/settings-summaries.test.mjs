import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultOverviewPreferences, OVERVIEW_CARDS } from '../src/utils/overviewPreferences.js';
import { settingsWithDefaults } from '../src/utils/settingsEditorState.js';
import { settingsSummaries } from '../src/utils/settingsSummaries.js';
import { NOTIFICATION_CATEGORIES } from '../src/utils/studioNotifications.js';

test('missing settings and unknown choices produce no invented state', () => {
  const empty = { sections: {}, topics: {} };
  assert.deepEqual(settingsSummaries(), empty);
  assert.deepEqual(settingsSummaries(null, null), empty);
  assert.deepEqual(settingsSummaries({
    theme: 'toString', landingPage: '/unlisted', language: '__proto__', region: 'unknown',
    mobileTab: 'constructor', fontSizePercent: 999, notificationSound: 'false',
    notificationCategories: null, quietHoursEnabled: null,
  }, {
    fontTheme: 'constructor', billingDefaults: null, quotePresets: {}, communication: {},
    automation: { notifyAssignments: true }, clientLinkDefaults: { linkExpiryDays: -1 },
  }), empty);
});

test('uses display labels for personal preferences and counts only known distinct selections', () => {
  const { sections, topics } = settingsSummaries({
    ...defaultOverviewPreferences(), theme: 'vision', fontSizePercent: 115,
    mobileTab: 'finance', overviewMode: 'insights', landingPage: '/admin/studio-projects',
    language: 'te', region: 'IN', dateFormat: 'iso', timeFormat: '24h',
    visibleCards: ['quickActions', 'quickActions', 'unknown'],
    notificationSound: true, notificationTone: 'soft', notificationVolume: 35,
    notificationCategories: ['tasks', 'messages', 'tasks', 'unknown'], notificationToasts: false,
  });
  assert.equal(sections.workspace, 'Default mode · 115%');
  assert.equal(sections.language, 'Telugu · India');
  assert.equal(sections.notifications, 'Sound on · 35%');
  assert.equal(topics['Appearance & motion'], sections.workspace);
  assert.equal(topics['Phone layout & overview'], 'Finance · Insights');
  assert.equal(topics['Start page'], 'Projects');
  assert.equal(topics['Overview cards'], '1 of ' + OVERVIEW_CARDS.length + ' visible');
  assert.equal(topics['Language & region'], sections.language);
  assert.equal(topics['Date, time & number formats'], 'YYYY-MM-DD · 24-hour');
  assert.equal(topics['Notification display'], 'Badge only');
  assert.equal(topics['Sounds & volume'], 'Soft · 35%');
  assert.equal(topics['Alert categories'], '2 of ' + NOTIFICATION_CATEGORIES.length + ' selected');
});

test('distinguishes off, muted, overnight, all-day and incomplete quiet hours', () => {
  const quiet = (start, end, timeFormat) => settingsSummaries({
    quietHoursEnabled: true, quietHoursStart: start, quietHoursEnd: end, timeFormat,
  }).topics['Quiet hours'];
  assert.equal(quiet('22:15', '08:00', '24h'), '22:15 – 08:00');
  assert.equal(quiet('00:00', '12:30', '12h'), '12:00 AM – 12:30 PM');
  assert.equal(quiet('08:00', '08:00'), 'All day');
  assert.equal(quiet('99:99', '08:00'), 'On');
  assert.equal(quiet(undefined, undefined), 'On');
  const { topics } = settingsSummaries({ notificationSound: false, quietHoursEnabled: false });
  assert.equal(topics['Quiet hours'], 'Off');
  assert.equal(topics['Sounds & volume'], 'Sound off');
  assert.equal(settingsSummaries({ notificationSound: true, notificationVolume: 0 }).sections.notifications, 'Sound muted');
});

test('counts shared draft settings without implying delivery or exposing free text', () => {
  const secret = 'Private sentinel';
  const draft = settingsWithDefaults({
    studioName: secret, legalName: secret, email: secret, address: secret, phone: secret,
    instagramUrl: secret, whatsappNumber: secret, profilePhotoUrl: secret, logoUrl: secret, fontTheme: 'editorial',
    billingDefaults: { numberingMode: 'sequence', invoicePrefix: secret, paymentScheduleEnabled: true },
    automation: { quoteRemindersEnabled: true, invoiceRemindersEnabled: false },
    communication: { senderName: secret, replyTo: secret, quoteMessage: secret, supportHours: secret },
    productionDefaults: { templates: [{ name: secret }] }, clientLinkDefaults: { linkExpiryDays: 1, showCrew: false },
  });
  const values = { ...draft, quotePresets: { video: [secret, ' '], photos: [], unknown: [secret] } };
  const { sections, topics } = settingsSummaries(null, values);
  assert.equal(sections.profile, 'Photo set');
  assert.equal(topics['Contact details'], '3 contact fields filled');
  assert.equal(topics['Social & business channels'], '2 channels filled');
  assert.equal(sections.branding, 'Editorial font');
  assert.equal(sections.billing, 'Sequential numbers');
  assert.equal(topics['Default payment plan'], 'On');
  assert.equal(sections.automation, '1 of 2 reminders selected');
  assert.equal(topics['Client reminders'], '1 of 2 selected');
  assert.equal(topics['Team notifications'], '4 of 5 selected');
  assert.equal(topics['Outgoing email'], '2 sender fields filled');
  assert.equal(sections.communication, '1 message field filled');
  assert.equal(sections['quote-presets'], '1 preset');
  assert.equal(topics['Template library'], '1 template');
  assert.equal(topics['Client dashboard'], '4 of 5 selected');
  assert.equal(sections.client, '1 day');
  for (const text of [...Object.values(sections), ...Object.values(topics)]) {
    assert.equal(typeof text, 'string');
    assert.ok(text.length <= 25);
    assert.ok(!text.includes(secret));
  }
});

test('preserves zero counts and the no-expiry option', () => {
  const { sections, topics } = settingsSummaries({ visibleCards: [], notificationCategories: [] },
    { ...settingsWithDefaults(), quotePresets: { photos: [] } });
  assert.equal(topics['Overview cards'], '0 of ' + OVERVIEW_CARDS.length + ' visible');
  assert.equal(topics['Alert categories'], '0 of ' + NOTIFICATION_CATEGORIES.length + ' selected');
  assert.equal(sections.communication, 'Standard messages');
  assert.equal(sections['quote-presets'], '0 presets');
  assert.equal(sections.production, '0 templates');
  assert.equal(topics['Link lifetime'], 'Until revoked');
});

test('account, payment details and security policies never supply summary values', () => {
  assert.deepEqual(settingsSummaries({}, {
    account: { name: 'Private' }, gstin: 'Private', upiId: 'Private',
    bankDetails: { accountNumber: 'Private' }, paymentInstructions: 'Private',
    billingDefaults: { defaultTaxPercent: 10, defaultDiscountValue: 123, paymentMilestones: [{ label: 'Private' }] },
    security: { idleTimeoutMinutes: 10, permissions: { deletion: 'owner_only' } },
    backups: { enabled: false }, connections: { gmail: true },
  }), { sections: {}, topics: {} });
});
