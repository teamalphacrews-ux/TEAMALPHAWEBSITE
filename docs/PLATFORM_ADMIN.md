# Studio X OS platform administration

The commercial frontend serves `/platform`. The dashboard has its own Google sign-in and calls `/api/platform`. A studio role, a studio token or a studio email code cannot authorize a platform request.

## Operator guide

1. Start from the canonical Studio X OS site and choose **Sign in with Google**. Use the designated Google identity. Complete the additional mailbox check if prompted. The platform session lasts 30 minutes. Reloading the page requires another sign-in. Use **Sign out** to revoke the session.
2. Open the registration control in **Overview**. **Open** respects the server’s enabled signup methods. **Approval required** queues requests from verified Google identities. **Signup paused** blocks new public registration. Existing members can sign in and teams can still invite people.
3. Select **Awaiting review** to approve or decline a request. The applicant returns with the same Google account to complete registration. Decisions last 30 days. Reopening registration preserves pending decisions. Review does not send email.
4. Find a person under **Accounts** by name, email or studio. Select them for sign-in times and daily usage. Use **Grant extra days** on the owner’s account, check the studio, choose 1–365 whole days and confirm. The benefit is shared by the studio. It starts at the later of today or the current access expiry. For active paid plans, complimentary days wait until the paid subscription ends. Payments, renewals and seat limits are unchanged. The operator can see the latest five grants. Duplicate requests reuse their original result.
5. Under **Updates & offers**, review the audience and message before publishing. An optional expiry uses the operator’s local time. Withdraw an update to hide it across studios. Both types are in-app notices. An offer does not change billing or redeem a coupon.
6. Members use the notification bell for **Updates & offers**, **Report an issue** and **My tickets**. A ticket is private to its submitter in the originating studio and the platform administrator. Each account can submit up to five reports per rolling 24 hours. **Tickets** shows open and resolved reports. A reply closes the issue and appears in **My tickets**. Resolved reports expire after 90 days. A new issue needs a new report.

## Managing an account

In **Overview → Accounts**, select a registered person. Check their email before confirming an action. **Refresh details** reloads their current status and studios.

- **Freeze** ends existing sessions. The person can sign back in to view their permitted data and switch studios. They cannot edit records, manage members, change their password or start checkout while frozen.
- **Suspend** ends sessions and blocks new sign-ins across all studios for that person. The team retains its own access. Neither option deletes records, cancels billing or revokes public client links.
- **Restore** allows a fresh sign-in with the existing roles and permissions. Earlier sessions and outstanding email codes stay invalid. The Super Admin cannot restrict their own account or restore an account disabled outside these controls.

Under **Subscription access** on the owner’s account, choose the relevant studio and **Change plan**. Select Starter, Plus or Pro, check the studio name and limits, then confirm the upgrade or downgrade. The assigned features and limits apply to the whole studio on subsequent requests. Members can refresh their workspace to see updated plan details.

An access change preserves existing records, monthly usage, extra days, expiry and the Razorpay agreement. It does not start or extend a trial. A renewal keeps the assigned access. Activating a new paid subscription replaces it. Use **Grant extra days** separately if more time is needed.

Resolve any in-progress billing or reset work before changing plans. A downgrade that cannot accommodate members, reserved invitations or active devices is blocked. Have the owner review team access and invitations or sign out of extra devices before retrying. No one is removed automatically.

Recent changes show the latest five transitions. The account and studio each retain up to 50 changes with the operator identifier, request ID, time and previous and new values. Confirmations use a revision and unique request ID. After a conflict or a lost connection, refresh and check the result before trying again.

## Reading the numbers

- The visible dashboard refreshes every 30 seconds. **Active now** counts distinct active accounts seen in the preceding five minutes. The setup rate covers active studios created within the 30-day window that have guided setup tracking.
- A UTC day counts each minute with a recorded workspace activity signal once per account across devices. The browser signals on initial foreground load and trusted interactions, at most once a minute per tab. Background polling is excluded. This is an estimate, unsuitable as a timesheet. Idle reading, network gaps and pre-release activity may go unrecorded.
- Daily history covers 30 UTC dates. The latest 50 successful sign-ins are displayed in the viewer’s local time. The history collection stores account IDs, times and minute numbers. It contains no keystrokes, page URLs, client documents or IP addresses. Account deletion removes the account's history and support reports.
- Performance covers up to the last 60 minutes on the serving API instance and starts over on restart. It includes request volume, 95th percentile latency, server errors and sign-in success. A dash indicates no samples.

## Deployment and verification

Use the commercial service and its existing SPA rewrite. Keep `SAAS_ENABLED=true`, `FRONTEND_URL=https://studioxos.com`, the existing Google callback and the intended public registration limit (`SAAS_SIGNUP_ENABLED=google` for Google-only signup). The commercial identity is pinned on the server. A development override, `SAAS_PLATFORM_ADMIN_EMAIL`, works only outside production and outside the commercial origin. Google accounts without a matching hosted domain also require the configured account mail sender and a six-digit challenge. No Google identity is provisioned by this release.

Setting `SAAS_PLATFORM_ENABLED=false` disables operator authentication and access. It does not reset registration policy, revoke existing grants or turn off the member help routes. Roll out the API and its registry indexes before the frontend. Confirm that anonymous and ordinary workspace sessions cannot access the dashboard API. Verify the real Google sign-in as the operator without granting days, publishing a notice or changing signup policy.

For integration tests, use only disposable local data. In `backend`, run `STUDIO_AUDIT_MONGOD=/absolute/path/to/mongod node --test tests/saas-platform-*.test.js`. The helper owns a new loopback replica set and temporary directory. The registration integration suite also accepts `STUDIO_AUDIT_MONGO_PORT` for an existing disposable loopback replica set. In `frontend`, run `node --test test/*.test.mjs` and build the commercial bundle.
