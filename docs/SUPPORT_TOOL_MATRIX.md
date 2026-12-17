# Studio X OS support tools

The registry in [supportTools.js](../backend/saas/supportTools.js) accepts only five operations selected by the server. A chat message, uploaded file or model response cannot supply a database query, URL, command, workspace, actor or permission grant. The tools do not contact payment processors, storage providers or clients.

## Shared safeguards

- Support must be enabled. The active tenant database, help scope, signed session, account, membership, local user and current module access must agree. Checks use [workspace session validation](../backend/saas/access.js) and [local session validation](../backend/services/studioSecurity.js) without extending the session. The permission check can explain incomplete setup. The other checks require completed setup. Pending reset cleanup blocks execution.
- A document reference can be an exact visible number of 1 to 40 letters, digits, dots, underscores, slashes or hyphens, starting with a letter or digit, with an optional leading #. A 24-character hex value selects by internal ID. Missing references lead to one focused question. Invalid, inaccessible, ambiguous and absent records yield no document details. Never paste a client URL, payment credential or sign-in code.
- Audits record account, studio, issue or internal record ID, operation, timestamp and a fixed outcome. They omit document content, names, public numbers, payment references, links, token values and file bytes. The registry fails closed when it cannot start an audit. See [supportCore.js](../backend/saas/supportCore.js) for retention.
- Each read check runs once per request. The chat layer limits attempts, handles duplicate requests and exposes escalation for unresolved issues. A successful read does not prove the user’s device recovered. Only the seat recovery below can produce a tool-verified resolution. Other outcomes call for user confirmation or support review.

## Permissions and behavior

| Tool | Who can run it | Evidence and input | Side effects, verification and recovery |
| --- | --- | --- | --- |
| Payment | Owner, admin or staff with invoice read access | Invoice number or ID in this studio. Reads issued state, recorded balance, local test orders, reservation age, receipt matches and document revision. | Read only. A pending discrepancy goes to support. A reservation younger than 30 seconds can be waiting. A paid record prompts a display check. No collection, manual marking, retry or request to pay again. |
| Link | Owner or admin allowed to share the document. Project and quote links require full access. | Quote or invoice number or ID. A project ID must resolve to one accepted quote. Checks public eligibility, studio binding, stored token hash, revocation, expiry and the separate quote acceptance deadline. | Read only. Checks the current document, never the private URL the client received. Review sharing or expiry in the normal document flow. No new link or message. |
| Upload | Member with the relevant data, settings, gallery or document module | For a local asset ID, inspects backup status. For a profile image ID, checks metadata belonging to the signed-in uploader. Checks cover upload access and configured storage when applicable. | Read only. No image bytes, external files or storage credentials returned. Preserves originals and offers escalation when the upload cannot be verified. |
| Permission | Any authenticated studio member | Current setup, plan, module assignment, role and selected module’s create restrictions. Team checks include owner eligibility and seat availability. | Read only. Points to the relevant workspace condition. No change to roles, access, plan, billing or setup. An unrestricted module alone cannot prove every record action is available. |
| Refresh | Current owner with matching workspace ownership, full local owner privileges, active access and the team module | Server-approved seat issue ID. Requires a full studio with exactly one already expired pending invitation, no accepting invitations and a consistent seat count. | One conditional expiration via the [existing invitation service](../backend/saas/service.js), protected by the archive gate. See the recovery checks below. |

## Seat recovery

The service rejects expired invitations during acceptance. Expiring one already unusable invitation frees its reservation without revoking an active invitation or changing anyone’s membership. Support never processes accepting invitations or sends an invitation.

1. Check the seat count against active members and pending invitations. Stop on a discrepancy, an available seat, more than one expired invitation or any acceptance in progress.
2. Audit the specific invitation and revalidate the owner. In one transaction, require the same studio and invitation ID, pending state and expiry no later than the original check. Decrement the reserved count only if that invitation changed. Concurrent attempts cannot decrement it twice.
3. Re-read the invitation, member and invitation counts, seat limit and reserved count, even when the write outcome is uncertain. Verify only after exactly one confirmed change, one fewer pending invitation, the same member count and seat limit, and one available seat.
4. Never repeat an ambiguous write. If availability is confirmed but attribution is uncertain, ask the user to check the workspace. If evidence is incomplete, leave the issue unresolved for support.

## Current limits

- [Invoice checkout](../backend/services/invoicePayments.js) stores test transactions. Support compares the stored references. Direct UPI, bank transfers and live processor settlement cannot be confirmed here.
- [Independent studio access](../backend/saas/access.js) currently blocks gallery, Drive gallery and media routes. This release exposes no tenant upload queue, storage quota or preview-job status for support to inspect or restart. A backup record or image metadata does not show whether a stalled gallery reached its preview stage.
- Document sharing and consequential actions stay in the normal product workflow. Tools cannot change permissions, issue refunds, reset a workspace, delete originals or submit a support ticket.

## Disposable verification

From the backend directory, set STUDIO_AUDIT_MONGOD to the absolute path of a local mongod executable and run `node --test tests/saas-support-tools.test.js`. The test starts a fresh loopback replica set in a temporary directory, rejects configured database URLs, and checks two studios, multiple roles, revoked sessions, concurrent attempts, ambiguous writes, unavailable auditing and missing storage configuration.

For browser QA, use a disposable studio with one active owner, one expired but pending invitation and both the seat limit and reserved count set to two. Ask Help to “Refresh team seats” before opening Workspace & plan, whose normal page load also expires stale invitations. Check that the reservation drops to one, the invitation becomes expired, membership stays active and a repeat cannot free another seat.
