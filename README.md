# Fuzz — PC Gaming Platform

Professional PC gaming platform inspired by Steam. Built with React + Vite.

## Account security

Fuzz Secure uses six-digit TOTP codes that refresh every 30 seconds. Users enroll with the QR
code shown at sign-in, using an authenticator app or the Fuzz phone QR scanner. Keep the backend
`JWT_SECRET` stable: it also encrypts enrolled Fuzz Secure secrets, so rotating it requires
administrators to reset affected users' Fuzz Secure enrollment. Admins can apply permanent or
time-limited bans with a reason; bans block authenticated API sessions until lifted or expired.

## Quick start

```powershell

## Windows desktop client

The website remains available, and the same interface can be installed as a Windows desktop client.
The installer creates the runtime folders under `%LOCALAPPDATA%\Fuzz` and stores local account files
under `userdata\<Telegram ID>`. Download `FuzzSetup.exe` from the website's **Download Fuzz Setup** link.
Mobile browsers offer the installable web app instead of the Windows installer.
The website is for browsing and purchasing; Windows games are launched from the desktop client's
`games\installed\<gameId>` shortcut.

To run the desktop client locally, build the website first with `npm run build`, then run `npm run desktop`.
To produce `FuzzSetup.exe`, run these commands from PowerShell:

```powershell
New-Item -ItemType Directory -Force release-build\bin | Out-Null
go build -trimpath -ldflags "-s -w" -o release-build\bin\updater.exe .\desktop\updater\main.go
npm run desktop:dist
```

Pushing a `v*` tag builds the installer and publishes it as a GitHub Release asset for the website's
download link.powershell
cd D:\webWorld\fuzz
npm install
npm run dev