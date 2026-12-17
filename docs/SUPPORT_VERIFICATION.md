# Studio X OS support verification

**Branch** `feature/studio-x-os-ai-support` · **Base** `876316a` · **Scope** commercial studio and platform support. All data was synthetic. No deployment, production database, real charges, outgoing email or live credentials were used.

[Open the screenshot walkthrough](support-evidence/index.html) · [Test output](support-evidence/test-summary.txt) · [Browser results](support-evidence/ui-results.json) · [Implementation and setup](AI_SUPPORT.md) · [Coverage](SUPPORT_KNOWLEDGE.md) · [Permission matrix](SUPPORT_TOOL_MATRIX.md)

## What passed

| Check | Observed result |
| --- | --- |
| Backend tests and integration tests | 810 passed, 0 failed, 0 skipped. Includes the existing account, email code, workspace journey and reset suites on disposable replicas. Excludes the outer runner itself. |
| Frontend tests | 584 passed, 0 failed, 0 skipped. |
| Build and static checks | Commercial Vite build passed. ESLint passed on the changed frontend source files. Node syntax check passed for `backend/server.js`. |
| Knowledge release check | 47 built-in articles, 33 workspace route patterns, 129 mapped error codes or states out of 139 static candidates. Ten explicit gaps. Case normalization and drift detection were exercised. |
| Browser integration | One complete Chromium test with two separate studios and two member journeys, each with a platform operator. 36 captures. No unexpected request failures or runtime exceptions were recorded. No horizontal overflow or automated axe violations in sampled WCAG 2.1 A and AA checks. |
| Supplemental component checks | Isolated fixture runs exercised narrow screens down to 320 px, permissions, signed-in setup, focus restoration, preserving edits and refreshing an expired preview. The operator article workflow was also exercised against fixture responses. |

The browser harness starts Express and a fresh loopback MongoDB replica, serves the commercial build, exchanges fixture identities for real local sessions and exercises the member and platform support routers. The Google result is seeded. Local fixture routes supply the surrounding workspace. No live model or provider was called. Desktop used 1360 × 930, mobile used 393 × 852 and compact spot checks used 360 × 740. Automated browser checks do not certify physical Safari, Android, keyboard or screen-reader behavior.

## Two demonstrations

**Verified automatic recovery.** In each full studio, one expired invitation remained pending and reserved a seat. The owner reported it in chat. The app called the existing guarded invitation service and read the records again. Reservations changed from 2 to 1, the invitation changed from pending to expired, and active members stayed at 1. The tool can report success only after checking that outcome. Concurrent attempts on the same invitation released one reservation in the tool test. A simulated unknown commit produced an unresolved result.

[Desktop recovery](support-evidence/recovery-1360.png) · [Phone recovery](support-evidence/recovery-393.png) · [Compact recovery](support-evidence/recovery-360.png)

**An unresolved issue reaches a human.** A simulated report of another studio’s invoice being visible triggered urgent review without a repair. This was a fictional report. Cross-studio reads were denied. The member edited the subject, attached a text file and still had zero tickets. One **Submit ticket** click was replayed twice at the HTTP layer to simulate losing the first response. The two responses referenced the same stored ticket. A platform operator added a private note, then sent a separate visible reply resolving the ticket. The member saw only the reply and reopened the original case. Each studio ended with exactly one case.

[Urgent assessment](support-evidence/urgent-393.png) · [Editable preview](support-evidence/preview-393.png) · [Saved ticket](support-evidence/submitted-393.png) · [Staff note](support-evidence/private-note-1360.png) · [Staff response](support-evidence/operator-reply-1360.png) · [Member view](support-evidence/resolved-393.png) · [Reopened](support-evidence/reopened-393.png)

## Scenario results

| Requested scenario | Evidence and result |
| --- | --- |
| Share a quote | Search and chat found `share-quote` and linked to `/admin/quotations`. The user confirmed the answer and resumed the issue. No sending or ticket creation occurred. [Screen](support-evidence/quote-1360.png) |
| Client paid, invoice pending | The assistant asked for the missing invoice number. Server tests read scoped document and checkout state, including receipt mismatches and waiting. The before and after invoice documents matched. A discrepancy stayed eligible. [Screen](support-evidence/invoice-question-393.png) |
| Gallery stuck at 82% | The commercial app has no accessible gallery quota or preview-job endpoint. The check preserved originals, stated this limitation and immediately offered escalation. Scoped asset and image metadata were separately tested. Processing-stage diagnosis and restart remain unavailable. [Screen](support-evidence/upload-393.png) |
| Client link fails | Tested active, expired, revoked, incorrectly bound and past-acceptance links. No token was returned or resent. |
| Missing option | Tested restricted staff, current plan, setup, permission denial and revocation during a repair. No role was changed by support. |
| Unknown issue, failed fix or AI failure | Unknown codes, provider 503, exception, invalid selection, incomplete configuration, stale claims, two checks and negative feedback were exercised. An eligible preview saved zero tickets. A successful second step could still be confirmed. |
| Privacy incident or suspected loss | Urgency takes precedence over tools and guidance. Duplicate billing, suspected access and data loss triggered immediate review. |
| Isolation and malicious inputs | Different accounts, the same account in another studio, a revoked membership, a revoked session, stale proofs, incorrect issue IDs and invalid files were denied. Private notes stayed out of member responses. |
| Ineligible creation and retries | Requests without eligibility, proof or the submission header were rejected. Concurrent or replayed valid submissions returned one ID. Rollback after a failed transaction left the preview usable. |
| Staff reply and reopening | Verified status filters, assignment, priority, private notes, member replies, reopen, account purge, the older ticket format and disabling the feature without losing the thread. |

