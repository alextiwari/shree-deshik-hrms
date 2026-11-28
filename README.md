# Shree Deshik Infra — HRMS & Workforce ERP
**YOUR FUTURE, OUR FOUNDATION** · Version 1.0.0-preview (for layout & flow approval)

One integrated system: **one PostgreSQL database, one salary engine, one approval system** used by
- `admin-web/` — Next.js admin dashboard (browser) **and** the UI bundled in the Windows app
- `windows-desktop/` — Tauri Windows app (Admin, HR, Accountant, Management)
- `android-app/` — Flutter employee app (calls the same `/api/me/*` endpoints as the mobile web preview at `/m/`)
- `backend/` — NestJS REST + WebSocket API (all 24 modules)

```
database/migrations   SQL schema (60+ tables, FKs, indexes, payroll-lock trigger) + base configuration
payroll-engine/       attendance rules + salary calculation (pure, unit-tested)
gps-services/         geofence, route distance, freshness, site visits
notification-engine/  smart reminder scheduling, sound resolution
theme-builder/        palette validation, contrast, CSS / Flutter colours
audio-studio/         audio validation, offline-cache manifest
shared/               roles & permissions
deployment/           Dockerfile, docker-compose, Nginx HTTPS, nightly backups
tests/                E2E workflow tests, reports, dev helpers
documentation/        manuals, API docs, test report, traceability, screenshots
```

## Quick start (local preview)
```bash
npm ci
npm run build                                   # libraries + API + admin web
export DATABASE_URL=postgres://hrms:hrms@127.0.0.1:5432/hrms STORAGE_DIR=./storage
DEMO_PASSWORD='ChooseDemoPass123' node backend/dist/cli/seed-demo.js   # optional demo data (dev only)
node backend/dist/main.js                       # → http://localhost:4000  (admin)  ·  http://localhost:4000/m/ (employee app)
npm run test:unit && DEMO_PASSWORD=... npm run test:e2e
```
No default admin password exists: on an empty database open `/setup/` (or `node backend/dist/cli/create-admin.js you@company.com "Name"`).

Read first: `documentation/09_Limitations_and_Pending_Items.md` and `documentation/07_Automated_Test_Report.md`.
