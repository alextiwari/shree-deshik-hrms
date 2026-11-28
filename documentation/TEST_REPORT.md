# Test report – Phase 4 (28 Nov 2026)

Environment: Node 22, NestJS 11, Next.js 15 / React 19, PostgreSQL 16 (real database, schema rebuilt from the migrations on every run), Chromium (Playwright). `npm audit`: 0 known vulnerabilities in backend and admin web (Next 14 → 15 and Nest 10 → 11 upgraded in this phase for security fixes).

- **Backend automated: 137 tests – 137 Passed, 0 Failed** (`TEST_REPORT_AUTOMATED.md` lists each one). Phase 4 adds 28 end-to-end tests (`tests/phase4.e2e.spec.ts`) and one regression test.
- **Admin web in a real browser: Phase 4 – 17/17 checks** (`screenshots/phase4-admin-web/`, script `tests/admin-web-phase4-browser-check.py`). Phase 2 (22/22) and Phase 3 (26/26) checks passed earlier.
- **Bugs found and fixed while testing:**
  - Punch-out failed (error 500) when neither punch had any flag – existed since Phase 1; fixed and covered by a test.
  - Excel export failed for reports whose title contains “/” (sheet-name rule) – fixed; every report is now exported in every format by a test.
  - Pop-up windows did not close with Esc; the sound-preference table hid “Reminders” on a second page – both fixed.
  - A test left a WebSocket open – fixed (test only).
- Also verified: `tsc` (backend + web), `next build` (26 pages), migrations on an empty database, demo seed of all Phase 1–4 data through the real API, the Android app's calls checked against the running API (field names and routes), GitHub workflow YAML and Tauri JSON parse.

| Area | Result | Evidence |
|---|---|---|
| Phase 1–3 (employees, attendance, rules, payroll, leave, approvals, payslips, assets, allowances, expenses, ledgers, tasks, HR lifecycle) | **Passed** | all earlier tests still pass unchanged |
| **GPS tracking (Module 5) – server** | **Passed** | session only between punch-in and punch-out; points outside the session rejected; low accuracy / mock / impossible jump flagged and not counted in distance; duplicates ignored; site visit from geofence; consent withdrawal stops tracking at once; max-hours cut-off |
| **Live map & route (Module 5) – web** | **Passed** | live over WebSocket, own team only for a site manager, stale shown as stale, route playback logged in the audit log, daily report |
| **Sounds (Module 19)** | **Passed** | upload with content check, licence note required, company → department → designation → employee resolution, personal choice, browser recording |
| **Reminders (Module 20)** | **Passed** | shift-based timing, skip when already punched in / off day / on leave, repeats, escalation to the manager, no duplicate sends (lock), delivery log, personal reminders |
| **Branding & themes (Module 21)** | **Passed** | draft → publish, contrast check blocks unreadable colours, one published theme per app, history and roll-back, public branding without login, no SVG uploads |
| **Reports (Module 24)** | **Passed** | 10 reports × screen / CSV / Excel / PDF, permission-filtered, formula-safe cells, every export audited; dashboard pending-decision counts |
| Live notifications (WebSocket) | **Passed** | bad token rejected; notification event reaches only its user |
| **Android app (Flutter)** | **Not tested** | source complete; Flutter / Android SDK are blocked in this workspace. Compiled, analysed and unit-tested by `.github/workflows/android.yml` |
| **APK / AAB** | **Not tested** | produced by GitHub Actions once the code is on GitHub |
| **Windows desktop (Tauri) / installer .exe + .msi** | **Not tested** | source complete; Windows build runs on GitHub (`windows.yml`) |
| GPS, reminders, sounds on real phones (battery saver, Do Not Disturb, phone restart) | **Not tested** | needs real devices – Phase 5 acceptance |
| Push notifications (Firebase) | **Not tested** | needs Firebase project & credentials |
| Docker image build & VPS deployment | **Not tested** | images can’t be pulled in this workspace; CI builds both images; staging VPS in Phase 5 |
| Map tiles | **Not tested here** | no internet in this workspace (map shows grey tiles); works with internet |

Production readiness: **not claimed.** See `PHASE_PLAN_AND_STATUS.md` for what remains.
