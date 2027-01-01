# Studio X OS for Android

This Java app runs the hosted commercial workspace in Android System WebView. Use Android 11 or newer with an up-to-date WebView. Internet access is required to launch and sign in. Use a designated test studio and fictional records. Actions taken with a real account affect that account.

Open this directory in Android Studio with Android platform 36 and JDK 21. Use the app configuration, or run these commands from this directory with the Android SDK configured.

~~~sh
bash test/run.sh
./gradlew --no-daemon :app:assembleDebug
~~~

The Gradle build uses Android Gradle Plugin 8.13.2. The beta application ID is com.studioxos.mobile.beta. Keep signing material outside source control. Uninstalling a beta to switch signing keys removes its local data. Sync or export any drafts first.

## Offline packaging check

When Gradle and its dependencies are unavailable, `node test/unsigned-package.cjs` can check this dependency-free wrapper using local tools. Run it from `android/` with Node 20 or later, `zip`, `unzip` and these environment variables set to absolute paths.

| Variable | Local tool |
| --- | --- |
| `JAVA_HOME` | JDK 21 home |
| `ANDROID_JAR` | Android platform 36 `android.jar` |
| `AAPT2` | Android build tools `aapt2` executable |
| `D8_JAR` | Build tools `lib/d8.jar` or R8 jar with `com.android.tools.r8.D8` |

The script reads the Gradle project’s SDK, package and version literals. It compiles resources and Java, runs D8, checks the assembled manifest and launcher shortcuts, and compares the bundled bridge with its source. It writes a new unsigned smoke-test APK under `build/unsigned-check-*`. It does not start Gradle, download dependencies, sign, install or contact a device. Changes to Gradle plugins, dependencies or manifest merging require a full Android build and device checks.

## Device QA

- Sign in using email and password or an enabled email code. Google and Apple sign-in and push notifications are outside this beta.
- Launch Shoot day, Tasks and Team chat from the app shortcuts. Test a cold and warm launch.
- Open the More menu and Android Back. Check the keyboard in a long quote editor and rotate the phone.
- Test sharing and printing a sample quote. Export a small document to Files and test cancellation. Approve only test files.
- Check file uploads and camera or microphone prompts in team chat. Exercise permission denial.
- In Settings, open App & device and enable the optional lock. Background the app, return and cancel authentication, then unlock. Confirm a protected recent-apps preview.
- Test network loss and retry. Switch workspaces and sign out. Confirm no unfinished export continues after a session switch.

Server permissions still apply to all actions. The app loads only the configured HTTPS origin inside the privileged view. The web changes in this branch require a separate website release for production users. The beta can open the current hosted version independently.
