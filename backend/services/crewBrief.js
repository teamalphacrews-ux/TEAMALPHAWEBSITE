const { randomBytes } = require('node:crypto');
const Project = require('../models/StudioProject');
const { createShareToken, parseShareWorkspaceId } = require('../saas/publicTokens');
const { currentWorkspace } = require('../saas/tenantContext');
const { hasFeature } = require('../saas/entitlements');
const { accessStatus } = require('../saas/plans');
const { hasFullAccess } = require('../utils/moduleAccess');
const { tokenHash } = require('../utils/quoteLifecycle');

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const unavailable = () => fail(404, 'This crew link is unavailable. Ask the studio for a current call sheet.');
const changed = () => fail(409, 'The project or its crew link has changed. Refresh before sharing.');
function enabled() {
  const workspace = currentWorkspace();
  return workspace && hasFeature(workspace, 'crew') && ['active','trialing'].includes(accessStatus(workspace));
}
function authorize(req) {
  if (!enabled() || !['owner','admin'].includes(req.workspaceRole) || !hasFullAccess(req.user))
    fail(403, 'Sharing call sheets requires a full-access studio administrator and an active crew plan.');
}
function text(value, limit, multiline = false) {
  const invalid = multiline ? /[\x00-\x08\x0b\x0c\x0e-\x1f]/ : /[\x00-\x1f]/;
  if (typeof value !== 'string' || !value.trim() || value.length > limit || invalid.test(value))
    fail(400, 'Complete all four call sheet fields within their character limits.');
  return value.trim();
}
// Use this explicit snapshot for both the review and the guest response. Never
// project the project, its contact, roster, session notes or billing records.
function snapshot({ title, timing, place, duties, expiresAt }) {
  return { title, timing, place, duties, expiresAt };
}
const active = () => ({
  status: 'Booked', 'crewBriefSecret.expiresAt': { $gt: new Date() },
  $expr: { $eq: ['$crewBriefSecret.projectVersion', '$updatedAt'] },
});
async function status(id) {
  const row = await Project.findOne({ _id:id, ...active() }).select('+crewBriefSecret').lean();
  const sheet = row?.crewBriefSecret;
  return { sheet: sheet ? { ...snapshot(sheet), version: sheet.version } : null };
}
async function publish(id, body) {
  if (body?.confirm !== true || ![1,3,7].includes(body.days)) fail(400, 'Review the call sheet and choose a link lifetime.');
  if (typeof body.projectVersion !== 'string' || !Number.isFinite(Date.parse(body.projectVersion))) changed();
  const projectVersion = new Date(body.projectVersion);
  const selector = createShareToken();
  const proof = randomBytes(32).toString('hex');
  const sheet = {
    title: text(body.title,100), timing: text(body.timing,240), place: text(body.place,350),
    duties: text(body.duties,2500,true), projectVersion,
    version: randomBytes(12).toString('hex'), expiresAt: new Date(Date.now() + body.days * 86400000),
    hash: tokenHash(selector + '.' + proof),
  };
  // Do not replace a live sheet silently, even from a second open browser tab.
  const result = await Project.updateOne({
    _id:id, status:'Booked', updatedAt:projectVersion,
    $or:[{crewBriefSecret:null}, {'crewBriefSecret.expiresAt':{$lte:new Date()}},
      {'crewBriefSecret.projectVersion':{$ne:projectVersion}}],
  }, { $set:{ crewBriefSecret:sheet } }, { runValidators:true, timestamps:false });
  if (!result.matchedCount) changed();
  return { fragment: selector + '.' + proof, sheet:{ ...snapshot(sheet), version:sheet.version } };
}
async function revoke(id, version) {
  if (typeof version !== 'string' || !/^[a-f0-9]{24}$/.test(version)) changed();
  const result = await Project.updateOne({ _id:id, 'crewBriefSecret.version':version },
    { $unset:{ crewBriefSecret:1 } }, { timestamps:false });
  if (!result.matchedCount) changed();
  return { sheet:null };
}
async function read(selector, proof) {
  // The URL selector alone cannot grant access. The browser sends the other
  // half of the fragment in a POST body so it stays out of HTTP access logs.
  if (!enabled() || parseShareWorkspaceId(selector) !== String(currentWorkspace()._id) ||
      typeof proof !== 'string' || !/^[a-f0-9]{64}$/.test(proof)) unavailable();
  const row = await Project.findOne({
    ...active(), 'crewBriefSecret.hash': tokenHash(selector + '.' + proof),
  }).select('+crewBriefSecret').lean();
  if (!row) unavailable();
  return snapshot(row.crewBriefSecret);
}
module.exports = { authorize, status, publish, revoke, read };