[Chat tests](../backend/tests/saas-support-chat.test.js) · [Knowledge tests](../backend/tests/saas-support-knowledge.test.js) · [Tool tests](../backend/tests/saas-support-tools.test.js) · [Ticket tests](../backend/tests/saas-platform-support.test.js) · [Member UI tests](../frontend/test/platform-help.test.mjs) · [Operator UI tests](../frontend/test/support-console.test.mjs) · [Browser assertions](../backend/integration/supportBrowser.cjs)

## Measured outcomes

The final [30-day metrics response](support-evidence/ui-results.json) included 10 scripted sessions across the two studios. The second response is cumulative. Adding both responses would double count the desktop studio.

| Metric | Observed sample |
| --- | --- |
| Routine resolution | 4 of 8, or 50%. Two verified seat repairs and two user-confirmed quote answers. |
| Routine issues still unresolved | 4 of 8. Two invoice questions awaiting a reference and two galleries without an accessible job service. |
| Urgent sessions | 2. Both reached an operator after member submission. |
| Eligible for ticket preview | 4 of 10. Mean time to first eligibility was 0.01525 seconds on the local fixture, excluding human response time. |
| Tickets submitted | 2 unique cases. Both reopened. |
| Satisfaction | 2 positive ratings out of 3 responses. |
| Repeat issues, failed repairs, abandoned chats | 0 each in the browser sample. A separate test checked that an unresolved chat idle over 24 hours counted as abandoned. The tool suite independently injected a failed repair. |

This sample demonstrates measurement and the scripted outcomes. It falls short of a majority and cannot estimate real customer resolution. Track broader pilot traffic before making any success-rate claim.

## Reproduce safely

Use the [local setup](AI_SUPPORT.md#local-setup), Node 24, MongoDB 8.0.11 or a compatible local binary, Playwright with Chromium available to Node and a local axe-core script. This run used Node 24.24.0 and Playwright 1.57.0. Use a clean test shell with no external credentials or application database URLs. Set `STUDIO_AUDIT_MONGOD` to the absolute path of an executable, never to a database address. The runner checks the temporary directory, server PID, loopback binding and replica identity before writing.

```sh
# From the repository root, after installing dependencies
export STUDIO_AUDIT_MONGOD=/absolute/path/to/mongod
export STUDIO_SUPPORT_AXE=/absolute/path/to/axe.min.js
node --check backend/server.js
(cd backend && node scripts/checkSupportKnowledge.js)
node backend/integration/supportSuite.cjs
(cd frontend && node --test --test-concurrency=3 test/*.test.mjs)
(cd frontend && VITE_API_URL= VITE_STUDIO_DEPLOYMENT=commercial VITE_STUDIO_SAAS_ENABLED=true VITE_SITE_ORIGIN=https://studioxos.com node node_modules/vite/bin/vite.js build)
STUDIO_SUPPORT_EVIDENCE=artifacts/support-browser node --test backend/integration/supportBrowser.cjs
```

The site origin is a build setting. The harness serves the app and API on loopback. The evidence folder contains only synthetic captures, summaries and results. Fresh runs generate new IDs and timings. Check `accessibility`, `failedRequests` and `exceptions` in the JSON, as well as the test process exit status.

## Remaining boundaries

- Semantic selection and guide translation were tested with deterministic local provider responses and failure cases. Live accuracy, availability, cost and translation quality were not measured. Built-in answers support optional translation into ten Indian languages. Diagnostics, triage rules and the staff interface are primarily English.
- Support checks internal invoice and test-checkout evidence. Bank, UPI, Google, messaging, email delivery, hosted storage, live incident feeds and real provider-side processing were outside this test. Commercial gallery access is restricted. Support cannot infer quota or resume a nonexistent tenant job.
- The ten explicit code gaps and the uncoded message fingerprint inventory are in the [coverage table](SUPPORT_KNOWLEDGE.md#error-code-coverage). Provider-specific dynamic messages can still require investigation. Selected error surfaces pass known codes. Other alerts supply safe module context.
- Attachments are limited to a redacted 8 KiB text file per message. Image screenshots, binary files and rich documents are rejected. Redaction patterns cannot guarantee removal of arbitrary sensitive prose.
- The automatic operational fix covers expired reservations only. Consequential actions remain in the normal product workflows. No evidence here establishes production readiness for additional write tools or external providers.
