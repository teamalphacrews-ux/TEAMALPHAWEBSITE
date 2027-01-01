# Optional WhatsApp verification for Smart Links

Both controls default to off. They are independent of automated reminders and other utility templates. A newly shared quotation can require a code for acceptance. A newly published contract can require a code for signature. Previously issued quotes and existing email contracts retain their original behavior. Viewing a link, sharing a quote and publishing a contract never send a verification code.

## Operator setup

1. Follow the [studio channel setup](./STUDIO_CHANNELS.md) for a SaaS workspace with its own verified sender, active owner and signed WhatsApp webhook. Use the existing channel's business account, phone ID, Graph version, language and token. Local preview disables real channels.
2. Generate a dedicated, stable random secret of at least 32 bytes. Store it as `SAAS_APPROVAL_SECRET` in the backend secrets manager. All instances must agree on the key. A change invalidates outstanding recipient bindings and codes. Plan for a reviewed reissue of pending documents before changing it.
3. Obtain an approved [Meta copy-code authentication template](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/authentication-templates/copy-code-button-authentication-templates/) for this business and language. Use one positional body parameter and one copy-code button. The verifier checks the returned URL button with the OTP placeholder. Omit the optional footer unless Graph returns a five-minute expiry in `code_expiration_minutes`. The template ID and name must both match.
4. Add an `approval` object under the chosen workspace’s `whatsapp` in `SAAS_STUDIO_CHANNELS`. Leave both switches off while checking the configuration.

```json
{
  "approval": {
    "template": "example_approval_code",
    "templateId": "123456789",
    "quote": false,
    "contract": false
  }
}
```

## Owner readiness check

Open **WhatsApp → Automations → Document verification** as the studio owner. The panel shows which new documents require codes and lists missing setup. Opening it reads local settings only. With setup complete, the owner can select **Check authentication template** to verify the sender and template metadata with Meta. This check works while both requirements are off and is independent of the reminder template checks. It sends no messages, saves no credentials and changes no preferences. The displayed check time applies only to that result. Refreshing or saving settings clears it.

Only after a successful check and authorization should the operator change `quote` or `contract` to JSON `true` for the intended workspace. Recheck after changes. A successful metadata check does not guarantee delivery or confirm that a particular client can sign. The server verifies sender and template again before publication and each new code.

## Client workflow

Use the linked primary contact with a matching email and a phone beginning with + and country code. A phone on the quote must also match. Link a bare enquiry to a contact before sharing a protected quote. The studio reviews the WhatsApp number when publishing a contract. The link never lets visitors choose a destination. The sender receives only the number, template information and code.

After reviewing the document, the client types a name, agrees to this revision and requests the code. A fresh sender and template check runs before submission. The code is valid for five minutes from request and up to five attempts. The workspace allows one request per minute and four per fixed hour window for a number, shared across documents. Failed submissions count. A new request replaces the previous challenge. A successful confirmation consumes it in the same transaction as acceptance or signature. Only a keyed proof is retained temporarily, with expiry enforced independently of database cleanup.

If the client returns to the same link before expiry, they can enter the original name, confirm the terms and select **I already have a code** to avoid a new request. An opted-out number, changed recipient, replaced Smart Link or revised document cannot use a previous code. A protected contract linked to a WhatsApp-verified quote must retain the same recipient, even when the phone came only from the linked contact. Removing the configuration blocks pending protected documents. Restore valid settings or review a replacement document with the client. Ordinary quote and email flows continue independently.

## Verification before release

Run the isolated integration test with `NODE_ENV=test` and `STUDIO_AUDIT_MONGOD` pointing to a local replica-capable executable. The test uses fictional records and replaces the provider. The browser flow can be checked with intercepted API responses. Neither check verifies a live sender, webhook delivery, template metadata on the selected Graph version, receipt on a handset or provider charges. Keep the switches off pending a separately authorized provider check.
