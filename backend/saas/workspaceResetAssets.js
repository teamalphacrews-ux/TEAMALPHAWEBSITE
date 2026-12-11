const { currentWorkspace, workspaceDatabase } = require('./tenantContext');

const RESOURCE_TYPES = ['image', 'video', 'raw'];
const MAX_ASSETS = 10000;
const MAX_PAGES = 1000;
const MAX_REFERENCES = 10000;
const fail = (message, code = 'WORKSPACE_RESET_ASSET_INVALID', status = 409) =>
  Object.assign(new Error(message), { status, code });
const invalid = () => fail('A hosted upload could not be safely matched to this studio.');
const unavailable = () => fail('Hosted upload cleanup could not be confirmed. Please retry.', 'WORKSPACE_RESET_ASSET_UNAVAILABLE', 503);

// These server-owned public-ID namespaces are disjoint from the old shared
// folders. URLs or user-editable document fields never authorize provider deletion.
function resetAssetPrefix(workspaceId) {
  return 'studio-x-os/workspaces/' + workspaceDatabase(workspaceId).slice(7) + '/';
}

function scopeFor(workspaceId, database) {
  const databaseName = workspaceDatabase(workspaceId);
  const id = databaseName.slice(7);
  const scope = currentWorkspace();
  if ((scope && (scope._id !== id || scope.databaseName !== databaseName)) ||
      (database && (database.databaseName !== databaseName || typeof database.collection !== 'function'))) {
    throw fail('The upload inventory does not belong to this studio.', 'WORKSPACE_RESET_ASSET_SCOPE', 403);
  }
  return id;
}

function providerConfiguration(env) {
  const { CLOUDINARY_CLOUD_NAME: cloudName, CLOUDINARY_API_KEY: apiKey, CLOUDINARY_API_SECRET: apiSecret } = env;
  if (![cloudName, apiKey, apiSecret].every(value => typeof value === 'string' && value.trim())) return null;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(cloudName)) throw unavailable();
  return { cloudName, options: { cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret, timeout: 20000 } };
}

function validateDescriptor(workspaceId, descriptor, cloudName) {
  if (!descriptor || typeof descriptor !== 'object' || Array.isArray(descriptor) ||
      descriptor.version !== 1 || descriptor.provider !== 'cloudinary' || descriptor.workspaceId !== workspaceId ||
      descriptor.cloudName !== cloudName || !RESOURCE_TYPES.includes(descriptor.resourceType) || descriptor.deliveryType !== 'upload' ||
      typeof descriptor.assetId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(descriptor.assetId) ||
      typeof descriptor.publicId !== 'string' || descriptor.publicId.length > 1024 ||
      !descriptor.publicId.startsWith(resetAssetPrefix(workspaceId)) ||
      descriptor.publicId.split('/').some(part => !part || part === '.' || part === '..' || !/^[A-Za-z0-9_.-]+$/.test(part))) {
    throw invalid();
  }
  // Return only durable, non-secret fields. Do not journal arbitrary SDK payloads.
  return { version: 1, provider: 'cloudinary', workspaceId, cloudName,
    assetId: descriptor.assetId, publicId: descriptor.publicId,
    resourceType: descriptor.resourceType, deliveryType: descriptor.deliveryType };
}

function descriptorFor(workspaceId, resource, cloudName) {
  const recordedOwner = resource?.context?.custom?.studio_workspace_id;
  if (recordedOwner != null && recordedOwner !== workspaceId) throw invalid();
  return validateDescriptor(workspaceId, { version: 1, provider: 'cloudinary', workspaceId, cloudName,
    assetId: resource?.asset_id, publicId: resource?.public_id,
    resourceType: resource?.resource_type, deliveryType: resource?.type }, cloudName);
}

// Read URL fields only: binary receipts/profile images and archive chunks live in
// this tenant database and are erased by the caller's transactional record reset.
// NAS paths, Google file IDs, backup provider content and arbitrary notes are excluded.
const REFERENCE_FIELDS = {
  studioconfigs: ['coverImage', 'logoUrl', 'profilePhotoUrl'],
  quotations: ['design.coverImage', 'issuer.logoUrl'],
  quotetemplates: ['design.coverImage'],
  invoices: ['design.coverUrl', 'issuer.logoUrl'],
  leads: ['coverImage', 'coverUrl'],
  galleries: ['url'],
  drivegalleries: ['thumbnail'],
  galleryevents: ['thumbnail'],
  media: ['thumbnail'],
  messages: ['attachments.url'],
  contactdocuments: ['url'],
};

