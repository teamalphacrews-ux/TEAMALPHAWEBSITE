# StudioXOS WhatsApp Business · Private two-way test

**One real exchange passed on 29 December 2026. The QA service is dormant.** See the [Phase 3 evidence and limits](STUDIO_META_PHASE3.md#real-whatsapp-exchange).

The one-run authorization has been used. The QA app is no longer attached to the shared test account. The account’s original listener remains in place. Any future exchange requires a fresh test grant, fresh verification material and a newly authorized test window.

The [automated checks](STUDIO_META_PHASE3.md) run in GitHub Actions with synthetic Meta traffic. The direct runner below is a separate, manual test. It uses the StudioXOS commercial client and HTTP routes with a synthetic studio owner. It does not launch the product, register a number or configure Embedded Signup.

## Before starting

- Use an explicitly approved, unpublished app dedicated to this test. Leave the existing app, its webhook, business numbers and production services alone. Check the selected app, business portfolio, test account and recipient in the Meta dashboard. Verify the recipient privately and confirm consent for one fixed reply.
- Use a private disposable host with a clean checkout of the WhatsApp branch, Node 24, locked backend dependencies and a trusted MongoDB server executable. Do not use any shared database, environment file, cloud database URI, production secret, CI runner or real studio login. The launcher starts its own replica on loopback. Use a host with no other tenants.
- Have a test-only HTTPS reverse proxy ready. Forward only GET and POST on `/api/studio-connect/webhook` to the chosen loopback webhook port. Preserve challenge parameters, raw request bytes and the signature header. Disable application logging of requests, queries, headers and bodies. Treat platform request logs as sensitive because they may retain a verification URL. Never expose the management listener, MongoDB or a development server.
- The sender must already be provisioned by Meta for testing. The runner requires a short-lived token for the exact test app with both WhatsApp permissions scoped to the single test messaging account. The default mode requires a verified owner, account review and name, one sandbox phone, zero live phones, the configured Cloud API phone ID and only the QA app subscribed. An unknown subscriber, callback override or incomplete subscriber list stops the test.
- For the separately approved dashboard test only, Meta labels its claimed test phone as LIVE in Graph v27. The runner compares a fixed fingerprint of the QA app, owner, test account, displayed test number and the one existing listener's identity. It requires the configured phone ID to be the only number in both the LIVE and unfiltered results, an empty SANDBOX result, and exactly those two subscribers. The original StudioXOS app must be absent. The existing listener can receive the tester’s number, message and status. This exception requires specific consent for that exposure and a private boolean. It cannot be selected through the commercial UI, signup or a webhook. The runner repeats all seven reads just before the reply. Do not change the fingerprint to make a failed check pass.

## Private inputs

Configure the host's secret manager to provide exactly one JSON object through a private pipe. Keep all values out of shell history, command arguments, files in the checkout, issue reports, logs and chat. Do not copy credentials from the commercial app.

| Field | Required value |
| --- | --- |
| `appId`, `portfolioId`, `wabaId`, `phoneNumberId` | Four distinct fields containing the corresponding test IDs as digit strings |
| `appSecret` | Secret of the dedicated test app only |
| `token` | Expiring access token for this test account only |
| `verifyToken` | Independent random webhook verification string, 16 to 512 printable characters without spaces |
| `recipient` | One verified test phone in international digits, including country code, without a plus sign |
| `webhookPort` | Integer from 1024 to 65535 matching the private proxy target |
| `allowOneTestReply` | Boolean true only after consent |
| `confirmDashboardTest` | Omit by default. Only boolean true selects the separately authorized, fingerprinted dashboard test |

## Hosted callback

The isolated Render service builds from the repository root using `ops/whatsapp-qa/Dockerfile` and its restricted build context. The runtime uses MongoDB 7.0.50 because the Render build environment could not initialize the CPU allocator in MongoDB 8.0.11. The regular GitHub checks still run MongoDB 8.0.11. The image runs as a non-root user. Its externally reachable paths are `GET /healthz` and `GET` or `POST` on `/api/studio-connect/webhook`. Automatic deployment is off. Do not attach the service to a commercial project, database or shared environment group.

1. The service starts dormant without a private runtime file at `/etc/secrets/sx-qa.json`. To verify HTTPS alone, use exactly two keys, a fresh `verifyToken` of 32 to 128 random URL-safe letters, digits, underscores or hyphens, and `validUntil` as a UTC timestamp ending in Z within the next hour. This mode cannot start MongoDB, process message bodies or send replies.
2. Wait for the deployment to finish. In the QA app only, verify the callback with the private verification value followed by a dot and the current instance's suffix from the private application log. The challenge accepts the three dotted parameters, with or without an identical complete set of underscore aliases. It rejects repeated and conflicting fields. The verification can succeed once per instance. Provider request logs can include the verification query. Use a new single-use value for every run and never reuse app secrets, access tokens or other credentials as verification values.
3. Check the actual test account's `subscribed_apps` list before changing any message subscriptions. An app-level field selection and an account-level subscription are different. Resolve any unexpected subscribers before enabling a real test. Never remove someone else's subscription to make the check pass.
4. Only after asset isolation and consent are confirmed, replace the private file with the fields in the table above, omitting `webhookPort` and adding `validUntil`. The host fixes the private port at 19443. A fresh challenge starts the single-run process through a clean environment and private pipe.
5. Confirm a new successful challenge in the service log. In this run, saving the same callback URL with a new verification value did not initiate a new challenge. Reconnecting just the dedicated app’s callback did. Recheck the field list because Meta can enable extra fields automatically. Keep only messages.
6. After preflight, the QA application log shows a random run reference. The verified tester sends the words `StudioXOS test`, one space, and that reference. No app secret, access token or phone number belongs in the log.
7. Replace the runtime secret file contents with an empty object after the exchange. Verify the new instance reports no active settings. Detach only the QA app from the test account, verify the original subscriber list, then revoke the temporary QA grant.

## Standalone runner

1. First check every subscription against the selected test mode. From the checkout root, pipe the private object into `./connect-meta-check --one-test-reply /absolute/path/to/trusted/mongod`. No interactive input is accepted. The launcher runs three disposable MongoDB checks first without sharing that input. An error or skip stops the run.
2. After the readiness notice, verify the isolated callback in the dedicated app and confirm its test account is subscribed to messages. Check that no unapproved app or shared service will receive these events. Use the same verification string as the private input. The runner never changes Meta subscriptions.
3. From the verified recipient, send the exact one-time phrase printed by this run to the test sender. Do not send another message. The runner requires a matching signed inbound message in an empty test inbox. Other phones cannot trigger the reply. An opt-out or unexpected text from the selected phone stops the reply.
4. The runner marks the message read locally and allows one submission of “StudioXOS test reply. Your WhatsApp message reached the test inbox.” It waits for a matching delivered or read event and checks the tenant collection for the two messages and the global collection for zero messages. Confirm receipt on the phone as a separate observation.
5. Record only the outcome, elapsed time and code revision. A pending, accepted or sent status alone is insufficient. The direct run has a 12-minute deadline. On a timeout or uncertain result, check Meta privately before any further action. There is no automatic retry.
6. Remove temporary credentials and revoke the temporary grant. Check that the private listeners, database process and scratch directory have closed. Leave all pre-existing listeners unchanged. Disable the temporary route or return the dedicated host to its dormant state. Do not retain message bodies, contact details, credentials or raw webhook logs.

The optional real-number signup journey still needs eligible isolated assets. A pre-registered dashboard sender cannot establish that Embedded Signup works. See the [phase two review](STUDIO_META_PILOT.md) and the [Meta Cloud API setup guide](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started).
