# WhatsApp Business for subscribing studios

**Release status on 31 December 2026** — Branch only. No customer rollout, production configuration change or Meta approval is implied. The original Meta app is published. Business verification currently shows **Pending submission**. The old callback for client automation stays disconnected.

## What studio owners can do after release

Open **Settings → Connections → WhatsApp Business**, or **Integrations → WhatsApp Business → Manage connection**. Check the studio name, review the changes to the existing phone app, and choose **Prepare signup**. Continue with Meta and select the one eligible WhatsApp Business account and number for that studio. Meta controls eligibility. Use **Refresh status** after returning to StudioXOS. An existing provider or conflicting sender requires a separate migration decision. Never delete or deregister a number to make signup work.

Only the verified workspace owner can link or disconnect. The standard StudioXOS write entitlement applies across plans, including current trials and bonus periods. Authorised administrators with WhatsApp access can use the inbox. A lapsed owner can remove the local connection. Disconnecting deletes the local credential and sender mapping. It leaves the phone app, Meta permissions and stored conversation history in place. Manage remaining Meta access separately.

Each workspace gets one account and one number. The authenticated session selects the tenant. Meta must grant both WhatsApp scopes for exactly the selected account. StudioXOS verifies the portfolio, account and phone, then reserves the account and number before subscribing. Test accounts, new registrations and history imports are excluded. Existing client automations use separate configuration. Linking a device to WhatsApp Web provides manual chat access only.

## Before any commercial cutover

1. Complete business verification, Tech Provider access verification and App Review for the original published application. Confirm advanced access for both WhatsApp permissions. Verify the real Embedded Signup configuration, the exact HTTPS site origin and allowed redirect settings. Complete processor disclosures, retention and deletion handling and obtain release approval. Keep the QA app unpublished.
2. Validate a separate commercial deployment with a trusted TLS replica set, transactions and session support. Confirm backup coverage and credential key management. Use a distinct platform database name that matches the database selected in the Mongo URI. Never connect these checks to production.
3. The backend policy requires production mode, SaaS enabled, explicit `STUDIO_META_ENABLED`, `STUDIO_META_ROLLOUT=subscribers`, the original app ID, its v5 configuration ID, independent secret and verification token, the credential keyring and active key ID, `STUDIO_META_PLATFORM_DB`, `FRONTEND_URL` and `API_PUBLIC_URL`. Only an operator who has verified Meta's decision should set `STUDIO_META_REVIEWED_APP_ID` to the approved original ID. This acknowledgement does not query Meta or confer permissions. Omit all test pins, sandbox markers, workspace lists and simulation flags. Keep media and history disabled.
4. After separate approval to receive events, verify the dedicated signed callback at `/api/studio-connect/webhook` and the required WhatsApp fields, including message, echo and account updates. The legacy automation path is different. Set `STUDIO_META_CALLBACK_VERIFIED` only after testing callback ownership and delivery. Keep Graph, signup, coexistence, sends and templates individually disabled until their checks pass.
5. The commercial frontend requires `VITE_STUDIO_DEPLOYMENT=commercial`, `VITE_STUDIO_META_CONNECT=true`, `VITE_STUDIO_META_ROLLOUT=subscribers`, the exact `VITE_SITE_ORIGIN` and a trusted HTTPS API origin. Never include credentials. The normal build excludes the signup module. An enabled build still checks the server's mode, studio ID, eligible owner and signup response before opening Meta.
6. Validate two independently authorised studios end to end. Check cancellation, conflicting claims, phone coexistence, signed callbacks, opt-outs, replies, loss of access and disconnection before general availability. Confirm recovery and key rotation. Exercise staging first. No automated test here constitutes real Meta approval or a real two-business trial.

To pause new connections, disable `STUDIO_META_SIGNUP_ENABLED`. Pause outbound messages with `STUDIO_META_SEND_ENABLED`. Keep credential removal and signed opt-out handling available for existing connections. Never restore the old automation callback as a substitute.

## Checks

Run `./connect-check` with locked dependencies for network-isolated tests using synthetic credentials, storage and Graph responses. The branch workflow also exercises Chrome with the actual React routes and a disposable MongoDB replica. Its Meta SDK, account events and Graph responses are simulated. The subscriber database handshake is tested separately with a driver double. Live verification, credentials, provisioning and deployment are separate operations.
