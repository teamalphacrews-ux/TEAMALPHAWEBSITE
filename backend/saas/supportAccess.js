// Explicit even for members who have no operational modules or are in initial setup.
function memberPath(method, path) {
  if (method === 'GET')
    return /^\/api\/saas\/help\/(?:config|bulletins|tickets(?:\/[a-f\d]{24})?|issues(?:\/[a-f\d]{24})?)$/.test(
      path,
    );
  if (method !== 'POST') return false;
  return /^\/api\/saas\/help\/(?:tickets(?:\/[a-f\d]{24}\/(?:reply|reopen))?|articles|issues(?:\/[a-f\d]{24}\/(?:message|feedback|preview))?)$/.test(
    path,
  );
}
module.exports = { memberPath };
