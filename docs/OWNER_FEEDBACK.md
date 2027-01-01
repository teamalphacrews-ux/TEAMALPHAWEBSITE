# Voluntary studio feedback

In a commercial workspace, a signed-in owner can expand **Share feedback about Studio X OS** on **Studio workspace**. Opening the section loads just that owner’s current entry. The rating and comment stay private by default. Owners may independently allow an anonymous public quote after review or give the team permission to ask about a case study. Both choices are optional. To share a short case study, the owner must also opt in to attaching the challenge, change and outcome to the public review. Permission to ask about a case study alone never permits publication.

The server verifies the active authenticated workspace, owner membership, owner account, local owner role and browser session. This establishes studio ownership. It does not certify payment, verify statements in the review or establish the owner’s legal identity. No customer names or email addresses are copied into a review. Owners should keep personal details out of free text.

**Save changes** replaces the entry and resets any previous moderation decision. **Withdraw feedback** removes the active rating, comment, associated account ID, permissions and moderation record. Only a revision counter remains to prevent a stale tab from restoring a withdrawn submission. The current owner may still withdraw while the account is frozen. Workspace deletion also removes its feedback. Existing backup retention is unchanged.

## Operator review

Open **Platform → Reviews** to see pending and approved reviews and verified domain checks. The platform API uses its existing operator session. Studio credentials cannot access this queue.

* `GET /api/platform/feedback` lists up to 20 pending submissions with public sharing consent. Pass the response’s `next` value as `?after=` to continue. Private comments and case-study contact choices stay out of the queue.
* Treat all comments as untrusted text. Look for names, private information, unsupported claims and sensitive details. Reject unsuitable content regardless of rating. Never execute markup or paste an entry into public copy.
* `POST /api/platform/feedback/:id` accepts the exact `revision` and a `decision` of `approved` or `declined`. On a 409 response, reload the queue. Withdrawn, edited or previously reviewed entries cannot be approved from a stale queue.

## Optional publication

Set `SAAS_PUBLIC_STUDIO_STORIES=true` only for a reviewed commercial launch. Keep this flag off in the default deployment. With the flag off, the public endpoint returns an empty list and operators cannot publish. Before re-enabling, check all previously published entries. Turning the flag off hides them without revoking their publication records.

1. On the Pending tab, approve or decline a specific revision. Check every case study field before approval. The original words remain unchanged.
2. On Approved, review the content again, choose **Publish**, and confirm. The operator can also unpublish here, including when the public feed is disabled. The API accepts `GET /api/platform/feedback?status=approved` and `POST /api/platform/feedback/:id/publication` with the current `revision`, `version` and boolean `publish`. A change of owner, revision, approval or publication version invalidates stale requests.
3. On a commercial homepage, the uncached `GET /api/saas/studio-stories` feed shows up to six recent published entries. It checks active ownership and membership, public permission and approval on every request. The feed includes the owner's rating and text, plus the case study when permission was given. Studio IDs, contact choices, names from the account and moderator data stay private. Never include identifying details in review text.
4. Edits and withdrawals remove the old text from the feed immediately. Already open public pages refresh when they regain visibility or within a minute while visible. Publication does not contact anyone. Copies people have taken of public content cannot be recalled.

## Local checks

Use the existing disposable replica harness with `NODE_ENV=test` and `STUDIO_AUDIT_MONGOD` set to the local test binary. Run `node --test backend/tests/{owner-feedback,studio-stories,portal-setup}.test.js` from the repository root. For the browser checks, first build the commercial frontend with an empty `VITE_API_URL`. With Playwright Chromium available, run `node --test backend/integration/{ownerFeedbackBrowser,studioStoriesBrowser,clientDomainBrowser}.cjs`. Optional variables `STUDIO_FEEDBACK_CHROMIUM` and `STUDIO_FEEDBACK_EVIDENCE` select a local browser executable and an existing screenshot directory.
