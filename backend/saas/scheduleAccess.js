const { hasFeature, assertFeature } = require('./entitlements');

// These controls are shared across enquiries, projects, the local calendar and
// tasks. Removing crew access must never clear an existing assignment on edit.
function checkScheduleAccess(req) {
  const workspace = req.saas?.workspace;
  if (!workspace) return false;
  const path = (req.originalUrl || req.url || '').split('?')[0].replace(/\/+$/, '').toLowerCase();
  if (path === '/api/calendar/connect' || path === '/api/calendar/sync-now') {
    assertFeature(workspace, 'googleCalendar');
  }
  // Calendar status and disconnect stay available following a downgrade.
  if (hasFeature(workspace, 'crew')) return false;
  if (/^\/api\/photographers(?:\/|$)/.test(path) ||
      /^\/api\/studio-projects\/[^/]+\/crew$/.test(path) ||
      /^\/api\/leads\/[^/]+\/remind\//.test(path)) assertFeature(workspace, 'crew');
  if (!/^\/api\/(?:leads|tasks|calendar|studio-projects|contacts|dashboard)(?:\/|$)/.test(path)) return false;

  if (req.body && ['POST', 'PUT', 'PATCH'].includes(req.method)) {
    const field = path.startsWith('/api/calendar') ? 'teamMembers'
      : path.startsWith('/api/tasks') || path.endsWith('/tasks') ? 'assignee'
      : path.startsWith('/api/leads') ? 'people' : null;
    if (field && Object.hasOwn(req.body, field)) {
      const value = req.body[field];
      // Older clients include empty defaults when creating unassigned records.
      const empty = value == null || value === '' || (Array.isArray(value) && !value.length);
      if (req.method !== 'POST' || !empty) assertFeature(workspace, 'crew');
      delete req.body[field];
    }
  }
  return true; // Filter historical roster data from shared operational responses.
}

module.exports = { checkScheduleAccess };
