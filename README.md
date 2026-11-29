# SHREE DESHIK INFRA – Complete HRMS & Workforce ERP
**Your Future, Our Foundation**

One integrated repository: one PostgreSQL database, one NestJS API, one payroll engine – used by the Windows desktop admin, the web dashboard and the Android employee app.

## Try the live demo (GitHub Codespaces)
Open **https://codespaces.new/alextiwari/shree-deshik-hrms/tree/phase4-this-chat** → *Create codespace*. First start takes ~5–8 minutes (installs, builds, loads demo data); the admin web then opens on port 3000. Logins and notes: `.devcontainer/DEMO.md` (password `Demo#Pass2026`, demo data only).

## Delivered so far (tested)
- **Phase 1:** Modules 1, 2, 3, 4, 6, 7, 8 and the security base of 24.
- **Phase 2:** Modules 9, 10, 11, 12, notifications, dashboard, and the production **admin web** (Next.js) on the live API.
- **Phase 3:** Modules 13–18 (assets, allowances, advances, expenses, bills, payments, ledgers), 22 (tasks, performance, training) and 23 (recruitment, onboarding, documents, warnings, announcements, exit & Full & Final) – API, database and admin web screens.
- **Phase 4:** Modules 5 (GPS duty tracking, live map, routes), 19–20 (sounds, smart reminders), 21 (branding & theme builder), 24 (report centre, live dashboard, WebSocket notifications) – API, database, admin web. **Android app (Flutter) and Windows desktop (Tauri) source** with GitHub Actions builds for APK / AAB / installer – not compiled in this workspace (tools blocked), see `documentation/TEST_REPORT.md`.

Tests: 137/137 backend tests on a real PostgreSQL database + browser checks of the admin web (Phase 2: 22, Phase 3: 26, Phase 4: 17 – all passed) – `documentation/TEST_REPORT.md`. Screenshots: `documentation/screenshots/phase2-admin-web/`, `phase3-admin-web/`, `phase4-admin-web/`. Status of all 24 modules: `documentation/PHASE_PLAN_AND_STATUS.md`.

## Folders
| Folder | Contents |
|---|---|
| `backend/` | NestJS + TypeScript API (`src/modules/*`), scripts (migrate, create-admin, seed-demo – demo database only) |
| `database/migrations/` | PostgreSQL schema (append-only migrations, FKs, indexes, triggers) |
| `payroll-engine/` | shared attendance & salary engine (pure TypeScript) |
| `shared/` | role → permission map, approval workflow logic, leave duration rules |
| `tests/` | engine unit tests, end-to-end API tests, admin-web browser check |
| `admin-web/` | Next.js admin web (19 screens on the live API + employee self-service); `preview/` = approved clickable design preview |
| `deployment/` | Docker, Nginx (HTTPS), backup script, env template |
| `documentation/` | phase plan, API, deployment guide, test reports, preview screenshots |
| `android-app/` | Flutter employee app (punch + GPS duty tracking, leave, tasks, expenses with bill photos, payslips, assets, reminders & sounds) – `android-app/README.md` |
| `windows-desktop/` | Tauri 2 Windows app for Admin / HR / Accounts / Management – opens the same admin web |
| `.github/workflows/` | CI (tests, web build, Docker), Android APK + AAB, Windows .exe + .msi |
| `gps-services/`, `notification-engine/`, `audio-studio/`, `theme-builder/` | pointers to where each part lives in `backend/` and `admin-web/` |

## Quick start
See `documentation/DEPLOYMENT.md`. In short: `cd backend && npm ci && npm run migrate && npm run create-admin && npm run start:dev`.
