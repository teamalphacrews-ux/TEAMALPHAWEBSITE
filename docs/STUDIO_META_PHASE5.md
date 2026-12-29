# StudioXOS WhatsApp Business · Phase 5

**29 December 2026** · Development pilot · [Previous phase](STUDIO_META_PHASE4.md)

## Release decision

Keep production disabled. One real sandbox exchange passed for image and template delivery. Independent Tech Provider onboarding has started in the unpublished QA app. Business verification and App Review are still open. A second distinct Meta test account and sender are required before claiming real multi-studio coverage. Work is confined to `feature/studioxos-whatsapp-cloud-api`. Main remained at `f6dfd63f029443fc685d2c286fb6ab69f6f8d631` during the checks. No deployment to production, merge or access to the live StudioXOS database.

## What was exercised

| Scope | Evidence |
| --- | --- |
| [Tested application](https://github.com/teamalphacrews-ux/TEAMALPHAWEBSITE/commit/1ead26c88082e09b4942d5367ed4f15eef46bda6) | [Run 52472170379](https://github.com/teamalphacrews-ux/TEAMALPHAWEBSITE/actions/runs/52472170379) passed 262 checks. The isolated Render callback ran this exact application revision. |
| Automated tests | 245 offline checks, three replica checks on each of MongoDB 8.0.11 and 7.0.50, three Chrome tests, one concurrent two-studio scenario and seven callback container checks. All Meta interactions in CI used simulated responses. |
| Two studios | [The concurrent test](../backend/integration/whatsappDualStudio.cjs) uses separate disposable studio databases, different business accounts, phones and encrypted credentials. Both studios handle the same synthetic contact and overlapping provider identifiers. It checks separate messages, media, template content, status updates and an empty global message collection. |
| Meta test account | Both available app views referred to one test sender. Counting the same account twice would miss routing errors between businesses. No client account, production sender, number registration or additional business portfolio was used. |
| [Follow-up revision](https://github.com/teamalphacrews-ux/TEAMALPHAWEBSITE/commit/242401fedd25068e808848a090710182f4ad1a12) | [Run 52475246931](https://github.com/teamalphacrews-ux/TEAMALPHAWEBSITE/actions/runs/52475246931) passed 263 checks with no failures or skips. This includes the extra offline revocation storage failure test. The phone callback ran the earlier build. |
| Earlier attempts | An incomplete phrase was rejected. The second runner expired during a workstation outage. The next session was closed when the Mac was found to have a different WhatsApp account. Each stopped before any API message submission. No message was sent from the Mac. |
| Real phone | **Passed for one developer test sender.** The tester used the verified phone to scan a temporary QR and send the exact phrase. The StudioXOS inbox client received it through the signed webhook and sent a generated PNG followed by the approved `hello_world` sample in `en_US`. Both received matching delivery statuses. The tester independently confirmed seeing the StudioXOS image and the new Hello World message on the original phone. No retries. |
| Access removal | **Confirmed.** Removed the QA callback and checked its URL was blank and no fields remained subscribed. Meta confirmed detachment and a readback listed only the pre-existing listener. Meta also confirmed revocation of the QA grant. The saved Render file was re-opened and verified as `{}`. A replacement service instance reported dormant at 3:36:07 PM IST. The temporary QR file was removed. The QA app remains unpublished. |

### Real phone evidence on 29 December 2026

All times are IST. The separate QA service ran the tested `1ead26c` image. The later security change passed CI separately. Neither the disposable runner nor its application logs replace the required Meta review recordings.

| Evidence | Time | Observed result |
| --- | --- | --- |
| Inbound | 3:34:18 PM | Meta recorded the exact phrase from the approved tester. The runner read one matching live inbound in the verified studio's thread before it proceeded. |
| PNG | 3:34:29–32 PM | The runner recorded API acceptance at 3:34:29. Meta reported sent at 3:34:30 and delivered at 3:34:31. The inbox confirmed delivery at 3:34:32. |
| Template | 3:34:32–3:35:30 PM | Submission started after the image receipt. API acceptance was recorded at 3:34:36. Meta reported sent at 3:35:27 and delivered at 3:35:29. The inbox confirmed delivery at 3:35:30. |
| MongoDB | 3:35:32 PM | The private runner passed database readback and exited successfully. The test thread contained one received message and two distinct outgoing records with matching delivery receipts. The global message collection was empty. |

The interval between template acceptance and delivery was 53 seconds. An accepted response must remain distinct from delivery. This report omits phone numbers, message IDs, test phrases and credentials.

### Boundaries of the phone test

The private runner uses a synthetic studio owner, the StudioXOS inbox client and HTTP routes, signed Meta callbacks and a disposable MongoDB replica. It bypasses commercial sign-in, the signup popup and normal registration. The Chrome and simulated signup flow are separate CI evidence.

[The pair restriction](../backend/services/metaTestPair.js) permits a fixed generated PNG followed by the approved English US `hello_world` Utility sample. The test requires the pinned sender, an authorized recipient and a fresh inbound phrase. The server checks the exact template and requires a matching image receipt before submitting the template. An uncertain result stops the sequence. No retry or arbitrary content is available through the public callback. The sample has a fixed header and footer. The ordinary pilot picker remains limited to approved body-only Utility templates.

[Database verification](../backend/scripts/metaDirectCheck.cjs) requires three rows in the test thread, one matching inbound and two distinct outgoing messages marked delivered or read. It also checks the sample name, language, recorded consent assertion and an empty global message collection. The separate device confirmation covered receipt of both items. Image quality and broader device compatibility were outside this test.

## Independent review and follow-up

Two separate AI reviewers inspected the connection lifecycle and the media, consent and messaging controls. A second pass checked the lifecycle changes. This was a code review with targeted regression tests. A third-party human audit has not occurred.

| Finding | Disposition |
| --- | --- |
| Signed offboarding could be lost after a configuration change | A matching signed event can invalidate the exact reservation despite a paused integration, allowlist removal or sender conflict. Stale and unsigned events are rejected or ignored. |
| A suspended studio or expired grant could keep collecting messages | Ordinary content is withheld. Eligible non-test connections can retain minimal suppression hashes and timestamps. Unreadable grants also block ordinary ingestion. |
| Slow activation could outlive authorization | A three-minute activation deadline is separate from the longer reservation lease. Checks run before provider work and final activation. |
| A revocation write failure could let other events for the same account through | A follow-up change withholds affected content within the failing batch and requests redelivery. The test injects a storage failure and then verifies successful redelivery, suppression and no stored conversation. This does not guarantee ordering across separate webhook requests. |
| STOP, template changes or ambiguous delivery during a send | The tests check that a stopped conversation, changed approval or uncertain submission prevents further sending. Review provider evidence before any new attempt. |

### Open release checks

- Prove self-service disconnection after plan expiry. Shared subscription middleware blocks writes before the WhatsApp router. Preserve every other write restriction. Test owner identity, membership, frozen accounts, suspended studios, tenant scope and connection generation. A local disconnect alone does not revoke provider permissions or erase earlier chats.
- Establish client consent evidence and reconcile suppression with legacy workflows before enabling automation. The pilot saves the operator's assertion. Keep receipts and identity matching strict, including incomplete or mismatched provider metadata.
- Add a media quarantine and scanning policy and lifecycle controls for provider uploads abandoned before dispatch. Format, size and integrity checks alone cannot establish file safety.
- Confirm retention, deletion, operational alerting, credential rotation and manual reconciliation with accountable owners. Pin container base images by digest. Arrange an independent human assessment before handling real customer data.

## Meta onboarding dossier

The QA app uses the Independent Tech Provider route because StudioXOS plans to connect studios directly. The Embedded Signup Builder is available. The dashboard requires business verification before onboarding users. There was no separate Partner Tools sandbox claim in the available QA interface. No verification documents, review request or publication were submitted.

1. An authorized business administrator must confirm the legal entity, business contact details, website and any evidence Meta requests in its secure verification flow. Confirm the intended commercial app and business owner before submitting. The QA app is a development asset.
2. Verify the intended app's icon, category, privacy policy, data deletion process, dedicated HTTPS origin and login configuration. Test Embedded Signup through the real redirect, consent and server-side token exchange with isolated test assets before claiming it works for external studios.
3. Record separate, permission-specific demonstrations. For messaging, show a permitted test message in the UI and its arrival on a test device. For management, show template creation using a supported review route such as WhatsApp Manager. The pilot selects existing templates. Do not claim it creates them. Use only test assets and keep credentials and unrelated conversations out of the recording. A log excerpt cannot replace a recording.
4. Review the drafts below against actual behavior, provide reviewer access to an isolated demonstration and submit only after business verification and owner approval. Track Meta's decision and any separate access-verification request. Keep the app unpublished until an explicit release decision.

### Permission explanations for review

**whatsapp_business_management**

StudioXOS lets a studio owner select the studio's WhatsApp Business account and phone number. We verify the account and number before binding them to the studio, subscribe the app to relevant account events and retrieve approved templates for staff to preview. The server checks the template again before a send. The studio can disconnect its local connection.

**whatsapp_business_messaging**

Authorized studio staff use the inbox to read client inquiries, send permitted replies and attachments, and send approved Utility messages when the client has opted in. Delivery updates are matched to messages within the connected studio. The service enforces reply windows and respects recorded opt-outs.

### Remaining two-studio acceptance test

Use two independent test accounts and phones with separate authorized owners. Verify both grants through the signup flow. Match a signed inbound and the permitted media and template receipts to the correct studio. Verify no cross-studio reads, no credential reuse, no duplicate sends, and no global messages. Disconnect one test connection and confirm the other remains isolated. Remove only the test grants and callback settings. Never repurpose a commercial number or count a duplicate app view as a second studio.

### References

- [Meta Tech Provider onboarding](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers)
- [Meta permission and review evidence](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/app-review)
- [Meta Embedded Signup and sandbox limitations](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview)
- [OWASP file upload guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
- [OWASP authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)
