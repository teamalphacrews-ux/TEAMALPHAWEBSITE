const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');

test('Smart Links follow the issuing studio’s payment settings without changing issued invoice snapshots', {
  skip: !process.env.STUDIO_AUDIT_MONGO_PORT && 'Requires a disposable local Mongo replica set',
}, async t => {
  const port = Number(process.env.STUDIO_AUDIT_MONGO_PORT);
  assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
  const random = () => randomBytes(32).toString('hex');
  Object.assign(process.env, { NODE_ENV: 'test', SAAS_ENABLED: 'true', JWT_SECRET: random() });
  const mongoose = require('mongoose');
  const express = require('express');
  require('../saas/tenantModels').installTenantModels(mongoose);
  const gate = require('../services/studioArchiveGate');
  gate.installWriteFence(mongoose);
  const { Account, Workspace } = require('../saas/models');
  const { provisionWorkspace, issueSession } = require('../saas/service');
  const { runInWorkspace } = require('../saas/tenantContext');
  const { createShareToken, createPublicWorkspaceMiddleware } = require('../saas/publicTokens');
  const { tokenHash } = require('../utils/quoteLifecycle');
  const Invoice = require('../models/Invoice');
  const Quotation = require('../models/Quotation');
  const app = express();
  app.use(express.json());
  app.use('/api', require('../saas/access').createWorkspaceMiddleware(), createPublicWorkspaceMiddleware(), gate.middleware());
  app.use('/api/studio', require('../routes/studioRoutes'));
  app.use('/api/quotes', require('../routes/publicQuoteRoutes'));
  app.use('/api/public-invoices', require('../routes/publicInvoiceRoutes'));

  const database = 'audit_payees_' + random().slice(0, 16);
  await mongoose.connect('mongodb://127.0.0.1:' + port + '/' + database, {
    directConnection: true, serverSelectionTimeoutMS: 3000,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    try {
      if (mongoose.connection.name !== database) return;
      for (const studio of await Workspace.find()) {
        assert.equal(studio.databaseName, 'studio_' + studio._id);
        await mongoose.connection.useDb(studio.databaseName, { useCache: true }).dropDatabase();
      }
      await mongoose.connection.dropDatabase();
    } finally { await mongoose.disconnect(); }
  });
  const api = async (path, token, body) => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
      method: body ? 'PUT' : 'GET', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    });
    const data = await response.json();
    assert.equal(response.status, 200, data.error || data.msg);
    return data;
  };
  const details = ({ upiId, bankDetails, paymentInstructions }) => ({ upiId, bankDetails, paymentInstructions });
  const original = { upiId: 'expired@fixture', bankDetails: 'Retired bank', paymentInstructions: 'Old instructions' };
  async function createStudio(name) {
    const account = await Account.create({ email: name + '@example.test', firstName: name, passwordHash: random() });
    const { workspace, membership } = await provisionWorkspace(account, name);
    await Workspace.updateOne({ _id: workspace._id }, { $unset: { setupStep: 1 } });
    const { token } = await issueSession(account, workspace, membership, {});
    return runInWorkspace(workspace, () => gate.withShared(async () => {
      const quoteToken = createShareToken(), invoiceToken = createShareToken();
      const quote = await Quotation.create({ clientName: 'Client', email: 'client@example.test', status: 'Accepted',
        title: 'Wedding', invoiceId: new mongoose.Types.ObjectId(), shareTokenHash: tokenHash(quoteToken) });
      await Invoice.create({ _id: quote.invoiceId, sourceQuotation: quote._id, shareTokenHash: tokenHash(invoiceToken),
        clientName: 'Client', documentStatus: 'Sent', invoiceDate: new Date(), total: 1000,
        issuer: { name: 'Issued by ' + name, ...original } });
      return {
        settings: changes => api('studio/settings', token, changes && {
          studioName: name, email: account.email, invoicePrefix: 'INV', quotationValidityDays: 14, ...changes,
        }),
        project: async () => (await api('quotes/' + quoteToken + '/project')).invoice.document.studio,
        invoice: () => api('public-invoices/' + invoiceToken),
      };
    }));
  }

  const a = await createStudio('north'), b = await createStudio('south');
  const snapshot = await a.invoice();
  assert.deepEqual(details(snapshot.studio), original);
  const other = { upiId: 'south@fixture', bankDetails: 'South bank', paymentInstructions: 'For South' };
  await b.settings(other);
  const saved = { upiId: 'north@fixture', bankDetails: 'Account holder: North\nBank name: Sample\nAccount number: 00001\nIFSC code: DEMO0000123', paymentInstructions: 'Include the invoice number' };
  const cleared = { upiId: '', bankDetails: '', paymentInstructions: '' };
  for (const state of [saved, cleared]) {
    assert.deepEqual(details(await a.settings(state)), state);
    assert.deepEqual(details(await a.settings({ quotationValidityDays: 21 })), state);
    assert.deepEqual(details(await a.settings()), state);
    const project = await a.project();
    assert.deepEqual(details(project), state);
    assert.equal(project.name, snapshot.studio.name);
    assert.deepEqual(await a.invoice(), snapshot);
    assert.deepEqual(details(await b.settings()), other);
    assert.deepEqual(details(await b.project()), other);
  }
});
