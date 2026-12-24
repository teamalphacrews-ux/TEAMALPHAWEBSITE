import { OVERVIEW_CARDS, STUDIO_LANDING_PAGES } from './overviewPreferences.js';
import { FONT_SIZE_MIN, FONT_SIZE_MAX, FONT_SIZE_STEP, LANGUAGE_OPTIONS, REGION_OPTIONS } from './personalPreferences.js';
import { quotePresetGroups } from './quotePresets.js';
import { NOTIFICATION_CATEGORIES, NOTIFICATION_TONES } from './studioNotifications.js';

// Only return known labels, validated numbers and counts. Never use a form
// value as a fallback label or assume that an absent setting is switched off.
const option = (choices, value) => choices.find(item => item.value === value)?.label;
const label = (choices, value) => typeof value === 'string' && Object.hasOwn(choices, value) ? choices[value] : undefined;
const toggle = (value, on, off) => value === true ? on : value === false ? off : undefined;
const join = (...parts) => parts.filter(Boolean).join(' · ');
const defined = entries => Object.fromEntries(Object.entries(entries).filter(([, text]) => text));
const count = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's');
const inRange = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
const filled = value => typeof value === 'string' && value.trim().length > 0;

function selected(items, choices, suffix) {
  if (!Array.isArray(items)) return;
  const total = choices.filter(({ id }) => items.includes(id)).length;
  return total + ' of ' + choices.length + ' ' + suffix;
}

function switches(values, suffix = 'selected') {
  if (values.every(value => typeof value === 'boolean')) {
    return values.filter(Boolean).length + ' of ' + values.length + ' ' + suffix;
  }
}

function fields(values, noun = 'field') {
  if (values.some(value => typeof value === 'string')) {
    return count(values.filter(filled).length, noun) + ' filled';
  }
}

function quietHours({ quietHoursEnabled, quietHoursStart, quietHoursEnd, timeFormat }) {
  if (quietHoursEnabled !== true) return quietHoursEnabled === false ? 'Off' : undefined;
  const valid = time => typeof time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
  if (!valid(quietHoursStart) || !valid(quietHoursEnd)) return 'On';
  if (quietHoursStart === quietHoursEnd) return 'All day';
  const format = time => {
    const [hour, minute] = time.split(':').map(Number);
    const minutes = ':' + String(minute).padStart(2, '0');
    if (timeFormat === '12h') return (hour % 12 || 12) + minutes + (hour < 12 ? ' AM' : ' PM');
    return String(hour).padStart(2, '0') + minutes;
  };
  return format(quietHoursStart) + ' – ' + format(quietHoursEnd);
}

function notificationDisplay({ notificationBadges: badge, notificationToasts: banners }) {
  if (badge === true) return toggle(banners, 'Badge & banners', 'Badge only') || 'Badge on';
  if (badge === false) return toggle(banners, 'Banners only', 'Both off') || 'Badge off';
  return toggle(banners, 'Banners on', 'Banners off');
}

function presetCount(presets) {
  const lists = quotePresetGroups.flatMap(group => group.lists.map(({ key }) => presets?.[key])).filter(Array.isArray);
  if (lists.length) return count(lists.reduce((sum, list) => sum + list.filter(filled).length, 0), 'preset');
}

