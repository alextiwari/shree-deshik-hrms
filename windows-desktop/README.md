# Windows Desktop (Admin / HR / Accounts / Management)

Tauri 2 shell around the **same** `admin-web` build — no separate data, no separate logic. It connects to the same backend API and PostgreSQL database as the web dashboard and the Android app.

Build on Windows (or via the GitHub Actions workflow `.github/workflows/build.yml`, job `windows`):

```powershell
# prerequisites: Node 20+, Rust (stable, MSVC), WebView2 (preinstalled on Windows 10/11)
cd admin-web; npm ci; npm run build
cd ..\windows-desktop; npm ci; npx tauri build
# → src-tauri\target\release\bundle\nsis\Shree Deshik HRMS_1.0.0_x64-setup.exe
# → src-tauri\target\release\bundle\msi\Shree Deshik HRMS_1.0.0_x64_en-US.msi
```

First launch: on the login screen click **Server connection** and enter your server URL (e.g. `https://hrms.shreedeshik.com`).
Code signing (recommended to avoid SmartScreen warnings): add a code-signing certificate to the Tauri config / CI secrets.
