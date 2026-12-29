# StudioXOS WhatsApp Business · Phase 7

**29 December 2026** · [Previous checks](STUDIO_META_PHASE6.md) · [One-sender device evidence](STUDIO_META_PHASE5.md)

**Release decision — hold.** The direct integration is still restricted to a development UI and a verified disposable MongoDB replica. No production flag, customer data, deployment or main-branch change was needed for these checks. No Meta app was published, no callback was reactivated and no new WhatsApp messages were sent.

## Verification and review

| Dashboard check | Observed result | Next evidence |
| --- | --- | --- |
| Business verification | The portfolio attached to the unpublished QA app is unverified. The administrator must confirm the official registration status in the private verification flow. | An administrator with full control must complete Meta's process and obtain the verification decision. |
| Independent Tech Provider | The unpublished QA app has an Embedded Signup login configuration. The builder reports verification is required to onboard users. | Confirm the intended commercial app and portfolio, real OAuth origin and redirect settings. Keep the QA app private. |
| Testing | The QA Testing page reports both WhatsApp messaging and management checks completed. The dashboard says tests are valid for 30 days. | Recheck validity on the intended app at submission. These test indicators do not confer advanced access. |
| App Review | The submissions page shows **Not submitted**. The final button is disabled. The draft lists messaging, management and public profile. | Complete app settings, permitted-use declarations, recordings, data handling and reviewer instructions. Obtain a decision for each required permission. |
| Real participants | The two developer apps expose the same test sender. WhatsApp Manager listed one test-labelled account with one connected test number. The other account was not labelled for testing and was left untouched. No separate sandbox claim was found in the available partner overview, tools or builder. | Obtain a second independent test business account and sender before a two-studio phone trial. A second application pointing to the same number is insufficient. |

### Review preparation

The following text is a working draft for the app owner. It has not been submitted to Meta. Use the business name and role, actual host, policies and processing arrangements of the app that will serve customers. Do not reuse a temporary test URL as a public policy.

**One-line business description**

StudioXOS helps photography studios manage client enquiries, bookings, projects and WhatsApp updates in a shared workspace.

**WhatsApp messaging — `whatsapp_business_messaging`**

Authorised studio staff read incoming messages and reply to clients through the studio’s own WhatsApp Business number. Staff can send a permitted attachment or select an approved Utility template and record when, where and for what purpose the client opted in. The inbox separates submitted messages from delivered and read messages. StudioXOS checks the reply window and recorded opt-outs before dispatch.

**WhatsApp management — `whatsapp_business_management`**

A studio owner connects a WhatsApp Business account and its phone using Embedded Signup. StudioXOS verifies the chosen assets, subscribes the app to account events and fetches approved templates for the studio. Staff can preview a template. The server checks its current approval and content before sending. The owner can remove the stored connection from the workspace.

**Public profile**

The request list also shows `public_profile`. Review its actual use in the login configuration. The direct inbox uses StudioXOS accounts for workspace access. Do not claim general Facebook profile import or certify an unverified purpose.

**Reviewer demonstration**

1. Provide a private, isolated reviewer sign-in and HTTPS origin through Meta's secure review fields. Verify that the review build works without production access. Never put a password, one-time code, grant or legal document in a repository, recording or support ticket.
2. Use the owner role to open **WhatsApp** at `/admin/whatsapp`, choose **Connect with Meta** and select the dedicated test assets. Demonstrate the selected sender and an empty inbox before sending. Record the real flow once it is available. A simulated popup cannot serve as evidence.
3. For messaging, record a new, authorised test conversation. Show the studio receiving the test enquiry, sending a permitted reply and the device receiving it. Redact unrelated conversations and credentials. Pause on any uncertain result and reconcile the message before attempting another send.
4. For management, record real template management using an accepted route such as WhatsApp Manager. Demonstrate selecting and validating an approved Utility template in StudioXOS. The StudioXOS pilot does not create or submit templates. Prepare a separate recording and matching explanation for each required permission.
5. Verify who handles data, the actual service providers and regions, retention periods, access controls, incident contacts and the deletion process before completing Meta’s declarations. The QA basic settings contained empty privacy, terms and deletion URL fields. The branch draft uses the existing [product privacy page](../frontend/src/saas/productPolicies.js) and a section at `/studio-os/privacy#whatsapp-deletion`. Verify anonymous access, support mailbox ownership and the full request process before publishing any URL. The draft is not a legal approval.

## Engineering evidence

