'use strict';

// A frozen, process-local capability for the disposable runner. No environment
// variable, HTTP body, tenant row or hosted configuration selects the content.
const { isDeepStrictEqual: equal } = require('node:util');
const { testCard } = require('./metaTestCard');
const runs = new WeakMap(), bindings = new WeakSet();
const sampleText = 'Welcome and congratulations!! This message demonstrates your ability to send a WhatsApp message notification from the Cloud API, hosted by Meta. Thank you for taking the time to test with us.';
const filename = 'StudioXOS-QA.png';
const query = Object.freeze({ fields: 'name,language,status,category,components', limit: '100' });
const sample = () => ({ name: 'hello_world', language: 'en_US', body: sampleText, parameters: [] });
const sampleWire = () => ({ name: 'hello_world', language: { code: 'en_US' } });
function requireMatch(ok) {
  if (!ok) throw Object.assign(new Error('Invalid private test operation.'),
    { code: 'META_CONFIGURATION', ambiguous: false });
}
function drafts() {
  return [{ attachment: { filename, mime: 'image/png', data: testCard().toString('base64') } },
    { template: { ...sample(), consent: true } }];
}
function checkSample(result) {
  requireMatch(Array.isArray(result?.data) && !result.paging?.next && result.data.length <= 100);
  const chosen = result.data.filter(t => t?.name === 'hello_world' && t.language === 'en_US');
  const row = chosen[0];
  requireMatch(chosen.length === 1 && row.status === 'APPROVED' && row.category === 'UTILITY' &&
    equal(row.components, [{ type: 'HEADER', format: 'TEXT', text: 'Hello World' },
      { type: 'BODY', text: sampleText }, { type: 'FOOTER', text: 'WhatsApp Business Platform sample message' }]));
}
function authorizePair(env) {
  requireMatch(Object.isFrozen(env) && env.STUDIO_META_TEST_RUN === 'true' &&
    env.STUDIO_META_SIGNUP_ENABLED === 'false' && env.STUDIO_META_SEND_ENABLED === 'true' &&
    !runs.has(env));
  let issued = 0, upload = false, uploadedId, submitted = 0;
  const recipient = env.STUDIO_META_TEST_RECIPIENT;
  runs.set(env, Object.freeze({
    authorize(binding, input) {
      const { actorId, version, requestId, ...draft } = input;
      requireMatch(binding.mode === 'test' && issued < 2 && issued === submitted &&
        equal(draft, drafts()[issued]) && !!actorId && Number.isSafeInteger(version) && !!requestId);
      issued++;
      bindings.add(binding);
    },
    checkInput(input) {
      requireMatch(input.to === recipient && issued === submitted + 1);
      if (!submitted) {
        requireMatch(input.type === 'image' && !input.caption && input.file?.filename === filename &&
          input.file.mime === 'image/png' && testCard().equals(input.file.bytes));
      } else requireMatch(submitted === 1 && input.type === 'template' && equal(input.template, sample()));
    },
    upload(form) {
      requireMatch(issued === 1 && !upload && !submitted && form instanceof FormData &&
        form.get('type') === 'image/png' && form.get('file')?.name === filename &&
        form.get('file')?.size === testCard().length && form.get('messaging_product') === 'whatsapp' &&
        [...form.keys()].length === 3);
      upload = true;
    },
    uploaded(id) {
      requireMatch(upload && !uploadedId && typeof id === 'string' && /^\d{5,30}$/.test(id));
      uploadedId = id;
    },
    submit(body) {
      const type = submitted === 0 ? 'image' : 'template';
      requireMatch(uploadedId && issued === submitted + 1 && submitted < 2 &&
        equal(body, { recipient_type: 'individual', messaging_product: 'whatsapp', to: recipient, type,
          [type]: type === 'image' ? { id: uploadedId } : sampleWire() }));
      // Count before transport. Even a lost response cannot authorize a retry.
      submitted++;
    },
  }));
}
module.exports = { authorizePair, pairFor: env => runs.get(env), authorizedBinding: b => bindings.has(b),
  drafts, query, checkSample, sampleText };
