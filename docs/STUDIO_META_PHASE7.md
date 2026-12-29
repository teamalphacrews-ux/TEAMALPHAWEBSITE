# StudioXOS WhatsApp Business · Phase 7

**29 December 2026** · [Previous checks](STUDIO_META_PHASE6.md) · [One-sender device evidence](STUDIO_META_PHASE5.md) · [Isolated reviewer walkthrough](STUDIO_META_REVIEW.md)

**Release decision — hold.** The direct integration is still restricted to a development UI and a verified disposable MongoDB replica. No production flag, customer data, deployment or main-branch change was needed for these checks. No Meta app was published, no callback was reactivated and no new WhatsApp messages were sent.

## Verification and review

| Dashboard check | Observed result | Next evidence |
| --- | --- | --- |
| Business verification | The portfolio check still requires action in Meta Security Centre. | The business owner must resolve the outstanding verification step inside Meta. Keep identity documents and identifiers in Meta’s private flow. |
| Independent Tech Provider | The unpublished QA app has an Embedded Signup login configuration. The builder reports verification is required to onboard users. | Confirm the intended commercial app and portfolio, real OAuth origin and redirect settings. Keep the QA app private. |
| Testing | The QA Testing page reports both WhatsApp messaging and management checks completed. The dashboard says tests are valid for 30 days. | Recheck validity on the intended app at submission. These test indicators do not confer advanced access. |
| App settings | Meta marked the unpublished QA app’s settings complete. The primary app icon, Messaging category and public policy links were saved. | Recheck the product disclosures, support channel and deletion process before onboarding external studios. |
| App Review | The dedicated submissions page shows **Not submitted** and the final control is disabled. Both WhatsApp descriptions and API tests have checkmarks. The owner approved all three allowed-use agreements and they are saved. | Complete the separate recordings, finish the processor disclosure and provide an isolated reviewer website and access instructions. Obtain the required decisions. |
| Real participants | The two developer apps expose the same test sender. WhatsApp Manager listed one test-labelled account with one connected test number. The other account was not labelled for testing and was left untouched. No separate sandbox claim was found in the available partner overview, tools or builder. | Obtain a second independent test business account and sender before a two-studio phone trial. A second application pointing to the same number is insufficient. |

### Review preparation

The QA draft is saved in Meta. The onboarding overview also displayed an App Review badge while the separate submission record was still **Not submitted**. Track the portfolio decision under Verification and the permission decision under App Review submissions. Approval on the QA app would not establish approval on another app.

**One-line business description**

StudioXOS helps photography studios manage client enquiries, bookings, projects and WhatsApp updates in a shared workspace.

**WhatsApp messaging — `whatsapp_business_messaging`**

StudioXOS gives photography studios a shared inbox for client enquiries and booking updates. A studio owner connects the studio’s WhatsApp Business number. In the WhatsApp inbox, authorised staff can open an incoming enquiry, reply from that number and attach a file such as a sample image. For an opted-in client, staff can select an approved utility template, record the consent details and confirm the preview before sending. The inbox shows delivery and read updates when Meta provides them. StudioXOS checks the reply window and recorded opt-outs before dispatch. This permission lets the studio send replies and approved updates and exchange media within the correct client conversation, so staff can follow up without using personal WhatsApp accounts.

**WhatsApp management — `whatsapp_business_management`**

StudioXOS uses WhatsApp Business Management when a photography studio owner connects a WhatsApp Business Account through Meta Embedded Signup. StudioXOS verifies that the selected phone belongs to the authorised account and subscribes the app to the account’s webhook events. This lets StudioXOS route incoming messages and delivery updates to the correct studio inbox. Authorised staff can view and preview the studio’s approved utility templates. Before sending, StudioXOS checks that the chosen template is still approved and matches the preview. The studio manages template creation in WhatsApp Manager. The owner can disconnect the account in StudioXOS. This permission is needed to verify the sender, set up event delivery and keep each studio’s available templates current.

**Public profile**

Meta marked the default `public_profile` declaration complete. StudioXOS accounts provide workspace access. Facebook Login for Business is used for WhatsApp Embedded Signup. The direct integration does not import Facebook profiles into the workspace.

**Reviewer demonstration**

