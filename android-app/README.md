# SDI Workforce – Android employee app (Flutter)

Talks to the **same API and database** as the admin web and the Windows app (`/api/v1`): one employee database, one salary engine, one approval system.

## What it does
| Area | Screens |
|---|---|
| Attendance (Modules 4–5) | Punch in / out with GPS + selfie (consent screen first), duty tracking while punched in (visible notification, stops at punch-out), month calendar, correction request |
| Leave (10–12) | Balances, apply (full / half / several days / hours / permission) with document photo, emergency leave in one tap, cancel; managers approve / reject |
| Tasks (22) | My tasks, progress with photos, mark done; managers approve or send back |
| Money (9, 15–18) | Expense claims with bill photos (camera / gallery), payslip PDF download |
| Assets (13–14) | Items issued to me, acknowledge receipt |
| Alerts (19–20) | Reminders scheduled on the phone for 7 days (offline), chosen sounds, push messages when Firebase is configured, delivery report back to HR |
| Branding (21) | Logo, colours, light/dark from the theme published in the admin web |

## Build (GitHub Actions – `.github/workflows/android.yml`)
The workflow pins Flutter, runs `flutter create --platforms=android` to generate the standard Android project, applies `tool/patch_android.py` (permissions, app id `com.shreedeshikinfra.workforce`, minSdk 23, signing, icons), then runs `flutter analyze`, `flutter test`, and builds the **APK** and **AAB**.

Secrets (Settings → Secrets → Actions):
- `API_BASE_URL` – e.g. `https://hrms.yourdomain.in` (can also be typed on first start)
- `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` – release signing. **Without them the APK/AAB are signed with a temporary debug key: fine for testing, not accepted by Google Play.**
- optional push: `FIREBASE_API_KEY`, `FIREBASE_APP_ID`, `FIREBASE_SENDER_ID`, `FIREBASE_PROJECT_ID` (and on the server `FCM_PROJECT_ID` + an access token).

Local build: `flutter create --platforms=android --org com.shreedeshikinfra --project-name sdi_workforce . && python3 tool/patch_android.py && flutter build apk --release --dart-define=API_BASE_URL=https://…`

## Honest limits
- Tracking runs while the app’s duty service is alive. If Android kills it (some phone makers’ battery savers) or the phone is off / offline, the admin map shows the person as **stale** – positions are never invented. Ask staff to set battery to “Unrestricted” for this app.
- Reminders use inexact alarms (no special permission) – they can arrive a few minutes late; Do Not Disturb and notification settings still apply.
- Custom sounds play while the app or the duty service is running; otherwise Android plays the phone’s default notification sound.
- Release builds are HTTPS-only; debug builds also allow plain http for a test server.
- This code was written without a local Flutter toolchain (blocked in the build workspace); it is compiled, analysed and tested by the GitHub workflow.
