# Fuzz — PC Gaming Platform

Professional PC gaming platform built with React + Vite.

## Account security

Fuzz Secure uses six-digit TOTP codes that refresh every 30 seconds. Users enroll with the QR
code shown at sign-in, using an authenticator app. Keep the backend
`JWT_SECRET` stable: it also encrypts enrolled Fuzz Secure secrets, so rotating it requires
administrators to reset affected users' Fuzz Secure enrollment. Admins can apply permanent or
time-limited bans with a reason; bans block authenticated API sessions until lifted or expired.

## Web game integration

The Fuzz game-player iframe bridge accepts multiplayer requests only from the loaded game's
origin and never exposes the Fuzz bearer token to that iframe. **Admin → Multiplayer backends**
stores the external backend URL for a game. The `backend:url` bridge action returns that URL to
the game; game-owned CRUD, rooms, matchmaking, and live state are handled by that external backend,
not by Fuzz. The backend URL must not contain credentials or secret keys. Legacy Fuzz room APIs
remain available for compatibility. Battle Face can keep its single-player mode available when its
own backend is offline.
Battle Face can request owned skins with `{ "type": "fuzz:multiplayer:request", "requestId": "...",
"action": "inventory:skins" }`; the response contains the authenticated user's display name, stable
nine-digit game ID, and owned skin folder IDs (no email, token, or balance). Marketplace skin
submissions must select a game and provide its exact `skins/` folder name, a 3D model, and a valid
JSON file (each up to 10 MB). Large skin files are stored in D1 chunks to stay within D1's 2 MB
per-row limit. The authenticated Fuzz session determines ownership; the response includes that
user's display name, a stable nine-digit game ID, and owned skin IDs, and is cached for up to 60 seconds.
The response data shape is `{ "user": { "id": "123456789", "name": "Player" },
"skins": [{ "id": "firedancer" }] }`. Legacy skin listings without a folder ID are not returned.
Every Fuzz account also has a unique, randomly assigned nine-digit `fuzz_id`. The internal database
primary key remains separate; only a super admin can edit a Fuzz ID.

## Reseller API

The reseller HTTP API, key lifecycle, idempotency requirements, status codes, and provider
configuration are documented in
[softBackend/my-backend/RESELLER_API.md](./softBackend/my-backend/RESELLER_API.md). Orders are not
accepted or charged while a real top-up provider is unconfigured.

The existing production database has legacy migration names that do not match this checkout.
Apply only the additive game-session migration rather than replaying unrelated historical migrations:

```powershell
cd softBackend/my-backend
npx wrangler d1 execute fuzz-db --remote --file migrations/0004_game_sessions.sql
npx wrangler deploy --keep-vars
```

Backend changes pushed to `main` are deployed by the `Deploy backend Worker` GitHub Actions
workflow. It requires the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository
secrets. The workflow deploys the Worker while preserving existing Worker variables; it does
not run D1 migrations.

### Fuzz AI

Fuzz AI is available to authenticated administrators and custom roles granted `use_ai`. It uses
the Cloudflare Workers AI binding configured in `softBackend/my-backend/wrangler.jsonc` and can
read or propose changes through registered admin API routes allowed by the actor's existing role
permissions. GET requests use the existing route handlers; every POST, PUT, PATCH, and DELETE is
shown as a proposal and requires explicit confirmation. GET routes that also perform cleanup
(`/admin/users`, `/admin/events`, and `/admin/promocodes`) likewise require confirmation. The
existing API handlers still enforce their own permission, validation, and target-user checks.
Authorized user managers and dashboard viewers get exact account, regular-user, and recent-activity
counts directly from the database, without loading the user list.
Passwords, tokens, API secrets, contact details, and balances are not returned to the model, and
secret fields are rejected in AI-generated request bodies. Payment-method API credentials must be
managed in the admin panel. Wallet credits still require super-admin confirmation. Local game-file
removal is available only in Fuzz Desktop and does not remove account ownership or installations
outside Fuzz.

Fuzz enforces its own limit of **10,000 AI chat requests per UTC day** in D1 before calling Workers
AI; it resets at 00:00 UTC. This application limit is separate from Cloudflare's plan or provider
usage limits, which may be different. Provider limits are reported without assuming a plan allowance
or switching models. The AI usage and pending-action tables are created automatically in D1 and
do not require a migration.

`BOT_TOKEN` is an existing Worker secret used for the explicitly confirmed Break Menu
Notepad-to-Telegram action; keep it in Cloudflare Worker secrets and never in Vite environment
variables or the repository. Telegram sends are limited to one per account every 30 seconds.
Game-session `score` and outcome are client-reported telemetry, not anti-cheat-verified results.
Active-player counts use distinct authenticated users with a heartbeat in the last 90 seconds;
this is not a historical player count. Offline sessions remain local and are not represented as
server-confirmed statistics.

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

To run the desktop client locally, build the website first with `npm run build`, then run `npm run desktop`.
To produce `FuzzSetup.exe`, run these commands from PowerShell:

```powershell
New-Item -ItemType Directory -Force release-build\bin | Out-Null
go build -trimpath -ldflags "-s -w" -o release-build\bin\updater.exe .\desktop\updater\main.go
npm run desktop:dist
```

Pushing a `v*` tag builds the Windows installer and Android APK in parallel, then publishes both
with the release. The Android APK version is synchronized to `package.json`.

### Android release signing

The same `v*` tag workflow builds a mobile Android WebView app for `https://fuzz-tau.vercel.app/`,
signs the release APK when signing secrets are configured, and otherwise publishes a debug-signed
APK as `Fuzz.apk`. A debug-signed APK can be installed but cannot be updated by an APK signed with
a different key; configure a persistent release keystore for reliable app updates. Update that URL in
`android/app/src/main/java/com/fuzz/client/MainActivity.kt` if the production website moves.
The APK wraps the hosted website; it does not bundle the website or replace its iOS PWA install flow.
The Android shell uses a branded loading screen, page-load progress, localized offline recovery, and
the device's safe-area insets while keeping web content and navigation inside the trusted Fuzz site.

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