1. Add the Website platform only with a working, isolated HTTPS build. Meta requires a URL before web testing instructions can be saved. Use its secure reviewer fields to provide private test access. Verify that no production service or database is reachable from this build. Keep credentials, verification codes and documents out of the repository and recordings.
2. Sign in with a StudioXOS test owner account and open **WhatsApp** at `/admin/whatsapp`. Choose **Connect with Meta**. Select the setup for the authorised test number, read the notice, then choose **Prepare signup** and **Continue with Meta**. Facebook Login for Business authorises access to the selected WhatsApp assets. Finish in Meta and use **Refresh status** to verify the sender. Record the real flow once available. A simulated popup cannot serve as evidence.
3. For messaging, record a new, authorised test conversation. Show the studio receiving the test enquiry, sending a permitted reply and the device receiving it. Redact unrelated conversations and credentials. Pause on any uncertain result and reconcile the message before attempting another send.
4. For management, record creating a template in WhatsApp Manager on an authorised test account. Show the selection and validation of an approved Utility template in StudioXOS. The pilot does not create or submit templates. Keep each demonstration in its own recording, as described in [Meta’s Tech Provider guide](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers).
5. Keep legal attestations in the private Meta form. Confirm processors, locations, retention, access controls, incident contacts and the deletion process for any future production deployment separately. The public [privacy policy](https://studioxos.com/studio-os/privacy), [terms](https://studioxos.com/studio-os/terms) and [general deletion instructions](https://studioxos.com/studio-os/privacy#choices) were accessible without login. The [WhatsApp-specific draft](../frontend/src/saas/productPolicies.js) remains on this branch. Recheck it, the support mailbox and actual deletion handling before release.

### App Review recording plan

The owner’s controller and public-authority responses are saved in the private draft. The hosting provider entry is still open. The support response did not establish a complete country list. Confirm the applicable processors and access locations against the actual deployment before completing the disclosure. The separate [rehearsal site](STUDIO_META_REVIEW.md) uses fictional data and has no Meta login or network messaging.

**Messaging recording** · `whatsapp_business_messaging`

1. Obtain fresh approval for one exchange on a dedicated test sender and an authorised test phone. Keep the original account, unrelated conversations and all credentials out of frame.
2. In the isolated inbox, show the selected test conversation and its open reply window. Compose one recognisable reply, for example “StudioXOS QA confirms your test enquiry QA-104.” Show **Send reply** once. Show that exact reply arriving in the WhatsApp client. If the result is uncertain, check the receipt before any retry.
3. The existing callback serves the webhook only. It cannot be used as a reviewer website. [Meta’s Tech Provider guide](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers) also allows a recorded API Setup send to a verified test recipient. Use the alternative only with test authorisation and keep credentials out of the recording.

**Management recording** · `whatsapp_business_management`

Use WhatsApp Manager on an authorised test account that supports creating a template. Show the template creation flow, including its category, body, sample values and final submission confirmation. Obtain permission to create the test asset before submitting it. Keep this recording separate from the messaging demonstration.

| Field | Proposed test value |
| --- | --- |
| Name | `studioxos_booking_confirmation` |
| Category | Utility |
| Language | English (US), `en_US` |
| Components | One text body with positional variables. Omit header, footer and buttons. |
| Body | Your photography booking {{1}} is confirmed for {{2}} at {{3}}. Reply here if you need to change the time. |
| Example values in order | `QA-104`, `14 January 2027`, `10 am IST` |

**Expected preview**

> Your photography booking QA-104 is confirmed for 14 January 2027 at 10 am IST. Reply here if you need to change the time.

This example is an unsubmitted draft. After Meta approves the exact language and body, open **Template** in the test inbox, select the approved entry and compare the preview. Stop before sending. Any later template send requires separate authorisation and actual opt-in evidence.

The earlier `hello_world` delivery used a [restricted one-time runner](../backend/services/metaTestPair.js). Its header and footer exclude it from the [regular picker](../backend/services/metaAssets.js). The [inbox preview](../frontend/src/utils/metaCommercial.js) and server were checked offline using simulated approval. The preview matched the example, and the checks rejected an unapproved or changed template. Neither those checks nor the earlier delivery logs are review recordings.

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
