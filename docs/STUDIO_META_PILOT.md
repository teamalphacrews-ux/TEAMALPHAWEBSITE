# StudioXOS WhatsApp Business · Phase two

**29 December 2026 · Local development only**

See [Phase 7](STUDIO_META_PHASE7.md) for the latest release decision, consent, attachment scanning and permitted test traffic. History and contact sync are now disabled for pinned tests. [Phase 6](STUDIO_META_PHASE6.md) describes the revised owner disconnect API. [Phase 5](STUDIO_META_PHASE5.md) records the one-sender phone test and its cleanup. [Phase 3](STUDIO_META_PHASE3.md) describes the replica runner and direct Meta test restrictions.

This change adds the commercial MongoDB integration, encrypted credential storage and Meta Embedded Signup to `feature/studioxos-whatsapp-cloud-api`. The feature is disabled. No production migration, deployment, provider call, real account signup, subscription, import or send was performed.

The source is `teamalphacrews-ux/TEAMALPHAWEBSITE`. The commercial base is `db0916d031995a2507b66ff39345d3ce67534b59`. Phase two starts at `81f8e0d7f843e5672b312719db4e6cd6e0f37784`. See [the initial review](STUDIO_CONNECT_REVIEW.md) for the separate SQLite simulation, sample wedding workflow, original worktree and source selection.

## What changed

| User action | Implementation | Boundary |
| --- | --- | --- |
| Open WhatsApp Business in Integrations | The settings card opens the commercial WhatsApp page. The owner reviews new-number or Business app setup, acknowledges effects and separately selects optional history. | Development build and HTTPS only. The existing WhatsApp Web and automation controls remain available. |
| Connect with Meta | The server creates a five-minute signup session. The browser loads the SDK on request, opens a popup on a new click, validates its source and origin, and combines the completion event with the one-use code. | Only the authenticated studio owner can start, finish, cancel, rotate or disconnect. A state and session digest bind the request to the workspace, account, user and specific login. |
| Verify and activate | The server checks the app, permissions, business portfolio, account review, number membership and eligibility. A transaction reserves the account and phone and saves the encrypted credential. Only then can the app subscribe and register a new number or request eligible sync. | One connection per studio, one studio per WhatsApp Business Account (WABA) and sender ID. Existing manual mappings are protected. An ambiguous coexistence selection is rejected. Existing app numbers never go through new-number registration. |
| Receive chats | Signed raw callbacks resolve the verified account and number, then enter the matching tenant database. The inbox records messages, app echoes, opt-outs, contacts and delivery receipts. | Unknown mappings are discarded. Revocation or restriction events stop the route. Server-side consent controls contact and history import. The server checks the saved revision and owner before routing. |
| Read and reply | Owners and authorized WhatsApp admins can search loaded chats, page through threads, mark messages locally read and send text replies. | The server rechecks access, sender, client identity, opt-outs, thread version and reply window. Sends are separately disabled by default. No scheduled sends, billing or CRM writes are attached to this route. |
| Disconnect | A transaction removes the routing record and tenant credential. A new connection uses a fresh generation. | Existing messages remain in the tenant database and are hidden from the new connection. Prior opt-outs still apply. Local disconnect does not unsubscribe a Meta app, deregister a number, or recall requests already transmitted. |

## Data layout and protections

