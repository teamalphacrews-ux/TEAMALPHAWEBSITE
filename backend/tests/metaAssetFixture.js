'use strict';

// Synthetic provider for the same Express routes in offline and Chromium checks.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { assets, message, payload } = require('./metaWorkflowHarness');
const { phoneNumberId, businessAccountId } = assets;

function assetFixture(h) {
  h.env.STUDIO_META_MEDIA_ENABLED = h.env.STUDIO_META_TEMPLATES_ENABLED = 'true';
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const sha256 = createHash('sha256').update(png).digest('base64');
  const template = { name: 'gallery_ready', language: 'en_US', category: 'UTILITY', status: 'APPROVED',
    components: [{ type: 'BODY', text: 'Your gallery {{1}} is ready.' }] };
  const sent = [], uploads = [], lookups = [];
  const url = 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=987654&ext=123456&hash=example';
  const state = { template, png, sent, uploads, lookups, sha256 };
  h.changes.assetsResponse = async (uri, options) => {
    if (uri.href === url) return new Response(png, { headers: { 'content-type': 'image/png' } });
    assert.equal(uri.origin, 'https://graph.facebook.com');
    const path = uri.pathname.replace(/^\/v\d+\.\d+\//, '');
    switch (path) {
      case phoneNumberId + '/media':
        assert.equal(options.method, 'POST');
        assert.equal(options.body.get('messaging_product'), 'whatsapp');
        uploads.push(options.body.get('file'));
        if (state.afterUpload) await state.afterUpload();
        return Response.json({ id: '987655' });
      case '987654':
        assert.equal(uri.searchParams.get('phone_number_id'), phoneNumberId);
        lookups.push(path);
        return Response.json({ messaging_product: 'whatsapp', id: path, file_size: png.length,
          mime_type: 'image/png', sha256, url });
      case businessAccountId + '/message_templates':
        lookups.push(path);
        return Response.json({ data: [template] });
      case phoneNumberId + '/messages': {
        const data = JSON.parse(options.body);
        assert.equal(data.to, '12025550100');
        sent.push(data);
        return Response.json({ messaging_product: 'whatsapp', contacts: [{ input: data.to, wa_id: data.to }],
          messages: [{ id: 'wamid.out.' + sent.length }] });
      }
    }
  };
  state.incoming = async () => {
    const event = message('', 'wamid.image');
    const item = event.value.messages[0];
    delete item.text;
    item.type = 'image';
    item.image = { id: '987654', mime_type: 'image/png', sha256: state.sha256, caption: 'Preview image' };
    assert.equal((await h.post(payload([event]))).status, 200);
  };
  state.receipt = async status => {
    const change = message();
    delete change.value.messages;
    change.value.statuses = [{ status, recipient_id: '12025550100', id: 'wamid.out.' + sent.length,
      timestamp: String(Math.floor(h.changes.now / 1000)) }];
    assert.equal((await h.post(payload([change]))).status, 200);
  };
  return state;
}

module.exports = { assetFixture };
