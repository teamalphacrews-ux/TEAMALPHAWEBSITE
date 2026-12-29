'use strict';
// Preload before loading any application modules. No cloud credentials or external
// destinations are required by the offline review build, even for the worker.
const net = require('node:net');
const tls = require('node:tls');
const dgram = require('node:dgram');
const dns = require('node:dns');
const { syncBuiltinESMExports } = require('node:module');
const { randomUUID } = require('node:crypto');
// No web SDKs, raw client sessions or provider credentials in this runner.
const denied = () => { throw Object.assign(new Error('Studio Connect offline boundary'), { code: 'CONNECT_OFFLINE' }); };
if (process.env.NODE_ENV !== 'test' || Object.keys(process.env).some(k =>
  /^(MONGO|DATABASE_|REDIS_|WHATSAPP_|STUDIO_META_|SAAS_|VAULT_|AWS_|META_|GCP_|GOOGLE_|RAZORPAY_|OPENAI_|SMTP_|JWT_|APNS_|WABB_|TELNYX_|CLOUDINARY_)/.test(k))) denied();
const opened = new Set();
const bind = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  const opt = typeof args[0] === 'object' ? args[0] : { host:args[1], port:args[0] };
  if (opt?.host !== '127.0.0.1' || opt.port !== 0 || opt.path || opt.fd != null) denied();
  this.prependOnceListener('listening', () => {
    const port = this.address().port;
    opened.add(port);
    this.once('close', () => opened.delete(port));
  });
  return bind.apply(this, args);
};
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const list = Array.isArray(args[0]) ? args[0] : args;
  const opt = typeof list[0] === 'object' ? list[0] : { host:list[1], port:list[0] };
  if (opt?.host !== '127.0.0.1' || opt.path || !opened.has(Number(opt.port))) denied();
  return connect.apply(this, args);
};
tls.connect = dgram.createSocket = denied;
for (const target of [dns, dns.promises]) {
  for (const name of Object.keys(target)) if (name.startsWith('resolve') || name === 'reverse') target[name] = denied;
  const lookup = target.lookup;
  target.lookup = function(host,...rest) {
    if (host !== '127.0.0.1') denied();
    return lookup.call(this, host,...rest);
  };
}
syncBuiltinESMExports();
Object.defineProperty(global, Symbol.for('sx.connect.fixture'), { value: randomUUID() });
