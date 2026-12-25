# Studio X OS Focus

This optional desktop extension lets a Studio X OS user pause new visits and reloads on social sites during a focus timer. It applies to every regular tab in the same browser profile. Chrome displays its built-in blocked page for matching visits.

Blocked sites include YouTube and youtu.be, Instagram, Snapchat, TikTok, Facebook, Messenger, X and Twitter, Threads, Reddit, WhatsApp Web and Discord, including subdomains. Spotify remains available. Already loaded pages, media playing in other tabs, operating system alerts, apps and other profiles are outside its scope. The extension cannot prevent anyone from closing Studio X OS.

To unblock early, open **Studio X OS Focus** from the extensions menu and click **Unblock sites now**. The Studio timer can continue. Disabling the extension or quitting the browser completely also clears its session rules. [Browser alarms](https://developer.chrome.com/docs/extensions/reference/api/alarms) can be delayed when the device sleeps. Reload a blocked page once access resumes.

## Local testing

The frontend builds `/studio-focus.zip` from the sources in `frontend/extensions/studio-focus`. The development server binds the download to its exact loopback origin. Commercial production builds always use `https://studioxos.com`.

To create the same packages by hand, install the frontend dependencies first, then run the following commands from the repository root.

```sh
node extensions/studio-focus/build.mjs --dev
node --test extensions/studio-focus/focus.test.mjs
```

1. Open `chrome://extensions` or `edge://extensions` in a development browser profile.
2. Turn on **Developer mode** and choose **Load unpacked**. Select `extensions/studio-focus/dist/studio-focus-dev`. If using the ZIP, extract it first.
3. Open the sample workspace at `http://127.0.0.1:5324/preview`. After reaching `/admin`, open Focus mode, opt into site blocking and confirm the timer. The local package accepts requests only from this exact loopback origin.

For the studioxos.com package, run `node extensions/studio-focus/build.mjs`. This generates `extensions/studio-focus/dist/studio-focus.zip` and an unpacked folder beside it. This build accepts only `https://studioxos.com`. Both packages use the same [development ID](https://developer.chrome.com/docs/extensions/reference/manifest/key), `gfgbmgabahmfndendamhljflcclhlpie`. Load one at a time. When publishing via a browser store, configure the frontend’s `VITE_STUDIO_FOCUS_EXTENSION_ID` with the store-assigned ID and use the store public key for matching local builds.

To run the optional offline browser smoke test, make Playwright available to Node and use Chromium with unpacked extension support. Set `CHROMIUM_PATH` to the browser binary if needed. After building both packages, run `node extensions/studio-focus/smoke.cjs` and `node extensions/studio-focus/smoke.cjs --dev`. These tests use an isolated ephemeral profile, a mocked workspace and the browser’s rule matcher.

## Privacy and messaging

The [externally connectable manifest](https://developer.chrome.com/docs/extensions/reference/manifest/externally-connectable) restricts website messaging. The worker checks the exact sender origin, top-level frame and admin path. The app sends only `status`, `start` with a random session ID and expiry in epoch milliseconds, or `stop` with the same ID. A second timer cannot override an existing session. No user, studio or project identifiers are needed.

The extension uses session storage and a [declarative session rule](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest) for top-level navigations. It requests no tab, host or history permissions and injects no page scripts. It makes no network calls. The worker stores only the session ID and expiry while blocking. The unblocking control also works after the Studio tab closes.