[Run 52502899958](https://github.com/teamalphacrews-ux/TEAMALPHAWEBSITE/actions/runs/52502899958) on [the Phase 7 application revision](https://github.com/teamalphacrews-ux/TEAMALPHAWEBSITE/commit/74d91a37aede6c6776708571cf649cfb0da7ba17) passed **305 test executions**, with zero failures, skips or cancellations. The results include repeated scenarios across environments. No real Meta credentials were used in CI.

| Group | Passed | Scope |
| --- | ---: | --- |
| Offline | 286 | Routes, UI rendering, privacy section links, consent validation, opt-out handling, isolated tenants and regression checks |
| MongoDB replica | 6 | Three checks each on disposable MongoDB 7.0.50 and 8.0.11, including concurrent retirement and rollback |
| Chrome and two-studio integration | 5 | Four Chrome flows and one two-studio HTTP scenario. Synthetic Graph responses, including consent and receipt reconciliation |
| Local scanner | 1 | Private Unix socket, real ClamAV daemon and a harmless test signature |
| Isolated callback | 7 | Temporary container with network disabled |

The 286 offline checks and targeted linting also passed locally. An existing module access test reports a Mongoose deprecation warning for `validateSync()`. An independent AI code review identified a receipt issue when the business-scoped ID appeared only on the verified contact. The final code preserves that identity without profile data and tests ambiguous mappings. There was no independent human security assessment.

- **Bounded media checks.** [The scanner](../backend/services/metaMediaScan.js) connects only to the configured local ClamAV socket at `/run/clamav/clamd.ctl`. Ordinary uploads and downloads require a clean verdict. Each process admits four active scans with an eight-second deadline. Missing configuration, excessive load, timeouts, malformed responses and detection withhold the file. The pilot accepts up to 5 MiB. The private QA pair allows only its exact generated card. It cannot grant a general file exception.
- **Scanner evidence.** [The networkless engine test](../ops/whatsapp-qa/clamd.test.cjs) starts a real daemon with a single signature for a harmless marker. It verifies a clean file, the blocked marker, a maximum-size file and rejection after shutdown. This checks protocol and enforcement. It cannot establish malware coverage. Before any customer use, provision current signatures, restricted socket permissions, bounded temporary storage and limits that reject partially scanned attachments. Monitor definition freshness and plan safe disposal of abandoned uploads.
- **Template consent.** A staff member records the source, update type and time of permission and confirms the final preview. A WhatsApp reference must match a live incoming text in the same tenant, connection and thread at the recorded time. Staff must verify that the wording gives permission. External records remain staff attestations. Evidence stays with the tenant message and is excluded from the recipient's payload and ordinary chat response. Preserve source records and reconcile opt-outs from other channels before enabling automation.
- **Inbound privacy.** Pinned pilots accept only items tied to the designated phone, including receipts and applicable echoes. They discard unsolicited contact profiles, other testers, address-book sync and history. A unique business-scoped user ID supplied only in the verified contact is preserved so that later receipts can match it. A contact with conflicting mappings cannot assign this identity. Events without the designated phone number are withheld in this mode. Synthetic transports can still test history outside a pinned trial.
- **Workspace access.** The pilot pauses ordinary intake for a workspace whose plan is read-only or whose setup is incomplete. A live signed opt-out from an eligible tester can retain only suppression hashes and timestamps. Renewal restores eligible intake and preserves the opt-out. Confirm the post-expiry policy with the product owner before launch.
- **Concurrent removal.** Each intake transaction also writes the matching active or activating route for that studio. A retired or replaced generation cannot commit new content from an old snapshot. The replica checks cover rollback, disconnection and a simultaneous change to attention status. Sends already submitted to Meta cannot be recalled by this check.

## Required two-studio trial

Use separate authorised owners, workspaces, test business account IDs, sender IDs and grants. Confirm the intended test recipients independently. Do not use an existing studio’s business number or a customer's account. The provisioned developer phone used previously is not an unregistered phone or a coexistence signup. The single-sender private runner bypasses commercial signup and cannot prove this trial.

| Step | Accept only when |
| --- | --- |
| Preflight | Both test assets are eligible, grants and sender pins are distinct, costs and test content are approved, and the callback points only to a disposable deployment. |
| Connect | Each test owner completes an independent real Embedded Signup. The correct account and sender appear in each workspace and credentials remain separate. |
| Exchange | Each authorised recipient sends a distinct fresh phrase. Staff find it only in the expected inbox. The approved media and template each have matching delivery receipts and device confirmation. |
| Isolate | Cross-studio access is denied. The shared directory contains no message bodies. Disconnect one test studio and verify the surviving studio can still receive an authorised test event. |
| Close | Retire only the QA subscriptions and grants, verify the prior listeners remain, remove temporary credentials and dispose of the test data. Capture redacted times, counts and outcomes. |

## Remaining launch decisions

Keep the production safeguards in place. Before a controlled rollout, require business and app approvals, independent security sign-off, a validated deletion and retention process, owner recovery of any new-number registration PIN before local disconnect, tested key rotation, scanner operations, production monitoring and an incident owner. Validate a dedicated production architecture and rollback separately. Never promote the disposable callback or allow it to connect to a customer database.

If a pilot shows misrouting, unwanted content, uncertain delivery or a scanner failure, suspend the affected activity, preserve redacted evidence and reconcile before resuming. Keep revocation and suppression handling available during investigation. Do not resend automatically.

### References

- [Meta Tech Provider onboarding and video evidence](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers)
- [App Review](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/app-review)
- [Embedded Signup and sandbox limits](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview)
- [WhatsApp Business Messaging Policy](https://business.whatsapp.com/policy)
- [OWASP file upload guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
- [ClamAV daemon protocol](https://docs.clamav.net/manual/Usage/ClamdProtocol.html)
- [ClamAV local test signatures](https://docs.clamav.net/manual/Signatures/HashSignatures.html)
