'use strict';
// Disposable persistence adapter for the offline build. It accepts no URI, DB
// name or path. A production repository must use the tenant's Mongo session.
const { DatabaseSync } = require('node:sqlite');
const { mkdtempSync, realpathSync, statSync } = require('node:fs');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');

const fail = () => { throw new Error('Connect requires its isolated offline test store'); };
function safe(env = process.env) {
  if (env.NODE_ENV !== 'test' || env.STUDIO_CONNECT_SIMULATION !== 'true' ||
      !global[Symbol.for('sx.connect.fixture')] || !/^\/(?:private\/)?tmp\/sxconnect\.[\w-]+$/.test(env.TMPDIR) ||
      Object.keys(env).some(key => /^(MONGO|DATABASE_|REDIS_|SAAS_|STUDIO_META_|WA_ACCESS|META_|WHATSAPP_|STUDIO_CONNECT_(DB|URL|HOST))/.test(key))) fail();
}
function createStore() {
  safe();
  const dir = realpathSync.native(process.env.TMPDIR);
  const file = join(mkdtempSync(join(dir, 'connect-')), 'fixture.sqlite');
  const marker = randomUUID();
  let db = new DatabaseSync(file);
  const inode = statSync(file).ino;
  db.exec(`CREATE TABLE disposable (marker TEXT PRIMARY KEY);
    CREATE TABLE studios (id TEXT PRIMARY KEY, phone TEXT UNIQUE, account TEXT, body TEXT NOT NULL);
    CREATE INDEX byAccount ON studios(account);
    CREATE TABLE intake (seq INTEGER PRIMARY KEY, studio TEXT NOT NULL, fingerprint TEXT NOT NULL,
      epoch TEXT NOT NULL, payload TEXT, state TEXT NOT NULL DEFAULT 'ready', UNIQUE(studio, epoch, fingerprint));
    CREATE INDEX byState ON intake(state, seq);
    CREATE INDEX pendingByStudio ON intake(studio, state);`);
  db.prepare('INSERT INTO disposable VALUES (?)').run(marker);
  function check() {
    safe();
    if (!db || realpathSync.native(file) !== file || statSync(file).ino !== inode ||
        db.prepare('SELECT marker FROM disposable').get()?.marker !== marker) fail();
  }
  function tx(callback) {
    check();
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = callback();
      if (result?.then) throw new Error('Async mutation in local transaction');
      db.exec('COMMIT');
      return result;
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  function read(id) {
    const row = db.prepare('SELECT body FROM studios WHERE id=?').get(id);
    if (!row) throw Object.assign(new Error('Studio unavailable'), {status:404,code:'META_STUDIO'});
    return JSON.parse(row.body);
  }
  function save(id, data) {
    if (data.studioId !== id) fail();
    const c = data.connection;
    if (!c?.connected) {
      delete data.contactBook;
      delete data.history;
      for (const t of data.threads) t.reminderAt=null;
      for (const job of data.outbox) if (job.state === 'queued') job.state = 'cancelled';
      for (const t of data.threads) for (const m of t.messages) if (m.status === 'queued') m.status = 'cancelled';
    }
    db.prepare('UPDATE studios SET phone=?, account=?, body=? WHERE id=?')
      .run(c?.connected ? c.phoneNumberId : null, c?.connected ? c.businessAccountId : null, JSON.stringify(data), id);
  }
  function change(id, callback) {
    return tx(() => {
      const data = read(id), result = callback(data);
      save(id, data);
      return result;
    });
  }
  return {
    read, change, check,
    seed(data) {
      if (!/^[a-f0-9]{24}$/.test(data.studioId)) fail();
      return tx(() => {
        db.prepare('INSERT INTO studios (id,body) VALUES (?,?)').run(data.studioId,'{}');
        save(data.studioId, data);
      });
    },
    pending(id) {
      check();
      return !!db.prepare("SELECT 1 FROM intake WHERE studio=? AND state IN ('ready','review') LIMIT 1").get(id);
    },
    owner(phone) { return db.prepare('SELECT id FROM studios WHERE phone=?').get(phone)?.id || null; },
    ownerOfAccount(account) {
      const rows = db.prepare('SELECT id FROM studios WHERE account=? LIMIT 2').all(account);
      return rows.length === 1 ? rows[0].id : null;
    },
    intake(batch) {
      return tx(() => {
        const insert = db.prepare('INSERT OR IGNORE INTO intake (studio,fingerprint,epoch,payload,state) VALUES (?,?,?,?,?)');
        let accepted = 0;
        for (const row of batch) {
          const result = insert.run(row.studio || '-', row.fingerprint, row.epoch || '-',
            row.studio ? JSON.stringify(row.change) : null, row.studio ? 'ready' : 'quarantined');
          accepted += result.changes;
        }
        return accepted;
      });
    },
    drain(apply, limit = 64) {
      let processed = 0;
      for (let i=0; i<limit; i++) {
        const row = db.prepare("SELECT * FROM intake WHERE state='ready' ORDER BY seq LIMIT 1").get();
        if (!row) break;
        try { tx(() => {
          const data = read(row.studio);
          const active = data.enabled && data.connection?.connected && String(data.connection.connectedAt) === row.epoch;
          if (active) {
            apply(data, JSON.parse(row.payload));
            save(row.studio,data);
          }
          db.prepare('UPDATE intake SET state=?,payload=NULL WHERE seq=?').run(active ? 'done' : 'quarantined',row.seq);
        }); } catch {
          // Isolate a malformed signed event, hold this studio's outbound queue.
          tx(()=>db.prepare("UPDATE intake SET state='review' WHERE seq=?").run(row.seq));
        }
        processed++;
      }
      return processed;
    },
    count(state) { return db.prepare('SELECT count(*) AS n FROM intake WHERE state=?').get(state).n; },
    reopen() { check(); db.close(); db = new DatabaseSync(file); check(); },
    close() { db.close(); db = null; }
  };
}
module.exports = { createStore, safe };
