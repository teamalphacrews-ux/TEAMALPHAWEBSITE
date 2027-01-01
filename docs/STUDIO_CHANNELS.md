# Online enquiries and studio delivery

A commercial workspace can collect enquiries without any messaging provider. The owner enables the public form in Enquiries → Enquiry form, picks the first follow-up day and saves. Anyone with the link can submit a request. Rotate it to retire an old link. Disable it to stop intake and skip pending enquiry acknowledgments. Existing invoices have independent reminder switches.

## Before enabling a sender

Review existing scheduled mail, active reminders and outstanding replies in that workspace first. A new provider can make existing schedules eligible on the next worker run. Use a test deployment and fictional recipients with a controlled mail sink and mocked WhatsApp provider. Never place credentials in browser variables, guides, Git, logs, screenshots or chat. Confirm the public HTTPS frontend origin, MongoDB transaction support, studio time zone and plan before enabling automation.

Configure SAAS_STUDIO_CHANNELS in the backend secrets manager as one JSON object. Keys are exact workspace IDs from the trusted registry. Omit unused channels and templates completely. This example is intentionally unusable.

```json
{
  "<workspace-id>": {
    "smtp": {
      "host": "smtp.example.test",
      "port": 587,
      "user": "studio@example.test",
      "pass": "<provider-secret>",
      "from": "studio@example.test"
    },
    "whatsapp": {
      "phoneNumberId": "<digits>",
      "businessAccountId": "<digits>",
      "token": "<provider-token>",
      "version": "<supported-graph-version>",
      "language": "en_US",
      "acknowledgment": "studio_enquiry_received",
      "payment": "studio_payment_due",
      "quote": "studio_quote",
      "quoteReminder": "studio_quote_review",
      "invoice": "studio_invoice",
      "invoiceReminder": "studio_invoice_review",
      "receipt": "studio_payment_recorded",
      "delivery": "studio_delivery",
      "deliveryReminder": "studio_album_review",
      "ownerAlert": "studio_new_enquiry",
      "welcome": "studio_booking_welcome",
      "crewAssignment": "studio_crew_assigned",
      "editorAssignment": "studio_edit_assigned",
      "eventReminder": "studio_event_brief"
    }
  }
}
```

- Supply a verified studio sender. SMTP uses STARTTLS on 587 or TLS on 465. The normal studio mailer covers documents, reminders, signing codes and form mail. Muse uses its separate approval and transport settings in [META_MUSE.md](META_MUSE.md). Password recovery credentials stay separate.
- Configuration presence is only a readiness check. Use Settings → Email & messages for a controlled test to the operator’s own account when authorized. Form acknowledgments, owner alerts and WhatsApp messages each have separate owner switches.

## Configure WhatsApp Business

Choose one sender provider per workspace. Omit `provider` or use `meta` for direct Cloud API access. WhatsApp Web is for manual conversations. It cannot register an automation sender. The optional authentication codes for quote and contract approvals require direct Meta configuration. Keep those requirements off for Telnyx.

### Telnyx with the WhatsApp Business app

