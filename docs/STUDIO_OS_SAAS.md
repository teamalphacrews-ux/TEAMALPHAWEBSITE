# Studio OS SaaS foundation

Status: local implementation, 26 October 2026. This is a gated foundation for a commercial product, not a completed production launch. No production migration or deployment is implied by these changes.

The existing Team Alpha installation continues to use its original database and authentication. New independent studios use separate operational databases. Both SaaS feature flags remain disabled by default. The current local environment has no MongoDB connection configured, so real database provisioning and cross-studio workflows have not been verified end to end against Atlas.

## Implemented flows

- `/signup` contains studio registration and the initial 14-day Starter trial. Registration is admitted only when both SaaS gates allow it. A saved SaaS identity can belong to several studios; account credentials are stored as password hashes in the global identity directory.
- `/auth` supports SaaS studio sign-in alongside the established Team Alpha sign-in. A workspace picker lists only the account's active memberships, and switching issues a session for the selected studio.
- `/admin/workspace` provides workspace, team and subscription controls. `/admin/subscription` opens the subscription view. SaaS `/admin/users` uses team management instead of the legacy password-vault account manager.
- An owner can reserve a seat and create an invitation for a specific email and an `admin` or `staff` role. The shareable `/join/:token` link is returned once; the server stores its hash. Invitation acceptance requires the addressed account's password, or creation of that account. Invitation expiry, cancellation, role changes and member removal are handled server-side. Invitations currently use manual link sharing; they are not automatically emailed.
- Owners manage membership and subscription actions. Administrators use studio operations while owner-only security and recovery checks still apply. Staff access follows route-level policies: general records and finance can be read, and selected calendar, task, crew and client-support actions are permitted. Quotation/template management, invoice editing, membership, studio configuration changes and integration administration remain restricted. Permissions are enforced by the API, not just hidden buttons.
- A current trial or active subscription permits normal authorized operations. An ended trial, past-due subscription or cancelled subscription makes the workspace read-only while preserving access to its records and renewal controls. Membership removal and session revocation are checked again on subsequent requests.
- Quotes and invoices can use the existing client smart-link flow. New links include a workspace routing prefix plus a random secret; the complete token is hashed. Legacy links retain their existing format. A prefixed link resolves only an active, provisioned workspace and never retries against Team Alpha data if lookup fails. Public smart-link requests do not inherit an unrelated viewer's signed-in studio role.

## Data isolation and compatibility

The global control-plane models are `SaaSAccount`, `SaaSWorkspace`, `SaaSMembership`, `SaaSInvitation` and `SaaSBillingEvent`. A workspace has a server-owned identity, provisioning state, plan, membership limits and immutable database name.

Each new studio database is named `studio_<24-character-workspace-id>`. The browser cannot choose a database name. `tenantContext.js` validates workspace identity and database name; `tenantModels.js`, installed before operational model imports, routes model calls, collections, documents and population to the selected connection. Existing singleton configuration and indexes therefore remain local to each database. Request authentication resolves the global account and active membership before operational access begins.

Provisioning creates the studio database's model indexes, an initial studio profile and owner membership before marking the workspace active. Partial provisioning is marked failed rather than admitted as an active studio. An account may own up to five studios through the current API.

Realtime events use a separate namespace for each studio. Workspace workers run the legacy installation once, then each active SaaS workspace when SaaS is enabled. Job failure in one studio does not stop the next. Quotation delivery, invoice delivery, backups, automation and Google polling execution are scoped. Team Alpha's existing records are not automatically copied, relabelled or migrated.

The original public Team Alpha photography website remains a single studio website. Separate tenant websites, studio-specific enquiry webhook keys, custom domains and a tenant migration tool are not implemented by this foundation.

## Monthly subscriptions

Every new studio starts with a free 14-day Studio X Starter trial. The choice made during signup records the preferred plan. Paid access requires a verified Razorpay subscription. Existing signup links and subscriptions keep their original plan IDs.

| Plan | Plan ID | Monthly price | Users | Devices |
| --- | --- | ---: | ---: | ---: |
| Studio X Starter | `starter` | ₹199 | 1 | 1 |
| Studio X Plus | `studio` | ₹399 | 3 | 6 |
| Studio X Pro | `scale` | ₹699 | 20 | 30 |

The owner uses one seat. Pending invitations reserve seats until accepted, revoked or expired. The database checks capacity when reserving a seat, and plan changes check the total reserved seats. Starter has no spare seat for an invitation.

