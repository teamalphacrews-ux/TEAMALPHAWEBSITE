# StudioXOS WhatsApp Business · Phase 3 test record

**29 December 2026 · 202 isolated checks passed · Direct Meta test pending**

The [latest run](https://github.com/teamalphacrews-ux/TEAMALPHAWEBSITE/actions/runs/52454201853) passed 198 offline checks, three MongoDB tests and one Chrome test with its own MongoDB replica. It reported zero failures and zero skips. The count excludes previous runs. Meta responses were simulated throughout. The earlier real dashboard message was a separate test.

The [GitHub branch](https://github.com/teamalphacrews-ux/TEAMALPHAWEBSITE/tree/feature/studioxos-whatsapp-cloud-api) and local checkout use `feature/studioxos-whatsapp-cloud-api`. GitHub contains a snapshot of the local changes on commercial base `db0916d`. Phase 3 started locally at `4db59f5`. Each pair below has an identical Git tree.

| GitHub Actions run | GitHub revision | Local revision |
| --- | --- | --- |
| [First database run](https://github.com/teamalphacrews-ux/TEAMALPHAWEBSITE/actions/runs/52453534244) | `43a2a5c` | `e3b5a3d` |
| [Browser and database run](https://github.com/teamalphacrews-ux/TEAMALPHAWEBSITE/actions/runs/52454201853) | `e2a505b` | `5ae6064` |

GitHub main remained at `f6dfd63f029443fc685d2c286fb6ab69f6f8d631`. No customer or production database was used.

## Results

| Test boundary | Status | Evidence |
| --- | --- | --- |
| Offline application checks | 198 passed, zero failures, zero skips | Both local and GitHub runs of `./connect-check` passed seven groups of 39, 51, 29, 41, 34, 3 and 1 checks. These include the earlier regression suite. |
| Five combined journeys | Passed | All five were also repeated three times. Repeat runs are excluded from the total. |
| React entry, browser client and SDK bridge | Passed offline | Shipped client functions, simulated popup and SDK, React server rendering, targeted lint and syntax checks. A separate build of the WhatsApp page and settings card with development mode off omitted the SDK loader. |
| Disposable MongoDB 8.0.11 | 3 passed, zero failures, zero skips | GitHub's Ubuntu runner extracted the official MongoDB binary and each test started a fresh single-member replica on loopback. The local Mac session still cannot start a listener and has no verified MongoDB executable. |
| StudioXOS client, HTTP, MongoDB and simulated Meta | Passed | The test verified the signature, rejected a tampered event and unrelated recipient, replayed a message, submitted one reply and matched an early delivery receipt. Direct driver reads found one incoming message and one delivered reply in the test studio. The global collection was empty. |
| Meta developer test account | Free test sender provisioned | The unpublished `studioxos` app in development first required device verification. After the prompt cleared, the WhatsApp “Try it out” screen marked “Claim a WhatsApp test number” completed and displayed a test number, phone number ID and messaging account ID. No credentials or account identifiers were copied into this report or the repository. |
| Meta account permissions | Confirmed for the test account | Verified the selected Test Messaging Account ID against the ID on the “Try it out” screen. Granted account and conversation permissions for that one test account. Excluded other accounts and future accounts. The connection was saved under the [Meta Business Tools Terms](https://www.facebook.com/legal/technology_terms). |
| Meta dashboard delivery | Delivered in 2 seconds | Meta recorded “sent” at 10:26:01 AM IST and “delivered” at 10:26:03 AM IST on 29 December 2026. The two webhook payloads matched one message ID and the same verified recipient. No additional message was requested after acceptance. |
| Interactive React inbox | Passed with doubles | ReactDOM mounted the commercial component in a test DOM. The test opened an incoming message, marked it read, double-clicked the reply button, checked one simulated send and the delivered label, and verified that STOP removed the composer. |
| Chrome and disposable MongoDB | Passed | Playwright opened the commercial inbox component in Chrome with a synthetic owner. A signed duplicate produced one unread item. The browser marked it read, submitted one simulated reply, displayed its delivery receipt, reloaded the page, reopened both messages and verified that STOP removed the composer. The test used a restricted origin and a private HTTP bridge. It did not navigate the full login or dashboard. |
| StudioXOS with actual Meta traffic | Pending | The development app already has a messages subscription on the commercial Render host. No test callback was confirmed. No webhook was changed and no further WhatsApp message was sent. The earlier dashboard success establishes provider delivery only. |
| Production release | Out of scope | Only the named feature branch and isolated tests were authorized for publication. No main update, PR, merge, deployment, tunnel, production credentials or live database access. |

## What was exercised

1. **Owner signup and administrator reply.** A simulated Facebook SDK returned a one-use code and a WABA-only completion event. The client ignored the wrong popup. The server verified the callback through a simulated Graph transport. An authorized administrator saw a fictional Bengaluru wedding enquiry and sent a reply. STOP remained effective after credential removal and reconnection.
2. **Concurrent delivery.** Two simultaneous finishes produced one success and one conflict. An invalid signature and a mismatched sender produced no chat. Duplicate input created a single unread item. Two identical reply submissions caused a single simulated provider call. An early delivery receipt and later out-of-order updates preserved read status.
3. **Studio separation.** Two synthetic studios used the same client number and message ID with different senders. Neither studio could mark the other’s chat read or reply to it. Opting out in one studio did not block the other studio.
4. **Batch processing.** Three batches containing the same 50 messages in different orders produced 50 conversations on pages of 20, 20 and 10, each with one unread message. This tested deduplication across 150 events in three requests. Database capacity remains unmeasured.
5. **Reply expiry.** A reply claimed just before the 24-hour boundary was stopped when the window closed during the final authorization check.

The application tests use Express handlers, JWT validation, StudioXOS workspace routing, Mongoose queries and credential encryption. The offline tests use an in-memory collection implementation and request streams. Three database tests and one browser test use real MongoDB. Two of the database tests and the Chrome test use HTTP on loopback. Every automated check to date uses synthetic accounts and simulated Graph responses. The developer dashboard delivery was a separate test.

## Run the independent database checks

Use a clean local runner with the matching locked dependencies, Node 24, a trusted MongoDB executable and permission to bind private loopback sockets. The runner accepts an absolute path to the executable. It never accepts a connection string.

```sh
./connect-replica-check /absolute/path/to/trusted/mongod
```

The launcher clears the inherited environment and uses a temporary home. Each test starts a fresh owned replica with a unique database directory and verifies its process, replica and marker. The first covers reservations, encryption, rotations and transaction isolation. The second exercises signup through disconnect. The third uses the shipped client, a pre-provisioned test grant, the signed webhook handler and the private management API. It verifies the saved messages through the driver. The launcher requires three passes and zero skips.

## Meta test account and remaining boundaries

The owner verified the test recipient privately and approved one “Hello World” message. The test used the [Meta developer dashboard](https://developers.facebook.com/apps/) under `studioxos` → WhatsApp → Step 1. Try it out. The initial send failed while Meta was setting up the test number. After waiting for setup and checking for delayed events, the retry succeeded. The two timestamps come from the status payloads and measure the interval from sent to delivered. No duplicate send followed the confirmation. The access token remained in Meta’s dashboard. This report excludes phone numbers, account IDs, verification codes and credentials.

The [direct test guide](STUDIO_META_DIRECT.md) describes the separate opt-in runner for a pre-registered test sender. Test settings come from private standard input. The runner creates a new synthetic studio and short-lived JWT and restricts the account, sender and recipient. No browser API imports credentials. The regular signup flow is unchanged.

The current direct signup implementation expects an eligible existing Business app number or an unused new number. It rejects a pre-registered Cloud API sender in the new-number flow. Do not force registration, migrate or deregister a dashboard test number. A dashboard delivery check alone cannot establish that Embedded Signup worked. Verify signup on eligible test assets separately. The full test also requires an isolated HTTPS callback, a real signed inbound event and a provider delivery receipt tied to the correct studio. These integrated checks remain open.

For the original implementation and rollback notes see [the phase two review](STUDIO_META_PILOT.md). All switches remain disabled by default. Refer to [Meta’s Cloud API setup](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started) and [Business app onboarding](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/).
