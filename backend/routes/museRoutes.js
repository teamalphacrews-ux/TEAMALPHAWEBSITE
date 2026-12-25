'use strict';

const express = require('express');
const auth = require('../middleware/auth');
const requireAdmin = require('../middleware/requireAdmin');
const { createConnector, ConnectorError } = require('../services/muse/connector');
const { createBridge } = require('../services/muse/bridge');
const { catalog, specification, publicBase } = require('../services/muse/catalog');

const messages = {
  400: 'Check the action inputs.', 401: 'Reconnect Muse from Studio X OS.',
  402: 'The studio is read-only.', 403: 'Permission or plan access required.',
  404: 'No matching record in this studio.',
  409: 'This record changed or is unavailable. Review it in Studio X OS.',
  429: 'Wait a minute before retrying.',
  503: 'Unable to confirm this action. Check the studio before retrying a change.',
};
function guarded(handler) {
  return async (req, res) => {
    try { await handler(req, res); }
    catch (error) {
      const status = Object.hasOwn(messages, error.status) ? error.status : 503;
      if (status === 429) res.set('Retry-After', '60');
      res.status(status).json({ error: error instanceof ConnectorError ? error.message : messages[status] });
    }
  };
}
function noCache(req, res, next) {
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  if (req.originalUrl.includes('?')) return res.status(400).json({ error: 'Use a JSON body without URL parameters.' });
  next();
}

function createMuseRoutes({ env = process.env, entries = catalog(), onWorkspace, service, authenticate = auth } = {}) {
  const api = express.Router({ caseSensitive: true }), management = express.Router();
  const connector = service || createConnector({ env, entries, bridge: createBridge({ onWorkspace }) });
  const base = publicBase(env);
  const spec = base && specification(entries, base);
  api.use(noCache);
  api.get(['/openapi.json', '/studio-x-os.json'], (req, res) => {
    if (!spec) return res.status(503).json({ error: 'Configure the studio API origin first.' });
    if (req.path.startsWith('/studio-x-os.json')) res.attachment('studio-x-os.json');
    res.json(spec);
  });
  api.post('/tools/:name', guarded(async (req, res) => {
    const tool = entries.get(req.params.name);
    if (!tool) return res.status(404).json({ error: 'Unknown studio action.' });
    if (req.headers['x-auth-token'] || !req.headers.authorization)
      return res.status(401).json({ error: 'Use only a Muse bearer key.' });
    if (!req.is('application/json')) return res.status(400).json({ error: 'Use a JSON request body.' });
    if (!tool.valid(req.body)) {
      const issue = tool.valid.errors?.[0];
      // Never echo untrusted values, unexpected property names or validation payloads.
      const field = issue?.params?.missingProperty || issue?.instancePath || 'request body';
      return res.status(400).json({ error: 'Check the JSON input for ' + field + '.' });
    }
    const reply = await connector.invoke(req, tool);
    res.status(reply.status === 'pending' && tool.access === 'send' ? 202 : 200).json(reply);
  }));
  api.use((_req, res) => res.status(404).json({ error: 'Unknown studio action.' }));

  management.use(noCache, authenticate, requireAdmin);
  const manage = action => guarded(async (req, res) => {
    const body = req.body ?? {};
    if (typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).some(field => action !== 'issue' || field !== 'mode') ||
        (action === 'issue' && !Object.hasOwn(body, 'mode')))
      return res.status(400).json({ error: 'Check your connection settings.' });
    res.json(await connector.manage(req, action, req.params.id));
  });
  management.get('/', manage('status'));
  management.post('/', manage('issue'));
  management.delete('/', manage('revoke'));
  management.post('/requests/:id([a-f0-9]{32})/approve', manage('approve'));
  management.post('/requests/:id([a-f0-9]{32})/reject', manage('reject'));
  return { api, management };
}
module.exports = { createMuseRoutes };