Each studio shares one device limit across all users. Each signed-in browser profile or app installation counts as a device. Two tabs in the same profile share a slot. Signing out or reaching the session timeout frees the slot.

Each studio shares five independent monthly creation allowances. Enquiries, clients (contact records), projects, quotations and invoices each get 20 on Starter, 60 on Plus and unlimited on Pro. The same limits apply during the Starter trial. A conversion that creates a new record in another module counts there as well. Existing records remain available after the limit is reached. Edits, retries and verified recovery do not spend another slot. Deleting a record or resetting a studio does not refund slots.

Counts reset at midnight on the first day of the calendar month in the studio’s configured time zone, falling back to Asia/Kolkata. The registry preserves that time zone from the first metered operation, including across studio resets. Personal display preferences do not move the quota boundary. No scheduled purge is needed. The registry stores monthly counts by studio and module, including Pro activity, so a mid-month change of plan keeps the current usage. The first metered operation seeds usage from records created in that month. Records deleted before rollout cannot be reconstructed from this baseline. GET `/api/saas/workspace/records` returns only authorized counts, the per-module limit (null for unlimited), time zone and next reset instant.

Quote and production templates have separate stored limits of 2 each on Starter and 10 each on Plus. Pro has no template cap. These limits, seats and devices do not reset monthly.

Plus and Pro include team access, crew management, Shoot Day, Google Calendar sync and automatic quote and payment reminders. Sending requires a configured and authorized mail connection. Pro includes advanced finance reports, monthly analytics, custom staff permissions, AI drafting with an authorized provider, extended activity history and priority support within each severity level. Existing permissions and saved work survive downgrades. Owners can still disconnect provider accounts. Standalone installations are outside these subscription limits.

New checkouts require the matching monthly price, provider plan ID, API keys and webhook secret. The server verifies the Razorpay billing period, interval, currency and amount before creating a subscription. A checkout lease prevents duplicate mandates. Existing verified mandates retain their recorded prices. The server reconciles any unfinished mandate before creating another. The current checkout uses 120 monthly billing cycles.

Browser checkout completion alone does not activate paid access. The server verifies the payment signature and fetches the matching provider subscription. Webhooks validate `X-Razorpay-Signature` against the raw request bytes, deduplicate provider event IDs and reconcile server-side state. A workspace lease and conditional updates serialize billing reconciliation. Ambiguous provider timeouts remain in a reconciliation state instead of creating another mandate. Cancellation, an unresolved checkout and changes to an existing mandate may still require support; a complete self-service billing recovery and cancellation experience is a launch dependency.

