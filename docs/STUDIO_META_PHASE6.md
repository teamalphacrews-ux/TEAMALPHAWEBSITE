# StudioXOS WhatsApp Business · Phase 6

**29 December 2026** · Isolated development pilot · [Phase 5 phone evidence](STUDIO_META_PHASE5.md)

## Decision

Keep production disabled. The pilot now separates local disconnect from general write access, guards against stale owner confirmations and checks recipient and time before updating delivery status. This phase used synthetic Meta responses and disposable databases. No new phone exchange, Meta configuration, credential activation, customer workspace, migration, deployment or change to main was required.

## Evidence

[GitHub Actions run 52500010365](https://github.com/teamalphacrews-ux/TEAMALPHAWEBSITE/actions/runs/52500010365) passed **280 test executions** with zero failures, cancellations or skips on [the Phase 6 code revision](https://github.com/teamalphacrews-ux/TEAMALPHAWEBSITE/commit/d1e6f9a8358a9d2099fe689c87c7eef32ed9c0f2). Counts include shared scenarios executed in different environments.

| Environment | Passed | Coverage |
| --- | ---: | --- |
| Offline | 262 | API, role and session checks, tenant routing, receipt handling, React and regression tests |
| Disposable replica | 6 | Three tests each on MongoDB 8.0.11 and 7.0.50 |
| Browser and two-studio integration | 5 | Four Chrome flows and a concurrent two-studio HTTP scenario with MongoDB |
| Callback container | 7 | Isolated service checks with container networking disabled |

The local run also passed all 262 offline checks and targeted linting. The existing module access test reports a Mongoose deprecation warning for `validateSync()`. No test used real Meta credentials. The prior one-sender phone evidence applies to the earlier revision only. On GitHub, the isolated branch is `feature/studioxos-whatsapp-cloud-api`. Main remained at `f6dfd63f029443fc685d2c286fb6ab69f6f8d631` during this phase.

## Owner flow

1. Open the direct WhatsApp panel as the authenticated studio owner. After an expired or cancelled plan or elapsed trial, a qualifying owner can inspect the connected inbox and remove that connection. Sending, marking a thread read, editing settings, rotating keys and starting signup remain unavailable on a read-only plan. A freeze, suspension, lost membership, disabled module or incomplete setup still blocks removal.
2. **Disconnect** opens a confirmation. Cancelling leaves the credential intact. The dialog captures the connection revision from the status response. A new connection in another tab requires a fresh confirmation, even when the phone and owner are unchanged.
3. A successful confirmation removes that studio's local route and credential together. It closes access to the old inbox. Existing chats stay in the tenant database. The next connection uses another generation. The removal makes no Graph API request. Meta permissions, subscriptions and phone registration must be managed separately.
4. A plan change alone does not disconnect the number. This phase leaves the existing webhook intake policy in place. Choose a post-expiry intake and retention policy before launch.

### API compatibility

Update the direct pilot UI and API together. The separate legacy panel is unchanged.

- `GET /api/studio-connect/connection` provides `canDisconnect` and `canMarkRead` separately from `canManage`. The owner receives an opaque `disconnectRevision` for a removable connection. A writable owner can still cancel a pending activation through the API. The read-only exception excludes in-progress signup and activation.
- `POST /api/studio-connect/connection/disconnect` accepts a JSON body containing only `revision`, copied from the reviewed response. The expiry exception requires that exact method and URL without a query string. A revision grants no access. The server checks membership and the signed session again and conditions the delete on the matching generation.
- An empty body or invalid revision returns 400 for an otherwise authorized request. Missing or replaced bindings return 409 for a well-formed stale request. Refresh and review the connection again. Never retry with a newly fetched revision without owner confirmation.

## Delivery and isolation

- The signed webhook is scoped to the account, sender, studio and connection generation. A status requires the message ID, a valid recipient phone or business-scoped user ID and a valid timestamp. Contradictory known identifiers, events that predate the send and timestamps over a minute in the future are ignored. Whole-second provider times allow the partial second of the send. Keep server clocks synchronized and investigate missing receipts before any resend.
- A callback can arrive before the send response. Pending evidence retains scoped identity hashes, timestamps and statuses in the same tenant row. It has a maximum of 16 identity and status combinations per message and a seven-day lifetime. Replays cannot extend the deadline. Older pending rows without verifiable evidence cannot advance status. Confirmed message history is retained. No new index or migration is required for this optional field.
- [The replica scenario](../backend/tests/metaReplicaScenario.js) races two signed callbacks while a provider response is outstanding. The application must submit once and keep the higher matching status. Database conflict handling is covered independently. Unknown submission outcomes require manual review.
- [The two-studio scenario](../backend/integration/whatsappDualStudio.cjs) uses different credentials, phones and business accounts, with overlapping message IDs for the same synthetic recipient. It checks two uploads, template selections, duplicate requests, rejected receipts, cross-studio access attempts and the stored records. A mixed batch after one studio disconnects must add a message only to the surviving studio.
- [The Chrome scenario](../backend/integration/whatsappSignupBrowser.cjs) uses a simulated popup and Graph transport. It opens an unread chat after expiry, checks the read-only controls, cancels once and confirms once, then reloads to check that signup remains unavailable. The workflow harness uses the application's session verifier over synthetic account and session records.

## Release gates

| Responsible party | Evidence still needed |
| --- | --- |
| Business administrator | Confirm the intended commercial app, legal entity and portfolio. Complete business verification directly with Meta. Keep credentials, one-time codes and legal paperwork out of chat, tickets, test logs and Git. |
| Product and app administrator | Validate login configuration, HTTPS origin, privacy and deletion disclosures and the real Embedded Signup exchange. Keep the QA app unpublished. Prepare separate permission explanations and recordings following the [Phase 5 review plan](STUDIO_META_PHASE5.md#meta-onboarding-dossier). Record a permitted message arriving in WhatsApp and the template-management workflow. The pilot selects existing Utility templates. Template creation can be demonstrated through WhatsApp Manager. |
| QA lead | Obtain two distinct test senders and business accounts with authorized owners. Verify each account through real signup and a permitted phone exchange. Check independent teardown and surviving studio delivery. Two app views of one test number do not establish multi-studio coverage. Obtain specific authorization before reactivating access or sending any further messages. |
| Security and operations | Arrange an independent human review of tenant isolation, session revocation, lifecycle races, media scanning and quarantine, abandoned uploads, consent evidence, opt-outs, deletion and alerting. This phase included separate AI code reviews. It did not include a third-party audit. Check any requests already in flight during disconnect separately from late callbacks. |
| Maintainer | The callback image and disposable MongoDB sources use digests observed in the prior successful run. Track security updates and refresh pins with fresh replica, Chrome and callback results. Base image digests do not lock OS package repositories. |

### References

- [Meta Tech Provider onboarding](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers)
- [Meta App Review](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/app-review)
- [Embedded Signup and sandbox accounts](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview)
- [OWASP authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)
- [Docker build guidance](https://docs.docker.com/build/building/best-practices/)
