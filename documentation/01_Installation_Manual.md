# Installation Manual

## A. Server (recommended: VPS with Docker) — see 02_VPS_Deployment_Guide.md

## B. Manual install (Windows/Linux server without Docker)
1. Install Node.js 22 and PostgreSQL 14+. Create DB `hrms` and user.
2. `npm ci && npm run build`
3. Environment (required in production):
   - `NODE_ENV=production`, `DATABASE_URL=postgres://user:pass@host:5432/hrms`
   - `JWT_SECRET` (≥32 random chars), `DATA_ENCRYPTION_KEY` (32 bytes base64: `openssl rand -base64 32`) — **back this key up offline**; without it encrypted bank/PAN/Aadhaar cannot be read.
   - `STORAGE_DIR` (uploaded bills, audio, logos), `PORT` (default 4000), `CORS_ORIGINS`
4. `node backend/dist/main.js` — migrations run automatically on start. Put it behind HTTPS (Nginx/IIS) and run as a service (systemd / NSSM).
5. Open `https://your-domain/setup/` → create Super Admin (your own password).

## C. First configuration (Super Admin)
1. **Branding & Themes** → upload logo, favicon, name, tagline; activate theme.
2. **Departments, Designations, Projects, Sites** (enter site GPS coordinates + geofence radius).
3. **Shifts & Hours** → create shifts. **Salary & Attendance Rules** → create the `default` attendance & salary policy (effective date, preview, approve).
4. **Leave & Holidays** → leave types (paid/unpaid, quota), holiday calendar, approval workflows. **System Settings** → map HR / Accountant / Company Head approvers.
5. **Employees** → add or import Excel; tick "Create app login" → one-time password shown once.
6. **Allowances**, **Asset Inventory**, **Voice & Ringtone Studio** as required.

## D. Windows desktop
Install `Shree Deshik HRMS_x64-setup.exe` → login screen → **Server connection** → enter `https://your-domain`.

## E. Android app
Install APK (or publish AAB on Play Store). Build with `--dart-define=API_URL=https://your-domain`; users can also change server under "Server settings" on login.
Employees log in with Employee ID (e.g. SDI-0012) + temporary password, then allow location (work hours only) and notifications.