Official provider references: [Create a subscription](https://razorpay.com/docs/api/payments/subscriptions/create-subscription/), [subscription integration](https://razorpay.com/docs/payments/subscriptions/integration-guide/), and [webhook verification and retry behavior](https://razorpay.com/docs/webhooks/validate-test/).

## Configuration

Keep secrets in private backend deployment settings. Never put database credentials, the JWT secret, Razorpay key secret or webhook secret into frontend code, `VITE_*` values, screenshots or Git.

| Backend variable | Purpose / current default |
| --- | --- |
| `SAAS_ENABLED` | New workspace sessions, APIs and tenant worker execution; disabled unless exactly `true`. Keep disabled pending staging verification. |
| `SAAS_SIGNUP_ENABLED` | Use `google` for verified Google registration only. The legacy `true` setting also permits password registration. All other values close public registration. Existing member sign-in is separate. |
| `SAAS_TRUST_PROXY_HOPS` | Optional trusted proxy count (`1` or `2`) used for source-IP throttling. Set only after verifying the deployment's proxy topology. |
| `MONGO_URI` | Base database connection. The database user must have the required permissions to create and operate the intended studio databases and indexes. The existing Team Alpha database must remain intact. |
| `JWT_SECRET` | Stable backend session signing secret. |
| `FRONTEND_URL` | Approved frontend origin for invitation links and existing document links; use HTTPS in production. It is validated before reserving invitation seats. |
| `SAAS_STARTER_MONTHLY_INR` | `199` for Studio X Starter. |
| `SAAS_STUDIO_MONTHLY_INR` | `399` for Studio X Plus. |
| `SAAS_SCALE_MONTHLY_INR` | `699` for Studio X Pro. |
| `RAZORPAY_STARTER_PLAN_ID` | Monthly INR plan for Studio X Starter. |
| `RAZORPAY_STUDIO_PLAN_ID` | Monthly INR plan for Studio X Plus. |
| `RAZORPAY_SCALE_PLAN_ID` | Monthly INR plan for Studio X Pro. |
| `RAZORPAY_KEY_ID` | Provider key ID for the selected test or live environment. |
| `RAZORPAY_KEY_SECRET` | Private provider API secret; never exposed to the browser. |
| `RAZORPAY_WEBHOOK_SECRET` | Separate secret for the backend `/api/saas/billing/webhook` endpoint. |
| `VAULT_SECRET` / `BACKUP_SECRET` | Preserve existing stable recovery keys where the original studio uses vault/recovery features. SaaS sign-in passwords do not use the reversible legacy vault. |

The frontend continues to use `VITE_API_URL` for its backend origin. No frontend Razorpay secret variable is required. The public catalog shows prices even when checkout is disabled. Test and live provider credentials and plan IDs must never be mixed.

## Integrations and launch dependencies

New studios do not inherit Team Alpha's Google, Gmail, WhatsApp, Sheets, Drive, gallery or legacy chat connections. Those integration APIs are blocked for tenant sessions until independent connection flows are implemented. Legacy SMTP delivery is disabled in a SaaS context, including quotation/invoice delivery and crew assignment/reminder emails. Manual quote/invoice link sharing remains available. Existing Team Alpha integration behavior continues in the legacy context.

Before enabling a public beta or taking subscription payments, complete and verify:

1. Configure matching Razorpay test plans and verify checkout, activation, renewal, failed payment, cancellation, duplicate events, reordered events and timeout reconciliation. Configure live keys and the live webhook only after test-mode sign-off.
2. Implement a verified-email account flow, secure password recovery and an operational transactional email pipeline. Current password sign-in and manual invitations are not a complete commercial identity lifecycle.
3. Build studio-owned integration credentials/consent and signed, authorized private file paths. Add tenant-specific enquiry intake before advertising website-to-CRM delivery for independent studios.
4. Verify actual Atlas provisioning permissions and index creation. Run real two-studio tests across CRUD, guessed IDs, populate/aggregate/raw collection calls, public smart links, realtime, queued jobs, backups, restores and concurrent requests. Test membership revocation, workspace switching and expired trials from separate browsers.
5. Prepare a dry-run legacy data migration with counts, recovery backup and rollback verification if Team Alpha is to become a SaaS workspace. No automatic migration currently exists.
6. Complete production ingress rate limiting, monitoring, database connection/capacity planning and recovery operations. The local in-process credential limiter is not a shared limit across multiple backend instances.
7. Complete product terms, privacy disclosures, billing/refund communication, customer support and cancellation/reconciliation operations for the actual commercial service.

Do not turn the feature flags on as a substitute for these checks. Local unit tests and a successful frontend build do not establish production tenant isolation or successful real payment collection. The current local preview cannot demonstrate those outcomes without a connected test database and provider test configuration.

## Contact, project, task and enquiry saves

The commercial API writes retry receipts to the studio's existing `studiooperationleases` collection, in the same transaction as the business record. Rows with the `create:` prefix have no expiry date. Keep them when cleaning up expired leases. Old `manualcreationreceipts` remain readable. The personal installation retains its original storage.

Deploy all API instances together and drain the previous version before retrying outstanding submissions. Older releases cannot see new receipts. If a rollback is necessary, keep the dual reader or pause manual creates and reconcile outstanding saves before accepting retries. Never delete receipts to free capacity.

When a user reports an unexpected save error, match the short reference on the form to `Manual save failed` in the API logs. The log contains the model and numeric database code. Check provider limits directly before concluding that a specific code indicates a capacity issue. This fix avoids one extra collection per studio. New studios and other modules still need capacity to create their own collections.

## Implementation references

- Backend: `backend/saas/` contains context/model dispatch, global registry, access policy, provisioning, invitations, plans, billing, smart-token routing, workers and realtime support.
- Frontend: `frontend/src/saas/` contains signup/invitation pages, workspace switching, workspace/team/subscription UI and API helpers.
- Tests: `backend/tests/saas-*.test.js` and `frontend/src/saas/workspaceValues.test.mjs` cover targeted routing, permission, token, worker and billing behavior. They complement existing Studio OS tests; they do not replace Atlas and provider staging tests.
