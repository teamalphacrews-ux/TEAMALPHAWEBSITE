# Connect Meta Muse to Studio X OS

Studio owners can create a private [Muse Custom Connector](https://www.meta.com/help/superintelligence/1687253048996149/) using the studio’s OpenAPI description. This integration runs in the hosted commercial workspace. It has no Meta directory listing. Meta does not review private connectors.

## Connect a studio

1. Sign in as the studio owner. Open **Integrations → Meta Muse → Set up Muse**.
2. Select **Copy setup prompt**, choose **Open Muse** and paste the prompt there. It contains the public API description URL. If Muse asks for a file, download the connector JSON from the setup dialog and attach it to that conversation. Both versions describe the same actions and contain no studio data or keys.
3. Start with **Read only** and choose **Create key**. Studio X OS shows the key once. Supply it only in Muse’s Secure Credentials Store when Muse requests a bearer key. Never put the key in chat, a URL or a support screenshot.
4. Ask Muse “Use Studio X OS to run only check_connection with {}. Show the access level and expiry.” Refresh Muse in Studio X OS. A successful check shows a verification time for the current key. No clients, documents or balances are read during this check. If Muse cannot present a secure credential form, stop and revoke the unused key.
5. To allow changes, choose **Manage key**, select the access you need and replace the key. Update the credential in Muse. Use **Revoke** to stop access at any time.

The key can retrieve client data, including names, email addresses and business figures. Use a private Muse account and only grant access appropriate to that data. Each studio has one active key. Keys expire after 30 days. Replacing or revoking a key invalidates its unapproved requests. Changes already made and emails already handed to the mail server cannot be recalled.

| Access | Actions |
| --- | --- |
| Read only | Search leads, contacts, projects, tasks, calendar events, crew and financial summaries. Review quotes, invoices and the status of requests made with this key. |
| Read and edit | Includes read access. Create or update leads, contacts, projects and tasks. Link an enquiry to a project, add a project note, assign crew and prepare or edit eligible drafts. These changes take effect immediately. |
| Edit and request emails | Includes editing. Request review of a draft quote or invoice for its saved client. Each message needs separate owner approval. |

Normal subscription and workflow rules apply. For example, marking an enquiry **Converted** can start production, and archiving it can also archive its linked project. Calendar access is read-only. No action exposes arbitrary routes, passwords, staff permissions, payment collection, deletion, or general outbound messaging.

## Try a client workflow

- “Find Alex’s wedding enquiry. Show the event details and any existing project before making changes.”
- “Set that enquiry to Meeting and add a follow-up for Friday.”
- “Link that enquiry to a project. Create a task to confirm the venue and assign it to the crew member I selected.”
- “Draft a quote for one day of wedding photography at ₹25,000. Show me the client, line items and total.”
- “Request approval to email that quote to its saved client.”
- “Check the request status. When the booking is confirmed, prepare a draft invoice using the same client and line items.”

To send, open **Integrations → Meta Muse**, refresh the requests and choose **Review email**. Open the document, verify the sender, recipient, price, terms and message, then approve or reject it. Studio X OS adds the private document link. Approvals expire after 15 minutes or when the key expires, whichever comes first. A changed draft or sender requires a fresh approval. **Sent** means the mail server accepted the email. For an uncertain outcome, check the document’s delivery history before taking further action.

## Hosting and delivery

Deploy the updated commercial API and frontend together. Use the existing [commercial hosting configuration](STUDIO_X_OS_DEPLOYMENT.md). Install the backend lockfile dependencies, including Ajv. The backend uses `SAAS_ENABLED=true`, `API_PUBLIC_URL` set to the public HTTPS API origin without a path, and `FRONTEND_URL` set to the public Studio X OS origin. The public specification is served at `GET /api/muse/v1/openapi.json`. Check that its server origin is the intended API environment before authorizing the connector.

Reading and editing work without email configuration. To enable approved delivery for one workspace, a server administrator must set the following private environment variables on the commercial API and restart it. Use a dedicated mailbox with a verified sender.

| Variable | Value |
| --- | --- |
| `SAAS_DOCUMENT_SMTP_WORKSPACE_ID` | The exact lowercase workspace ID authorized to send from this mailbox |
| `SAAS_DOCUMENT_SMTP_HOST` | SMTP server hostname |
| `SAAS_DOCUMENT_SMTP_PORT` | 587 by default with STARTTLS, or 465 for implicit TLS |
| `SAAS_DOCUMENT_SMTP_USER` | Mailbox login |
| `SAAS_DOCUMENT_SMTP_PASS` | Private delivery credential |
| `SAAS_DOCUMENT_SMTP_FROM` | A single verified sender email address |

Other studios cannot use that mailbox. This setting leaves personal email, account recovery, scheduled reminders and Gmail read access separate. The **Edit and request emails** option stays disabled when the dedicated mailbox is unavailable. Check real delivery with a controlled recipient after configuration and explicit approval.

## Connector behavior

- The downloadable OpenAPI 3.1 file at `GET /api/muse/v1/studio-x-os.json` and the discoverable `openapi.json` use the same catalog and HTTPS server. A downloaded file describes the connector. It cannot activate a workspace without a deployed API and a valid key.
- `check_connection` reports the scope, expiry, verification time and whether the current grant can request email review. It records a successful authenticated check, not who operated the client. Issuing a new key clears verification. A check does not test SMTP delivery.
- The [Muse connector guidelines](https://platform.muse.ai/docs) describe API authentication and tool registration. Studio X OS publishes the same input schemas it validates. The public endpoint never accepts an arbitrary method, destination or workspace ID.
- Send JSON to `POST /api/muse/v1/tools/{operationId}` using an Authorization bearer header. Use an empty object for unfiltered reads. The limit is 60 calls per minute per key. A 429 response includes a retry delay.
- Every change requires a new random `requestId`. Keep that ID across retries. A reused ID with different arguments returns 409. Use `get_request_status` with the original ID to check a change without repeating it. A 202 response means approval is pending.
- Document line prices use integer paise. For ₹25,000, use `unitPricePaise` of `2500000`. Quote totals use paise. Invoice totals and approval screens use rupees. Dates use YYYY-MM-DD.
- The registry stores a digest of the bearer key. Action receipts and approval details stay in the issuing studio database with a 31-day expiration policy. Studio reset, account credential changes and loss of owner access invalidate the grant.
- For local tests run `node --test tests/muse*.test.js` from `backend`. To include the cross-studio exercise, set `STUDIO_AUDIT_MONGO_PORT` to a disposable loopback MongoDB replica set. The test uses temporary databases and a simulated mail transport. Run `node --test test/muse-connector.test.mjs` from `frontend` for the setup and approval UI logic.
