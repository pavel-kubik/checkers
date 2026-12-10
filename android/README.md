# Checkers for Android (Trusted Web Activity)

The Android app is a Trusted Web Activity (TWA): a thin native shell that opens
https://checkers.kubiklabs.eu full screen in the user's Chrome. Every merge to `main`
updates the app's content too; a new store release is only needed when this config
changes (name, icon, colours, version).

- App id (package name): `eu.kubiklabs.checkers`
- Source of truth: `twa-manifest.json` (Bubblewrap config). The Gradle project,
  build output and keystore are generated locally and are not committed (see `.gitignore`).
- Digital Asset Links: the Worker serves `https://checkers.kubiklabs.eu/.well-known/assetlinks.json`
  from the secret `ANDROID_CERT_SHA256` (`shared/assetlinks.js`). Without it the app still
  works, but shows a URL bar (Custom Tab fallback).
- No signing keys, passwords or fingerprints live in the repo.

## Build

Needs Node 20+. Bubblewrap is a build tool only, not a dependency of the game. On its
first run it offers to download JDK 17 and the Android SDK; answer yes.

```sh
npm i -g @bubblewrap/cli
cd android
bubblewrap update --skipVersionUpgrade   # generates the Gradle project from twa-manifest.json
bubblewrap build                         # first run: creates ./android.keystore (alias checkers)
```

`bubblewrap build` writes `app-release-bundle.aab` (upload to Google Play) and
`app-release-signed.apk` (install on a phone for testing).

If `bubblewrap update` refuses to run in a folder without a generated project, run
`bubblewrap init --manifest https://checkers.kubiklabs.eu/manifest.webmanifest` in an
empty folder instead, answer with the values in `twa-manifest.json` (package
`eu.kubiklabs.checkers`, key alias `checkers`), then copy `twa-manifest.json` over the
generated one and run `bubblewrap update --skipVersionUpgrade` there.

**The keystore is the app's identity on Google Play.** Keep `android.keystore` and its
passwords in a password manager, outside the repo. With Play App Signing (default for new
apps) it is the *upload* key: losing it can be fixed through Play support, but it is slow.

## Test on a phone

1. Enable developer options and USB debugging on the phone, connect it.
2. `bubblewrap install` (or `adb install app-release-signed.apk`).
3. Open *Checkers* from the launcher: the home screen loads; *Play offline* works in airplane mode
   after one online start (service worker).
4. Before Digital Asset Links are set up a URL bar is shown at the top. That is expected.

## Digital Asset Links (remove the URL bar)

1. Get the SHA-256 certificate fingerprints:
   - upload key: `keytool -list -v -keystore android.keystore -alias checkers` (line `SHA256:`)
   - Play App Signing key: Play Console -> the app -> App integrity -> App signing ->
     *App signing key certificate* -> SHA-256 (available after the first upload)
2. Store them in the Worker (both, separated by a comma):
   `npx wrangler secret put ANDROID_CERT_SHA256`
   (or dashboard -> Workers -> checkers -> Settings -> Variables and Secrets, type *Secret*;
   a plain variable would be dropped by the next deploy, a secret is kept).
3. Check: `curl https://checkers.kubiklabs.eu/.well-known/assetlinks.json` shows the
   package and fingerprints, and
   https://developers.google.com/digital-asset-links/tools/generator confirms the link.
4. Reopen the app (clear Chrome's data or reinstall if it cached the old result): no URL bar.

Local check: put `ANDROID_CERT_SHA256=<fingerprint>` in `.dev.vars` and open
http://localhost:8788/.well-known/assetlinks.json (`node scripts/dev-server.mjs`).

## Release a new version

1. Raise `appVersionCode` (and `appVersionName`) in `twa-manifest.json`, or let
   `bubblewrap update` (without `--skipVersionUpgrade`) bump them.
2. `bubblewrap build`, upload the `.aab` in Play Console (internal testing first).

## Notes

- Camera (QR scanner) and other site permissions are delegated to Chrome: the first scan
  asks for permission like the website does. The app shortcut *Site settings* opens them.
- `orientation: default` follows the phone, like the web manifest's `any`.
- Notifications are off; the game does not use them.