export function settingsSummaries(preferences, values) {
  const personal = preferences ?? {};
  const studio = values ?? {};
  const { fontSizePercent: size, notificationVolume: volume, notificationSound: sound } = personal;
  const mode = label({ vision: 'Default mode', light: 'Day mode', dark: 'Dark mode', system: 'Device setting' }, personal.theme);
  const appearance = join(mode, inRange(size, FONT_SIZE_MIN, FONT_SIZE_MAX) && size % FONT_SIZE_STEP === 0 && size + '%');
  const region = personal.region === 'AE' ? 'UAE' : option(REGION_OPTIONS, personal.region);
  const language = join(option(LANGUAGE_OPTIONS, personal.language), region);
  const tone = option(NOTIFICATION_TONES, personal.notificationTone);
  const level = inRange(volume, 0, 100) && volume + '%';
  const soundStatus = toggle(sound, volume === 0 ? 'Sound muted' : join('Sound on', level), 'Sound off');

  const { billingDefaults: billing, automation, communication: email, clientLinkDefaults: client } = studio;
  const photo = typeof studio.profilePhotoUrl === 'string' && (filled(studio.profilePhotoUrl) ? 'Photo set' : 'No profile photo');
  const contacts = fields([studio.email, studio.phone, studio.website, studio.address], 'contact field');
  const font = label({ modern: 'Modern', classic: 'Classic', editorial: 'Editorial' }, studio.fontTheme);
  const numbering = label({ reference: 'Unique reference', sequence: 'Sequential numbers' }, billing?.numberingMode);

  // A saved preference alone cannot confirm plan eligibility or mail delivery.
  const reminders = [automation?.quoteRemindersEnabled, automation?.invoiceRemindersEnabled];
  const team = [automation?.notifyQuoteAccepted, automation?.notifyPaymentOverdue,
    automation?.notifyAssignments, automation?.notifyDeliveryDue, automation?.dailyDigestEnabled];
  const messageFields = [email?.quoteSubject, email?.invoiceSubject, email?.quoteMessage, email?.invoiceMessage];
  const messages = messageFields.every(value => value === '') ? 'Standard messages' : fields(messageFields, 'message field');
  const presets = presetCount(studio.quotePresets);
  const templates = studio.productionDefaults?.templates;
  const library = Array.isArray(templates) && count(templates.length, 'template');
  const days = client?.linkExpiryDays;
  const lifetime = inRange(days, 0, 3650) && (days === 0 ? 'Until revoked' : count(days, 'day'));

  return {
    sections: defined({
      workspace: appearance,
      language,
      notifications: soundStatus,
      profile: photo || contacts,
      branding: font && font + ' font',
      billing: numbering,
      automation: switches(reminders, 'reminders selected') || switches(team, 'alerts selected'),
      communication: messages,
      'quote-presets': presets,
      production: library,
      client: lifetime,
    }),
    topics: defined({
      'Appearance & motion': appearance,
      'Phone layout & overview': join(
        label({ projects: 'Projects', finance: 'Finance' }, personal.mobileTab),
        label({ today: 'Today', insights: 'Insights' }, personal.overviewMode)),
      'Start page': option(STUDIO_LANDING_PAGES, personal.landingPage),
      'Overview cards': selected(personal.visibleCards, OVERVIEW_CARDS, 'visible'),
      'Language & region': language,
      'Date, time & number formats': join(
        label({ 'day-first': 'DD/MM/YYYY', 'month-first': 'MM/DD/YYYY', iso: 'YYYY-MM-DD' }, personal.dateFormat),
        label({ '12h': '12-hour', '24h': '24-hour' }, personal.timeFormat)),
      'Notification display': notificationDisplay(personal),
      'Sounds & volume': sound === true && volume !== 0 ? join(tone || 'Sound on', level) : soundStatus,
      'Alert categories': selected(personal.notificationCategories, NOTIFICATION_CATEGORIES, 'selected'),
      'Quiet hours': quietHours(personal),
      'Studio identity': photo,
      'Contact details': contacts,
      'Social & business channels': fields([studio.whatsappNumber, studio.instagramUrl, studio.facebookUrl], 'channel'),
      'Document identity': font && font + ' font',
      'Document references': numbering,
      'Tax & discounts': label({ amount: 'Fixed discount', percent: 'Percentage discount' }, billing?.defaultDiscountType),
      'Default payment plan': toggle(billing?.paymentScheduleEnabled, 'On', 'Off'),
      'Quotation & invoice workflow': toggle(automation?.autoCreateInvoice, 'Auto-draft invoices', 'Manual invoices'),
      'Client reminders': switches(reminders),
      'Team notifications': switches(team),
      'Outgoing email': fields([email?.senderName, email?.replyTo], 'sender field'),
      'Client messages': messages,
      'Support & delivery notes': fields([email?.supportHours, studio.quotationTerms, studio.defaultDeliverables]),
      'Preset lists': presets,
      'Template library': library,
      'Client dashboard': switches([client?.showCrew, client?.showProgress, client?.showDeliverables, client?.showPayments, client?.allowChat]),
      'Link lifetime': lifetime,
    }),
  };
}
