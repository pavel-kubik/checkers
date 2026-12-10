# Checkers for iOS (Capacitor)

The iOS app is a Capacitor wrapper around an **offline copy** of `public/`: the page,
the vendored QR code and the icons ship inside the app, so it starts without a network.
It does not load the website (no `server.url`), which also keeps it clear of App Store
guideline 4.2 (apps that are only a website).

- App id (bundle identifier): `eu.kubiklabs.checkers` (same as Android)
- Source of truth: `capacitor.config.json`, `package.json` and `../scripts/ios-bundle.mjs`.
  The Xcode project (`native/`), the web bundle (`www/`), the generated icon (`assets/`) and
  `node_modules/` are created locally by the steps below and are not committed (see `.gitignore`).
- Capacitor 8 (`^8.5.0`): needs Xcode 26+, Node 22+, iOS 15+ on the phone. Capacitor is
  build tooling only: the game itself keeps zero npm dependencies.
- No certificates, provisioning profiles or App Store Connect keys live in the repo.

## What works in the app (this version)

The page runs from `capacitor://localhost`, which it treats like `file://`:

- Play offline (computer, 2 players) and every rule variant: yes, also in airplane mode.
- Play online without a server: *No server? Swap codes by hand* and the QR scanner work
  (WebRTC with public STUN, no relay).
- Quick match (*Play*), room codes, server-signed profiles, rating, profile transfer and the
  relay: **not yet** - they call `/api` on the same origin, which does not exist inside the
  app. *Play* opens the code-swap screen instead. Invite links point at
  https://checkers.kubiklabs.eu, so a friend can join from a browser.

## Build

On a Mac with Xcode 26+ and Node 22+:

```sh
cd ios
npm install
node ../scripts/ios-bundle.mjs        # public/ -> www/, writes assets/icon-only.png
npx cap add ios                       # first time only: creates the Xcode project in native/
node ../scripts/ios-bundle.mjs        # again: adds the camera text to native/App/App/Info.plist
npx @capacitor/assets generate --ios --iconBackgroundColor '#0c271d' --splashBackgroundColor '#0c271d'
npx cap sync ios
npx cap open ios                      # opens Xcode
```

After every change to `public/` (every merge to `main` that should reach iOS):
`npm run sync` in `ios/`, then build and upload a new version from Xcode. Unlike Android
(a TWA that shows the live site), the iOS app only changes with a new App Store release.

In Xcode: select the *App* target -> *Signing & Capabilities* -> your team (automatic
signing), and set *Version* / *Build*. Raise *Build* for every upload.

The bundle script adds two Info.plist keys when they are missing (it never overwrites a
value edited in Xcode):

- `NSCameraUsageDescription` - required for the in-app QR scanner; without it iOS closes
  the app the moment the camera is asked for.
- `ITSAppUsesNonExemptEncryption = NO` - the app only uses standard HTTPS/WebRTC
  encryption, so App Store Connect stops asking the export compliance question per build.

## Test on an iPhone

1. Connect the iPhone, enable Developer Mode (Settings -> Privacy & Security), pick it as the
   run destination in Xcode and press Run.
2. The home screen loads on the green background; the status bar and home indicator do not
   cover anything (content inset `always`).
3. Airplane mode on: *Play offline* -> *2 players on this device* starts a game.
4. *Play a friend* or *No server? Swap codes by hand* -> *Host game*: an invite code and QR
   appear. On the guest, *Join game* -> scan: iOS asks for the camera with the text above.

## Release

1. Join the **Apple Developer Program** (99 USD/year) and enrol in the **App Store Small
   Business Program** before the first paid feature (15% instead of 30% commission).
2. App Store Connect -> new app, bundle id `eu.kubiklabs.checkers`, SKU `checkers`.
3. Xcode -> *Product* -> *Archive* -> *Distribute App* -> App Store Connect. Test with
   TestFlight first, then submit for review.
4. Privacy: the app collects no data in this version (no `/api` calls). The privacy policy
   page and store texts come with T6.3.

## Notes

- `contentInset: always` keeps the page inside the safe area, because `index.html` does not
  use `viewport-fit=cover`.
- `server.url` is deliberately not set: loading the live site would make updates instant,
  but Apple rejects apps that are only a website, and the app would not start offline.
