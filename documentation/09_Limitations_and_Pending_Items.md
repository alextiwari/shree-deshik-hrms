# Limitations, Pending Credentials & What Is Not Yet Verified

| # | Item | Status | What is needed |
|---|---|---|---|
| 1 | **Android APK / AAB** | Source complete (`android-app/`), **not compiled** here — Flutter & Android SDK downloads are blocked in the build sandbox | Run GitHub Actions job `android` (provided) or `tool/setup_android.sh && flutter build apk/appbundle` on a PC with Flutter 3.24. Expect a first-compile fix pass. Play Store needs your upload keystore. |
| 2 | **Windows installer (.exe/.msi)** | Tauri project complete, **not built** (needs Windows + Rust) | GitHub Actions job `windows`, or build on any Windows 10/11 PC (see `windows-desktop/README.md`). Code-signing certificate recommended. |
| 3 | Push notifications (FCM) | In-app + realtime (WebSocket) notifications work; Android local reminders implemented; FCM push **not wired** | Firebase project + `google-services.json` + server key |
| 4 | Map tiles | OpenStreetMap tiles (no key). Could not load inside sandbox (screenshots show plain map background) — will load on a normal network | Optional Google Maps API key if preferred |
| 5 | Background GPS on real phones | Implemented as consent-based foreground service; not tested on devices. Android battery optimisation / OEM restrictions can pause updates — map shows stale honestly | Device testing on your field staff's phones |
| 6 | Alarms / ringtones | Notification sounds via OS channels; **no guaranteed alarm or call-style ringing** (OS restrictions, by design) | — |
| 7 | iOS app | Flutter code is cross-platform but iOS was not configured/tested | Mac + Apple developer account |
| 8 | Docker production stack | Dockerfile/compose/nginx/backup written, **not executed** here (no Docker daemon) | First deploy on VPS following guide |
| 9 | Statutory compliance | PF/ESI/PT/OT/deduction-cap are configurable with sensible defaults + warnings; not legal advice | Confirm rates & rules with your CA / labour consultant |
| 10 | Licensed sound library downloads | Library, licence notes, upload, record, offline-cache manifest done; no third-party sound store integration | Your licensed sound pack / provider |
| 11 | Email/SMS | Not included (temporary passwords shown once to admin) | SMTP / SMS gateway if wanted |
| 12 | Demo data | Fictional people with your project names; seeder refuses to run in production | Production starts empty: create Super Admin at `/setup` |
