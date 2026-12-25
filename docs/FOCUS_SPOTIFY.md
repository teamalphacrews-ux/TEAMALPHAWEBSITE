# Spotify in Focus mode

Open the Spotify row in the Focus panel. Paste a full playlist link from Spotify’s **Share → Copy link** menu and select **Save link**. **Open playlist** launches Spotify in a separate tab or its app. Playback stays under the listener’s control. Use **Remove link** to forget the saved shortcut.

A saved link works without a Spotify developer app. The browser stores the canonical playlist URL for the signed-in user and workspace on this device. Tracking parameters are discarded. Shared devices may expose saved URLs to other people with browser storage access.

## Optional library connection

For the playlist picker, register a Spotify Web API app with access suitable for your audience. Configure the public client ID in the frontend build environment as `VITE_SPOTIFY_CLIENT_ID` and rebuild the frontend. Never supply a client secret. Register each required redirect URI in the Spotify developer dashboard.

- Production uses `https://studioxos.com/spotify-callback.html`.
- The local sample uses `http://127.0.0.1:5324/spotify-callback.html`. Use the explicit loopback address.

Serve the static callback file before the single-page app fallback. Browsers must allow pop-ups and same-origin BroadcastChannel messaging. If a content security policy applies, include `https://accounts.spotify.com` and `https://api.spotify.com` in the frontend’s allowed connections. Test with a Spotify account permitted for that developer app.

**Connect Spotify** starts authorization with PKCE. After consent, **Choose a playlist** shows names from the listener’s library. Use **Load more** for additional pages. The only requested permission is `playlist-read-private`. The picker reads playlist metadata and never requests track contents, audio, or playback controls.

The connection lasts for the current panel or until access expires. **Disconnect** drops the in-memory token and playlist list. Use **Remove link** separately to forget the saved URL. To revoke the app’s authorization at Spotify, use [Spotify’s app access settings](https://www.spotify.com/account/apps/).

See Spotify’s [PKCE flow](https://developer.spotify.com/documentation/web-api/tutorials/code-pkce-flow), [redirect URI requirements](https://developer.spotify.com/documentation/web-api/concepts/redirect_uri) and [current user’s playlists](https://developer.spotify.com/documentation/web-api/reference/get-a-list-of-current-users-playlists).

## Verification

Run `node --test test/spotify-focus.test.mjs` in `frontend`. The tests use synthetic identifiers and mocked responses. For a manual check, save a link, reopen the panel, confirm the shortcut, remove the link and verify that an unrelated URL is rejected.
