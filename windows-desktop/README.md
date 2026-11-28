# Shree Deshik HRMS – Windows desktop (Tauri 2)

A small native Windows app (Edge WebView2) that opens the company's admin web. It is **not a second system**: it uses the same server, database, logins, roles and approvals as the browser and the Android app.

- First start: enter the server address (e.g. `https://hrms.yourcompany.in`); it is remembered. “Change server” appears for 2 seconds on every start (to point the app at a different server).
- The remote admin web runs without any Tauri permissions – it cannot touch files or run commands on the PC.
- Excel / PDF exports download through the normal WebView2 download bar.

## Build
GitHub Actions (`.github/workflows/windows.yml`, runs on `windows-latest`) produces:
- `Shree Deshik HRMS_0.4.0_x64-setup.exe` (NSIS installer, per-user, no admin rights needed)
- `Shree Deshik HRMS_0.4.0_x64_en-US.msi` (for IT deployment)

Locally on Windows: install Rust + Node 20, then `npm ci && npm run build` in this folder.

The installers are **not code-signed** unless you add a certificate (Windows SmartScreen will warn “unknown publisher”). Add `WINDOWS_CERTIFICATE` / `WINDOWS_CERTIFICATE_PASSWORD` secrets and the signing step in the workflow when you have one.
