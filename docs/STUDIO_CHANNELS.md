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
      "deliveryReminder": "studio_album_review"
    }
  }
}
```

- Supply a verified studio sender. SMTP uses STARTTLS on 587 or TLS on 465. The normal studio mailer covers documents, reminders, signing codes and form mail. Muse uses its separate approval and transport settings in [META_MUSE.md](META_MUSE.md). Password recovery credentials stay separate.
- Configuration presence is only a readiness check. Use Settings → Email & messages for a controlled test to the operator’s own account when authorized. Form acknowledgments, owner alerts and WhatsApp messages each have separate owner switches.

## Configure WhatsApp Business

1. Use an operator-controlled Meta Cloud API app. Assign a different phone number ID to every studio. Set SAAS_WHATSAPP_APP_SECRET and SAAS_WHATSAPP_VERIFY_TOKEN in the backend secrets manager. Use the Meta app secret and a different random verification token, each between 16 and 512 non-space characters. The webhook secrets belong to the commercial app. Every business account and number mapping is studio-specific.
2. Serve the API over HTTPS. Register GET and POST at /api/studio-whatsapp/webhook, use the same verification token in Meta, and subscribe the app to messages on the mapped business account. Preserve the raw uncompressed JSON body for signature checks. Use the [Meta webhook setup guide](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/). Verify the callback, STOP handling and delivery statuses with a controlled test number before enabling a live studio. Configuration presence alone cannot establish that Meta is subscribed.
3. Map each desired template under its exact key in SAAS_STUDIO_CHANNELS. Approve each for the configured language as UTILITY, with one positional text body and no other components. The server checks approval, language, category and parameter count before each send. Use the exact order below and include plain directions to reply STOP. Templates must describe an actual booking or transaction. An administrator must review the wording because the server cannot determine the intent of the copy. Follow the [WhatsApp Business Messaging Policy](https://business.whatsapp.com/policy).
4. As studio owner, open Communication → WhatsApp → Automations. Choose Verify sender & templates to confirm the number belongs to this business and check eligible templates without contacting clients. Review the selection and any provider costs, then save. Select available respects the plan, active form and configured channels. Turning off the online form stops enquiry acknowledgments. Existing project and invoice switches are independent. Turn all off and save to pause studio WhatsApp. This does not disable other providers or cancel messages already submitted.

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

### Draft messages for Meta review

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

### Controls and limits

- Clients can consent on the public form. For an existing enquiry, only the owner can record permission the client already gave for booking messages. Enter the international number with a plus sign. Older confirmation and payment consent does not authorize private links. A signed STOP callback suppresses the number across the studio. The local Stop WhatsApp reminders button stops that booking. Neither action recalls submitted requests. Ordinary chat replies stay in WhatsApp.
- Quote and invoice follow-ups require their respective reminder settings and a Plus or Pro plan. A payment reminder uses the invoice schedule, including existing enabled invoices, with Asia/Kolkata calendar dates. Invoice follow-ups skip scheduled reminder days. Resolve a balance mismatch in Finance first. A requested deposit, an edit, linking historical income and a test checkout do not generate a receipt. A receipt confirms a studio ledger entry. It does not independently verify a bank transfer.
- The worker checks each minute. A new issue, payment post or public delivery is eligible during its first 24 hours. Follow-ups run once at 48–72 hours. Enabling these switches does not backfill earlier shares, payments or deliveries. The original lead, contact and linked records must agree. Sharing a client link may trigger WhatsApp even when you copy the link yourself. Do not send a second copy manually. Drafts, expired or revoked links, internal updates and changed recipients are excluded.
- Activity shows WhatsApp attempts from the last 40 client dispatches. Logs expire after 60 days. Provider acceptance precedes delivery. Sent, delivered, read and failed require provider callbacks. An uncertain attempt is never resubmitted automatically. Verify its outcome with the provider before any manual follow-up. The callback supports numeric WhatsApp IDs.
- The independent WhatsApp Web link only opens manual chats. No inbox history is imported. To isolate a studio during an incident, disable the switches, pause integrations through recovery controls and rotate affected credentials.


## Verification

Run from backend. Supply only the port of a disposable local MongoDB replica set. The integration test provisions two fictional studios and intercepts both transports.

```sh
node --test tests/workspace-channels.test.js tests/client-project.test.js tests/studio-automation.test.js
STUDIO_AUDIT_MONGOD=<local-executable> node --test tests/clientWhatsAppAutomation.test.js tests/whatsappDocuments.integration.test.js tests/whatsapp-deliverables.test.js tests/studioWhatsAppWebhook.test.js tests/enquiry-assignment.test.js
STUDIO_AUDIT_MONGO_PORT=<local-replica-port> node --test tests/enquiryForms.integration.test.js
```
