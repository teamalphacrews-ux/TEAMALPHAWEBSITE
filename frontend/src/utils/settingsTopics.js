// Subsection headings double as the names shown in search. Only search within
// the sections the current user can reach. Never index actual setting values.
const topics = {
  workspace: {
    'Appearance & motion': 'theme font text size slider reduce animations color colour accent density spacing display mode',
    'Phone layout & overview': 'mobile tab inspiration activity streak',
    'Start page': 'landing homepage sign in',
    'Overview cards': 'dashboard order customize show hide rearrange',
    'Reset preferences': 'reset defaults',
  },
  language: {
    'Language & region': 'country locale',
    'Date, time & number formats': 'timezone time zone 12h 24h indian international',
  },
  notifications: {
    'Notification display': 'badge bell unread banners',
    'Sounds & volume': 'tone chime bell test',
    'Alert categories': 'category activity enquiries tasks finance',
    'Quiet hours': 'mute do not disturb schedule',
  },
  device: {
    'App privacy': 'screen lock face touch passcode',
    'Push notifications': 'alerts',
    'Offline drafts': 'connection',
  },
  profile: {
    'Studio identity': 'business name legal gstin tax photo',
    'Contact details': 'email phone website address',
    'Social & business channels': 'whatsapp instagram facebook greeting',
  },
  branding: { 'Document identity': 'logo cover image typography font quote invoice colour color' },
  'quote-presets': { 'Preset lists': 'quotation album sizes paper binding soft copies items digital' },
  production: { 'Template library': 'checklist photo film delivery stages tasks' },
  billing: {
    'UPI & bank details': 'account holder number ifsc transfer instructions phonepe google pay gpay',
    'Document references': 'quote quotation invoice prefix numbering financial year',
    'Tax & discounts': 'gst percentage',
    'Default payment plan': 'installments instalments milestones schedule',
  },
  automation: {
    'Quotation & invoice workflow': 'validity expire expiry approval auto create draft',
    'Client reminders': 'quote quotation invoice payment follow up',
    'Team notifications': 'daily digest briefing overdue assignments accepted',
  },
  communication: {
    'Outgoing email': 'sender reply test smtp',
    'Client messages': 'quote quotation invoice subject',
    'Support & delivery notes': 'hours terms deliverables',
  },
  client: {
    'Client dashboard': 'visibility payment invoice crew deliverables schedule progress support',
    'Link lifetime': 'expiry expire days',
  },
  security: {
    'Security policy': 'permissions timeout owner',
    'Active sessions': 'devices sign out signed in',
  },
  backups: { 'Recovery bin': 'trash restore deleted' },
};

export function findSettingsTopic(section, words) {
  if (!words.length) return undefined;
  const entries = Object.entries(topics[section] || {});
  const matches = entries.filter(([title, aliases]) => {
    const text = title.toLowerCase() + ' ' + aliases;
    return words.every(word => text.includes(word));
  });
  // A broad search should still open the section's standard starting point.
  return matches.length === 1 ? matches[0][0] : undefined;
}

export function settingsTopicNames(section) {
  return Object.keys(topics[section] || {});
}