function valuesAt(value, parts) {
  if (Array.isArray(value)) return value.flatMap(item => valuesAt(item, parts));
  if (!parts.length) return typeof value === 'string' ? [value] : [];
  return value && typeof value === 'object' ? valuesAt(value[parts[0]], parts.slice(1)) : [];
}

async function legacyWarnings(database, workspaceId, env) {
  const hosted = new Set(), disk = new Set();
  const ownedClouds = new Set();
  let apiOrigin;
  try { apiOrigin = new URL(env.API_PUBLIC_URL).origin; } catch { /* Relative legacy disk references are still recognizable. */ }
  for (const [collection, fields] of Object.entries(REFERENCE_FIELDS)) {
    const projection = Object.fromEntries(fields.map(field => [field, 1]));
    projection._id = 0;
    const cursor = database.collection(collection).find({}, { projection });
    try {
      for await (const row of cursor) {
        for (const value of fields.flatMap(field => valuesAt(row, field.split('.')))) {
          let url;
          try { url = new URL(value, 'https://workspace-reset.invalid'); } catch { continue; }
          if (!['http:', 'https:'].includes(url.protocol)) continue;
          if (url.hostname === 'res.cloudinary.com') {
            if (url.pathname.includes('/' + resetAssetPrefix(workspaceId))) ownedClouds.add(url.pathname.split('/')[1]);
            else hosted.add(value);
          }
          if (/^\/uploads\/(?:chats|temp)\//.test(url.pathname) &&
              (value.startsWith('/') && !value.startsWith('//') || apiOrigin && url.origin === apiOrigin)) disk.add(value);
          if (hosted.size + disk.size > MAX_REFERENCES) throw fail('Too many hosted upload references to review safely.', 'WORKSPACE_RESET_ASSET_LIMIT', 413);
        }
      }
    } finally { await cursor.close?.(); }
  }
  const warnings = [{ code: 'LEGACY_UPLOAD_ORPHANS_UNATTRIBUTABLE', count: 0,
    message: 'Older uploads in shared storage cannot be attributed to a studio. Unreferenced legacy uploads are not counted or deleted.' }];
  if (hosted.size) warnings.push({ code: 'LEGACY_HOSTED_UPLOADS_UNSCOPED', count: hosted.size,
    message: 'Referenced hosted images without verified studio ownership are not deleted. This is a count of distinct references, not a provider inventory.' });
  if (disk.size) warnings.push({ code: 'LEGACY_LOCAL_UPLOADS_UNSCOPED', count: disk.size,
    message: 'Referenced legacy local files without verified studio ownership are not deleted.' });
  return { warnings, ownedClouds };
}

// This tenant-local marker survives a disconnected or failed upload attempt.
// Record it under the retained upload lease, before contacting the provider.
async function recordResetAssetStore({ database, workspaceId, cloudName }) {
  const id = scopeFor(workspaceId, database);
  if (!database || typeof cloudName !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(cloudName)) throw invalid();
  try {
    const saved = await database.collection('workspaceuploadstores').updateOne({ _id: 'cloudinary:' + cloudName }, {
      $setOnInsert: { version: 1, provider: 'cloudinary', workspaceId: id, cloudName },
      $set: { lastUploadAttemptAt: new Date() },
    }, { upsert: true });
    if (saved?.acknowledged !== true || saved.matchedCount !== 1 && saved.upsertedCount !== 1) throw unavailable();
  } catch { throw unavailable(); }
}

async function recordedClouds(database, workspaceId) {
  const clouds = new Set();
  const cursor = database.collection('workspaceuploadstores').find({}, {
    projection: { _id: 0, version: 1, provider: 1, workspaceId: 1, cloudName: 1 },
  });
  try {
    for await (const row of cursor) {
      if (row.version !== 1 || row.provider !== 'cloudinary' || row.workspaceId !== workspaceId ||
          typeof row.cloudName !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(row.cloudName)) throw invalid();
      clouds.add(row.cloudName);
      if (clouds.size > MAX_REFERENCES) throw invalid();
    }
  } finally { await cursor.close?.(); }
  return clouds;
}

