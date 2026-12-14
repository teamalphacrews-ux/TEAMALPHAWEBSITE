const crypto = require('node:crypto');

function validSignature(value, expected) {
  return typeof value === 'string' && /^[a-f\d]{64}$/i.test(value) &&
    crypto.timingSafeEqual(Buffer.from(value, 'hex'), Buffer.from(expected, 'hex'));
}

// Both billing flows share only the HTTP transport. Callers must supply the
// appropriate merchant credentials and validate the returned entity.
async function requestRazorpay(path, { keyId, keySecret, method = 'GET', body, fetchImpl = fetch }) {
  const response = await fetchImpl('https://api.razorpay.com/v1/' + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: 'Basic ' + Buffer.from(keyId + ':' + keySecret).toString('base64'),
      'Content-Type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw Object.assign(new Error('The payment provider could not complete this request. Please retry.'), { status: 502 });
  return data;
}

module.exports = { validSignature, requestRazorpay };
