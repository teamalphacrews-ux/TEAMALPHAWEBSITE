# Studio X OS for iPhone and iPad

The StudioOS target wraps the hosted Studio X OS workspace in SwiftUI and WebKit. Debug opens [Studio X OS sign-in](https://studioxos.com/studio-os/login). It requires a connection. Use a designated test workspace with fictional records because changes in this build affect the connected account.

Open `StudioOS.xcodeproj` in Xcode 16 or later with iOS Simulator installed. Choose the StudioOS scheme, an iPhone or iPad running iOS 17 or later, and **Run**. The display name is Studio X OS and the beta bundle ID is `com.studioxos.mobile.beta`.

Native features include optional device-owner authentication, app-switcher privacy, protected temporary files, sharing, printing, document previews and a connection retry screen. Camera and microphone permissions require user approval. APNs is disabled.

**Continue with Google** opens the iOS system browser for existing Studio X OS accounts. It requires the API to support the iOS login channel. If the app reports that the server needs an update, use a password or email code. No Google client secret belongs in the app. Gmail, Calendar and Drive each require separate authorization.

Run these from the repository root to check the bridge, configuration and release policy offline.

~~~sh
node --test ios/Validation/*.test.cjs
bash ios/scripts/validate-native-config.sh
~~~

## Offline Release inspection

Use `node ios/scripts/release-preflight.cjs --offline` to inspect the resolved Release settings and source plist. Use `--offline --app-info /path/to/StudioOS.app/Info.plist` to inspect a built copy. These checks skip DNS, never sign, and refuse archive or Xcode build-gate arguments. The default settings deliberately fail both checks because the commercial hosts are placeholders and backend acceptance is unset.

A successful unsigned build verifies compilation only. The [mobile readiness notes](../docs/STUDIO_OS_MOBILE_WORKFLOWS.md) cover the remaining device and commercial checks. Keep the distribution settings outside source control and leave backend verification disabled until recorded acceptance. The archive gate still requires the full policy, including DNS.
