# Optional Free signup and expanded paid plans

This edition is disabled by default. It applies only to newly created studios whose owners explicitly select **Start on Studio X Free**. The regular signup path still starts the existing 14-day Starter trial. Existing trials, subscriptions, device allowances, negotiated prices and payment mandates stay on their original terms.

## Proposed monthly allowances

| Tier | Monthly price | Users | Devices | Enquiries | Client contacts | Quotes | Projects | Invoices |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Free | ₹0 | 1 | 1 | 60 | 60 | 60 | 20 | 20 |
| Starter | ₹199 | 2 | 2 | 100 | 100 | 100 | 30 | 30 |
| Plus | ₹399 | 10 | 10 | 300 | 300 | 300 | 100 | 100 |
| Pro | ₹699 | 30 | 30 | Unlimited | Unlimited | Unlimited | Unlimited | Unlimited |

The owner occupies one seat. Each module counts new records independently in the studio’s local calendar month. Editing or deleting a record does not restore a creation slot. The existing usage meter and transactional write checks handle concurrent requests, resets and upgrades. API clients should read the per-module `limits` values when available. A null value means unlimited.

Free has no expiry and needs no payment details. It includes client Smart Links, manual chats and user-initiated messages. Automated replies, automatic assignment, WhatsApp automations, automatic quotation confirmation emails, scheduled follow-ups, automatic payment reminders and the daily briefing are disabled. Account verification and security messages are independent. Starter permits one other studio member. Plus retains the existing team automation and crew features.

## Comparing plans

The commercial homepage keeps the regular three plans in its static HTML. When a visitor reaches the pricing section, a public availability check can reveal **Start on Free** and the **After Free** comparison. It sends no account credentials. If registration is closed or availability cannot be confirmed, the regular comparison remains available. The two comparisons reflect different upgrade limits at the same paid prices.

The link `/signup?plan=free` requires confirmation. The email form and the verified provider flow both start unchecked. If the offer has been withdrawn, the Free link explains this and returns to pricing. It cannot start a trial in place of Free.

Signed-in members can create a separate studio using **Create another studio** in the studio picker. The regular trial remains the default. The existing account’s creation permissions and ownership cap still apply. Activating Free for a new studio never changes any existing studio. In platform account controls, eligible paid plan options use each studio’s own edition and seat limits.

## Registration and rollback

1. In an isolated test deployment, enable `SAAS_GROWTH_PLANS=true` on the API. Keep the existing registration policy, provider settings and review requirements. Public pricing and signup defaults stay unchanged.
2. The API advertises the optional choice through `freePlanAvailable`. The checkbox starts unchecked. For social registration, the choice appears at studio creation after verification and any required approval. Only an explicit boolean `freePlan: true` selects Free. A pricing link can request the choice and cannot grant it.
3. The server persists `planEdition: growth`, `planId: free` and `subscriptionStatus: free` without a trial date. Suspending a studio or freezing an account still restricts access. The server rejects Free as a billing or administrative plan target.
4. Paid upgrades use existing approved paid plan IDs and prices. A verified active subscription applies the new limits. An expired first checkout leaves Free access in place. A paid subscription cancellation still follows the standard subscription rules. There is no automatic migration or downgrade to Free.
5. To stop new enrolments, remove the flag or set it to `false`. This preserves access and the edition for studios that already opted in. Keep compatible server code in place while any such studios exist.

## Local verification

Use disposable replica sets and fictional users only. The signup and Smart Link integration in `backend/tests/saas-growth-plans.test.js` uses the existing `STUDIO_AUDIT_MONGOD` helper to start and verify its own loopback database. Billing reconciliation tests replace provider requests with fixtures. Check the two signup paths, invitation limits, per-module counters, first paid activation, expired checkout and disabled rollout before release. No provider or production configuration is included here.
