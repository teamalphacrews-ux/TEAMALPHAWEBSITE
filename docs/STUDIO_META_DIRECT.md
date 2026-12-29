# StudioXOS WhatsApp Business · Private two-way test

**Prepared for a separate test app. Real StudioXOS delivery remains unverified.**

The [automated checks](STUDIO_META_PHASE3.md) run in GitHub Actions with synthetic Meta traffic. The direct runner below is a separate, manual test. It uses the StudioXOS commercial client and HTTP routes with a synthetic studio owner. It does not launch the product, register a number or configure Embedded Signup.

## Before starting

- Use an explicitly approved, unpublished app dedicated to this test. Leave the existing app, its webhook, business numbers and production services alone. Check the selected app, business portfolio, test account and recipient in the Meta dashboard. Verify the recipient privately and confirm consent for one fixed reply.
- Use a private disposable host with a clean checkout of the WhatsApp branch, Node 24, locked backend dependencies and a trusted MongoDB server executable. Do not use any shared database, environment file, cloud database URI, production secret, CI runner or real studio login. The launcher starts its own replica on loopback. Use a host with no other tenants.
- Have a test-only HTTPS reverse proxy ready. Forward only GET and POST on `/api/studio-connect/webhook` to the chosen loopback webhook port. Preserve challenge parameters, raw request bytes and the signature header. Disable all request, query, header and body logging on the test route. Never expose the management listener, MongoDB or a development server.
- The sender must already be provisioned by Meta for testing. The runner requires a short-lived token for the exact test app with both WhatsApp permissions scoped to the single test messaging account. It checks the owner, account review and name, one sandbox phone, zero live phones and the configured Cloud API phone ID. If Meta returns ambiguous or incomplete evidence, stop and inspect the test assets privately. Do not relax the checks to make a send succeed.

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

## Run and verify

1. From the checkout root, pipe the private object into `./connect-meta-check --one-test-reply /absolute/path/to/trusted/mongod`. No interactive input is accepted. The launcher runs three disposable MongoDB checks first without sharing that input. An error or skip stops the run.
2. After the readiness notice, verify the isolated callback in the dedicated app and confirm its test account is subscribed to messages. Check that no other app or shared service will receive these events. Use the same verification string as the private input. The runner never changes Meta subscriptions.
3. From the verified recipient, send the exact one-time phrase printed by this run to the test sender. Do not send another message. The runner requires a matching signed inbound message in an empty test inbox. Other phones cannot trigger the reply. An opt-out or unexpected text from the selected phone stops the reply.
4. The runner marks the message read locally and allows one submission of “StudioXOS test reply. Your WhatsApp message reached the test inbox.” It waits for a matching delivered or read event and checks the tenant collection for the two messages and the global collection for zero messages. Confirm receipt on the phone as a separate observation.
5. Record only the outcome, elapsed time and code revision. A pending, accepted or sent status alone is insufficient. The direct run has a 12-minute deadline. On a timeout or uncertain result, check Meta privately before any further action. There is no automatic retry.
6. Remove the temporary route and test subscription, revoke the temporary grant, and check that the private listeners, database process and scratch directory have closed. Destroy the disposable host after the test. Do not retain message bodies, contact details, credentials or raw webhook logs.

The optional real-number signup journey still needs eligible isolated assets. A pre-registered dashboard sender cannot establish that Embedded Signup works. See the [phase two review](STUDIO_META_PILOT.md) and the [Meta Cloud API setup guide](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started).