async function inventoryResetAssets({ database, workspaceId } = {}, { client, env = process.env } = {}) {
  const id = scopeFor(workspaceId, database);
  if (!database) throw fail('A verified studio database is required.', 'WORKSPACE_RESET_ASSET_SCOPE', 403);
  let references, markedClouds;
  try {
    references = await legacyWarnings(database, id, env);
    markedClouds = await recordedClouds(database, id);
  }
  catch (error) {
    if (error?.code === 'WORKSPACE_RESET_ASSET_LIMIT') throw error;
    throw unavailable();
  }
  const { warnings, ownedClouds } = references;
  const configuration = providerConfiguration(env);
  for (const cloud of markedClouds) ownedClouds.add(cloud);
  if ([...ownedClouds].some(cloud => !configuration || cloud !== configuration.cloudName)) {
    throw fail('Configure the original hosted upload storage before resetting this studio so its uploaded files can be removed.',
      'WORKSPACE_RESET_ASSET_CONFIGURATION_REQUIRED', 503);
  }
  const coverage = { cloudinary: configuration ? 'complete' : 'unconfigured', databaseFiles: 'tenant-database-reset',
    legacyOrphans: 'unattributable', external: 'excluded' };
  if (!configuration) {
    warnings.push({ code: 'HOSTED_UPLOAD_CLEANUP_UNCONFIGURED', count: 0,
      message: 'Hosted upload storage is not configured. Existing hosted files cannot be inventoried or deleted.' });
    return { assets: [], warnings, coverage };
  }
  const provider = client || require('cloudinary').v2;
  const assets = new Map();
  try {
    for (const resourceType of RESOURCE_TYPES) {
      const cursors = new Set();
      let cursor, pages = 0;
      do {
        if (++pages > MAX_PAGES) throw fail('Too many hosted uploads to inventory safely.', 'WORKSPACE_RESET_ASSET_LIMIT', 413);
        const page = await provider.api.resources({ ...configuration.options, resource_type: resourceType, type: 'upload',
          prefix: resetAssetPrefix(id), max_results: 500, context: true, ...(cursor && { next_cursor: cursor }) });
        if (!page || !Array.isArray(page.resources)) throw invalid();
        for (const resource of page.resources) {
          const descriptor = descriptorFor(id, resource, configuration.cloudName);
          if (descriptor.resourceType !== resourceType) throw invalid();
          const existing = assets.get(descriptor.assetId);
          if (existing && JSON.stringify(existing) !== JSON.stringify(descriptor)) throw invalid();
          assets.set(descriptor.assetId, descriptor);
          if (assets.size > MAX_ASSETS) throw fail('Too many hosted uploads to reset safely.', 'WORKSPACE_RESET_ASSET_LIMIT', 413);
        }
        cursor = page.next_cursor;
        if (cursor != null && cursor !== '') {
          if (typeof cursor !== 'string' || cursor.length > 2048 || /[\u0000-\u001f]/.test(cursor) || cursors.has(cursor)) throw invalid();
          cursors.add(cursor);
        }
      } while (cursor);
    }
  } catch (error) {
    if (['WORKSPACE_RESET_ASSET_INVALID', 'WORKSPACE_RESET_ASSET_LIMIT'].includes(error?.code)) throw error;
    throw unavailable();
  }
  return { assets: [...assets.values()].sort((a, b) => a.publicId.localeCompare(b.publicId) || a.assetId.localeCompare(b.assetId)), warnings, coverage };
}

function isNotFound(error) {
  return [error?.http_code, error?.statusCode, error?.status, error?.error?.http_code].includes(404);
}

async function deleteResetAsset(workspaceId, descriptor, { client, env = process.env } = {}) {
  const id = scopeFor(workspaceId);
  const configuration = providerConfiguration(env);
  if (!configuration) throw unavailable();
  const expected = validateDescriptor(id, descriptor, configuration.cloudName);
  const provider = client || require('cloudinary').v2;
  const read = async () => {
    try { return await provider.api.resource_by_asset_id(expected.assetId, { ...configuration.options, context: true }); }
    catch (error) { if (isNotFound(error)) return null; throw unavailable(); }
  };
  const current = await read();
  if (!current) return { deleted: true, alreadyAbsent: true };
  if (JSON.stringify(descriptorFor(id, current, configuration.cloudName)) !== JSON.stringify(expected)) throw invalid();
  try {
    // Delete by the immutable provider ID, never by a URL or replaceable public ID.
    // Invalidation requests CDN expiry; it is not a promise of instantaneous cache removal.
    const result = await provider.api.delete_resources_by_asset_ids([expected.assetId], { ...configuration.options, invalidate: true });
    if (!result || typeof result !== 'object' || result.error) throw unavailable();
  } catch { throw unavailable(); }
  if (await read()) throw unavailable();
  return { deleted: true, alreadyAbsent: false };
}

module.exports = { inventoryResetAssets, deleteResetAsset, resetAssetPrefix, recordResetAssetStore };
