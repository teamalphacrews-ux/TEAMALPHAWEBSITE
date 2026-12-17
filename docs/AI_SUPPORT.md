# Studio X OS Help & Support

This feature extends the commercial studio workspace and its existing platform support inbox. It is disabled by default. No deployment, production record access, migration or external provider call is needed to run the supplied verification.

[Verification and screenshots](SUPPORT_VERIFICATION.md) · [Module and error coverage](SUPPORT_KNOWLEDGE.md) · [Tool permissions and verification rules](SUPPORT_TOOL_MATRIX.md)

## Where to use it

- In the commercial workspace, open **Help & Support** from the sidebar or **More** on a phone. The setup screen has its own entry. **Ask StudioXOS** offers role-aware shortcuts, recent conversations, **New issue**, feedback and a separate ticket preview. **My tickets** shows only your reports in this studio. **Help articles** accepts terms and error codes.
- **Get help with this error** appears on shared operations and workspace alerts, access and session warnings, and selected errors in Overview, Enquiries, Projects, Quotations, Invoices and Integrations. Editors stay mounted. The dialog returns focus to the opener and opens deep links in a new tab. Navigation, sign-out and studio switches discard the in-memory panel. An unsent ticket draft survives a failed request while the panel stays open. It is never copied to shared browser storage.
- For a locked-out user, the existing `/studio-os/forgot-password` route handles email verification. Help never bypasses account recovery or accepts a verification code as proof.
- From `/platform`, the existing authorized platform operator can open **Tickets** and switch between **Inbox**, **Articles** and **Metrics**. A studio owner or studio admin does not acquire platform access. Assignment supports taking or releasing a case under the existing single-operator model.

## Application and data flow

| Area | Existing integration and implementation |
| --- | --- |
| Frontend | React and Vite. `admin/components/common/SupportProvider.jsx` loads authenticated configuration. `SupportPanel.jsx` uses the product dialog and buttons. `SupportChat.jsx` and `SupportTickets.jsx` handle the conversation, search, previews and threads. `platform/SupportConsole.jsx` adds operator views. The commercial flag keeps the private website and client links separate. |
| Server | Express mounts the member router at `/api/saas/help` and the platform router at `/api/platform/help`. `saas/platformSupport.js` preserves bulletins and legacy tickets. `saas/supportAccess.js` restricts setup and limited-role access to specific routes and verbs. Both authenticated routers expose `GET /config`. |
| Authorization | `saas/access.js`, `tenantContext.js`, `setupAccess.js`, `plans.js`, `utils/moduleAccess.js` and the existing session verifier establish identity, tenant, setup, subscription, role and local module access. An issue is scoped by account and workspace with an access stamp covering membership, module rights, reset revision and release. Tools re-read credentials and permissions before use. No studio ID sent in a message selects a tenant. |
| Conversation | `supportChat.js` handles opening, resuming, messaging, feedback, search and preview. `supportDecision.js` checks urgent and restricted requests first. It asks for a missing record reference, uses existing context when possible, tracks previous steps and offers human review after failed checks or at most two attempts. A verified fix can still be disputed. |
| Authorized evidence | `supportTools.js` inspects invoices, local test checkout orders and receipts, document sharing, backup and image metadata, setup, module permissions and seats. Tenant documents come from the scoped database. Account, plan, membership and invitation records use the SaaS registry. Tools cannot run arbitrary commands or query arbitrary URLs. |
| Recovery | The only automatic write to operational data releases a seat reserved by a single fully expired, still pending invitation. It rechecks the owner and seat counts under the archive gate, uses the existing invitation service, then verifies the invitation and counts. An ambiguous result stops further repair. No agent can remove members, reset a studio, expose originals, send messages, collect payments, reconcile a bank transfer or change permissions. |
| Integrations and jobs | Gmail, email codes, Calendar, WhatsApp, storage, subscription checkout, payment webhooks, scheduled reminders, archive processing and client notifications retain their existing services. Support has no new worker and no ability to trigger those jobs. A private per-account ticket update time travels through the existing bulletin polling hook. Private notes do not notify the user. |
| Knowledge | `supportCatalog.js`, `supportErrors.json` and `supportKnowledge.js` use shipped routes, guides and validation rules. Search considers exact codes, spelling, synonyms and authorized published revisions. `supportArticles.js` allows draft, review, publish and rollback, with up to 30 prior publications. Staff inherit the release, route and audience of a reviewed module. Resolved cases from at least three studios can suggest a category for review. No message text is promoted. |
| Analytics | `supportMetrics.js` aggregates the last 30 days from the registry. The resolution numerator is verified or user-confirmed routine sessions without a ticket. The denominator includes every routine session. Urgent sessions, unresolved chats idle for 24 hours, repeat fingerprints, failed attempts, first eligibility time, submissions and ratings are tracked separately. |

