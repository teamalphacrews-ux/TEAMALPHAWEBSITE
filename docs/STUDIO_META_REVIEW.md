# StudioXOS WhatsApp reviewer walkthrough

The [isolated website](https://studioxos-review-9ff118cc.onrender.com/) runs the StudioXOS message composer against fictional conversations. It is publicly accessible to anyone with the link. No account is required. Use fictional information only. This preview has no connection to Meta, the StudioXOS API, MongoDB or a webhook. Browser state clears on reset or reload. The web host can receive ordinary HTTPS request metadata.

## Try the composer

1. Open **Maya Rao**. Send a fictional reply and compare the text in the conversation with **Client preview**. Delivery is simulated.
2. Open **Dev Shah**. The conversation requires a template. Choose **Template** and select **studioxos_booking_confirmation · en_US**. Enter `QA-104`, `14 January 2027` and `10 am IST`.
3. Choose **Message in this chat** as the opt-in source, **Booking** as the update type and the sample booking request as evidence. Check that sending is disabled until you confirm the opt-in. Confirm it for this fictional request and send. Compare the three substituted values in both views.
4. Open **Asha Roy**. Sending is disabled because the client opted out. Choose **Reset demo** and check that the sample inbox returns to its initial state.

## Evidence boundaries

The two MP4s created by the branch workflow are labelled rehearsals of the composer. Never submit these as proof of WhatsApp delivery or account management. Keep genuine recordings, personal information, tokens and reviewer credentials out of the repository, static bundle, CI logs and artifacts.

- **Messaging** requires a real authorised send and the matching message on the receiving WhatsApp client. Crop out all tokens, authorization headers, unrelated messages and personal details. Distinguish the Meta API testing page from the StudioXOS application.
- **Management** uses the template editor in WhatsApp Manager. Capture the test account, category, language, body, samples and actual submission result. Selecting a sample template in StudioXOS demonstrates a different action.

Keep the [Phase 7 release gates](STUDIO_META_PHASE7.md) in place. A functional authenticated test workspace, approved app permissions and completed disclosures remain separate requirements for a rollout. Never put a production URL or real credentials into the rehearsal.

## Record the two permissions separately

Use the [Meta Tech Provider recording alternatives](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers) only on a dedicated test account. Plan the crop before recording and confirm that the resulting text is readable. Keep notification banners, browser tabs, unrelated chats and account menus outside the capture. Keep the source footage private.

### WhatsApp Business Management

1. In WhatsApp Manager, verify the test account and make sure the proposed template does not already exist. Start the capture at **Message templates** → **Create template**.
2. Show **Utility** → **Default** → **Next**. Choose **English (US)** explicitly. Leave **Type of variable** set to **Number**.
3. Enter `studioxos_booking_confirmation`. Use a body only, with no header, footer or buttons.

   > Your photography booking {{1}} is confirmed for {{2}} at {{3}}. Reply here if you need to change the time.

4. Add `QA-104`, `14 January 2027` and `10 am IST` as samples. Hold on the rendered preview so the text can be checked. With authorisation for this test template, submit it once and capture the actual status. A pending submission still needs Meta’s decision. Stop if the account changes, the template already exists or the test account cannot create templates.

### WhatsApp Business Messaging

1. Prepare the unpublished QA app and the verified test recipient. Complete any authentication before recording. Frame just the safe send controls and the selected **Hello World** example. Keep all generated tokens, command headers and copies of the access token out of view.
2. Start a separate screen recording on the verified phone in the test sender’s WhatsApp conversation. Check that the sender and recipient are correct and both recordings are running before using the authorised test send.
3. Show the API Setup test send once and capture its result. Show the same new message arriving in WhatsApp with its timestamp. Never replace device evidence with the preview or treat an accepted API response as proof of receipt.
4. Check both captures for private information and readability. Combine the genuine send and receipt into one messaging clip in chronological order. Keep the management clip separate. If a result is uncertain, reconcile before any further attempt.

## Reproduce the preview

From the repository root on `feature/studioxos-whatsapp-cloud-api`, install the locked frontend dependencies in a clean checkout. Run the build in a clean environment without any app configuration.

```sh
test "$(git branch --show-current)" = feature/studioxos-whatsapp-cloud-api || exit 1
npm ci --prefix frontend --include=dev --ignore-scripts --no-audit --no-fund
node --test ops/whatsapp-review/build.test.cjs
node ops/whatsapp-review/build.cjs
```

Publish only `frontend/.vite/whatsapp-review` from a dedicated static service pinned to the WhatsApp branch. The hosted build checks `RENDER_GIT_BRANCH` before installation. It emits only HTML, CSS, JavaScript and a brand icon. The page blocks client API calls using `connect-src 'none'`. No linked environment group, real account, callback route or database is necessary.

The [rehearsal workflow](../.github/workflows/whatsapp-review-rehearsal.yml) runs on changes to the listed preview files. It checks the two browser flows against local fixtures and retains only the simulated recordings for one day. To retire the site, suspend only the dedicated static preview and remove any outstanding draft references to it.
