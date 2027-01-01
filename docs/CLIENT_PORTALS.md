# Verified client portal domains

The optional backend setting `SAAS_VERIFIED_CLIENT_PORTALS` associates a dedicated HTTPS origin with exactly one commercial workspace. Leave it blank to keep using `FRONTEND_URL`. The personal installation ignores it.

Only the deployment operator can configure a domain. No studio profile, contact, request body, Host or forwarded header can choose a client origin. Each entry is an array containing the lowercase workspace ID and exact HTTPS origin. This example uses fictional values.

```json
[["aaaaaaaaaaaaaaaaaaaaaaaa", "https://couples.fictional.test"]]
```

## Check ownership in Studio X OS

In **Studio workspace → Branded client domain**, the current owner can request a TXT record for a dedicated hostname. The application displays the current address separately. Add the DNS entry at your provider and choose **Verify ownership**. The server looks up only the generated TXT name. Each challenge expires after 48 hours. Failed checks can be retried after 30 seconds. Removing or replacing a check invalidates the previous value without changing the active domain.

An authenticated platform operator can read successful, unexpired checks from `GET /api/platform/client-domains` and page with the response's `next` cursor as `?after=`. The platform team should recheck each DNS value and confirm the record remains in the queue immediately before activation. The check confirms control of a record at a point in time. It cannot establish legal ownership, safe hosting or control of the TLS certificate. A new check cannot override an existing operator mapping.

## Before enabling a domain

1. Independently verify the workspace, the owner's authority to use the hostname and current DNS control. Require a fresh, random DNS TXT challenge before onboarding or reassigning it. Keep an operator record of the verification. Use the in-app verification above and independently check the result.
2. Provision the dedicated custom hostname, DNS records, HTTPS certificate and renewal monitoring on a trusted static host. A domain receiving a client link can see its bearer token. Do not share the origin with another app, customer, analytics script or untrusted service worker.
3. Serve the commercial client frontend with `VITE_API_URL` set to the canonical HTTPS API origin. Route only `/quote/<workspaceId>.<secret>` and `/invoice/<workspaceId>.<secret>` for the assigned workspace to the client application shell. Permit the required static assets and reject unrelated paths, including admin, sign-in and API routes. Disable request-path logging for bearer URLs. Send `Referrer-Policy: no-referrer` and `Cache-Control: no-store` on the shell. Verify that external redirects never receive the path.
4. Preserve `FRONTEND_URL` and all existing canonical account settings. Set the backend-only mapping on each web and worker process and restart them together. Use lowercase public DNS names without ports, wildcards, paths or trailing slashes. Invalid entries, reserved hosts, duplicate workspace IDs and duplicate origins reject the entire mapping at startup. Validate in a private staging environment first.
5. Use fictional documents to verify sharing, regeneration, revocation, Smart Link actions and the absence of session credentials in portal requests. Confirm that a second workspace cannot authorize the same origin. Verify account and realtime access remains unavailable from the portal.

## Scope and removal

The API grants credential-free cross-origin access to supported public document actions only when the token prefix matches the portal workspace. Normal checks for an active workspace, the full bearer token, revocation and expiration still apply. CORS controls browser access. Anyone holding a valid bearer link can use it, including through the canonical site. Do not put this domain in a general credentialed CORS allowlist.

The application does not create DNS records, issue certificates, configure the static host or continuously verify ownership. If ownership, hosting or TLS becomes uncertain, stop sharing immediately, revoke affected links and rotate them on a trusted origin. Removing the mapping alone does not revoke existing tokens. Keep control of the old domain until every related link has expired or been revoked.
