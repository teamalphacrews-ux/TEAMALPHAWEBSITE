# StudioXOS Connect integration review

This file records the first offline milestone at `81f8e0d`. For the subsequent MongoDB, credential and Embedded Signup implementation, see [the phase two review](STUDIO_META_PILOT.md). Its isolated commercial routes are separate from this simulation.

## Application map

The commercial StudioXOS branch is the base. Its SaaS workspace and the personal installation share a repository. Keep their data paths separate.

| Concern | Existing code | Decision for this branch |
| --- | --- | --- |
| Membership, plans, freezing, role and scope | `backend/saas/access.js`, `tenantContext.js`, `tenantModels.js` | Reuse workspace entry and server-selected identity. Use synthetic sessions only. |
| Personal Meta and Wabb | `backend/routes/whatsappRoutes.js`, `backend/services/whatsappService.js`, `backend/models/WhatsApp*.js` | Preserve legacy routes. Reuse signed webhook verification. Do not relax SaaS access to personal APIs. |
| Commercial automation | `backend/routes/studioWhatsAppWebhook.js`, `backend/services/workspaceChannels.js`, `clientDispatch.js` | Keep existing template jobs and opt-out handling separate. Feed only simulated changes into the new path. No existing provider is switched. |
| Client workflow | `backend/models/Lead.js`, `StudioContact.js`, `StudioProject.js`, `Invoice.js`, `Quotation.js`, `backend/utils/studioRecords.js`, `studioCalendar.js` | Reuse pure domain helpers. The lead model requires email. Keep incomplete intake as a pending enquiry, never manufacture an email. No mutations in existing collections. |
| Client access and resets | `backend/saas/publicTokens.js`, `workspaceReset.js`, `backend/services/studioArchiveGate.js` | Keep local fixture links and storage separate from production guest links, backups and reset rules. |
| Workspace | `frontend/src/admin/pages/WhatsAppInbox.jsx`, `Integrations.jsx`, `frontend/src/admin/components/studio/WhatsAppAutomation.jsx` | Add opt-in local UI. Existing provider flows continue by default. |

## Scope and safety on 29 December 2026

This is an offline integration branch. Its runtime is deliberately limited to synthetic studios and an injected transport. The normal commercial server, deployment files, existing WhatsApp provider configuration and databases are untouched. Do not deploy the local fixture server. It issues synthetic review sessions on loopback.

- Repository `teamalphacrews-ux/TEAMALPHAWEBSITE`. The commercial deployment guide identifies `feature/studio-x-os-commercial-beta` as the StudioXOS source. Its local tracking ref and GitHub matched at `db0916d031995a2507b66ff39345d3ce67534b59`.
- The read-only source worktree was `~/Documents/Codex/2026-11-08/task/studioxos-telnyx-20261229`. Its branch `feature/telnyx-whatsapp-20261229` remained clean at `d520617a7b8195db5826ae8ca62a1d52df72ff53`. No Telnyx changes were copied into this branch.
- No local main was present in that repository. GitHub main stayed at `f6dfd63f029443fc685d2c286fb6ab69f6f8d631` across the two read-only checks.
- The independent Git working tree is `~/Downloads/StudioXOS-Logo-Pack/StudioXOS-WhatsApp-Development`, on `feature/studioxos-whatsapp-cloud-api`. It has its own Git metadata, a shallow base and no configured remote. The logo assets are outside this checkout. No push, PR, merge, deployment or account action was performed.
- Database access uses a disposable SQLite file in a new scratch directory, with a random marker, inode and path check before transactions. There is no MongoDB connector in this test path. No live counts were queried. The launcher resets environment variables, limits Node filesystem access and blocks outbound TCP, TLS, UDP and external name resolution. Only the preview's own ephemeral loopback port is eligible. The Graph simulator returns in-memory responses without opening sockets. Automated negative checks cover external hostnames, TLS, unrelated localhost services, unsafe database settings, worker startup and missing flags.
- The HTTP test harness feeds Node request streams to Express directly. It exercises raw webhook parsing, JSON responses and the SaaS workspace entry checks. A locally issued test session replaces real sign-in. No messages, payments, registrations, campaigns or uploads left this environment.

