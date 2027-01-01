# Studio X OS mobile readiness

The responsive workspace includes the following mobile features.
- Today and Insights views, optional inspiration/activity strip, saved card customization and larger text.
- Overview, Enquiries, Projects, Calendar and More bottom tabs. Finance can replace Projects in personal preferences.
- One Add menu and grouped search of actual contacts, projects, enquiries, quotations and invoices.
- Project tabs for overview, documents, payments, crew and delivery, using existing records and explicit IDs.
- Shoot Day with studio-timezone scheduling, directions, client/crew contacts and the existing project checklist.
- Private expense receipt photos, optional project association, image resizing and metadata removal.
- Enquiry insights and finance charts below the primary records. Templates live inside Quotations and earlier bookings remain available from Projects.
- Account/studio-scoped encrypted local drafts for new enquiries, quotations and project notes. Restore/discard is explicit. There is no automatic submission/replay.

## Offline boundaries

Drafts use non-extractable AES-GCM keys in IndexedDB, expire after seven days and are cleared on logout or workspace changes. Each studio is limited to 50 drafts of 128 KiB each. Credentials, cloud-folder passwords and payment status/deposit changes are excluded. Local storage protects the saved bytes but does not defend against a compromised browser origin.

The app must already be loaded to keep working through a dropped connection. It does not cache the full app shell, client records, mailbox or documents for cold offline launch. A request whose result is unknown is marked accordingly. Users must check records before retrying a create. Nothing is automatically sent when connectivity returns.

## Apple configuration

Face ID/Touch ID/device-passcode privacy locking is implemented in Swift. Device Settings accurately disables native-only controls in an ordinary browser.

Apple push is disabled by default. Enable the owned app identifier's Push Notifications capability in Xcode, set CODE_SIGN_ENTITLEMENTS to Config/StudioOS.entitlements, STUDIO_PUSH_ENABLED=true, and STUDIO_APNS_ENVIRONMENT to development or production to match signing.

The backend needs APNS_ENABLED=true, APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE_ID, APNS_PRIVATE_KEY and a stable PUSH_TOKEN_SECRET of at least 32 characters (or a suitable existing VAULT_SECRET). APNS_SANDBOX must match the signed build. These private values belong only on the backend. No secrets have been generated or changed by this task.

Push opt-in is per account/studio on the device. Registration is encrypted and bound to the authenticated user, workspace and server session. Delivery rechecks membership, session expiry, categories and quiet hours. Lock-screen content is generic. Notification taps open matching, allowlisted records. Disconnect remains off until enabled again. In-app notifications remain available if push delivery fails. A durable provider retry queue is outside this implementation.

The iOS beta has a system-browser Google login path for existing accounts. It depends on support for the iOS channel in the hosted API. Calendar, Drive and Gmail connections need separate authorization. No provider login was attempted in these checks.

## Native build checks

The native wrappers load a hosted workspace. A local wrapper build alone does not deliver unpublished website changes. This review used local compiler tools and synthetic bridge fixtures. It did not launch the apps, sign in, change simulator state, sign an app or upload anything.

| Area | Verified locally | Still unverified |
| --- | --- | --- |
| iPhone and iPad | Xcode 27.3 with iOS SDK 27.3. The Mac lists iOS 27.2 and 27.3 simulator runtimes. An unsigned Debug simulator build produced arm64 and x86_64 slices. The unsigned Release device build produced an arm64 app. Both contained the expected bridge and a valid privacy plist. | Interactive simulator and physical-device behavior, entitlements, signing, TestFlight |
| iOS release gate | 155 native checks and 35 JavaScript checks passed. Source and built Release configuration checks correctly blocked the placeholder hosts and unset commercial verification. | Verified commercial environment, live DNS, signed archive and distribution review |
| Android | Local JDK 21, platform 36, AAPT2 and D8 compiled the app and assembled an unsigned test APK. The package check verified SDK levels, app identity, launcher shortcuts, backup and cleartext settings, and bridge contents. 37 Java checks and 10 JavaScript tests passed. | Android Studio, a cached Gradle distribution, adb, an emulator and an Android virtual device were unavailable here. A full Gradle build, signed bundle, emulator and device acceptance remain outstanding. |

The Android package targets API 36 with minimum API 30. The compiler warns about the window inset and legacy Back APIs. Include system bars, display cutouts, keyboard resizing and both Back navigation paths in device checks. The iOS build reports skipped App Intents metadata extraction because this wrapper has no App Intents framework dependency.

Reproduce the local checks using the [iOS instructions](../ios/README.md) and [Android instructions](../android/README.md). Offline inspection cannot authorize an archive. The checked-in iOS Release configuration deliberately points to placeholder hosts, leaves commercial verification false and disables push.

## Before a beta release

1. Verify the approved commercial web and API hosts, account access and isolation across separate designated test studios. Record the results before changing any distribution override. Use fictional records throughout.
2. Test cold and warm launch, connection loss and retry, session expiry, workspace changes and sign-out on supported phones and tablets. Check that switching accounts stops pending transfers and hides private content.
3. Exercise device lock, cancellation, backgrounding, camera and microphone prompts, uploads, printing, document sharing, accessibility and text scaling. Check Android shortcuts, predictive Back and permission denial. Verify the iOS system-browser callback with a designated test account.
4. Review the privacy declarations against actual data collection. Validate notification entitlements and delivery separately if push is enabled. Android push and native social sign-in remain outside this beta.
5. Complete the native Gradle build and the full iOS release gate with approved distribution settings. Signing, internal testing, store review and publication each need their own authorized release step.