## AI and privacy boundaries

The optional server-side adapter in `supportAssistant.js` requests a ranked choice among authorized guides. For normal results the list has up to six entries. A semantic fallback can consider up to 50 short candidates. The provider receives a redacted question and candidate titles and answers. It has no tools and cannot submit, choose a tenant, expose a raw log or execute a fix. The server validates its selection and renders the approved answer. The translation pass receives just the built-in answer and retains the English source. No external AI credentials are required for local search, support checks, diagnosis, ticket management or metrics.

With both provider settings empty, local retrieval is intentional. A provider error, invalid response or incomplete configuration falls back to safe guidance and an escalation path. If the application API itself is offline, a report stays unsent until the user retries. No background submission occurs.

Text filters mask common secrets, email addresses, payment references, amounts, private links and long numbers. Unknown error references are fingerprinted. No automatic screenshots, DOM contents, full URL, editor content or raw exception strings are collected. Redaction is heuristic. Review the editable preview and remove identifying information before submission. One private plain-text UTF-8 `.txt` attachment up to 8 KiB is allowed per message. Markup, unsafe names, binary content and oversized files are rejected. Text is redacted and displayed as text only. Attachments and staff notes never enter model context.

## Ticket integrity and retention

1. The server persists an issue with a request ID, a short execution claim and a revision check. It records outcome, escalation reason and feedback independently of ticket creation. Urgent incidents skip routine repairs. Asking only for a ticket starts an assessment.
2. **Create support ticket** opens an editable preview. It issues a one-hour, session-bound proof. The database stores its digest. A newer preview, changed conversation, resolution or access change invalidates the old proof. Refreshing an expired preview requires a fresh submit gesture. No ticket number exists yet.
3. Only the member ticket form handles a trusted **Submit ticket** event. The POST requires JSON, `X-Support-Action: submit-ticket`, an authenticated current session, active membership, ownership, a matching eligible issue and a valid proof. A server cannot observe a physical click directly. The trusted UI checks the gesture and the server enforces the authorization and proof independently. No operator, chat or worker route can submit for a member.
4. A Mongo transaction consumes the proof, writes the ticket and records its audit. Unique issue and request indexes deduplicate retries. Reusing the same request with conflicting content is rejected. Server-generated history includes check names and outcomes, excluding the transcript. Limits are 30 new issues in ten minutes, 24 turns per issue and five submissions per account in 24 hours, with up to ten total for urgent reports.
5. Staff filter by status, priority and assignment. They can use Open, In progress, Waiting for you, Resolved and Closed. Resolution and closing require a visible reply. Private notes are separated from replies. Members may reply, attach a text file or reopen a finished case. Views and changes are audited.

The existing `PlatformTicket` schema receives optional fields plus indexes. Registry models `SaaSSupportIssue`, `SaaSSupportAudit` and `SaaSSupportArticle` use Mongoose. No backfill or destructive schema conversion is necessary. Issues expire 90 days after creation, audit events after 90 days and finished tickets 90 days after completion. Reopening removes the ticket expiration. Open tickets remain available. Mongo TTL removal is asynchronous. The account deletion transaction also removes scoped issues and audits. Knowledge revisions have their own publication history.

