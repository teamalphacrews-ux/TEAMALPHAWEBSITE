# Project contracts, client updates and crew call sheets

## Studio and client

In a project’s Documents tab, a full-access studio administrator can save private contract drafts and reusable templates. Remove names and client-specific terms before saving a template. Using a template copies its text. Removing one leaves previous contracts intact.

To publish, select an accepted quotation for the project’s primary contact. The quote and contact must have the same email, and the Smart Link must be active. Review the final text and recipient, then select **Publish contract**. Publishing adds the terms to the existing Smart Link. It sends no email on its own. Anyone with that link can read the terms and see the signature receipt. Share it privately.

The client requests an email code, gives their name, explicitly agrees to the displayed terms, and signs. The code verifies access to the linked mailbox. It does not establish a person’s legal identity. Both parties can save a plain-text copy with the terms, consent, signer, timestamp and version reference. The full verified address stays on the studio record. Withdraw a pending contract before publishing a replacement. Signed records have no edit or withdrawal action.

**Shoot details** uses the existing project conversation when chat is enabled. A client can share a venue, date, map, contact, reference board and shot list. The studio reviews changes before updating its schedule. Anyone with the Smart Link can read the conversation.

## Shared wedding planner

In a booked project's **Documents** tab, choose an accepted quotation for the primary client. The quote and contact must have the same current email. A full-access studio owner or administrator can choose **Enable planner** and **Share planner** when the Smart Link is active and project chat is enabled. The planner uses the studio time zone at setup. Each quotation has a separate schedule.

Anyone with that link can add or edit up to 20 events across multiple days. Include the date, start and end times, venue and any photo priorities. Select **Ends next day** for overnight events. Overlap warnings let the couple and studio check coverage. Changes remain in this browser tab until **Send for approval**. The studio sees a review prompt on the project overview. Open **Documents** to request changes or approve the exact submitted revision. Check **Refresh planner** if the tab was already open. No emails or external messages are sent.

The last approved schedule stays in place until a replacement is approved. Both sides can download an approved calendar file with event names, times and venues. Photo requests stay out of the file. Import is manual. Check the calendar for old entries or duplicates after a change. Approval leaves bookings, studio sessions, contract terms and project dates unchanged.

Use **Pause sharing** to hide the planner while keeping the studio copy. Replacing the private link requires explicitly sharing the planner again. Revocation or expiry blocks further access. Previously downloaded calendars stay with their holders. The private planner is excluded from ordinary quote exports and backup files.

## Freelancer access

On Plus and Pro, open a booked project’s Crew tab and select **Prepare call sheet**. Fill in or adjust the time, time zone, meeting point and assignment. Review the four displayed fields, choose 24 hours, three days or seven days, and copy the link before closing. There is one active sheet per project. A recipient can read or print those details without a workspace account.

The link is a bearer credential. Anyone with it can read the snapshot. There is no automatic inclusion of client records, billing, internal notes, other projects or the crew directory. Revoke an existing link before issuing another. Revocation stops subsequent reads. Open pages recheck about once a minute and when brought to the foreground. A saved or printed copy stays with its holder. Project record changes, including added project notes, invalidate the snapshot. Separate calendar edits do not update it. Reissue if plans change.

## Configuration and testing

Publishing and signing require outgoing studio email and a stable JWT_SECRET with at least 32 bytes of non-whitespace-padded value. Commercial deployments use the workspace-specific SMTP configuration in SAAS_STUDIO_CHANNELS. Signing uses MongoDB transactions. Keep the registry and tenant databases on a transaction-capable deployment.

Codes expire after ten minutes. A contract allows five attempts per code, a one-minute resend delay and four requests per hour. The application stores a keyed code digest and binds it to the contract version and Smart Link. The receipt records the consent text shown at publication. Agreement challenges and crew link secrets are excluded from ordinary reads and backups.

For isolated tests, set STUDIO_AUDIT_MONGOD to the absolute path of a local MongoDB executable. Unset all database connection variables. Run the following from the repository root.

```sh
node --test backend/tests/project-agreement.test.js backend/tests/crew-brief.test.js backend/tests/wedding-planner.test.js
node --test frontend/test/client-shoot-brief.test.mjs frontend/test/wedding-planner.test.mjs
```

For browser checks, supply Playwright, a commercial frontend build with a same-origin API in STUDIO_CONTRACT_BUILD and, if needed, the Chromium executable in STUDIO_CONTRACT_CHROMIUM. Run `node --test backend/integration/contractBrowser.cjs`. STUDIO_CONTRACT_EVIDENCE optionally points to an existing screenshot directory. The test creates a disposable local workspace and replaces outbound email with a test handler.
