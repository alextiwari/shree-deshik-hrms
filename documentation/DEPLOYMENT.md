# Installation & VPS deployment (Phase 1 backend)

## A. Developer machine
Requirements: Node.js 20, PostgreSQL 14+.
```bash
createdb sdi_hrms
cd backend && npm ci
export DATABASE_URL=postgres://USER:PASS@localhost:5432/sdi_hrms
export JWT_SECRET=$(openssl rand -hex 32)
export ENCRYPTION_KEY=$(openssl rand -base64 32)     # keep a safe copy
npm run migrate
ADMIN_LOGIN=owner ADMIN_PASSWORD='choose-a-strong-one-123' ADMIN_NAME='Owner Name' ADMIN_MOBILE=98xxxxxxxx npm run create-admin
npm run start:dev          # http://localhost:4000/api/v1/health
```
There is **no default administrator password**. The first Super Admin is created only with `create-admin`, which refuses to run twice.

## B. Tests
```bash
createdb sdi_hrms_test      # a separate, disposable database – the tests wipe it
cd backend && TEST_DATABASE_URL=postgres://USER:PASS@localhost:5432/sdi_hrms_test npm test
```
Results are written to `documentation/TEST_REPORT_AUTOMATED.md`.

## C. Ubuntu VPS (staging first – not straight to production)
1. Ubuntu 22.04/24.04, 2 vCPU / 4 GB RAM minimum. Install Docker + compose plugin; open ports 80/443 only.
2. Point a domain (e.g. `hrms.shreedeshikinfra.com`) to the server. Get a certificate:
   `sudo apt install certbot && sudo certbot certonly --standalone -d hrms.example.com`
3. Copy the repository to `/opt/sdi-hrms`. Edit `deployment/nginx.conf` (domain) and create `deployment/.env` from `.env.example` (all values required).
4. Start: `cd /opt/sdi-hrms/deployment && docker compose --env-file .env up -d --build`
5. First admin: `docker compose --env-file .env exec -e ADMIN_LOGIN=owner -e ADMIN_PASSWORD='…' -e ADMIN_NAME='…' -e ADMIN_MOBILE=… api node dist/backend/scripts/create-admin.js`
6. Backups: `crontab -e` → `30 1 * * * /opt/sdi-hrms/deployment/backup.sh >> /var/log/sdi-backup.log 2>&1`. Copy `/var/backups/sdi-hrms` off the server (e.g. rclone to Google Drive) and test a restore monthly:
   `docker compose exec -T db pg_restore -U $POSTGRES_USER -d $POSTGRES_DB --clean < db-YYYYMMDD-HHMM.dump`
7. Certificate renewal: `sudo certbot renew` (cron), then `docker compose restart nginx`.

Keep `ENCRYPTION_KEY` safe and backed up separately – without it encrypted bank account and PAN data cannot be read.

## Admin web (Phase 2)
```
cd admin-web && npm ci && npm run build
API_INTERNAL_URL=http://localhost:4000 npm start        # http://localhost:3000
```
The web app calls `/api/v1/*` on its own address and forwards it to the API, so one HTTPS domain serves both (Nginx → Next.js → API).

## Demo / training database (never production)
```
createdb sdi_hrms_demo
cd backend && DATABASE_URL=postgres://…/sdi_hrms_demo npm run migrate
# start the API on that database, then:
DATABASE_URL=postgres://…/sdi_hrms_demo API_URL=http://localhost:4000 npm run seed:demo
```
Loads 9 people marked “(DEMO)”, shifts, rules, leave types, workflows, sample requests, assets, allowances, an advance, expense claims with demo receipts, tasks, a job opening with candidates, announcements, a resignation, and an approved payroll. Logins: owner, hr, accounts, vikram, rahul, suresh, kiran, priya, neha – password `Demo#Pass2026`. The script refuses to run with `NODE_ENV=production` or on a database that already has users.

## Phase 4 notes
- **WebSockets:** Nginx forwards `/api/v1/live/` with the `Upgrade` headers (already in `nginx.conf`). Keep it if you change the proxy.
- **Reminder scheduler** runs inside the API every minute. With several API containers it is still safe (PostgreSQL advisory lock) – but `DISABLE_SCHEDULER=1` lets you run it on one container only.
- **GPS retention** clean-up runs with the scheduler (default 90 days, editable in GPS settings).
- **Map tiles** come from OpenStreetMap (internet needed in the office browser; follow their usage policy or switch provider for heavy use).
- **Push to phones (optional):** set `FCM_PROJECT_ID` and the service-account access on the server and the `FIREBASE_*` secrets for the Android build. Without them reminders still work from the phone's own schedule, and in-app notifications work.

## Building the apps (GitHub Actions)
Push the repository to a **private** GitHub repository. Three workflows run:
| Workflow | Produces | Secrets |
|---|---|---|
| `ci.yml` | backend tests on PostgreSQL 16, admin web build, both Docker images | none |
| `android.yml` | `app-release.apk`, `app-release.aab`, `app-debug.apk`, permission list | `API_BASE_URL`; signing: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` (without them: debug-key signed, testing only); optional `FIREBASE_*` |
| `windows.yml` | `Shree Deshik HRMS_0.4.0_x64-setup.exe`, `.msi` | none (code signing optional) |
Download from the run's **Artifacts** section. Create a signing key once: `keytool -genkey -v -keystore release.jks -keyalg RSA -keysize 2048 -validity 10000 -alias sdi` then `base64 -w0 release.jks` → secret. **Keep the keystore safe – Play Store updates are impossible without it.**

Install first on a **staging** server and test phones – not directly on production.