1. Confirm the business owns the number, check for any prior partner credit line, and review the [Meta feature changes](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users). In [Telnyx](https://developers.telnyx.com/docs/messaging/whatsapp/coexistence), use **Add Account** with **Enable WhatsApp Business App coexistence**. Keep the existing registration. Avoid **Add Number**. Confirm on the primary phone. Sharing old chat history is optional. Start synchronization within 24 hours of Meta signup. Re-pair supported linked devices.
2. Use a dedicated WhatsApp messaging profile for the number. Enable V2 delivery to `<API_PUBLIC_URL origin>/api/studio-whatsapp/telnyx` over HTTPS. Preserve the exact request bytes and both Telnyx signature headers. Handle inbound messages, sent, finalized and read events through the messaging profile. [Business account callbacks](https://developers.telnyx.com/docs/messaging/whatsapp/coexistence/webhooks) are separate. Avoid subscribing to duplicate inbound messages at the account level. The application rechecks active coexistence and profile assignment before sending.
3. In the server's `SAAS_STUDIO_CHANNELS` map, replace only that workspace’s `whatsapp` object. Retain its template aliases and language above. Replace the Meta token, version and number ID with the following Telnyx settings. Use the numeric Meta WhatsApp business account ID. Store credentials in the server secret manager only.

```json
{
  "provider": "telnyx",
  "businessAccountId": "<numeric Meta WABA ID>",
  "from": "<registered number in +E.164 format>",
  "messagingProfileId": "<Telnyx profile UUID>",
  "publicKey": "<Telnyx Ed25519 public key, raw 32 bytes as padded base64>",
  "apiKey": "<Telnyx API key>",
  "language": "en_US"
}
```

4. Submit the required templates from the fourteen drafts below for review in the correct [Telnyx business account](https://developers.telnyx.com/docs/messaging/whatsapp/manage-templates). Verify the business, display name, billing and approved utility category. An existing Meta restriction must be resolved before activation. Never relax the category check to accommodate a marketing template.
5. As owner, open Communication → WhatsApp → **Verify sender & templates**. Check the number has reached **active**. The check reads metadata only. Enable the enquiry form separately for confirmations. Review existing unpaid schedules and permission, select verified automations and save. Reopen and check the saved switches. Verify actual delivery, read receipts when available, STOP and duplicate prevention with an authorized test recipient before relying on delivery. This integration uses international phone numbers for opt-outs. A hidden user ID alone cannot identify a stored phone number.

### Direct Meta Cloud API

1. Use an operator-controlled Meta Cloud API app. Assign a different phone number ID to every studio. Set SAAS_WHATSAPP_APP_SECRET and SAAS_WHATSAPP_VERIFY_TOKEN in the backend secrets manager. Use the Meta app secret and a different random verification token, each between 16 and 512 non-space characters. The webhook secrets belong to the commercial app. Every business account and number mapping is studio-specific.
2. Serve the API over HTTPS. Register GET and POST at /api/studio-whatsapp/webhook, use the same verification token in Meta, and subscribe the app to messages on the mapped business account. Preserve the raw uncompressed JSON body for signature checks. Use the [Meta webhook setup guide](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/). Verify the callback, STOP handling and delivery statuses with a controlled test number before enabling a live studio. Configuration presence alone cannot establish that Meta is subscribed.
3. Map each desired template under its exact key in SAAS_STUDIO_CHANNELS. Approve each for the configured language as UTILITY, with one positional text body and no other components. The server checks approval, language, category and parameter count before each send. Use the exact order below and include plain directions to reply STOP. Templates must describe an actual booking or transaction. An administrator must review the wording because the server cannot determine the intent of the copy. Follow the [WhatsApp Business Messaging Policy](https://business.whatsapp.com/policy).
4. As studio owner, open Communication → WhatsApp → Automations. Choose Verify sender & templates to confirm the number belongs to this business and check eligible templates without contacting clients. Review the selection and any provider costs, then save. Select verified respects the plan, active form and configured channels. Turning off the online form stops enquiry acknowledgments. Existing project and invoice switches are independent. Turn all off and save to pause studio WhatsApp. This does not disable other providers or cancel messages already submitted.

| Template key | Positional body values, in order | Trigger |
| --- | --- | --- |
| acknowledgment | Studio | Online enquiry received |
| quote | Studio, quote number, quote Smart Link | First published share for a revision |
| quoteReminder | Studio, quote number, quote Smart Link | Pending quote review after 48 hours |
| invoice | Studio, invoice number, invoice link | First shared issued invoice |
| invoiceReminder | Studio, invoice number, invoice link | Unpaid invoice after 48 hours, excluding scheduled payment reminder days |
| payment | Studio, outstanding instalment in INR, due day YYYY-MM-DD | Selected reminder dates on unpaid issued invoices |
| receipt | Studio, invoice number, amount newly received in INR, invoice link | A newly posted, reconciled payment |
| delivery | Studio, deliverable type, action, delivery Smart Link | A visible item is published or updated with an eligible link |
| deliveryReminder | Studio, deliverable type, action, delivery Smart Link | An open album review still awaits a response after 48 hours |
| ownerAlert | Studio, authenticated inbox link | A new form entry, even if the client declines WhatsApp |
| welcome | Studio, accepted quote Smart Link | First acceptance with an active, linked booking |
| crewAssignment | Studio, session type, start in local time | A new personal assignment to a local calendar event |
| editorAssignment | Studio, deliverable type, due date or “No due date” | A new personal assignment to a pending production task |
| eventReminder | Studio, shoot date, Smart Link | Once per project and date, 15 days before the shoot, from 09:00 until 18:00 studio time |

### Draft messages for template review

These English drafts match the names in the example configuration. Submit only the body in the right column for each template. Review the wording, use fictional sample values for the placeholders and check the approved text before enabling a switch. The template check verifies the structure. It cannot confirm that the text is accurate for your studio.

| Template name | Body |
| --- | --- |
| studio_enquiry_received | Thank you for contacting {{1}}. We received your photography enquiry. Please wait for a separate booking confirmation. Reply STOP to stop updates. |
| studio_quote | Your requested quote from {{1}} is ready. Review quote {{2}} at {{3}}. Reply STOP to stop updates. |
| studio_quote_review | A reminder from {{1}} about quote {{2}}. You can review the package or request a change at {{3}}. Reply STOP to stop updates. |
| studio_invoice | Your invoice from {{1}} is ready. View invoice {{2}} and its payment details at {{3}}. Reply STOP to stop updates. |
| studio_invoice_review | Our records at {{1}} show an outstanding balance on invoice {{2}}. Check the payment details at {{3}}. If you have already paid, please allow time for us to record it. Reply STOP to stop updates. |
| studio_payment_due | A payment reminder from {{1}}. The remaining amount for your instalment is {{2}}, due on {{3}}. If you have already paid, please allow time for us to record it. Reply STOP to stop updates. |
| studio_payment_recorded | A payment update from {{1}} for invoice {{2}}. We recorded a payment of {{3}}. View your updated invoice at {{4}}. Reply STOP to stop updates. |
| studio_delivery | An update from {{1}} about your project. Deliverable · {{2}}. Status · {{3}}. Open your private link at {{4}}. Reply STOP to stop updates. |
| studio_album_review | Your album at {{1}} is awaiting feedback. Deliverable · {{2}}. Status · {{3}}. Approve the layout or request changes at {{4}}. Reply STOP to stop updates. |
| studio_new_enquiry | A new enquiry has arrived at {{1}}. Sign in to view it at {{2}}. Reply STOP to stop alerts. |
| studio_booking_welcome | Your booking with {{1}} has been confirmed. Review the agreed details at {{2}}. Reply STOP to stop updates. |
| studio_crew_assigned | The team at {{1}} assigned you to a session. Session type is {{2}} and start is {{3}}. Open your studio calendar for details. Reply STOP to stop alerts. |
| studio_edit_assigned | The team at {{1}} assigned you a production task for {{2}}. Deadline is {{3}}. Open Tasks to review it. Reply STOP to stop alerts. |
| studio_event_brief | Your shoot with {{1}} is on {{2}}. Confirm timing and location in the conversation at {{3}}. Reply STOP to stop updates. |

### Controls and limits

- Each of the 14 switches defaults to off. To receive enquiry alerts, the owner confirms their own international number separately. The public form never displays that number. Disabling intake stops both enquiry messages. Queued alerts cannot follow a number change.
- Crew and editor messages require Plus or Pro. The owner records the crew member’s permission for their number in Crew. Changes of number, duplicate identities, a revoked grant or an archived record prevent delivery. Assignments older than 24 hours are excluded. A signed STOP also clears matching crew and owner grants.
- The welcome and shoot reminder require explicit consent that includes these new messages. Older clients need to grant it before a new booking event. The shoot reminder requires Plus or Pro, a linked local shoot, open conversation and an outstanding brief. A submitted brief for that date suppresses it.
- Clients can consent on the public form. For an existing enquiry, only the owner can record permission the client already gave for booking messages. Enter the international number with a plus sign. Older confirmation and payment consent does not authorize private links. A signed STOP callback suppresses the number across the studio. The local Stop WhatsApp reminders button stops that booking. Neither action recalls submitted requests. Ordinary chat replies stay in WhatsApp.
- Quote and invoice follow-ups require their respective reminder settings and a Plus or Pro plan. A payment reminder uses the invoice schedule, including existing enabled invoices, with Asia/Kolkata calendar dates. Invoice follow-ups skip scheduled reminder days. Resolve a balance mismatch in Finance first. A requested deposit, an edit, linking historical income and a test checkout do not generate a receipt. A receipt confirms a studio ledger entry. It does not independently verify a bank transfer.
- The worker checks each minute. A new issue, payment post or public delivery is eligible during its first 24 hours. Follow-ups run once at 48–72 hours. Enabling these switches does not backfill earlier shares, payments or deliveries. The original lead, contact and linked records must agree. Sharing a client link may trigger WhatsApp even when you copy the link yourself. Do not send a second copy manually. Drafts, expired or revoked links, internal updates and changed recipients are excluded.
- The Delivery receipts panel counts only signed delivered or read callbacks matched to the current business account, sending number, template name and language. New routes start without evidence. Earlier sends without this route metadata remain in Activity. A changed message body using the same name cannot be distinguished by this history.
- Activity shows WhatsApp attempts from the last 40 client dispatches. Logs expire after 60 days. Provider acceptance precedes delivery. Sent, delivered, read and failed require provider callbacks. An uncertain attempt is never resubmitted automatically. Verify its outcome with the provider before any manual follow-up. The callback supports numeric WhatsApp IDs.
- The independent WhatsApp Web link only opens manual chats. No inbox history is imported. To isolate a studio during an incident, disable the switches, pause integrations through recovery controls and rotate affected credentials.


## Verification

First run the local checks below. They use a fake provider. To verify an actual route, use a separate opt-in test workspace with authorized recipients and check any provider charges before sending. Verify sender and templates, then enable only the workflow being checked. Use a new fictional event after enabling. Check that Activity progresses from submitted to delivered or read and the receipt appears for that workflow. Confirm the test device received one correct message. Repeat the worker tick and confirm there is no duplicate. Use a dedicated number for the STOP check because it suppresses that number across the workspace. Disable the test switches afterwards.

Run from backend. Supply only the port of a disposable local MongoDB replica set. The integration test provisions two fictional studios and intercepts both transports.

```sh
STUDIO_AUDIT_MONGOD=<local-executable> node --test tests/telnyxWhatsApp.test.js tests/studioTelnyxWebhook.test.js tests/telnyxWorkflows.test.js
node --test tests/workspace-channels.test.js tests/client-project.test.js tests/studio-automation.test.js
STUDIO_AUDIT_MONGOD=<local-executable> node --test tests/whatsapp-owner.test.js tests/whatsapp-assignments.test.js tests/whatsappBookings.test.js tests/clientWhatsAppAutomation.test.js tests/whatsappDocuments.integration.test.js tests/whatsapp-deliverables.test.js tests/studioWhatsAppWebhook.test.js tests/enquiry-assignment.test.js
STUDIO_AUDIT_MONGO_PORT=<local-replica-port> node --test tests/enquiryForms.integration.test.js
```
