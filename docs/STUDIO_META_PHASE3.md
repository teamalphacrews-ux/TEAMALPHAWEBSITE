# StudioXOS WhatsApp Business · Phase 3 test record

**29 December 2026 · 221 isolated checks passed · One real WhatsApp exchange passed**

The [verified run](https://github.com/teamalphacrews-ux/TEAMALPHAWEBSITE/actions/runs/52461557405) passed 208 offline checks, three database tests on each of two MongoDB versions, one Chrome test with its own MongoDB replica and six callback tests. It reported zero failures and zero skips. This count covers test executions within that run, including the three database tests repeated on both versions. The automated checks used simulated Meta responses. The [real StudioXOS exchange](#real-whatsapp-exchange) and the earlier dashboard delivery are separate from this count.

The [GitHub branch](https://github.com/teamalphacrews-ux/TEAMALPHAWEBSITE/tree/feature/studioxos-whatsapp-cloud-api) and local checkout use `feature/studioxos-whatsapp-cloud-api`. GitHub contains a snapshot of the local changes on commercial base `db0916d`. Phase 3 started locally at `4db59f5`. Each pair below has an identical Git tree.

| GitHub Actions run | GitHub revision | Local revision |
| --- | --- | --- |
| [First database run](https://github.com/teamalphacrews-ux/TEAMALPHAWEBSITE/actions/runs/52453534244) | `43a2a5c` | `e3b5a3d` |
| [Browser and database run](https://github.com/teamalphacrews-ux/TEAMALPHAWEBSITE/actions/runs/52454201853) | `e2a505b` | `5ae6064` |
| [Pinned dashboard test and callback image](https://github.com/teamalphacrews-ux/TEAMALPHAWEBSITE/actions/runs/52461557405) | `ed9d833` | `da52b04` |

GitHub main remained at `f6dfd63f029443fc685d2c286fb6ab69f6f8d631`. No customer or production database was used.

## Results

| Test boundary | Status | Evidence |
| --- | --- | --- |
| Offline application checks | 208 passed, zero failures, zero skips | Both local and GitHub runs of `./connect-check` passed seven groups of 39, 61, 29, 41, 34, 3 and 1 checks. These include the earlier regression suite. |
| Five combined journeys | Passed | All five were also repeated three times. Repeat runs are excluded from the total. |
| React entry, browser client and SDK bridge | Passed offline | Shipped client functions, simulated popup and SDK, React server rendering, targeted lint and syntax checks. A separate build of the WhatsApp page and settings card with development mode off omitted the SDK loader. |
| Disposable MongoDB 8.0.11 | 3 passed, zero failures, zero skips | GitHub's Ubuntu runner extracted the official MongoDB binary and each test started a fresh single-member replica on loopback. The local Mac session still cannot start a listener and has no verified MongoDB executable. |
| Disposable MongoDB 7.0.50 and HTTPS callback handler | 9 passed, zero skips | The isolated Docker image ran the three replica tests and six callback tests with external networking disabled. These checks covered one-time verification, private configuration, isolation, the paired challenge parameters Meta sends, a signed two-way fixture and a receive-only dashboard sample. A previous job expected five callback checks after the sixth was added. The verified run requires all six. |
| StudioXOS client, HTTP, MongoDB and simulated Meta | Passed | The test verified the signature, rejected a tampered event and unrelated recipient, replayed a message, submitted one reply and matched an early delivery receipt. Direct driver reads found one incoming message and one delivered reply in the test studio. The global collection was empty. |
| Meta developer test account | Free test sender provisioned | The unpublished `studioxos` app in development first required device verification. After the prompt cleared, the WhatsApp “Try it out” screen marked “Claim a WhatsApp test number” completed and displayed a test number, phone number ID and messaging account ID. No credentials or account identifiers were copied into this report or the repository. |
| Meta account permissions | Confirmed for the test account | Verified the selected Test Messaging Account ID against the ID on the “Try it out” screen. Granted account and conversation permissions for that one test account. Excluded other accounts and future accounts. The connection was saved under the [Meta Business Tools Terms](https://www.facebook.com/legal/technology_terms). |
| Meta dashboard delivery | Delivered in 2 seconds | Meta recorded “sent” at 10:26:01 AM IST and “delivered” at 10:26:03 AM IST on 29 December 2026. The two webhook payloads matched one message ID and the same verified recipient. No additional message was requested after acceptance. |
| Interactive React inbox | Passed with doubles | ReactDOM mounted the commercial component in a test DOM. The test opened an incoming message, marked it read, double-clicked the reply button, checked one simulated send and the delivered label, and verified that STOP removed the composer. |
| Chrome and disposable MongoDB | Passed | Playwright opened the commercial inbox component in Chrome with a synthetic owner. A signed duplicate produced one unread item. The browser marked it read, submitted one simulated reply, displayed its delivery receipt, reloaded the page, reopened both messages and verified that STOP removed the composer. The test used a restricted origin and a private HTTP bridge. It did not navigate the full login or dashboard. |
| Separate Meta app and isolated HTTPS callback | Verified | Meta accepted the HTTPS challenge for the unpublished QA app on its own Render service. Only the messages field is enabled. The service runs outside the commercial project with automatic deployment disabled. |
| Test account subscription | Verified | The QA app and the one approved existing listener were the only subscribers on readback. The original app was absent. The QA app received account and conversation permissions for the single selected test account. Other and future accounts were excluded. |
| StudioXOS with actual Meta traffic | Passed once | The signed incoming message, one Cloud API reply and matching delivered or read status were verified through the StudioXOS inbox client and API. A direct database check found exactly the expected pair in the test thread and zero global messages. |
| Cleanup | Verified | The QA service restarted with empty settings. The QA app was detached from the test account. Meta listed only the original listener and confirmed revocation of the temporary QA grant. |
| Production release | Out of scope | Changes remain on the named WhatsApp branch. No main update, pull request, merge, production deployment, use of production credentials or live database access. |

## Real WhatsApp exchange

On 29 December 2026, the dedicated unpublished QA app used the Meta-provided developer test number on the shared test account. Graph v27 reported this particular number as LIVE. The runner required the approved account fingerprint, exact test phone ID, verified recipient and both approved subscribers. It checked the assets at setup and immediately before the reply. The pre-existing listener could also receive the test events. The original StudioXOS app and its webhook were left unchanged.

The test ran [revision ed9d833](https://github.com/teamalphacrews-ux/TEAMALPHAWEBSITE/commit/ed9d833d12a5ebca9180ede8f7f559d123d5e60a) with disposable MongoDB 7.0.50. All times below are IST.

| Time | Evidence |
| --- | --- |
| 11:58:30 AM | The isolated HTTPS endpoint accepted Meta’s fresh verification challenge. |
| 11:59:16 AM | The running service reported readiness after the database, credential, subscriber and empty-inbox checks. |
| 12:03:33 PM | The endpoint accepted the incoming POST. The verified tester confirmed sending the requested phrase. The runner required its exact signed contents. |
| 12:03:39 PM | Two further webhook POSTs returned HTTP 200. The runner required a delivery or read receipt for the exact outgoing message ID. |
| 12:03:41 PM | The service reported a pass after the inbox and MongoDB checks and successful runner exit. The thread held one received message and one delivered or read reply. The global message collection was empty. |
| 12:04:16 PM | A separate instance reported no active private settings after the temporary file was cleared. |

The eight seconds from the initial POST to the final pass include database checks and runner cleanup. The exact handset delivery time was not measured. The real exchange used the shipped JavaScript inbox client, private HTTP routes and a synthetic studio owner. The separate Chrome run exercised the visible inbox using simulated Meta responses. Production login, live client accounts and real Embedded Signup remain outside this result.

## What was exercised

1. **Owner signup and administrator reply.** A simulated Facebook SDK returned a one-use code and a WABA-only completion event. The client ignored the wrong popup. The server verified the callback through a simulated Graph transport. An authorized administrator saw a fictional Bengaluru wedding enquiry and sent a reply. STOP remained effective after credential removal and reconnection.
2. **Concurrent delivery.** Two simultaneous finishes produced one success and one conflict. An invalid signature and a mismatched sender produced no chat. Duplicate input created a single unread item. Two identical reply submissions caused a single simulated provider call. An early delivery receipt and later out-of-order updates preserved read status.
3. **Studio separation.** Two synthetic studios used the same client number and message ID with different senders. Neither studio could mark the other’s chat read or reply to it. Opting out in one studio did not block the other studio.
4. **Batch processing.** Three batches containing the same 50 messages in different orders produced 50 conversations on pages of 20, 20 and 10, each with one unread message. This tested deduplication across 150 events in three requests. Database capacity remains unmeasured.
5. **Reply expiry.** A reply claimed just before the 24-hour boundary was stopped when the window closed during the final authorization check.

The application tests use Express handlers, JWT validation, StudioXOS workspace routing, Mongoose queries and credential encryption. The offline tests use an in-memory collection implementation and request streams. Three database tests and one browser test use MongoDB 8.0.11. The isolated callback image repeats the three database tests on MongoDB 7.0.50 and includes its own signed callback and sample fixture tests. The private HTTP listeners bind to loopback. GitHub Actions uses synthetic accounts and simulated Graph responses. The manual test above used Meta’s actual Cloud API.

## Run the independent database checks

Use a clean local runner with the matching locked dependencies, Node 24, a trusted MongoDB executable and permission to bind private loopback sockets. The runner accepts an absolute path to the executable. It never accepts a connection string.

```sh
./connect-replica-check /absolute/path/to/trusted/mongod
```

The launcher clears the inherited environment and uses a temporary home. Each test starts a fresh owned replica with a unique database directory and verifies its process, replica and marker. The first covers reservations, encryption, rotations and transaction isolation. The second exercises signup through disconnect. The third uses the shipped client, a pre-provisioned test grant, the signed webhook handler and the private management API. It verifies the saved messages through the driver. The launcher requires three passes and zero skips.

## Meta test account and remaining boundaries

The owner verified the test recipient privately and approved one “Hello World” message for the earlier dashboard test. The test used the [Meta developer dashboard](https://developers.facebook.com/apps/) under `studioxos` → WhatsApp → Step 1. Try it out. The initial send failed while Meta was setting up the test number. After waiting for setup and checking for delayed events, the retry succeeded. The two timestamps come from the status payloads and measure the interval from sent to delivered. No duplicate send followed the confirmation. The access token remained in Meta’s dashboard. This report excludes phone numbers, account IDs, verification codes and credentials.

The owner separately approved one StudioXOS exchange on the shared developer test account. The pre-existing listener was left in place, so it can also receive the tester’s number, test content and delivery events. The original application and its webhook configuration were left unchanged.

The [direct test guide](STUDIO_META_DIRECT.md) describes the separate opt-in runner for a pre-registered test sender. Test settings come from private standard input. The runner creates a new synthetic studio and short-lived JWT and restricts the account, sender and recipient. No browser API imports credentials. The regular signup flow is unchanged.

The current direct signup implementation expects an eligible existing Business app number or an unused new number. It rejects a pre-registered Cloud API sender in the new-number flow. Do not force registration, migrate or deregister a dashboard test number. A dashboard delivery check alone cannot establish that Embedded Signup worked. Verify signup on eligible test assets separately. The signed inbound event, matching receipt and isolated message storage were verified with a pre-provisioned test sender.

For the original implementation and rollback notes see [the phase two review](STUDIO_META_PILOT.md). All switches remain disabled by default. Refer to [Meta’s Cloud API setup](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started) and [Business app onboarding](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/).
