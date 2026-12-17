# Studio X OS payment testing

Use an isolated development database with synthetic clients and studios. Test captures update the test invoice balance and can mark it paid. A test subscription can also activate its test workspace. Keep real invoices and real subscriptions out of this environment.

## What the client sees

In **Settings → Billing & payments → UPI & bank details**, enter a UPI ID, bank details or both, add any payment instructions and choose **Save changes**. Existing Client Smart Links pick up changes on refresh. To remove a method, clear its fields and save. The link shows only methods enabled on the issued INR invoice while there is an outstanding balance and payments are visible. Standalone invoices retain their saved issuer details.

Open an issued invoice or an accepted quote’s Client Smart Link and choose **Make payment**. For the Smart Link, either expand **Payments & schedule** or open the full invoice. The owner preview cannot start checkout.

| Choice | What happens | Who confirms receipt |
| --- | --- | --- |
| **Test with Razorpay** | Simulates a UPI payment for the next unpaid instalment or the full balance. The minimum is ₹1. | The server verifies the signature and checks the captured payment with Razorpay. |
| **PhonePe** or **Google Pay** on iOS, **Pay with UPI** on Android | Opens an installed payment app with the studio’s saved UPI ID, name, amount and invoice reference. Copy the UPI ID if the browser cannot open the app. | The studio checks its account and records the payment on the invoice. |
| **Bank transfer** | Shows the studio’s saved bank instructions. | The studio checks its account and records the payment. |

**Direct transfers can move real money.** Use only the Razorpay test button for simulated payments. Use fictitious direct payment details during layout testing. Returning from a UPI app never changes an invoice balance.

## Studio invoice checkout

1. Set `NODE_ENV=development` or `NODE_ENV=test` on the test backend. Point `MONGO_URI` at an isolated database. For commercial workspaces enable `SAAS_ENABLED=true`. Use a studio that has completed setup and has an active plan or trial.
2. Generate a [Razorpay test key pair](https://razorpay.com/docs/payments/dashboard/account-settings/api-keys/) for the studio. Create a separate webhook secret. Store the mapping in the private backend variable `STUDIO_INVOICE_RAZORPAY_TEST_ACCOUNTS` as one JSON string, replacing the placeholders below. Use the studio workspace ID, which is the 24-character prefix of its public link. Keep the rest of the link private.

```json
{"<workspace-id>":{"keyId":"rzp_test_<id>","keySecret":"<key-secret>","webhookSecret":"<independent-webhook-secret>"}}
```

3. Configure a test webhook at `https://<test-api>/api/invoice-payments/razorpay/test/<workspace-id>/webhook` for `payment.captured` and `order.paid`. Use the exact webhook secret for that workspace. Enable automatic capture on the test merchant. See [Razorpay webhook validation](https://razorpay.com/docs/webhooks/validate-test/).
4. Enable UPI or G-pay on an INR test invoice, issue it and open the client link. For a direct transfer option, the saved issuer needs a valid UPI ID and a name, and the invoice needs a reference. A test merchant works independently of the saved UPI ID.
5. Choose **Test with Razorpay**. In the simulated UPI form use `success@razorpay` or `failure@razorpay` as described in [Razorpay’s UPI test guide](https://razorpay.com/docs/payments/payments/test-upi-details/). Verify both invoice and Smart Link balances after success. A pending payment offers a status recheck. A duplicate callback must leave the balance unchanged.

Each studio requires distinct credentials. A standalone installation with SaaS disabled may use the explicit key `legacy` instead of a workspace ID. Empty configuration, live credentials, shared keys, disabled payment visibility, inactive links and production mode disable the invoice test checkout. No secret belongs in a browser variable, log, screenshot, Git or chat.

The server uses [orders](https://razorpay.com/docs/api/orders/create/) in paise. It checks the stored order and fetches the [payment](https://razorpay.com/docs/api/payments/fetch-with-id/) before updating the invoice. A captured UPI payment must match the expected order, amount and currency and have no refund. Captures update the existing cumulative payment record and invoice version atomically. A changed invoice invalidates older checkout amounts. The signed webhook can finish verification if the browser closes. Automated refunds and reconciliation of payments made on superseded orders are outside this test integration.

## Studio X OS subscription checkout

Use a separate platform test merchant. In the same isolated backend set `SAAS_ENABLED=true`, `SAAS_RAZORPAY_MODE=test`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and a distinct `RAZORPAY_WEBHOOK_SECRET`. The key ID must start with `rzp_test_`. Configure the test webhook at `https://<test-api>/api/saas/billing/webhook` for subscription lifecycle events.

For each test plan, set `SAAS_<TIER>_MONTHLY_INR` and `RAZORPAY_<TIER>_PLAN_ID`. Use the existing tier keys with these monthly test amounts.

| Plan | Tier key | Environment value in INR | Razorpay amount in paise |
| --- | --- | ---: | ---: |
| Studio X Starter | `STARTER` | 199 | 19900 |
| Studio X Plus | `STUDIO` | 399 | 39900 |
| Studio X Pro | `SCALE` | 699 | 69900 |

Check that a missing or mismatched monthly price blocks a new checkout and that a previously verified mandate retains its recorded amount. See the [subscription setup](STUDIO_OS_SAAS.md#monthly-subscriptions) and [Razorpay integration guide](https://razorpay.com/docs/payments/subscriptions/integration-guide/).

Open **Workspace & plan** as the test owner. Check for **Razorpay test mode** and choose a test plan. The server verifies the saved subscription and checks its provider status before granting active access.

## Local verification

Run these commands from the repository root with dependencies installed. The provider is simulated. To include the database integration tests, supply `STUDIO_AUDIT_MONGO_PORT` for a disposable loopback MongoDB replica set. The tests use fresh, randomly named databases.

```sh
(cd backend && node --test tests/invoice-payments.test.js tests/invoice-razorpay-integration.test.js tests/saas-razorpay-test-mode.test.js tests/saas-seat-integrity.test.js)
(cd frontend && node --test test/client-invoice-checkout.test.mjs test/saas-razorpay.test.mjs)
```

Before release, verify real test checkout and webhook delivery using test keys. Check installed app handoffs separately on physical iOS and Android devices without approving a transfer. The [iOS app links](https://docs.payu.in/docs/upi-smart-intent-non-sdk-flow) and [Google Pay return flow](https://developers.google.com/pay/india/api/ios/in-app-payments) depend on the device and installed apps.
