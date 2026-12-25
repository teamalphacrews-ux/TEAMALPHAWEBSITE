'use strict';

const object = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const text = maxLength => ({ type: 'string', maxLength });
const nonblank = max => ({ ...text(max), minLength: 1, pattern: '\\S' });
const choice = (...values) => ({ type: 'string', enum: values });
const id = { ...text(24), minLength: 24, pattern: '^[a-fA-F0-9]{24}$' };
const email = { ...text(254), pattern: '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$' };
const day = { ...text(10), pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
const pageSize = 25;
const paging = {
  search: nonblank(160),
  offset: { type: 'integer', minimum: 0, maximum: 1000000 },
  limit: { type: 'integer', minimum: 1, maximum: pageSize },
};
const listOutput = 'Returns items, matched count and nextOffset (null on the last page).';
const error = (message, status = 400) => Object.assign(new Error(message), { status });
function checkedId(value) {
  if (typeof value !== 'string' || !/^[a-f\d]{24}$/i.test(value)) throw error('Choose a valid record ID.');
  return value.toLowerCase();
}

// The native APIs may populate references with entire client or lead records.
// Copy only named scalar values. Never forward populated objects, links or credentials.
function ref(value) {
  const raw = value?._id ?? value;
  const result = raw?._bsontype === 'ObjectId' ? String(raw) : raw;
  return typeof result === 'string' && /^[a-f\d]{24}$/i.test(result) ? result.toLowerCase() : undefined;
}
const clean = (value, max = 500) => value.slice(0, max)
  .replace(/(?:[a-z][\w+.-]{1,15}:\/\/|www\.|\/(?:quote|invoice|join|invite|api)\/)\S+/gi, '[link removed]')
  .replace(/\b(?:sxm_[A-Za-z0-9_-]+|Bearer\s+\S+)/gi, '[credential removed]')
  .replace(/\b(?:password|passcode|secret|token|api[ _-]?key)\s*[:=]\s*[^\r\n]*/gi, '[private detail removed]');
function fields(row, keys, max = 500) {
  const result = {};
  for (const key of keys.split(' ')) {
    const value = row?.[key];
    if (typeof value === 'string') result[key] = clean(value, max);
    else if (value instanceof Date) result[key] = value.toISOString();
    else if (value === null || typeof value === 'boolean' || Number.isFinite(value)) result[key] = value;
  }
  return result;
}
const array = value => Array.isArray(value) ? value : [];

// Native lists are unpaginated. Filter on the public projection before
// counting matches so private fields cannot be searched through this endpoint.
function page(rows, { search = '', offset = 0, limit = 10 }, view, searchKeys, matches = () => true) {
  const query = search.trim().toLowerCase();
  const keys = searchKeys.split(' ');
  const items = [];
  let matched = 0;
  for (const row of array(rows)) {
    const item = view(row);
    if (query && !keys.map(key => item[key]).join(' ').toLowerCase().includes(query)) continue;
    if (!matches(item)) continue;
    if (matched++ >= offset && items.length < Math.min(limit, pageSize)) items.push(item);
  }
  return { items, matched, nextOffset: offset + items.length < matched ? offset + items.length : null };
}

module.exports = {
  object, text, nonblank, choice, id, email, day, paging, pageSize, listOutput,
  error, checkedId, ref, clean, fields, array, page,
};
