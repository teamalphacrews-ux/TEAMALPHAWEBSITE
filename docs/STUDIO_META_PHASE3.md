# StudioXOS WhatsApp Business · Phase 3 test record

**29 December 2026 · Partial validation · Keep the integration disabled**

The locally isolated branch is `feature/studioxos-whatsapp-cloud-api` in `teamalphacrews-ux/TEAMALPHAWEBSITE`. This phase started at `4db59f586bcc74eafa6d9ce7c0cb458e5ad5496c`. GitHub main was read at `f6dfd63f029443fc685d2c286fb6ab69f6f8d631`. The feature checkout has no configured Git remote. No live StudioXOS database or customer account was used. Meta confirmed delivery of one approved “Hello World” message from its free development sender to the verified test recipient.

## Results

| Test boundary | Status | Evidence |
| --- | --- | --- |
| Offline application checks | 186 passed, zero failures, zero skips | `./connect-check` ran six groups of 39, 40, 29, 41, 34 and 3 checks. These include the earlier regression suite. |
| Five combined journeys | Passed | All five were also repeated three times. Repeat runs are excluded from the 186 total. |
| React entry, browser client and SDK bridge | Passed offline | Shipped client functions, simulated popup and SDK, React server rendering, targeted lint and syntax checks. A separate build of the WhatsApp page and settings card with development mode off omitted the SDK loader. |
| Disposable MongoDB replica and actual loopback HTTP | Blocked | The operating environment denied binding a temporary listener on 127.0.0.1 with EPERM. No trusted mongod was on PATH. A cached executable failed macOS signature verification and was never run. |
| Real MongoDB opt-in suites | Two tests pending | Both skipped as intended under the offline launcher. They are separate from the 186 passes. The dedicated replica runner exits unsuccessfully if checks are skipped or preflight fails. |
| Meta developer test account | Free test sender provisioned | The unpublished `studioxos` app in development first required device verification. After the prompt cleared, the WhatsApp “Try it out” screen marked “Claim a WhatsApp test number” completed and displayed a test number, phone number ID and messaging account ID. No credentials or account identifiers were copied into this report or the repository. |
| Meta account permissions | Confirmed for the test account | Verified the selected Test Messaging Account ID against the ID on the “Try it out” screen. Granted account and conversation permissions for that one test account. Excluded other accounts and future accounts. The connection was saved under the [Meta Business Tools Terms](https://www.facebook.com/legal/technology_terms). |
| Meta dashboard delivery | Delivered in 2 seconds | Meta recorded “sent” at 10:26:01 AM IST and “delivered” at 10:26:03 AM IST on 29 December 2026. The two webhook payloads matched one message ID and the same verified recipient. No additional message was requested after acceptance. |
| StudioXOS end-to-end delivery | Pending | This dashboard test used Meta’s own interface. StudioXOS did not initiate the send or receive a webhook. |
| Production release | Out of scope | No push, merge, PR, deployment, remote CI run, tunnel, or production data access. |

## What was exercised

1. **Owner signup and administrator reply.** A simulated Facebook SDK returned a one-use code and a WABA-only completion event. The client ignored the wrong popup. The server verified the callback through a simulated Graph transport. An authorized administrator saw a fictional Bengaluru wedding enquiry and sent a reply. STOP remained effective after credential removal and reconnection.
2. **Concurrent delivery.** Two simultaneous finishes produced one success and one conflict. An invalid signature and a mismatched sender produced no chat. Duplicate input created a single unread item. Two identical reply submissions caused a single simulated provider call. An early delivery receipt and later out-of-order updates preserved read status.
3. **Studio separation.** Two synthetic studios used the same client number and message ID with different senders. Neither studio could mark the other’s chat read or reply to it. Opting out in one studio did not block the other studio.
4. **Batch processing.** Three batches containing the same 50 messages in different orders produced 50 conversations on pages of 20, 20 and 10, each with one unread message. This tested deduplication across 150 events in three requests. Database capacity remains unmeasured.
5. **Reply expiry.** A reply claimed just before the 24-hour boundary was stopped when the window closed during the final authorization check.

The application path uses real Express handlers, JWT validation, StudioXOS workspace routing, Mongoose queries and credential encryption. The offline harness substitutes synthetic users and sessions, an in-memory collection implementation, request streams and a fake Graph transport. It cannot establish MongoDB server behavior, actual browser popup compatibility, WhatsApp delivery, or performance under production traffic.

## Run the independent database checks

Use a clean local runner with the matching locked dependencies, Node 24, a trusted MongoDB executable and permission to bind private loopback sockets. The runner accepts an absolute path to the executable. It never accepts a connection string.

```sh
./connect-replica-check /absolute/path/to/trusted/mongod
```

The launcher clears the inherited environment and uses a temporary home. Each test starts a fresh owned replica with a unique database directory, verifies the process and replica, then checks a disposable marker. The first test verifies reservations, encryption, rotations and transaction isolation. The second runs the shared journey through an ephemeral HTTP listener and checks the registry and tenant collections using direct driver reads. It requires two passes and zero skips. Both database tests use synthetic provider responses.

## Meta test account and remaining boundaries

The owner verified the test recipient privately and approved one “Hello World” message. The test used the [Meta developer dashboard](https://developers.facebook.com/apps/) under `studioxos` → WhatsApp → Step 1. Try it out. The initial send failed while Meta was setting up the test number. After waiting for setup and checking for delayed events, the retry succeeded. The two timestamps come from the status payloads and measure the interval from sent to delivered. No duplicate send followed the confirmation. The access token remained in Meta’s dashboard. This report excludes phone numbers, account IDs, verification codes and credentials.

For the direct pilot, the backend now requires a single approved studio, portfolio, WhatsApp Business Account, phone number ID and verified recipient. The empty server-only parameters in `backend/.env.example` are `STUDIO_META_TEST_STUDIO_ID`, `STUDIO_META_TEST_PORTFOLIO_ID`, `STUDIO_META_TEST_WABA_ID`, `STUDIO_META_TEST_PHONE_NUMBER_ID` and `STUDIO_META_TEST_RECIPIENT`. The single studio must match `STUDIO_META_WORKSPACES`. The recipient is stored as international digits. A human must establish that these are test assets. An identifier alone is insufficient evidence.

The current direct signup implementation expects an eligible existing Business app number or an unused new number. It rejects a pre-registered Cloud API sender in the new-number flow. Do not force registration, migrate or deregister a dashboard test number. A dashboard delivery check alone cannot establish that Embedded Signup worked. Verify signup on eligible test assets separately. The full test also requires an isolated HTTPS callback, a real signed inbound event and a provider delivery receipt tied to the correct studio. These integrated checks remain open.

For the original implementation and rollback notes see [the phase two review](STUDIO_META_PILOT.md). All switches remain disabled by default. Refer to [Meta’s Cloud API setup](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started) and [Business app onboarding](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/).
