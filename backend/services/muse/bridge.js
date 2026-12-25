'use strict';

const express = require('express');
const auth = require('../../middleware/auth');
const { enterWorkspace } = require('../../saas/access');
const gate = require('../studioArchiveGate');

// Private adapter, never mounted on the public app. Route through the application's
// own validators, plan gates, record limits, transactions and delivery workflows.
function nativeRouter() {
  const router = express.Router();
  router.use('/api/leads', require('../../routes/leadroutes'));
  router.use('/api/tasks', require('../../routes/taskRoutes'));
  router.use('/api/calendar', require('../../routes/calendarRoutes'));
  router.use('/api/photographers', require('../../routes/photographerRoutes'));
  router.use('/api/finance', require('../../routes/financeRoutes'));
  router.use('/api/studio', require('../../routes/quoteWorkflowRoutes'));
  router.use('/api/studio', require('../../routes/studioRoutes'));
  router.use('/api/invoices', require('../../routes/invoiceRoutes'));
  router.use('/api', require('../../routes/contactRoutes'));
  return router;
}

function allowed(tool, { method, path }) {
  if (tool.name === 'get_request_status' || tool.name === 'check_connection')
    return method === 'GET' && path === '/api/integrations/muse';
  if (tool.access === 'read') return method === 'GET' &&
    /^\/api\/(?:leads|contacts|studio-projects|tasks|photographers|calendar|finance\/overview|invoices\/register|studio\/quotations|(?:contacts|studio-projects|invoices)\/[a-f\d]{24}|studio\/quotations\/[a-f\d]{24}\/preview)$/.test(path);
  if (tool.access === 'send') return method === 'POST' &&
    ((tool.name === 'send_quote' && /^\/api\/studio\/quotations\/[a-f\d]{24}\/email$/.test(path)) ||
     (tool.name === 'send_invoice' && /^\/api\/invoices\/[a-f\d]{24}\/send$/.test(path)));
  if (tool.access !== 'write') return false;
  if (method === 'POST') return /^\/api\/(?:leads|contacts|studio-projects|tasks|invoices|studio\/quotations|leads\/[a-f\d]{24}\/project|studio-projects\/[a-f\d]{24}\/notes)$/.test(path);
  if (method === 'PATCH') return /^\/api\/(?:(?:leads|contacts|studio-projects|tasks)\/[a-f\d]{24}|studio-projects\/[a-f\d]{24}\/crew)$/.test(path);
  return method === 'PUT' && (
    (tool.name === 'update_quote_draft' && /^\/api\/studio\/quotations\/[a-f\d]{24}$/.test(path)) ||
    (tool.name === 'update_invoice_draft' && /^\/api\/invoices\/[a-f\d]{24}$/.test(path)));
}

// The native response has no network socket. Only the named tool's projection
// can cross the boundary, even if a route returns a share token or private URL.
function capture(handle) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200, status(n) { this.statusCode = n; return this; },
      set() { return this; }, setHeader() {},
      json(data) { resolve({ status: this.statusCode, data }); },
    };
    handle(res, error => reject(error || new Error('Missing studio operation')));
  });
}

function createBridge({ router = nativeRouter(), archiveGate = gate, onWorkspace } = {}) {
  return async function run({ app, session, grant, tool, target, approval }, work) {
    if (!allowed(tool, target)) throw new Error('Unregistered studio operation');
    // Never copy HTTP headers, query parameters, credentials or the raw request
    // into a different endpoint. Only the schema-checked mapping supplies data.
    const req = {
      app, originalUrl: target.path, url: target.path, method: target.method,
      query: target.query || {}, body: target.body || {}, headers: {}, header() {}, get() {},
      museOperation: tool.name, museDraft: tool.name === 'update_quote_draft' || tool.name === 'update_invoice_draft',
      ...(approval && { museApproval: approval }),
    };
    auth.bindStudioAction(req, session, grant.sessionVersion);
    const denied = { status(code) { this.code = code; return this; }, json() {
      throw Object.assign(new Error('Studio access denied'), { status: this.code });
    } };
    return enterWorkspace(session, req, denied, () => archiveGate.withShared(async lease => {
      req.studioDataVersion = lease?.dataVersion ?? session.workspace.resetRevision ?? 0;
      return work(async () => {
        if (tool.access === 'send' && !approval?.revision) throw new Error('Approval required');
        return capture((res, next) => router.handle(req, res, next));
      });
    }, { integrations: true, rejectPaused: true }), onWorkspace);
  };
}

module.exports = { allowed, createBridge };