## What works in this branch

| Area | Implemented and exercised | Remaining before a pilot |
| --- | --- | --- |
| Direct Meta Cloud API | Fixed Graph origin, pinned v25.0, injected transport, timeout, account, number and permission checks, subscription and registration request construction, text, media ID, interactive button and template payloads. | No live transport is mounted. Test real account response fields, token storage, Meta limits and billing with approved test assets. |
| Embedded Signup | Owner-only, single-use state, expiry, connection conflicts, both number paths, acknowledgements, denied and revoked cases. A separate v4 callback helper checks exact origins, popup, expected finish type, cancellation and code ordering. | Connect the reviewed SDK and callback helper to a verified server exchange. The wizard accepts simulated scenarios only. No real credentials are persisted. |
| Incoming traffic | Signature over raw bytes, verified mapping, durable intake, replay suppression, BSUID-only users, scoped history and contacts, phone echoes, opt-outs, identity review, orphan and late statuses. | Certify payloads including media-ID backfill, partial history resumption, uncommon message types and identity changes. No import of group conversations. |
| Shared inbox | Search, paging, labels, assignment, snooze, private notes, reply context, drafts, review before stale replies, templates, consent, opt-outs, phone navigation, theme switch, nine-second refresh. | Multiple simultaneous typing indicators, full scrollback beyond 100 recent messages per conversation, physical device and browser validation. Owner and admin roles only in this review. |
| Wedding operations | Local intake, click referral, priority threshold, crew checks, quotation versions, acceptance, advance, invoice, receipts, project, editing, delivery and revocable Smart Link using existing pure StudioXOS helpers. | Connect the repository to real tenant-scoped services only after isolated Mongo testing. Preview links, notifications, CRM records, provider settlement and transaction IDs are synthetic. No real document PDF or checkout is generated. |
| Team assistance | Reviewed English, Kannada and Hindi intake suggestions, missing detail prompts and handoff checks. | No external AI. Free translation, broad summaries and unattended replies are not enabled. |
| Outreach | Dispatch-time server policy, approved fixture templates, reminder cancellation, separate marketing permission, campaign approval, pause, cancel, scheduling, frequency suppression, optional caps and receipt-based usage. | Full template authoring/submission, verified price cards, allowance reconciliation, configurable quiet hours beyond the demo and production job scheduling. |
| Files | Owner-only scoped, time-limited synthetic PNG and PDF grants with preview. Unsupported assets stay placeholders. | Private storage, content scanning, upload/download, and end-to-end voice/video support. |

## Run safely

Use Node 24.24 or a compatible Node 24 release with built-in SQLite. The review tree already contains ignored copies of installed dependencies with matching package lockfiles. No install script or commercial media preparation ran. A fresh checkout needs the matching locked dependencies from a trusted source in an isolated setup environment. Do not use an existing server configuration.

From the feature checkout run the following commands as needed.

```sh
./connect-check
./connect-offline backend/scripts/connectLoad.js
./connect-preview --record > /tmp/StudioXOS-WhatsApp-Walkthrough.html
./connect-preview
```

The first command runs the selected tests, targeted lint and React markup checks. The second runs bounded component load. The third exports seven read-only stages from actual local route results, with Smart Link tokens removed. The last command starts an optional loopback-only interactive review where local listening is permitted. Open its printed localhost URL and use the sample Priya & Arjun thread. Append `?role=admin`, `?studio=iris`, `?theme=light` or `?setup=1` to exercise alternative views. Stop the local runner to remove its temporary database. This environment denied socket binding, so the interactive server was not verified over TCP.

The offline runner sets `NODE_ENV=test` and `STUDIO_CONNECT_SIMULATION=true`. It supplies a disposable runtime marker. The demo alone opts into `STUDIO_CONNECT_ENABLED` and `STUDIO_CONNECT_HISTORY`. A studio must also be enabled. Independent `send`, `history`, `automation`, `campaigns` and `ai` capabilities default off in the studio factory. The two sample studios opt in explicitly. The commercial UI entry is gated behind a development build, localhost, `VITE_META_CONNECT_SIMULATION=true` and a synthetic session. No equivalent session exists on the live site. Do not place credentials in a frontend variable.