- `backend/saas/metaRegistry.js` uses a global `saas_meta_bindings` directory keyed by workspace. Partial unique indexes protect both asset IDs. The TTL index applies to unfinished sessions. A conditional claim enforces expiry even when TTL cleanup is late. Successful activation retains private sync request IDs for review.
- Each `studio_<workspace id>` database holds `meta_business_credentials`, threads, messages and suppression records. Connections use the commercial tenant dispatcher. The credential is excluded from ordinary queries and JSON. Recovery uses its existing allowlist. Workspace reset clears tenant collections and removes the matching sandbox route in the existing transaction.
- `backend/services/metaGrant.js` uses Node's authenticated AES-256-GCM encryption, a fresh 12-byte nonce and a 16-byte tag. The token, grant timing and any new-number registration PIN are sealed together. The authentication context includes format version, key ID, app, workspace, generation, mode, portfolio, WABA and phone ID. The token and PIN never return to React.
- Message content, participant information, display phone and routing identifiers are application data. The credential envelope does not encrypt chat text. A future pilot needs storage encryption, least-privilege access, a retention policy, audited deletion and a redacted observability configuration.
- The inbox uses deterministic message and request IDs, transactional writes, 20 threads per page and up to 50 recent messages per thread. Early receipts expire after seven days if unmatched. A lost send response stays uncertain. The same request ID cannot dispatch twice. A claim left in progress is shown as uncertain after two minutes. Check the provider before a manual retry.
- The inbox reads existing studio opt-outs without changing the legacy automation collections. New opt-outs are stored in the pilot. Do not switch a number between legacy and direct delivery without reconciling both suppression lists.
- `backend/routes/metaBusiness.js` verifies HMAC-SHA256 before parsing the exact request bytes. The hook accepts uncompressed JSON up to 3 MB. It validates the batch, prioritizes account restrictions and commits message changes in bounded transactions before acknowledgment. A storage failure requests provider retry. Large imports still need an asynchronous queue and performance validation.
- Enabled management requests use the existing StudioXOS authentication, workspace membership, plan, module access and maintenance checks. The browser cannot choose a tenant, supply a credential, override the Graph URL or redirect a reply to another participant.

## Local verification

From this checkout with Node 24 and the matching locked dependencies, run the following command.

```sh
./connect-check
```

This uses an empty inherited environment, disposable scratch directories, Node filesystem permissions, a network-denying preload and fake provider responses. The Express harness passes HTTP request streams in process. Mongoose schema validation, query casting and tenant dispatch run over an in-memory substitute for database operations. The tests do not start the commercial server or read a real configuration file.

| Selected checks | Passed |
| --- | ---: |
| Initial simulator, messaging and wedding workflows | 39 |
| Grant encryption, tenant inbox, authenticated routes and signup | 30 |
| Existing tenant model and module access checks | 29 |
| Existing WhatsApp service and route checks | 41 |
| Frontend SDK, client, inbox and automation tests | 34 |
| React server-rendered markup | 3 |
| **Total** | **176** |

Targeted ESLint, backend syntax, patch whitespace checks and the two frontend entry builds passed. A separate build with development mode off omitted the SDK loader even with the UI flag set. The older module-access suite emitted a Mongoose deprecation warning for `validateSync()`. The full application build and device layout were not tested. No real Meta JavaScript, network delivery, partner connection, phone, OTP, customer messages or payment calls were involved.

Two examples from the synthetic send tests are shown below. No client identifiers or message bodies are included.

| Decision | Reason | Simulated provider submissions |
| --- | --- | ---: |
| Accepted | Current generation, permitted admin, fresh client message, open window, matching conversation version | 1, including a repeated click with the same ID |
| Blocked | Client sent STOP while authorization was being rechecked | 0 for this attempt |

### Separate disposable replica test

This test is outside the 176 checks. Local socket binding returned `EPERM`. A real MongoDB process could not run here. No existing database was used. When a trusted MongoDB executable and loopback are available in a dedicated test environment, the opt-in test can run as follows.

```sh
env -i PATH="$PATH" NODE_ENV=test STUDIO_META_TEST_REPLICA=true \
  STUDIO_AUDIT_MONGOD=/absolute/path/to/trusted/mongod \
  node --test backend/tests/metaReplica.test.js
```

The test accepts no database URI. It starts an owned loopback replica in a new temporary directory and checks its PID, directory, host and replica identity before setting a random marker. It exercises index conflicts, transaction isolation, rotation, inbox replay and disconnect. It uses synthetic Graph responses. Its default skip was verified. Actual database transactions, failover and concurrent index creation still need validation on that replica.

## Configuration for a future approved test

Do not run the normal application against an existing StudioXOS environment for this review. All switches in the example files are off. The production UI and production backend cannot opt into this development path.

