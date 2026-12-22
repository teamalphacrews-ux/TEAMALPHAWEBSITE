const routes = {
  crm: 'enquiries', quotations: 'quotes', contacts: 'contacts', 'studio-projects': 'projects',
  'quote-templates': 'templates', templates: 'templates', invoices: 'invoices', data: 'data',
  settings: 'settings', account: 'account', integrations: 'integrations', email: 'email',
  whatsapp: 'whatsapp', projects: 'production', crew: 'crew', 'post-production': 'tasks',
  gallery: 'galleries', finance: 'finance', calendar: 'calendar', 'activity-log': 'notifications',
  'team-chat': 'team-chat', chats: 'support', users: 'team', workspace: 'team', subscription: 'subscriptions',
  'shoot-day': 'shoot-day', 'offline-drafts': 'offline', setup: 'setup',
};
const safeId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value) && !/^(?:eyJ|sk-|rzp_|pay_|order_|ghp_)/i.test(value);

// Never forward the URL, search parameters, client name, raw error, input or stack trace.
export function supportContext(pathname, { fromError, code, recordId, requestId } = {}, version) {
  const [, , page, id] = pathname.split('/');
  const context = { module: Object.hasOwn(routes, page) ? routes[page] : 'overview' };
  if (fromError) context.fromError = true;
  if (safeId(code)) context.code = code;
  if (safeId(requestId)) context.requestId = requestId;
  const record = recordId || (['contacts', 'invoices', 'studio-projects'].includes(page) ? id : '');
  if (page !== 'team-chat' && typeof record === 'string' && /^[a-f0-9]{24}$/i.test(record)) context.recordId = record;
  if (typeof version === 'string' && /^[a-zA-Z0-9._-]{1,64}$/.test(version)) context.version = version;
  return context;
}