## Test evidence

105 selected checks passed, with zero skips or failures in those runs. These are 39 new backend tests, 41 existing WhatsApp tests, 24 frontend tests and one React server-render test that covers seven stages in both themes. Targeted frontend ESLint and the standalone bundle build passed. The full production build, live providers, existing Mongo replica-set integration suites, network delivery and browser screenshots were outside the verified set. Chromium could not start under the local process restrictions. The in-app browser disallowed local file navigation. Server-rendered markup is not a measurement of wrapping, spacing or tap targets.

The recorded wedding walkthrough used a fictitious ₹2,00,000 Bengaluru enquiry, a ₹1,50,000 priority threshold for Team Alpha only, and a 25% advance. The result was ₹50,000 recorded, ₹1,50,000 remaining, one project and one receipt even after duplicates. Additional cases exercised ₹95,000, unknown budgets, date conflicts, wrong invoice, inconsistent currency or amount, opt-out before dispatch, stale approvals, revoked links and isolated tenant failures.

| Studios | Peak simultaneous simulated calls | Median inbound to receipt | p95 | p99 | Errors | Duplicate effects |
| --- | --- | --- | --- | --- | --- | --- |
| 8 | 4 | 11.72 ms | 22.33 ms | 22.33 ms | 0 | 0 |
| 160 | 16 | 43.67 ms | 47.28 ms | 49.07 ms | 0 | 0 |
| 3,000 | 16 | 41.65 ms | 49.58 ms | 84.25 ms | 0 | 0 |

The largest run used one process, about 456 MiB peak RSS, 3,000 simulated replies and 750 reminders. It suppressed 9,750 replay attempts with no remaining backlog. The four interleaved groups each completed 750 operations. Intake wait p95 was 7.57 ms and outbound queue wait p95 was 7.08 ms. These timings describe a disposable local component test. They do not predict concurrent users, MongoDB performance, hosted worker throughput, Meta response time or monthly cost.

**Allowed decision** — A currently authorized teammate replies to the current sender within the open service window. Both gates permit a simulated request. An adapter acknowledgement means accepted. It does not establish delivery or payment.

**Blocked decision** — The same free-form reply at the exact expiry boundary is refused. A pricing benefit cannot authorize the send. Use an approved template with the right consent. An unprocessed STOP or revocation holds the whole affected studio until intake is resolved.

## Data and operational handoff

The disposable store indexes studio ID, unique sender, business account and intake queue state. It atomically persists studio snapshots, action keys, outbox state, reminders and fixture domain records. Intake is deduplicated by studio, connection epoch and change fingerprint. An invalid binding retains a fingerprint only. A processing error puts the signed row in review and pauses dispatch for that studio. There is no production migration or backfill.

Before any real test account is authorized, the remaining engineering work includes a production-quality tenant repository with indexed, separate collections and leases, scoped token vault integration, session and role rotation, secure media storage and retention, backup and reset coverage, recovery tests, verified billing events, and testing malformed, partial and delayed deliveries on a dedicated MongoDB fixture. Add monitoring for queue age, duplicate suppression, revoked assets, unknown delivery, opt-out lag, missing chunks and rejected templates without logging private data. Resolve uncertain delivery manually before any retry.

A separate pilot requires owner authorization, a dedicated Meta test business, allowlisted test recipients, verification and App Review for messaging and business management, public HTTPS test callbacks, validated coexistence eligibility, approved templates, consent and billing checks. Retest all critical workflows and both themes at 360, 390, 768, 1024 and 1440 CSS pixels. Never connect the studio’s real number as a substitute for a test asset.

To stop the local demonstration close the runner and leave flags off. In a future pilot disable sends first, stop new claims, quarantine queued operations, preserve uncertain attempts for reconciliation, revoke test grants only when authorized and leave CRM, financial history and the existing number registration untouched. No production rollback is required for this change.

## Meta documentation reviewed

- [Tech Provider onboarding](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers) and [Embedded Signup v4](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation)
- [WhatsApp Business app coexistence](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/) and [phone app echoes](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/smb_message_echoes)
- [Webhook verification](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint), [business scoped user IDs](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids) and [pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/)