| Switch or secret | Meaning |
| --- | --- |
| `SAAS_ENABLED`, `STUDIO_META_ENABLED` | Both must be true, with `NODE_ENV=development`. Preview and simulation modes exclude the commercial mount. |
| `MONGO_URI`, `STUDIO_META_SANDBOX_ID` | The URI must be exactly `mongodb://127.0.0.1:<port>/test_platform_<16 lowercase hex>?replicaSet=platform_<same hex>`. A single writable member and a matching disposable marker are required. The marker ID is 32 random lowercase hex characters. The runtime never creates a marker. |
| `STUDIO_META_WORKSPACES` | Comma-separated synthetic studio IDs, no wildcards. Empty denies all. |
| `STUDIO_META_APP_ID`, `STUDIO_META_CONFIG_ID` | Public numeric IDs issued to the browser only with an owner signup lease. Use the v4 Facebook Login for Business configuration. The adapter pins Graph v25.0. |
| `STUDIO_META_APP_SECRET`, `STUDIO_META_VERIFY_TOKEN` | Distinct server-only secrets supplied through the test secrets manager. Never copy an existing production secret. |
| `STUDIO_META_KEYS`, `STUDIO_META_KEY_ID` | Server-only JSON key ring mapping key IDs to independent 32-byte, padded Base64 keys, plus the active key ID. Do not use the app secret, JWT key or a public build variable. |
| `STUDIO_META_GRAPH_ENABLED`, `STUDIO_META_SIGNUP_ENABLED` | Separate transport and signup switches. Enabling Graph in a development server permits real provider traffic. Leave both off during offline testing. |
| `STUDIO_META_COEXISTENCE_ENABLED`, `STUDIO_META_HISTORY_ENABLED`, `STUDIO_META_SEND_ENABLED` | Independent opt-ins for existing numbers, optional contact/history sync and outgoing replies. |
| `VITE_STUDIO_META_CONNECT` | Development UI only, with `VITE_STUDIO_DEPLOYMENT=commercial`, HTTPS and simulation disabled. No credential goes in Vite. |

### Operations and rollback

1. For key rotation, provision the new random key alongside the previous key and select the new ID on all test instances. The owner calls `POST /api/studio-connect/connection/rotate` with an empty JSON object. It re-encrypts the existing credential and replaces only the version it read. Verify all studios before retiring an old key. Retain a recovery plan for quarantined grants.
2. Stop sends first by disabling `STUDIO_META_SEND_ENABLED` and restarting all pilot instances. Disable Graph and signup to stop new provider calls. Keep existing reservations under review after an ambiguous registration. Do not automatically retry. For complete rollback, disable both backend and frontend pilot flags, restart the development service and rebuild the client. No data deletion is required.
3. Use owner disconnect only to remove local credentials and release the route. Review the provider-side subscription, registration PIN recovery, business permissions and billing separately before a test number is reused. The app deliberately performs no destructive Meta cleanup.
4. Monitor counts of invalid signatures, conflicts, revoked grants, failed or unknown submissions, late receipts and slow callbacks. Redact all query strings, raw bodies, authorization headers and credential fields from ingress, HTTP tracing, database diagnostics and support tooling. Graph code exchange and token inspection use sensitive query strings.

### Remaining gates

A future separately authorized test requires a dedicated Meta app, approved test business and recipients, the correct Facebook Login for Business configuration, HTTPS domains, a callback at `/api/studio-connect/webhook`, verification and permissions including `whatsapp_business_management` and `whatsapp_business_messaging`. Confirm Business Verification, App Review, advanced access, WhatsApp onboarding eligibility and studio-owned billing. Keep evidence of both user flows, permissions, disconnect and data deletion for review. No provider cost was incurred by this offline test.

Validate the actual SDK popup and callback order in supported browsers. The browser helper refuses a missing or ambiguous popup. Verify provider fields and webhook timing with approved synthetic assets before considering any changes to account eligibility checks. Coexistence eligibility is never assumed. History and contact requests have separate permission checks. Full media recovery, history gap tracking, detailed template updates, automatic reconciliation, rate and budget controls, and a managed background queue remain outside the MongoDB path. The initial wedding simulation still uses synthetic data. This phase does not convert incoming messages into live enquiries, send quotes, settle payments or start campaigns.

### References reviewed on 29 December 2026

- [Meta Embedded Signup implementation](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation) and [v4 configuration](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/version-4)
- [Tech Provider onboarding](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider/) and [WhatsApp Business app onboarding](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/)
- [Webhook verification](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint) and [account events](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/account_update)
- [MongoDB unique indexes](https://www.mongodb.com/docs/manual/core/index-unique/) and [OWASP cryptographic storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html)
