# Fuzz — PC Gaming Platform

Professional PC gaming platform inspired by Steam. Built with React + Vite.

## Account security

Fuzz Secure uses six-digit TOTP codes that refresh every 30 seconds. Users enroll with the QR
code shown at sign-in, using an authenticator app. Keep the backend
`JWT_SECRET` stable: it also encrypts enrolled Fuzz Secure secrets, so rotating it requires
administrators to reset affected users' Fuzz Secure enrollment. Admins can apply permanent or
time-limited bans with a reason; bans block authenticated API sessions until lifted or expired.

## Quick start

```powershell
npm install
npm run dev
```

## Windows desktop client

The website remains available, and the same interface can be installed as a Windows desktop client.
The installer creates the runtime folders under `%LOCALAPPDATA%\Fuzz` and stores local account files
under `userdata\<Telegram ID>`. Download `FuzzSetup.exe` from the website's **Download Fuzz Setup** link.
Android users can download the signed `Fuzz.apk` from the website; iPhone and iPad users can install
the web app from their browser's share/menu options.
The website is for browsing and purchasing; Windows games are launched from the desktop client's
`games\installed\<gameId>` shortcut.
Game archives are downloaded from the admin-configured HTTP(S) URL; Fuzz stores that URL, not the
archive bytes. Local installs support `.zip`, `.rar`, and `.7z` archives and let the user choose an
`.exe` or `.lnk` launcher. Web installs continue to create a Fuzz shortcut.

### Game results, presence, and Break Menu notes

Web games running inside Fuzz's game player can report a result to the parent window without
receiving the user's Fuzz token. Send a `postMessage` to the exact parent origin with this payload:

```js
window.parent.postMessage({
  type: 'fuzz:game-result',
  resultId: crypto.randomUUID(),
  score: 1200,
  outcome: 'win',
  durationSeconds: 240,
  details: { level: 3 },
}, 'https://fuzz-tau.vercel.app');
```

Fuzz validates the iframe origin and saves the result for the authenticated user through the Worker
API. `resultId` is an idempotency key; reuse it when retrying the same result. Scores are client
reported and are not anti-cheat verified. The game player also sends an authenticated presence
heartbeat every 30 seconds; the admin dashboard counts distinct users with a heartbeat in the last
90 seconds. New result, presence, and Telegram-note rate-limit tables are created by the Worker when
first needed.

The Break Menu Notepad remains local unless the user chooses **Send to Telegram** and confirms.
Delivery requires a linked Telegram ID, the configured Worker `BOT_TOKEN`, and that the user has
started the Fuzz bot. Console API replies use the selected `uz`, `ru`, or `en` language.

Vercel serves the web frontend. The Android APK is a WebView wrapper for that hosted site, so its
UI changes become available after the website is deployed; it does not contain a separate backend.
The Windows installer bundles the frontend build, while the Worker API must be deployed separately
with `wrangler deploy`. GitHub's `v*` release workflow rebuilds the Windows installer and Android
wrapper from the tagged source; publishing an APK signed for updates still requires the configured
Android signing secrets.

To run the desktop client locally, build the website first with `npm run build`, then run `npm run desktop`.
To produce `FuzzSetup.exe`, run these commands from PowerShell:

```powershell
New-Item -ItemType Directory -Force release-build\bin | Out-Null
go build -trimpath -ldflags "-s -w" -o release-build\bin\updater.exe .\desktop\updater\main.go
npm run desktop:dist
```

Pushing a `v*` tag builds the Windows installer, publishes a portable Windows ZIP containing
`Fuzz.exe`, and adds a signed Android APK when signing secrets are configured.

### Android release signing

The same `v*` tag workflow builds a minimal Android WebView app for `https://fuzz-tau.vercel.app/`,
signs the release APK when signing secrets are configured, and otherwise publishes a debug-signed
APK as `Fuzz.apk`. The debug-signed APK can be installed but cannot be updated with a later APK signed
by a different key; configure a persistent release keystore for updates. Update that URL in
`android/app/src/main/java/com/fuzz/client/MainActivity.kt` if the production website moves.
The APK wraps the hosted website; it does not bundle the website or replace its iOS PWA install flow.

### Mobile approval push notifications

Fuzz's installed browser PWA can receive desktop approval requests as system notifications. Generate
a VAPID key pair with `npm run generate:vapid` from `softBackend/my-backend`, configure the public key
as the Worker variable `VAPID_PUBLIC_KEY`, and configure the private key and a real contact URI
(`VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`, such as `mailto:security@example.com`) as Worker secrets or
variables. Never commit the private key. Users must install the website as a PWA, sign in on the phone,
and enable push notifications in Settings. The Android APK is a WebView wrapper and does not provide
this browser-PWA push subscription.

Before creating a release tag, create a private Android upload keystore and add these **repository
Actions secrets** under **Settings → Secrets and variables → Actions**:

- `ANDROID_KEYSTORE_BASE64`: the keystore file encoded as a single-line Base64 string.
- `ANDROID_KEYSTORE_PASSWORD`: the keystore password.
- `ANDROID_KEY_ALIAS`: the signing key alias.
- `ANDROID_KEY_PASSWORD`: the signing key password.

Keep a secure backup of the keystore and passwords and reuse the same key for every release; replacing
it prevents Android from installing future APKs as updates. Never commit the keystore or put its
values in workflow files. Create the keystore locally with `keytool -genkeypair`. In PowerShell, run
`[Convert]::ToBase64String([IO.File]::ReadAllBytes('.\fuzz-release-key.jks')) | Set-Clipboard`
to copy the Base64 value directly to the clipboard without printing it. Configure all four secrets
before pushing a semantic-version tag such as `vMAJOR.MINOR.PATCH` to include a signed Android APK. Without
those secrets, the release still publishes the Windows installer and portable Windows package.