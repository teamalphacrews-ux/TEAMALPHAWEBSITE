const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Session = require('../models/AdminSession');
const security = require('../services/studioSecurity');
const email = require('../routes/studioCommunicationRoutes');
const quotes = require('../routes/quoteWorkflowRoutes');
const receipts = require('../routes/receiptRoutes');
const userId = 'a'.repeat(24);

// Keep the same shared prefix and order as server.js. Testing one router in
// isolation would miss repeated authentication when another router falls through.
function fixture(t) {
  process.env.JWT_SECRET = 'local-studio-router-tests';
  const sessions = require('./sessionFixture')(t);
  const user = { _id: userId, role: 'admin', moduleAccess: null };
  const lookup = t.mock.method(User, 'findById', () => ({ select: async () => user }));
  const token = jwt.sign({ user: { id: userId, role: 'admin' } }, process.env.JWT_SECRET);
  const router = express.Router();
  router.use('/api/studio', require('../routes/studioPreferencesRoutes'), require('../routes/studioProfileRoutes'),
    email, require('../routes/documentCoverRoutes'), quotes);
  router.use('/api/studio/search', require('../routes/workspaceSearchRoutes'));
  router.use('/api/studio/devices', require('../routes/studioDeviceRoutes'));
  router.use('/api/studio', receipts, require('../routes/studioRoutes'));
  function call(path, method = 'GET', anonymous = false) {
    const headers = anonymous ? {} : { authorization: 'Bearer ' + token };
    return new Promise((resolve, reject) => {
      const req = { method, url: '/api/studio' + path, headers, header: key => headers[key], query: { q: 'a' } };
      const res = {
        statusCode: 200, headers: {}, status(n) { this.statusCode = n; return this; },
        set(key, value) { this.headers[key] = value; return this; },
        json(data) { resolve({ status: this.statusCode, data, headers: this.headers }); },
        sendStatus(status) { resolve({ status, headers: this.headers }); },
      };
      router.handle(req, res, error => error ? reject(error) : resolve({ status: 404 }));
    });
  }
  return { call, sessions, user, lookup };
}

test('shared studio GETs make exactly one fresh identity, security policy and session lookup', async t => {
  const { call, lookup, sessions, user } = fixture(t);
  t.mock.method(require('../models/StudioConfig'), 'findOne', async () => ({ studioName: 'Fixture', bankDetails: 'restricted' }));
  t.mock.method(require('../models/Quotation'), 'find', () => ({ populate() { return this; }, sort: async () => [] }));
  t.mock.method(require('../models/QuoteTemplate'), 'find', () => ({ sort: async () => [] }));
  t.mock.method(require('../models/Finance'), 'exists', async () => false);
  let count = 0;
  for (const path of ['/settings', '/quotations', '/quote-templates', '/search', '/devices/status', '/ledger/' + userId + '/receipt']) {
    const response = await call(path);
    assert.equal(response.status, path.endsWith('/receipt') ? 404 : 200, path);
    assert.equal(response.headers['Cache-Control'], 'no-store');
    assert.equal(lookup.mock.callCount(), ++count, path);
    assert.equal(Session.findOne.mock.callCount(), count, path);
    assert.equal(security.securityConfig.mock.callCount(), count, path);
  }
  user.moduleAccess = [];
  assert.equal((await call('/quotations')).status, 403);
  assert.deepEqual((await call('/settings')).data, { studioName: 'Fixture' });
  sessions.clear();
  assert.equal((await call('/settings')).status, 401);
});

test('all email, quotation and receipt actions still authenticate and reject demoted clients', async t => {
  const { call, user } = fixture(t);
  user.role = 'client';
  for (const router of [email, quotes, receipts]) {
    for (const { route } of router.stack.filter(layer => layer.route)) {
      const path = route.path.replace(':id', userId);
      for (const method of Object.keys(route.methods)) {
        assert.equal((await call(path, method.toUpperCase(), true)).status, 401, method + ' ' + path);
        assert.equal((await call(path, method.toUpperCase())).status, 403, method + ' ' + path);
      }
    }
  }
});
