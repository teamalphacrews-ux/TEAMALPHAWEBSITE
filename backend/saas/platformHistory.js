const mongoose = require('mongoose');
const { Account } = require('./models');
const { validId, failure } = require('./access');

const MINUTE = 60_000, DAY = MINUTE * 1440, DAYS = 30, LOGIN_LIMIT = 50;
const midnight = time => Math.floor(time / DAY) * DAY;
const dayKey = time => new Date(time).toISOString().slice(0, 10);
const since = time => new Date(midnight(time) - (DAYS - 1) * DAY);

// One UTC document per account/day. Keep no session IDs, URLs, addresses,
// studio references or device information. Cross-device minutes count once.
const schema = new mongoose.Schema({
  accountId: { type: mongoose.Schema.Types.ObjectId, required: true },
  date: { type: String, required: true },
  lastSeenAt: Date, lastLoginAt: Date,
  minutes: [Number], loginTimes: [Date], signIns: Number,
  expiresAt: { type: Date, required: true },
}, { versionKey: false });
schema.index({ accountId: 1, date: -1 }, { unique: true });
schema.index({ lastSeenAt: -1 });
schema.index({ lastLoginAt: -1 }, { sparse: true });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const PlatformHistory = mongoose.connection.models.SaaSPlatformHistory ||
  mongoose.connection.model('SaaSPlatformHistory', schema);

async function record(accountId, time, { login, heartbeat }) {
  const at = new Date(time);
  const filter = { accountId, date: dayKey(time) };
  const changes = {
    $setOnInsert: { expiresAt: new Date(midnight(time) + DAYS * DAY) },
    $max: { lastSeenAt: at, ...(login && { lastLoginAt: at }) },
    ...(heartbeat && { $addToSet: { minutes: Math.floor((time - midnight(time)) / MINUTE) } }),
    ...(login && {
      $inc: { signIns: 1 },
      $push: { loginTimes: { $each: [at], $sort: -1, $slice: LOGIN_LIMIT } },
    }),
  };
  let result;
  try {
    result = await PlatformHistory.updateOne(filter, changes, { upsert: true, maxTimeMS: 3000, setDefaultsOnInsert: false });
  } catch (error) {
    // Another API process may have inserted the first sample for the day.
    if (error.code !== 11000) throw error;
    return PlatformHistory.updateOne(filter, changes, { maxTimeMS: 3000 });
  }
  // An already verified request may finish after the account was removed.
  if (result.upsertedCount && !await Account.exists({ _id: accountId })) {
    await PlatformHistory.deleteMany({ accountId });
  }
}

async function history(accountId, time = Date.now()) {
  if (!validId(accountId)) throw failure(400, 'Choose a valid account.');
  const start = since(time).getTime();
  const rows = await PlatformHistory.find({ accountId, date: { $gte: dayKey(start), $lte: dayKey(time) } })
    .select('date minutes signIns loginTimes lastSeenAt lastLoginAt').sort({ date: -1 }).limit(DAYS).lean();
  if (!await Account.exists({ _id: accountId })) throw failure(404, 'This account is no longer available.');
  const byDate = new Map(rows.map(row => [row.date, row]));
  const daily = Array.from({ length: DAYS }, (_, i) => {
    const date = dayKey(start + i * DAY), row = byDate.get(date);
    return { date, activeMinutes: row?.minutes?.length || 0, signIns: row?.signIns || 0 };
  });
  return {
    lastSeenAt: rows[0]?.lastSeenAt || null,
    lastLoginAt: rows.find(row => row.lastLoginAt)?.lastLoginAt || null,
    logins: rows.flatMap(row => row.loginTimes || []).slice(0, LOGIN_LIMIT),
    daily,
  };
}

module.exports = { PlatformHistory, record, history, dayKey, since };