## Local setup

Use Node 24 and the repository’s [development setup](../README.md#local-development). Install backend and frontend dependencies from their lockfiles. The interactive app needs a dedicated development replica set, fresh development keys, test identities and the existing commercial session configuration. Keep production credentials and database URLs out of the environment. The automated browser fixture below generates local identities and sessions without a real Google account.

```dotenv
# backend only
SAAS_ENABLED=true
STUDIO_AI_SUPPORT_ENABLED=true
STUDIO_SUPPORT_AI_KEY=
STUDIO_SUPPORT_AI_MODEL=
```

```dotenv
# frontend build
VITE_STUDIO_DEPLOYMENT=commercial
VITE_STUDIO_SAAS_ENABLED=true
VITE_SITE_ORIGIN=http://127.0.0.1:5173
VITE_API_URL=
VITE_APP_VERSION=1.0.0
```

Start the existing backend and Vite development servers. For a separate provider sandbox, set both server-only AI fields to an approved OpenAI Responses API key and compatible model, then restart the backend. Do not use client-side environment variables or a studio’s drafting credentials. [The automated checks](SUPPORT_VERIFICATION.md) run without those secrets.

## Interactive support preview

Build the commercial frontend with an empty API URL as described in the [verification steps](SUPPORT_VERIFICATION.md#reproduce-safely). From the repo root in a clean local shell, run the following command with a local MongoDB binary.

```sh
STUDIO_AUDIT_MONGOD=/absolute/path/to/mongod node backend/integration/supportPreview.cjs
```

Open the two printed loopback links in separate tabs on this machine. Each launch creates a disposable Daybreak Studio with fresh keys and synthetic sessions. The launcher uses the same database and app fixture as the browser suite. It is independent of the production server. No integration credentials are needed. Use fictional data only.

1. The member link opens Invoices. Choose **Help & Support**. On phones open **More** first.
2. Ask “My client paid but invoice INV-2026-45 still says pending.” The seeded invoice has no receipt. Review the response. **Create support ticket** shows an editable draft. Choose **Submit ticket** to send it to this local inbox only.
3. The operator link exchanges a one-time test proof. Open **Tickets** and choose **Refresh support**. Send a reply, then return to the member tab and choose **Refresh ticket**. Reopen the original operator link if you reload its tab or the 30-minute session expires.
4. For a verified repair, open a new conversation and type “Refresh team seats” before visiting Workspace & plan. One expired invitation is available per fresh run.

Only support changes and local session operations are enabled in this preview. The seed data and reports disappear on normal shutdown. Stop with Ctrl+C or let the 90-minute timer expire. Launch again for a new port and a clean studio. Never expose this local fixture through a tunnel or a hosted deployment.

## Release and rollback

- Run the coverage gate before releasing. A changed route, highlighted label, validation fingerprint or new unmatched code requires review. Update the catalog and mappings against the product, then run `node scripts/checkSupportKnowledge.js --write` from `backend` and inspect the generated diff. The standard Studio OS checks workflow runs the comparison without rewriting.
- Start with a separate staging replica and both AI settings blank. Verify index creation, role boundaries, old ticket history and the complete ticket flow with disposable studios. Test the provider separately with sanctioned synthetic data. The flag is service-wide. Use an isolated deployment for a limited pilot.
- Release the compatible backend and frontend with the feature off, then enable the flag consistently and restart all backend instances. Refresh open clients. Check errors, failed repairs, urgent escalations, abandonment and the full routine denominator. An operator can roll back an individual article from **Articles**.
- To disable only external inference, unset both AI variables and restart. To disable assisted support, set `STUDIO_AI_SUPPORT_ENABLED=false` on every instance, restart and refresh clients. This version’s legacy path presents waiting and in-progress cases as open, and closed cases as resolved. Preserve the new records, unique indexes and ticket history. A complete binary downgrade to pre-feature code may hide newer statuses, so use the compatibility path first. A verified expired invitation stays expired.
