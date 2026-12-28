# SDI HRMS – Handover for the next developer / AI assistant

Read this whole file before changing anything. It is the single source of truth for how this project is built, updated and what the owner has decided.

Owner: **Anjanilal "Alex" Tiwari**, Manager, Shree Deshik Infra (Vapi, Gujarat). Not a programmer. Speaks Hindi / Hinglish.
**Always explain to him in simple Hindi, step by step**, tell him exactly which button to press, and never ask him to edit code or run commands except the few listed in §6.

---

## 1. What the product is

| Part | Folder | Tech | Where it runs |
|---|---|---|---|
| API (all business logic) | `backend/` | NestJS 10, TypeScript, raw SQL (PostgreSQL 16) | Docker on Hostinger VPS, `/opt/sdi-hrms`, https://sdihrms.com/api |
| Admin website (+ employee web for iPhone) | `admin-web/` | Next.js 14 static export | served by the API container at https://sdihrms.com |
| Android employee/manager app | `android-app/` | Flutter 3.27.4 | APK from GitHub Releases, self-updates |
| Windows desktop | `windows-desktop/` | Tauri wrapper of the website | built by CI |
| Shared rules / engines | `shared/`, `payroll-engine/`, `gps-services/`, `notification-engine/`, `theme-builder/`, `audio-studio/` | TS libraries | used by backend |
| Database changes | `database/migrations/NNN_*.sql` | applied automatically on API start, in order | |
| Tests | `tests/e2e/*.test.mjs` (API end-to-end), unit tests in each library | | CI + locally |
| Docs | `documentation/` (manuals, API, leave module, limitations) | | |

npm workspaces monorepo. Node 20.

## 2. How a change reaches the company (IMPORTANT)

1. Commit and push to **`main`** on GitHub `alextiwari/shree-deshik-hrms`.
2. GitHub Actions (`.github/workflows/build.yml`) runs: unit tests → build → **all e2e tests against a real Postgres** → builds the Android APK (version `1.1.<run_number>`) → publishes a GitHub Release `v1.0.0-preview.<run_number>`.
   There is **no local Flutter** in most AI sandboxes: CI is the only Dart compile check. After pushing, check the run; if it fails, read the job log (`gh api repos/alextiwari/shree-deshik-hrms/actions/jobs/<id>/logs`, search for ` error •`) and fix.
3. The server updates itself with `deployment/auto-update.sh`: every night at 02:15 and within 5 minutes when the Super Admin presses **Settings → Updates → Update now** on the website. It backs up, pulls `main`, rebuilds, health-checks, rolls back on failure, and downloads the newest APK so phones get the "Update" popup.
4. Website version and app version are both shown as `v1.1.N` (Settings → Updates). They should match after an update.

So after every finished change tell Alex: *"Website par Settings → Updates → Update now dabaiye, phir mobile app update kijiye."*

## 3. Rules for changing code

- **Never edit an existing migration.** Add a new file with the next number (latest: `064_project_engine.sql`). Migrations must be safe to run on the live data (use `IF NOT EXISTS`, `ON CONFLICT`, guarded UPDATEs).
- Project categories, unit fields, pricing modes (fixed / rate / hybrid / formula), inventory codes and the stacking plan: read `documentation/PROJECT_ENGINE.md` first. `crm_units.rate` stays the base price; a fixed price is never recalculated from area.
- System roles are refilled from `shared/src/index.ts` only when a role's permissions are empty; migrations that add permissions must use `WHERE cardinality(permissions) > 0`.
- Effective permissions = role ∪ user grants − user revokes. Check permissions on the **server** for every endpoint (`@Perm(...)`, `scopeFilter`). The app/website only hides buttons.
- Add or extend an e2e test for every feature (`tests/e2e/workflows.test.mjs`, `zz-leave-management.test.mjs`). `npm run test:e2e` must stay green. Local run: start Postgres, `node backend/dist/cli/seed-demo.js` (DEMO_PASSWORD), start `node backend/dist/main.js`, then `npm run test:e2e`.
- Sensitive data: Aadhaar, PAN, bank account are stored **encrypted** (`*_enc`, `core/crypto.ts`), shown masked unless the user has `employees.sensitive`. Never log them, never send them to any outside AI.
- Times are India time (IST, `Asia/Kolkata`). Use `istDate()` and `AT TIME ZONE 'Asia/Kolkata'`, never `+ interval '330 minutes'`.
- Languages: the app and the website must show **English when English is chosen and Hindi when Hindi is chosen** (also Gujarati in the app).
  - App: wrap every visible text with `L.t('…')` and add it to `android-app/lib/core/lang.dart` (`_m` labels, `_h` Hindi→en/gu, `_e` English→hi/gu). No duplicate keys inside one map (compile error).
  - Website: DOM translator `admin-web/lib/i18n.ts` + `lib/i18n-dict.json` (`en_hi`, `hi_en`; `{n}` = any number).
- Android 15 is edge-to-edge: the app has a global bottom SafeArea in `main.dart`. Buttons in `ListTile.trailing` must have a fixed `SizedBox` width (the theme makes buttons full-width).
- Tests must not depend on the calendar day: pick dates relative to today (`tests/e2e/_dates.mjs`, `workDay` / `freeDay` / `ensureBal` in the leave test), skip holidays, and grant next year's balance (HR adjust) when a date falls in next year. To check other days locally, run the server, seed and tests under `faketime -f "+<seconds>s"` (Postgres too, `TZ=UTC`). The demo seed credits CL/SL/EL for every year from 2026 to the current year and adds the fixed national holidays for those years (live server: the January year-opening job does this). Checked with faketime (Postgres, seed, API and tests all shifted, `FAKETIME=+Nd FAKETIME_DISABLE_SHM=1`): 17/25/31 Dec 2026, 1/4/26 Jan, Mar, Jul, 31 Dec 2027 and Jun 2028 all green. Past fixed dates (Oct/Nov 2026 payroll, year-end 2026 test) stay valid because they are in the past.
- Commit messages: clear English summary of what changed for the user.

## 4. Decisions the owner has made (do not change without asking him)

- Company: Founder **Vipul Rathod**, Director **Nikesh Ransinh**, Accountant **Ajay Moriya**, Manager **Anjanilal (Alex) Tiwari**. Projects: Divine Enclave (Sanjan), Shree Deshik Industrial Park (Kuchrva, Vapi), Ayodhya Villa (Namdha, Vapi), Rukhmani Heights (Daman).
- Designation level: **smaller number = more senior** (Founder 1 … Peon/Driver 6). Tasks can be given only downward / same level.
- Office time: everyone **10:00–19:00 with 30 min grace**; **Ramesh bhai and Bhavin bhai 09:30–19:00, no grace** (shifts "Office 10–7" and "Office 9:30–7 (no grace)").
- Phone rings **10 minutes before** shift start and **at** shift start (keeps ringing until punch-in or dismiss); punch-out alarm at the person's shift end.
- **Late beyond grace → reason required before punch-in. Leaving before shift end → reason required. Overtime counts only if the employee gives a reason** after shift end ("Still working"); otherwise reminders to punch out. Settings key `punch_out_reminder`.
- Shree greets by name and time of day after punch in/out, in the app language.
- Every sound event has its own tone (`android-app/tool/make_tones.py` generates them).
- Who sees Aadhaar / family / insurance / medical notes: Super Admin, Admin, Founder, Director, HR, Accountant. Employees see and **edit their own** details (HR and Accountant are notified when bank / PAN / Aadhaar change).
- Login with email, Employee ID, mobile, full name, first name or nickname (+ fingerprint). Forgot password → 6-digit code by **email** (Settings → Email, Hostinger mailbox). SMS / WhatsApp codes not chosen yet.
- Birthdays: day before at 9:00 to Founder, Director, HR, Admin, Accountant; on the day a wish to the person + "today is X's birthday" to everyone + card in the app.
- **Shree assistant must stay free**: rule-based, no paid AI API (owner refused paid ChatGPT API). Shree work commands always show a summary and wait for "yes" before doing anything (`backend/src/modules/shree-actions.ts`, `assistant.ts`).
- iPhone: website "Add to Home Screen" for now (only ~2 iPhone users). Native iOS app only if he buys an Apple Developer account.
- Security: never ask him to paste passwords, API keys or `.env` in chat. Keep the repo public for now. Keystore base64 is secret.

## 5. Where things are (backend modules)

`backend/src/modules/`: `auth` (login, codes, nickname), `employees`, `people` (family, insurance import & PDFs, birthdays, mail settings), `attendance` (punch, schedule, late/early/overtime reasons), `calc` (day evaluation for payroll), `leave` + `leave-engine` (Gujarat policy: CL/SL 7, EL 240/20/63, comp-off, LWP, approvals), `payroll`, `expenses`, `selfservice` (advance, complaints, policies, urgent), `tasks`, `team`, `frontdesk` (meetings, reception, owner screen), `operations` (purchase, suppliers, contractors, vehicles, site checks, progress, drawings), `assistant` + `shree-actions` (Shree), `security`, `studio` (sounds), `updates` (versions, Update now), `whatsapp`, `materials`, `assets`, `work` (work logs), `masters` (shifts, sites, projects…), `dashboard`, `leave-reports`. GPS tracking lives in `attendance` + `gps-services/`.
Android screens: `android-app/lib/screens/` (`home.dart` punch flow, `shree.dart`, `leave.dart`, `tasks.dart`, `owner.dart`, `sitework.dart`, `mydetails.dart`, `permissions.dart`, `money.dart`, `more.dart`, `admin.dart`, …), core in `lib/core/` (`api.dart`, `reminders.dart` alarms, `greet.dart`, `lang.dart`).

## 5b. Sales CRM and many roles per person (added Dec 2026)

- **Many roles per person:** `users.role_id` is the main role; `user_extra_roles` adds more roles. Rights = main role ∪ extra roles ∪ grants − revokes (`core/auth.ts`). Website: Users → *More roles*. API: `PUT /users/:id/extra-roles`.
- **New roles:** Sales Manager (all leads, assign, inventory manage), Sales Executive (own leads, bookings), Telecaller (own leads + calling queue). Accountant also gets bookings + receipts. Permissions `crm.*` in `shared/src/index.ts`.
- **Backend:** `backend/src/modules/crm.ts` (`CrmController`, `CrmCore` timer for follow-up / visit reminders and hold expiry, `CrmPublicController` for the website form and Meta webhooks). Tables in `017_sales_crm.sql` (`crm_leads` unique on last 10 digits of mobile, `crm_activities`, `crm_visits`, `crm_calls`, `crm_units`, `crm_bookings`, `crm_receipts`, `crm_partners`).
- **Lead sources:** website enquiry page `/api/public/crm/form/<key>` and POST `/api/public/crm/lead/<key>`; Facebook / Instagram Lead Ads and WhatsApp Cloud API through `/api/public/crm/meta-webhook` (verify token + optional app secret signature) and "Fetch leads now"; Excel / CSV import. Tokens are stored encrypted in setting `crm_sources` – the owner pastes them only on the website (Sales CRM → Lead sources).
- **Website:** `admin-web/app/crm/*` pages, components in `admin-web/components/Crm.tsx`. **App:** `android-app/lib/screens/crm.dart`, a "Sales" tab shown only when the person has `crm.*` rights.
- **Post-sales (018):** payment plans (`crm_payment_plans`, stages due on booking / after N days / when a construction stage is marked done) → `crm_booking_schedule` per booking; receipts are allocated to the earliest-due instalment (`crm-lib.ts scheduleOf`). *Inventory → Projects & units setup → Construction stages → Done* raises the demand to every buyer. Daily job (`CrmDaily`, 10:00 IST) demands date-based instalments and reminds late payers (1/7/15 days) – buyer, sales person, Accountant.
- **Projects 3D & site plans (019):** `projects.site_plan` (kind layout/tower, aspect, amenities with boxes, roads), `projects.sale_info` (address, developer, amenities…), logo/cover/plan/brochure files (file purpose `project`, readable by sales, partners and buyers). `crm_units.shape` = [x1,y1,x2,y2] on a 0–1000 wide plan; `category`, `carpet_sqft`, `saleable_sqft`, `block`. API in `crm-plan.ts`. Website *Sales CRM → Projects 3D & site plan*: 3D view generated from the shapes, the real layout image with coloured units, building view by floors. *Set up from brochure / layout* reads a PDF **in the browser** (pdf.js 4.10.38, vendored as `admin-web/public/pdf.min.js` + `pdf.worker.min.js`, Apache-2.0): pages, amenities, address/RERA/contacts, area tables and unit numbers (only when the PDF has real text) → editor to draw/repeat/adjust boxes → save. Saving never changes unit status or bookings. Ready-made data in `admin-web/lib/plan-templates.ts`: Ayodhya Villa layout (brochure page 7) and Rukhmani Heights (Drive sheet, 63 units, no customer data). App: Inventory → *Site plan*.
- **Full New Lead form:** extra customer details go to `crm_leads.details` (only known keys, see `leadDetails()` in crm.ts).
- **Shree + Gemini (optional, free plan):** *Settings → Shree (Gemini)*: Google key (stored encrypted, never shown), model, daily limit, test button. Rules answer first; only unknown sentences go to Gemini (`shree-ai.ts`), after masking PAN / Aadhaar-like / bank / phone / email (`redact()`). Gemini returns JSON: rewrite to a Shree command, date-wise attendance, someone's tasks (only own team), or a general answer. Company data always from our DB with the asker's rights. `GEMINI_BASE` env points tests at a fake Gemini. Date/time questions are answered without AI.
- **Shree:** draggable श्री button (position kept on the phone), long-press = "Hello Shree" on/off (listens only while the app is open; off by default); voice = phone's free TTS, woman's voice chosen automatically, changeable in *Me → Shree's voice* (`core/voice.dart`). Attendance reminder channels now vibrate (`_v4` channel ids – Android channels cannot be changed once created).
- **Outside logins:** roles `channel_partner` (`partner.portal`) and `customer` (`customer.portal`) – log in with mobile (`users.login_phone`), no employee profile. Website: `/portal/` (`components/Crm2.tsx`); app: `screens/crm_portal.dart` (Shell switches to `PartnerApp` / `CustomerApp`). Staff create logins from Booking → Buyer login and Partners → partner → Create login; the one-time password is sent to that person's own WhatsApp. A buyer login is made automatically on booking (tick box).
- Tests: `tests/e2e/crm.test.mjs`, `tests/e2e/crm-portal.test.mjs`.

## 6. Things only the owner can do (tell him in Hindi)

- Press **Update now** (Settings → Updates) after each change; update the app on phones.
- Insurance & family data: **Employees → Insurance & family import** (Excel, then all policy PDFs together).
- Email for password codes: create `noreply@sdihrms.com` in Hostinger hPanel → Emails, enter it in **Settings → Email**, press *Send test email*.
- One-time leave setup: each employee's *Staff category*; Leave Management → Approval hierarchy.

## 7. Still to do (ask the owner which first)

- Shree by voice: reception visitor entry, announcements to everyone.
- WhatsApp payslip, shift roster UI, overtime approval screen, document-expiry alerts, Excel login import, monthly rating, incentive/bonus, full & final settlement.
- Owner: face match on selfie, site-wise labour cost, full daily summary, petty cash, project cost.
- CRM next: quotation / demand-letter PDFs, online payment (UPI gateway), Shree voice commands for leads, 99acres / MagicBricks direct API, SMS / WhatsApp API sending of demands.
- Security: Google Drive backup, new-phone login alert. Notification settings, e-sign, PF/ESI/TDS.
- Home-screen widget, photo crop, monthly owner report PDF.
- See also `documentation/09_Limitations_and_Pending_Items.md`.

## Lead channels + create units by type (Dec 2026)
- Sales CRM → Lead sources → "All lead channels": dropdown of platforms (99acres, MagicBricks, Housing.com, NoBroker, Square Yards, PropTiger, JustDial, Google Ads, Google My Business, YouTube, LinkedIn, Instagram …). Each stores link + key (encrypted, never returned) in crm source settings `connections[]`. API: PUT crm/sources/connections, POST crm/sources/connections/:id/remove. Each channel gets a webhook `public/crm/lead/<key>?source=<Platform>` and a form link `?src=<Platform>`.
- Projects 3D & site plan → Set up → "Create units by type": building (block, floors from–to, flats per floor with 1–5 BHK/Studio/Penthouse + carpet/saleable, shops per floor on ground/first), row houses (count/prefix/BHK/area), plots (count or pasted area list). Uses PUT crm/projects/:id/plan/units (status/bookings untouched).

## Call → follow-up, WhatsApp kit (Dec 2026)
- App: Call button (lead list / lead page) opens the dialer; when the person comes back to the app the "Call over" sheet opens by itself (outcome chips, next follow-up or site visit, remark with mic, WhatsApp button). Saves via POST crm/leads/:id/call with duration.
- WhatsApp kit: admin page Sales CRM → WhatsApp kit (setting `crm_wa_kit`: greeting with {name} {project} {agent}, per project brochure/plan/photo/location ticks, extra files (upload kind 'extra'), links, note). Phone: GET crm/leads/:id/wa-kit → tick → wa.me with text.
- Customer links: public/crm/f/<fileId>.<hmac> (HMAC with JWT_SECRET) – only project files that are used by a project or listed in the kit.
- Not done (needs phone/call-log permission): automatic notification when a call ends while the app is closed.

## Bookings from Excel + payment follow-ups (migration 020)
- Bookings & buyers → "Import from Excel" (POST crm/bookings/import, multipart file + project_id + dry_run). Reads the sheet whose header row has a column starting UNIT/FLAT/SHOP and one starting CUSTOMER/BUYER. Booked rows (name not blank/NA/Available) → booking with price = TOTAL PENDING (price_pending_only=true), one schedule row "Pending as per Excel (date)" due today, plan "Opening balance (Excel)", loan amount parsed ("15 lacs"), remarks into note + first follow-up. Missing units are created. Already-booked units skipped. Comments in openpyxl-made files are stripped before ExcelJS reads them (cleanXlsx).
- Payment follow-up: crm_booking_followups + crm_bookings.pay_followup_at; POST crm/bookings/:id/followup {note, next_at}. Dues page shows last remark, next date, "N units" badge, filters "Follow-up due" and "Buyers with 2+ units".

## Department menu, samples, clients, broker projects, faster punch (migration 021)
- Website menu grouped by department: Overview, HR, Accounts, Pre-sales (leads), Sales, Post-sales & clients, Brokers & CP, Construction, My account, Administration (still filtered by permissions).
- GET samples/:kind (employees | leads | bookings | partners) → ready Excel with example row + "How to fill" sheet (perm per kind). Buttons next to every Excel upload. POST crm/partners/import (name, contact, mobile, email, RERA, commission %, projects allowed).
- Brokers/CP: crm_partners.project_ids (NULL = all for sale); PATCH crm/partners/:id/projects; partner/inventory filtered.
- Clients page (/crm/clients): GET crm/clients?project_id (buyers, login status, birthday/anniversary events next 7 days), PATCH crm/clients/:id (buyer_dob, buyer_anniversary, buyer_email), POST crm/clients/:id/wished. CRM daily job notifies owner + sales heads (clientWishes).
- GPS route: gps/route also returns punches (in/out lat/lng); map shows IN / OUT pins with "Open in Google Maps".
- App: Tracker.warmUp() keeps a fresh GPS fix in memory while Home is open (permission already given; nothing sent) → punch uses it at once; otherwise waits max ~10 s.

## Project charges, inventory Excel, agreement value import, bulk approvals (migration 022)
- crm_project_charges (per project: name, calc pct|fixed|per_sqft, value, paid_to builder|government|other, applies_to category, optional) – page Sales → Project charges (presets: GST, stamp duty 4.9%, registration 1%, DGVCL, gram panchayat, legal, maintenance, parking, DG backup, water, club). New bookings get crm_booking_charges via applyCharges(); costSheet() in booking detail + buyer app; PUT crm/bookings/:id/charges {optional_ids} recalculates.
- POST crm/projects/:id/units/import (xlsx, dry_run) + sample "units". Booked units keep status.
- Bookings import: optional "AGREEMENT VALUE" column → price = agreement, opening receipt = agreement − pending; charges applied.
- POST approvals/bulk {decision approve|reject|close, ids | all}. close = reject with "Closed (removed) by …". Web: select / approve all / clear all, one-click approve on each card. App: one-tap approve, Approve all, Clear all.

## Home loans (migration 023) + mixed projects / charge groups (024)
- Roles: loan_manager (loan.manage/work/view), loan_team (loan.work/view), auditor (loan.view), loan_agent (outside login, perm loan.agent → website /loan/my, app LoanAgentApp). Accountant gets loan.view. Admin/founder/director get all via SYSTEM_ROLES sync.
- Tables: loan_agents, loan_files (one per customer/unit, from bookings or manual), loan_stage_log, loan_docs (+ loan_doc_versions; checklist by salaried / self-employed + co-applicant + project docs), loan_apps (bank applications: legal/technical/sanction), loan_queries, loan_disbursements (reconciled → crm_receipts "Home loan"), loan_reports (trigger blocks UPDATE; corrections via correction_of), loan_commission_payouts.
- API module backend/src/modules/loan.ts: loan/meta, agents (+invite/revoke/payouts), files (list, create, from-bookings, assign bulk with dates, detail, patch, stage), upload (purpose 'loan'; Files.open lets an agent open only files of his own loan files), docs (add, file version, status), apps, queries, disbursements, reconcile, reports (+ export xlsx, missing today), dashboard, loan/me. LoanDaily job after 20:00 IST: missing reports, overdue, expired assignments, open queries.
- Fully disbursed only when every disbursement is reconciled and reconciled ≥ sanctioned.
- Website: /loan (dashboard), /loan/files, /loan/reports, /loan/agents, /loan/my (agent). App: screens/loan_agent.dart.
- Projects crm_type adds 'mixed' (residential + commercial) and 'industrial'; inventory toggles Residential / Commercial. crm_project_charges.grp + ~30 presets in 6 groups with suggested values and notes. Cost sheet print page /crm/costsheet?id=; WhatsApp share report /crm/shares (GET crm/reports/shares).

## Agent password by admin, loan Excel, report PDF, charges in dues, price approvals (migration 025)
- POST loan/agents/:id/invite {password?, must_change?} – admin may set the password (validatePassword); returns link `${PUBLIC_BASE_URL}/login/?u=<mobile>` (login page pre-fills it) + WhatsApp text. Everyone can change their password: website key button (top right), app (agent app key icon / More).
- POST loan/files/import (xlsx, project_id, dry_run) + sample "loans". Printable report /loan/print?from&to&project_id&agent_id.
- crm_project_charges.collect separate|booking|agreement(+30 days)|possession → crm_booking_schedule rows with is_charge (possession: trigger 'stage', trigger_stage 'Possession'; stage-done matches COALESCE(trigger_stage, stage)).
- Price approvals: perm crm.price.approve (admin/founder/director/sales_manager). priceChange() in crm-lib – others' rate changes (unit edit, bulk, plan units, Excel) become crm_price_requests; page /crm/prices; POST crm/price-requests/decide {ids, decision}.

## Mobile Sales app (dark navy + gold) – preview.65
- `android-app/lib/screens/sales.dart`: `SalesApp` replaces `CrmScreen` on the Sales tab; own bottom menu Home · Leads · Tasks · Projects · Reports · More (global HRMS bar hidden there; drawer / More → "Back to HRMS").
- Home: hero, greeting + date, 4 KPI cards with month-vs-last-month %, Quick Actions, Lead Pipeline funnel, Today's Tasks, Projects & Inventory, Sales Performance.
- Leads: KPI tiles, chips (All/My/Today Visit/Overdue/Fresh/Hot/Warm/Cold), cards with WhatsApp + call, gold + FAB.
- Tasks: Follow-ups / Site Visits / Call Back (new leads tab `callback` = latest call outcome callback) / Overdue.
- Site visits: Today / Upcoming / Completed, GPS Check-in (`POST crm/visits/:id/checkin`, migration 026), then outcome update.
- Projects: cover + logo per project; camera button (crm.inventory.manage) uploads logo / project photo. Website: Projects & inventory → Projects & units setup → logo / cover.
- Reports: Sales (weekly bars + bookings line), Team, Projects, Activity (pipeline, conversion %, average closing days) from `GET crm/insights`.

## ERP layer (master prompt) – preview.66
Audit result: HRMS, attendance/GPS, leave, payroll, CRM/leads/sales, inventory, bookings, customers, loans + agent portal, broker/CP portal, customer portal, purchase, materials, contractors, documents and audit already existed. Added the missing pieces:
- **Accounts (double entry)** – `backend/src/modules/accounts.ts`, migration 027. Chart of accounts (`acc_accounts`, editable, opening balances), vouchers + lines (`acc_vouchers`, `acc_lines`). DB triggers: every voucher must balance; posted lines/vouchers can't be edited or deleted (reversal only). Auto-posting (`AccCore.sync`, every 10 min and before each report): bookings → sales, receipts, refunds, supplier bills (GST input, TDS), supplier payments, labour, contractor RA bills (retention, TDS), contractor payments, expense reimbursements, payroll (approved/locked), partner payouts. Changed source → reversal + re-post; cancelled booking → reversal. Reports: day book, ledger/cash book/bank book, trial balance, P&L (project filter), balance sheet, GST, TDS, receivables, payables, cash flow, project profitability, bank reconciliation, period lock, Excel export. Web: /accounts.
- **Construction & cost control** – `construction.ts`: stages (weighted → projects.progress_pct, shown to buyers), work orders (GST/retention/TDS/advance), RA bills (checked against WO, approve/reject, paid via contractor payments with `ra_bill_id`), DPR with photos (purpose `construction`), issues/defects/snags/inspections, budget lines vs actual (bills, RA bills, labour, expenses, commission, manual vouchers) + material consumption value, weekly delay alerts. Web: /construction.
- **Vendor / contractor portal** – role `vendor` (`vendor.portal`), users.supplier_id / contractor_id, login from Purchase & Site ops (key button). /vendor shows POs, bills, payments, work orders; contractors raise RA bills.
- **Sales** – targets & incentives (`crm_targets`, /crm/targets), active-lead limit for auto-assignment (Lead sources page), partner commission basis `collection` (default, payouts capped to eligible) or `booking`, refunds on cancelled bookings (booking modal).
- **Projects** – RERA, land details, units planned, location in project master; archive / restore (never delete) at /project-register.
- **Executive dashboard** (/executive), **document centre** with expiry (/documents), Gujarati language in the website (lib/i18n-gu.json), PWA service worker (public/sw.js).
- New roles: purchase_officer, site_engineer, vendor. New permissions: accounts.read/post/manage, construction.view/manage, sales.targets, vendor.portal.
- Tests: tests/e2e/erp.test.mjs. Old date-fixed leave tests made date-independent.
- Not done (needs accounts/providers from the owner): SMS / email / WhatsApp Business API notifications, OTP login; mobile-app screens for accounts/construction (website works on mobile + installable).

## Inventory CRUD & bulk management (migration 028, `backend/src/modules/inventory.ts`, web /crm/units)
- Same `crm_units` table and ids – the unit grid, site plan, bookings, loans, accounts keep working. Old endpoints kept (PATCH crm/units/:id now records history and also edits category / block / carpet / saleable with duplicate-number check).
- Table: `GET crm/inventory/units` (filters, search, sort, server paging), `crm/inventory/unit-ids` (select all matching / by floor / by project), `crm/inventory/export` (xlsx).
- Unit: `POST crm/projects/:id/units`, `POST crm/units/:id/duplicate`, `GET crm/units/:id/detail` (bookings, money, loan, price requests, history).
- Bulk edit: `POST crm/inventory/bulk-edit` – dry_run preview (old → new per unit) then save in one transaction; price by %, fixed ₹, same price or ₹/sq ft with rounding; non-approvers create price requests; booked/sold status untouched.
- Delete: `POST crm/inventory/delete` (preview, reason, permission `crm.inventory.delete` = Super Admin / Admin only) → `crm_units_bin` (whole row, same id); `GET crm/inventory/bin`, `POST crm/inventory/restore`. Units with any booking, loan file or defect are never deleted. Deleted numbers can't be re-added (restore instead).
- History: `crm_unit_history` (old/new jsonb, reason, batch, user, time) for add / edit / bulk edit / import / duplicate / delete / restore / price request / booked / booking cancelled.
- Import: `POST crm/inventory/import` (multi-project via Project column, validation with row numbers, preview, optional create projects for org.manage), > 200 rows run in background (`crm_import_jobs`, progress via `GET crm/import-jobs/:id`), one transaction for the whole file, error report `GET crm/import-jobs/:id/errors`. Template = samples/units (now with Project & Remarks).

## preview.73 — free improvements batch (migration 029)
- Missed punch-out: auto-close at shift end (+4h, night-shift safe), employee fills real time from app (correction approval), HR page /attendance/missed, rule: 2 grace days → half day (settings key `missed_out`).
- Unit variants (1/2/3 BHK) per project: crm_variants, crm_units.variant_id; Inventory → Variants tab; bulk price from variant.
- Brochure → Gemini reads project/amenities/variants/tower layout → preview → apply (creates units, tower plan). Brochure only (public material).
- Letters (receipt/allotment/demand/NOC) /crm/letter; Tally XML export; site-visit QR (/visit public); mobile construction screen; monthly buyer site photos; material auto-request 9am; owner 7pm summary; Shree business numbers; admin TOTP 2-step; backups page (super_admin, read-only /backups mount).
- Not done (need paid accounts): WhatsApp/SMS, payment gateway, e-sign, face match.

## preview.74 — ChatGPT branches reviewed & merged
- Merged feature/pending-erp-modules (profile change approval: migration 030, insurance premium tracking: 031, /insurance register) and security-ci-hardening (least-privilege CI, release needs tests, server installs only commits whose `test` check passed).
- NOT merged: security/ci-hardening (duplicate of the above; strict `flutter analyze` breaks the Android build – 110 infos).
- Fixes: PATCH me/profile ignores unchanged bank/ID/DOB/address values (forms send them back, masked IDs too) and refuses only real changes; /m web page sends real changes as a profile change request with a reason; Dart "\n" in request list; leave test made weekend-safe.

## preview.78 — Employee insurance self-service (migration 032)
- App: home tile "Meri Insurance" (also More → and Shree 'insurance'): profile completeness bar (9 items, pending HR approval counted), policy e-card, in-app policy PDF, TPA/insurer/HR call buttons, hospital steps, "Galti hai?" → correction request.
- Family form: relation chips (Hindi/English), "Aadhaar card ki photo se bharein" – on-device ML Kit text recognition (google_mlkit_text_recognition), nothing leaves the phone.
- API: GET me/profile-completeness, GET insurance/guide, PUT insurance/guide (employees.write), POST me/insurance/correction (→ complaints category 'insurance' + HR notify), GET me/insurance/corrections, GET insurance/incomplete, POST insurance/incomplete/remind. Policies have tpa_name / tpa_phone.
- Web: /insurance has incomplete-profiles list with reminders + hospital guide editor; HR policy form has TPA fields; /m has an Insurance tab.

## preview.80 — Issue #34 login help number (migration 033)
- Setting `login_support` {phone}; public GET public/login-support returns only {phone, tel}; PUT settings/login-support (settings.manage = Admin/Super Admin) validates 10–13 digits, empty = hidden.
- Website login and Android login show "Login me dikkat? Call karein: <number>" (tel: link). Admin → Settings → "Login help" tab.

## preview.81 — Issue #35 daily work checklists (migration 034)
- Tables checklist_templates (+items, versioned), checklist_assignments (include/exclude people), checklist_runs (+items copied in: history never changes).
- Template applies to everyone with its designation and/or department (new joiners automatically), schedules daily / weekdays / weekly / monthly, skips weekly off & holidays, due time reminder (ChecklistDaily, every 10 min; runs created from 6 am).
- Items: tick / reading (min–max → out of range becomes an Issue) / text; Done / Pending / Issue / N/A; photo none/optional/required (purpose 'task'; reporting manager & department head may open it).
- Submit: routine → approved by itself; any Issue/Pending or template.review_required → manager (reporting manager, else department head, else admins) reviews: approve / return with reason (no self-review). Returned items reopen.
- Readings post to existing ledgers: vehicle_km_start/end + fuel → vehicle_logs (vehicle whose driver is the employee); stock_use + material → material_movements 'used' at the employee's site. Failures become Issues, never silently OK.
- Scope: Super Admin / Admin / Founder / Director / HR = company view + template editing; others see reporting team + departments they head.
- Web /checklists (Today board, Report, Templates editor); app home tile "Aaj ka kaam" (Hindi / English / Gujarati); 7 pm owner summary includes checklist numbers.
- 6 ready-made templates (Driver, Receptionist, Office peon, Pantry, Housekeeping, Security) are NOT linked to a designation – Admin chooses it.

## preview.82 — Insurance register actions + श्री button
- /insurance: Add policy (any employee; click a name in "without active policy"), Edit (all fields, covered members), move to the right employee (reason; PDF owner + document entry follow; audited 'move'), Upload/Replace PDF, Delete, Import Excel / PDFs. "Premium pending" counts all pending.
- API: PATCH insurance/:id; POST employees/:id/insurance now refuses (409) a policy number that belongs to another employee instead of silently moving it.
- Web श्री button: round, Hindi only; small › hides it into the right edge (tab stays, tap to bring back; remembered per device). App bubble: push it past the screen edge to tuck, tap to bring back.

## preview.83 — Issue #36 phase 1 (language & style)
- English default on website and app (app: new installs / users who never chose a language). Owner chose: simple Hindi in Devanagari (familiar English words written in Devanagari), work in phases.
- All Hindi / Gujarati word lists cleaned (590 app texts, 219+182 web texts), Gujarati list grew 121 → ~990 (from the app lists + new translations); menu in sentence case, fully translated.
- `documentation/STYLE_GUIDE.md`; checks in `tests/e2e/i18n-style.test.mjs`.
- Next phases: page content (cards, tables, forms) module by module (HR, Sales/CRM, Accounts/Construction), app screens with hardcoded text, PDF/Excel headings.

## Language phases 5–6 (#36)
- Phase 5 (app): remaining app screens (loans, site work, leave, sales CRM, updater, Shree, missed punch) now go through `L.t` with English default and clean Hindi/Gujarati in `android-app/lib/core/lang.dart`.
- Phase 6 (downloads): website `download()` and the app send `X-Lang`; `backend/src/core/doclang.ts` translates headings only (`dt`) and picks the PDF font (`pdfFonts`): DejaVu for English, Noto Sans Devanagari / Gujarati (OFL, `backend/assets`) for Hindi / Gujarati. Done for payslip PDF and all leave reports (PDF + Excel). Hindi names in leave-report PDFs no longer get stripped in Hindi/Gujarati mode.
- Stay English on purpose: legal letters, cost sheet, Excel files that are imported back (employee / inventory / client templates), CSV registers, and the scheduled WhatsApp attendance PDF.
- Test: `tests/e2e/zzzz-doc-language.test.mjs`.

## Birthdays (#40)
- Backend `modules/birthdays.ts`: `GET /birthdays` (HR calendar, `employees.read`, never the birth year), `GET /birthdays/today` (everyone; others only when `announce` is on), `GET/PUT /settings/birthdays` (alert roles + announce; HR or Admin). Migration 035. The daily 9 AM job uses these settings. Profile photo is viewable by everyone on that person's birthday (files.ts).
- Website: HR → Birthdays (`/birthdays/`), poster drawn on canvas in `lib/poster.ts` (5 styles × 5 messages × EN/HI/GU, download / share).
- App: `screens/birthdays.dart` — colleague card once per day with a short chime (`assets/sounds/birthday.wav`), own card shows the photo, HR list + poster (save opens it for sharing).

## Complete employee file (#37)
- Backend `modules/employee-file.ts`: `GET employees/:id/file-status` (profile completeness + required documents, reasons), `GET employees/:id/file.pdf?action=preview|download|print` (HR only, 409 with reasons until ready, audit `employee_file_<action>`), `GET me/file-status`, `GET/PUT settings/employee-file` (required document kinds; default Aadhaar, PAN, bank passbook).
- PDF = summary page (pdfkit, IDs masked) + verified originals merged with `pdf-lib` (PDF pages copied, images placed on A4), ordered Identity → Bank → Education → Experience → Joining → Insurance → Other.
- HR uploads in the Documents tab are now saved as verified (they were left "pending" before).
- Website: employee → "Employee file" tab. App: Documents screen shows required documents and their status.

## HR policies with approval (#38)
- Migration 036: `company_policies` gets category, Hindi/Gujarati text, audience (all / departments / sites), restricted permission, effective & review dates; new `policy_versions` (draft → submitted → approved → active → superseded; rejected goes back to draft). 16 company policies seeded as EMPTY drafts – HR writes the text and has it checked by a lawyer / CA.
- Backend `modules/hr-policies.ts` (`/hr-policies…`): drafts never touch the live text, the sender cannot approve own, approved versions go live on their effective date (`activateDuePolicies` runs before every read), reads (`policy_acks`) stay tied to the version, reminders, Excel of who has read. Old `POST /company-policies` direct edit is closed.
- Website: HR → HR policies (`/policies-hr/`). App: Company rules shows the user's language, version and the policy PDF.

## Marketing campaigns & lead sources (#39)
- Migration 037: `crm_lead_sources` (Admin / Super Admin add, rename custom ones, switch off; built-ins can't be renamed; Website / Walk-in / Other always on), `crm_campaigns`, `crm_campaign_placements` (hoardings, banners, pamphlet areas … with address, map pin, photo, vendor, rent, dates), `crm_campaign_spends` (bills → Accounts approve, not by the person who added), `crm_placement_checks` (field photo + GPS + condition), `crm_lead_touches` (every enquiry, first and repeat), `crm_leads.campaign_id / placement_id`. New right `crm.campaigns`, new role `marketing`, sales_manager gets it.
- Lead source checks in `crm.ts` now read the table (`CrmCore.sourceNames / checkSource`); the public enquiry form takes `?c=<campaign or hoarding code>` → lead gets that campaign's source, campaign and hoarding. Repeat enquiries add a touch instead of a second lead.
- Backend `modules/campaigns.ts` (campaigns, placements, checks, spends, report, hourly renewal reminders 7 days / 1 day before a hoarding ends). Website: Sales CRM → Marketing campaigns (`/crm/campaigns/`, QR per campaign and per hoarding), source list on Lead sources page, "Where this lead came from" on the lead. App: Admin → Marketing campaigns → field check.
- Facebook / Instagram / WhatsApp keep using the existing connections; Google Ads and portals without an API use their own tracked link / QR or the Excel import.

## Customer & booking management (#41)
- Migration 038: `crm_bookings.buyer_address / remarks`, `crm_customer_changes` (every customer field change, bulk batch id), `crm_possession_items` (checklist per project, optionally per property type = `crm_units.category`; required / optional / not applicable; buyer visible), `crm_possession_status`, `crm_generated_docs` (PDF maker, approval), `crm_handover` (status, keys, meters, buyer acknowledgement), `crm_snags`, `crm_doc_views` (who opened a buyer document). New rights `crm.possession` (sales manager, site manager, site engineer) and `crm.docs.approve` (founder, director, admin).
- Role updates in migrations 037/038 only touch roles that already have rights: on a fresh database the rights are filled from the code at start (`syncSystemRoles`), and an early append would have stopped that.
- Backend `modules/crm-customers.ts`: `/crm/bookings-dashboard` (totals, dues, by project / sales person), `/crm/bookings/:id/ledger`, `/crm/customers/:id` (GET/PATCH; name, mobile, sales person = sales manager only; buyer login mobile follows a changed mobile when safe), `/crm/customers-bulk/template|preview|apply` (table or Excel, preview first, confirm, error report, batch), possession checklist / handover / snags, `/crm/bookings/:id/generate` + `/crm/generated-docs/:id/decide` (ledger statement & handover record issued at once; outstanding statement, no dues, possession letter need approval by someone else; configurable in `settings/crm-doc-approval`), `/crm/possession-report`, buyer `/customer/bookings/:id/possession|snags|handover-ack`. Daily CRM job warns about handovers due in 7 days with required documents pending or open snags.
- Website: Bookings & buyers page rebuilt (`BookingsHub` in `components/CrmCustomers.tsx`), booking window has Customer details + Possession & handover, customer portal has a Possession tab. App: new `screens/bookings.dart` (staff dashboard, ledger, customer edit, possession) and buyer possession screen.

## Loan + channel partner connected (#42)
- Migration 039: `loan_files.partner_id` (from the booking, back-filled), `loan_apps.sanction_recorded_by / sanction_verified_by / _at` (old sanctions counted as verified), `loan_disbursements.reconciled_by / _at`, `loan_change_requests` (mapping / application / customer changes waiting for a Loan Manager), `loan_doc_versions.by_customer`.
- `loan.ts`: list shows partner, pending changes and unverified sanctions; a sanction entered or changed by someone needs `POST loan/apps/:id/verify-sanction` by another manager; Accounts (`payments.record`) can reconcile disbursements; buyers are told about re-upload requests and bank questions.
- `loan-connect.ts`: change requests (ask / list / decide, not by the asker; each bank application changes alone), customer `GET customer/loans`, `POST customer/loans/docs/:id/upload`, `PATCH customer/loans/:id` (email, consent), partner `GET partner/loans` (limited: stage, banks count, sanctioned yes/no, agent), `GET loan/pipeline-report` (+ `format=xlsx`, 8 sheets).
- Website: loan file → Approvals tab, home → waiting approvals, `/loan/pipeline/`, `/loan/start/` (one link; after login each person goes to own screen), customer portal → Home loan tab, partner portal → Home loans tab. App: `screens/loan_connect.dart` (customer loan screen with uploads, partner loans, agent "Ask for a change").

## Old ideas batch A — #6 new-device alert, #8 ending-soon papers, #30 monthly rating
- **#6** `auth.ts loginLog`: the first successful login from a device this account never used sends a 🔐 notification to the account owner and adds a `security_events` row of kind `new_device`. Phones are matched by `x-device-id`, browsers by their user agent with version numbers removed (so a browser update does not count as a new device). No alert on the account's first-ever login. It runs in the background after the login answer is sent.
- **#8** `modules/alerts.ts`:
  - `expiringItems()` gathers employee documents, health insurance, project documents, vehicle papers (`vehicles.insurance_until / puc_until / fitness_until / permit_until`, migration 040) and asset warranties.
  - `GET /expiring` is filtered by permission. `ExpiryDaily` runs once a day after 09:00 IST and alerts at 30, 7 and 1 days before, and on the day: HR gets employee papers; org.manage / assets.manage get the rest.
  - Endpoints: `GET /vehicles/papers` and `PUT /vehicles/:id/papers`. Web page `/expiring`.
- **#30** `employee_ratings` (one per employee per month). Managers and department heads rate their own team (the `checklistScope` rules); HR / Admin rate everyone. Nobody rates himself, no future months, and 1–2 stars need a note.
  - Endpoints: `GET /ratings`, `PUT /ratings`, `GET /me/ratings`, `GET /ratings/report` (Excel with `format=xlsx`).
  - Web page `/ratings`. App `screens/ratings.dart`: the Admin tile and More → "My monthly rating".
- Test: `tests/e2e/zzzz-alerts-ratings.test.mjs`.

## Old ideas batch B — #10 WhatsApp payslip, #16 overtime approval, #18 incentives & bonus, #20 F&F, #22 PF/ESI/PT/TDS
- Code: migration `041_payroll_extras.sql` and `modules/payroll-extras.ts`.
- **#10** `GET /payroll/runs/:id/whatsapp` (locked runs only) and `POST /payroll/items/:id/whatsapp-sent` (`{undo}` clears it).
  - The message is built in the browser and opens wa.me. It never contains the amount; it points to the app or `/m/?tab=payslips`, which needs a login.
  - The locked-payroll trigger now allows changing only `wa_sent_at` / `wa_sent_by`.
- **#16** Attendance has new columns: `ot_status` (approved / rejected; NULL = waiting), `ot_approved_minutes` and the decision fields.
  - The setting `punch_out_reminder.overtime_needs_approval` is set to true by the migration, and older overtime is marked approved. It can be changed with `PUT /overtime/settings`.
  - **Only payroll** applies the approval filter (`calc.evaluate(..., { otApproval: true })`). Stored `overtime_minutes` stays the real worked overtime.
  - Endpoints: `GET /overtime`, `POST /overtime/decide` (team scope, not your own, a note is needed to reject, minutes can be partial, blocked once that month's payroll is final), `GET /me/overtime`.
  - Admin manual entry and attendance edit accept `ot_reason`.
- **#18 Incentives**
  - Rules: `incentive_rules` (percent ≤ 20% or a fixed amount; earned on booking or when a % of the payment is received; optional project and dates). Nothing is pre-filled.
  - `POST /incentives/scan` creates `incentive_entries` (once per rule per booking; cancelled bookings cancel pending entries).
  - `POST /incentives/decide` needs payroll.approve and cannot be done for your own incentive. Approval creates a `payroll_adjustments` earning "Sales incentive" in the chosen unlocked month.
- **#18 Bonus batches:** `bonus_batches` / `bonus_lines` (fixed amount or % of monthly salary; daily-wage staff count as 26 days). Flow: draft → submit → decide by someone other than the maker → adjustments.
- **#20** `GET/PUT /exits/:id/fnf` and `GET /exits/:id/fnf.pdf`.
  - The draft shows unpaid salary days (an estimate), leave encashment, reimbursements, a gratuity estimate (15/26 × basic × years, needs 5+ years, ceiling ₹20 lakh, basic % from the salary policy, default 50%) and advances.
  - Saved lines are kept in `exit_requests.settlement.fnf_lines`. Settle now merges into `settlement` instead of replacing it.
- **#22** `GET /payroll/runs/:id/statutory?kind=pf|esi|pt|tds`, as JSON, `format=xlsx` or `format=ecr` (PF ECR text, `#~#` separated).
  - New employee fields: `uan` and `esic_ip`. EPS wage is capped at 15000; ER 3.67% = 12% − EPS.
  - ESI employer share is 3.25%. TDS comes from deductions or adjustments labelled TDS. Each report says "check with CA".
- Web pages: `/overtime`, `/incentives`, `/payroll-tools`; F&F panel inside HR → Exits; UAN / ESIC on the employee bank tab. App: `screens/overtime.dart`.
- Test: `tests/e2e/zzzz-payroll-extras.test.mjs`.

## Old ideas batch C — #12 quotation + share links, #14 shift roster (#24 was already built)
- Code: migration `042_quotes_roster.sql` and `modules/quotes-roster.ts`.
- **#12 Quotation**
  - `POST /crm/quotations` works only for available / hold units that have a rate. Agreement value = rate − discount; the discount is allowed only with crm.leads.all or crm.price.approve. Project charges are worked out like `applyCharges` (optional charges only if chosen). Quote numbers look like `QT-YYYYMM-0001`. A lead activity note is added.
  - Listing and opening: own quotations only unless crm.leads.all. PDF at `GET /crm/quotations/:id.pdf`.
- **Share links:** table `crm_share_links` holds random 24-byte tokens.
  - `POST /crm/quotations/:id/share` makes a link that expires with the quotation. `POST /crm/bookings/:id/demand-share` makes a 30-day demand letter link for what is due now.
  - Public `GET /api/share/:token` serves the PDF (no-store, noindex) and counts opens. The web opens wa.me with the link.
  - Web: page `/crm/quotations`, a "Quotation" button in the lead modal, and "Demand on WhatsApp" in the booking letters row.
- **#14 Shift roster**
  - Table `shift_roster`: one row per employee per date, holding a shift, a site, or off.
  - `calc.evaluate` uses the roster shift / off for that day, and so do `workPlan` (the schedule and reminders) and the late-alert text.
  - Endpoints: `GET /roster` (manager scope; attendance.manage = everyone), `PUT /roster` (≤1000 cells, team only, blocked in final payroll months, notifies the employee about future dates), `POST /roster/bulk` (range + weekdays), `GET /me/roster`.
  - Web page `/roster` (week grid, copy last week, assign many). App `screens/roster.dart` (More → My roster).
- **#24** project expense / vendor bills and payments already existed (construction budget vs actual, purchase & site ops, vendor portal). The issue was closed with that explanation.
- Test: `tests/e2e/zzzz-quotes-roster.test.mjs`.

## System errors + Ask Claude (ported from the never-merged PR #3)
- PR #3 (branch `error-alerts`) was built against an older main and never merged. "Tested-only updates" was already in main; the rest has been ported by hand:
  - Migration `043_error_log.sql` (same table as the PR's 027).
  - `core/errors.ts`: `ErrorTracker` + `ErrorFilter`, which records 500s. `main.ts` hooks `unhandledRejection`.
  - `core/redact.ts`; Shree AI re-exports it.
  - `modules/system-errors.ts`: `/system/errors` list / resolve / resolve-all / test (Super Admin) / client (website crashes).
  - `modules/help.ts` + `help-guide.ts`: `/help/claude-context`. The guide's built / not-built list was refreshed.
  - Web: `/errors` page, `AskClaude` button in the top bar, website crash reporting in `Shell`.
  - App: `screens/ask_claude.dart` (Admin tile).
- Test: `tests/e2e/system-errors.test.mjs`. PR #3 can be closed as superseded.
- #4 Drive backup, #26 UPI link and #28 portal leads are labelled `on-hold` (owner paused them on 12 Dec 2026).

## Booking form – two templates (Original + Premium)
- Migration `044_booking_forms.sql`: `crm_bookings.form_template`, `crm_bookings.form_details` (form-only extras, never Aadhaar / PAN / bank numbers), `crm_booking_forms` (saved versions), setting `booking_form` (default template, company logo override, payee, place).
- `modules/booking-form.ts`:
  - **original**: the company's 12-page form (`backend/assets/booking-form-original.pdf`), with values written on its blank lines through a pdfkit overlay merged with pdf-lib.
  - **premium**: pages 1–6 are redesigned with the same labels and wording. Pages 7–12 are the original legal pages themselves (`booking-form-legal-pages.pdf`), embedded in the premium frame; they keep their own page numbers.
  - Both carry the company logo (setting or Branding) and the project logo (`projects.logo_file_id`). Hindi / Gujarati names use the Noto fonts.
- Endpoints:
  - `GET /crm/bookings/:id/booking-form.pdf?template=` (preview only).
  - `POST /crm/bookings/:id/booking-form` saves a version as a staff-only booking document and records the template.
  - `GET .../booking-forms`, `PUT .../form-details`.
  - `GET/PUT /settings/booking-form` and `POST /settings/booking-form/logo`.
  - Scope matches the booking screen. No booking, unit or money record is touched.
- The template can be chosen while booking (`form_template` on `POST /crm/bookings`) and again when printing.
- Web: booking modal panel (preview iframe, print, download, save, versions, form details), template field in New booking, Settings → Booking form (default template, logos incl. per-project logo).
- App: booking detail → form icon (choose template, open PDF, save).
- Test: `tests/e2e/zzzz-booking-form.test.mjs` (12 pages each, no record change, versions, rights, Aadhaar refused).

## Permission Center + field-level rights (same engine)
- Rights are still "main role + extra roles + per-person grants − revokes".
- **Field rights** are ordinary permissions in `shared` PERMISSIONS: `crm.field.contact`, `crm.field.price`, `crm.field.payments`, `crm.field.commission`, `crm.field.loan`, `crm.export`.
  - `FIELD_DEFAULTS` gives them to every role that has the parent right (code + migration 045), so nothing changed for existing roles.
  - The server enforces them in `core/fields.ts`:
    - `guardRow` masks phone/email and nulls money, loan and commission values.
    - `dropHidden` ignores masked values coming back in edits.
  - Wired into: leads list/detail, telecall queue, bookings list/detail/dashboard, ledger (403), customer edit, partners.
  - Booking with your own price or a discount needs `crm.field.price`; loan edits need `crm.field.loan`.
- **No escalation** (`modules/permission-center.ts` `assertWithin`, also used in `auth.ts`):
  - Nobody hands out a right they don't have: per-person rights, extra roles, role create/edit, user create/role change, bulk create.
  - Nobody changes their own rights or roles, or a role they hold.
  - The Super Admin can't be reduced.
  - `admin` / `founder` / `director` roles follow the code; limit a person in them with revokes.
- **High-risk rights** (`HIGH_RISK_PERMS`) given by anyone but the Super Admin create a `permission_change_requests` row, which only the Super Admin approves.
- **Temporary access:** `user_permissions.starts_at` (and `expires_at`). Every effective-permission query checks both.
- `PERMISSION_MATRIX` / `FIELD_MATRIX` (shared) map module × action → permission for the UI.
- Endpoints under `/permission-center/`: `meta`, `roles/:id` (PUT), `roles/:id/reset` (confirm), `users/:id/preview` (each right with its source), `users/:id/permission`, `bulk`, `templates` (+ apply / delete), `requests` (+ decide), `history`.
- Web page `/permission-center`. Test: `zzzz-permission-center`.

## Premium UI, global search, inventory overview
- Migration 046 adds the "Premium Navy & Gold" theme (light + dark, contrast checked). It becomes active for the admin site only if the company was on the built-in / corporate theme. Change it in Branding.
- `GET /search?q=` (`modules/search.ts`): projects, units, leads, customers/bookings, booking documents, employees. Each group is shown only with the right, uses the same own-records scope, and masks contacts.
  - Web `GlobalSearch` sits in the top bar (Ctrl+K) and opens the lead / booking modals in place.
- `GET /crm/inventory/overview` feeds the web page `/crm/overview` (tiles, donut, project table, quick actions, recent unit changes). `/crm/inventory/?project=` opens that project.

## Plan Studio additions
- Migration 047: `project_plan_versions` holds snapshots and drafts, plus `projects.model_file_id` and `model_meta`.
- `PUT /crm/projects/:id/plan` now keeps a published version. `POST .../plan/draft` keeps a draft without touching the live plan or the units.
  - `GET .../plan/versions` and `GET /crm/plan-versions/:id`.
  - Web: Versions tab with a compare (units added / removed / moved, area, amenities, details), "Save draft" / "Publish plan", "Continue a saved draft", undo/redo (Ctrl+Z / Ctrl+Y).
  - A confirmation appears before saved project details are replaced. The units read from the PDF go through an editable review table with "Check" marks and "Save these units only".
- **3D model:** `POST /crm/projects/:id/model` accepts GLB / self-contained glTF 2.0, up to 100 MB.
  - Checks: magic number and complete length, at least one mesh; OBJ / FBX / SKP / DWG are refused with "export as GLB".
  - Files purpose `model3d`, with the same viewers as project files. Shown with `public/model-viewer.min.js` (Google model-viewer, Apache-2.0, loaded locally).
  - No model → an honest placeholder; the layout 3D is still drawn from the 2D plan.
- Test: `zzzz-plan-studio`.

## Sales masters, inventory share link, month dashboard, payment statement (migration 048)
- **Sales → Sales masters** (`/crm/masters`, `components/SalesMasters.tsx`, backend `modules/sales-masters.ts`): lists in `crm_masters` (kind interest / facing / document_type / bank / locality; budget, amenity, lead_tag are seeded but not shown yet). Add, rename, reorder, switch off (never delete). `GET /crm/meta` now returns `masters` – used by the lead form (configuration, facing, location), visit form (interested in), booking (loan bank) and booking documents (title list). Unit facing in inventory keeps its fixed list (DB CHECK).
- **Charge library** (`crm_charge_templates`): company-wide charges (DG set, maintenance …, seeded with amount 0). `POST /crm/charge-templates/apply {template_ids, project_ids}` copies into `crm_project_charges` (same name in a project is kept; amount 0 skipped). From there the existing cost sheet / payment schedule picks them up for new bookings.
- **Available-units link**: `POST /crm/projects/:id/inventory-share {days, show_price, show_plan, note}` → public page `/inventory-share/?t=` (`components/InventoryShare.tsx`), API `GET /public/inventory/:token` (+ `/plan`, `/logo` images). Only status=available units, never buyer/booking/payment data; open count tracked; revoke via `POST /crm/inventory-shares/:token/revoke`. Button "Share available units" in Projects & inventory.
- **Project-wise bookings**: `/crm/bookings/?project=<id>` pre-filters BookingsHub; links from inventory and inventory overview.
- **Month strip** on the sales dashboard: `GET /crm/dashboard/month?m=YYYY-MM` – booked value, due, received, partner commission (+% vs last month, hidden per field rights) and counts.
- **Payment statement**: `POST /crm/bookings/:id/statement-share` (needs crm.field.payments; own bookings unless crm.receipts / crm.leads.all) → WhatsApp text + `/api/share/<token>` statement PDF (kind 'statement', 15 days). Buttons in Dues & demands, booking post-sales, and the app booking screen.
- **Booking form upload**: `POST /settings/booking-form/original` accepts a new print of the company form only if it has the same page count and page sizes (fill positions are fixed); `/original/reset` goes back to the built-in asset.
- Test: `tests/e2e/zzzz-sales-masters.test.mjs`.

## Sales CRM in one place (migration 049)
- **Navigation:** the four sidebar groups (Pre-sales, Sales, Post-sales, Brokers) are merged into one **Sales CRM** group (`admin-web/lib/sales-nav.ts` → `SALES_MODULES`). Every `/crm/*` page shows `components/SalesBar.tsx`: module tabs (Sales home, Leads & visits, Projects & inventory, Bookings & customers, Payments & dues, Associates, Reports, Sales setup) + the pages of the open module. Add new sales pages to `SALES_MODULES` only.
- **Sales home** (`SalesOverview` in Crm.tsx): SellXpert-style six tiles, today/pending visit & follow-up tiles, star of the week, month chips with booked/due/received/commission (`GET /crm/dashboard/month` now also returns `totals` and `star`).
- **Associate tree:** `crm_partners.sponsor_id` (+ designation, joined_on, whatsapp, address, nominee, rera_valid_till). `GET /crm/partners/tree`; loops refused on PATCH. Page `/crm/associates`; profile editor `PartnerProfile` inside the partner window. **Level-wise commission is not calculated** – waiting for the owner's rule.
- **Reports:** `GET /crm/sales-reports/:key` (project_summary, unsold, unassigned_leads, lead_source, executive, collection, collection_summary, upcoming_dues, associates) with field-right masking; page `/crm/reports` (`SalesReports`) lists them plus links to existing reports. (`crm/reports/shares` is the older WhatsApp share report – different route.)
- **Masters:** new kinds sublocality, street, direction, cp_designation.

## Premium Sales CRM look + Collections (migration 050, Dec 2026)
- Owner approved the look of the Sales CRM demo (navy sidebar, orange accent, green / amber / red status colours, Manrope font). Theme **Premium Navy & Orange** (050) becomes the admin theme when a built-in theme is active; dark mode keeps working (Branding & themes can switch back).
- Sidebar: Sales CRM is now three department groups – **Pre-sales, Sales, Post-sales** (+ Sales setup) – defined in `admin-web/lib/sales-nav.ts` (each link has its own line icon). Menu groups are collapsible (remembered in `localStorage sdi.navshut`), calm monochrome icons, sentence case everywhere (badges capitalise the first letter; `nice()` for role names). On phones the menu button opens the sidebar as a drawer. `SalesBar` now shows only on small screens.
- **Post-sales → Collections** (`/crm/collections/`, `components/Collections.tsx`): project filter box (any number of projects, remembered), project cards (received, late, next 30 days, later), customer-wise list with progress bar, next instalment, **Receive** → saves a receipt (`POST crm/bookings/:id/receipts`) and offers the receipt PDF + WhatsApp message.
- `GET crm/bookings-dashboard` rows now also have `due_30`, `later` (outstanding = due_now + due_30 + later), `next_stage`, `next_stage_due`, `next_amount`, `receipts`; totals and groups have `due_30`, `later`. These are money fields (hidden without `crm.field.payments`).
- Leads, site visits, bookings and collections rows have one-tap **Call / WhatsApp** buttons (`components/CallBtns.tsx`).

## Menu show / hide, app QR, sales reset, WhatsApp kit EN/HI + short links (migration 051, Dec 2026)
- **Customize menu** (sidebar bottom, `components/MenuEditor.tsx`): everyone can hide menu items for themselves; Super Admin / Admin (with `roles.manage`) also for any other user. Stored in `users.menu_hidden` (051), returned by `/auth/me`. API: `GET/PUT me/menu`, `GET/PUT users/:id/menu` (`ui-admin.ts`). Only tidies the menu – rights unchanged. Mobile app does not read it yet.
- **App download QR** (`/app-qr/`, Administration): QR of `<site>/download/SDI-Employee.apk` – always the newest APK the server downloaded.
- **Reset sales data** (`/sales-reset/`, Super Admin only): `GET/POST admin/sales-reset`, typed confirmation `DELETE SALES DATA`; parts leads / bookings / inventory / partners / loans (`RESET_PARTS`). Keeps HR, attendance, payroll, projects, sites, sales masters, payment plans, charges and settings. Customer logins are deactivated; accounts entries of removed bookings are reversed by the next accounts sync. e2e `zzzzzz-menu-and-sales-reset.test.mjs` runs LAST on purpose.
- **WhatsApp kit**: `GET crm/leads/:id/wa-kit?lang=en|hi` (English / Hindi greeting + labels; admin can set `message_en` / `message_hi` in the kit). File links are now short: `/api/public/f/<12 hex + 8 sig>` (`shortToken`), old `/api/public/crm/f/<token>` still works. Items with files carry `url` + `file_id`. Website lead → **WhatsApp · brochure** (`WaSend` in `CallBtns.tsx`): language switch, tick items, preview, **Send files** (phones share the PDF itself via Web Share) or Open WhatsApp.
- WhatsApp icon is the real logo: web `WaIcon` (SVG), app `assets/whatsapp.png` via `waIcon()` in `crm.dart`.
- Customer data for Ayodhya Villa / Divine Enclave is NOT kept in this public repo – import it with Bookings → Import bookings (Excel).

## Project location pin + Google Maps, front-camera selfie (migration 052, Dec 2026)
- `projects.latitude / longitude` (052). `PATCH crm/projects/:id` takes both together (range-checked). Website: map-pin button next to the project in Projects & inventory and in Projects & units setup (`components/ProjectLocation.tsx`) – opens Google Maps; **Set location** = tap the Leaflet map / drag the pin / **Use my current location** (browser GPS at the site). WhatsApp kit location uses the exact pin. App: project cards in Sales show a map icon → Google Maps (`openProjectMap` in `sales.dart`).
- Punch selfie: `lib/core/selfie_camera.dart` (`camera` 0.11.0+2) opens the app's own FRONT camera screen (image_picker's front-camera hint is ignored by many phones); falls back to image_picker if no front camera.

## v1.2.1 — Project Command Center (Dec 2026)
- Version names: build ≤110 = 1.1.N; from build 111 → 1.2.1, 1.2.2 … (`verName` in backend/src/modules/updates.ts, admin-web/lib/api.ts, android updater.dart, CI step "Version name", deployment/auto-update.sh). Every push to main = next number.
- Sidebar "Projects" → All projects (/projects-hub/) and Create project (/projects-hub/?new=1). One project = one Command Center (/projects-hub/view/?id=N&tab=…): Overview, Details, About, Project by, Inventory, JV & ownership, Charges, Payment plans, Amenities, Documents & media, Construction, Sales, Custom sections.
- Backend: backend/src/modules/project-hub.ts, migration 053 (projects.profile jsonb, is_jv; project_partners, jv_deals, unit ownership + unit_owner_history, project_docs, project-scoped payment plans; units construction_sqft/jantri_rate).
- Jantri: agreement value = area × rate. Area = construction (row house/villa), saleable (apartment/mixed), plot (others) – changeable per project. Unit's own jantri_rate wins.
- JV: partners, deals with any basis and shares (active deal must total 100%), units assigned to owners by hand or Excel column "OWNERSHIP / ALLOCATED TO"; contract % vs actual % shown; history kept. JV visible only to crm.inventory.manage / settings.manage.
- Charges tab reuses /crm/projects/:id/charges with a live cost sheet. Still to do: charge dependencies/formula engine, JV report PDF/Excel, project templates, mobile-app Command Center.

## v1.2.2 — charge engine, JV report, templates, letter formats, smart upload, plan OCR, app Command Center (Dec 2026)
- Charge engine `backend/src/core/charge-engine.ts` (migration 054): calc = pct (of agreement / Jantri / higher of both / price), fixed, per_sqft, pct_of (other charges), slab (by area), formula (safe parser: + − × ÷ ( ) min max round ceil floor abs, vars agreement jantri price area carpet saleable construction plot floor, [Charge name]); GST on a charge, min/max, round. Loops refused. Used by bookings (applyCharges), quotations and POST crm/projects/:id/charges/preview. UI: components/ChargeEditor.tsx (Command Center Charges tab and Sales → Project charges).
- JV report: GET projects-hub/:id/jv-report (?format=xlsx) + print page /projects-hub/jv-report/?id=.
- Project templates: backend/src/modules/project-templates.ts (3 ready-made + saved from a project; create project with `template`, POST projects-hub/:id/apply-template adds only missing items). Page /projects-hub/templates/.
- Letter formats: backend/src/modules/letter-templates.ts, page /crm/letter-formats/; /crm/letter/ prints project format → company format → built-in (kinds: receipt, allotment, demand, noc, possession, welcome, cancellation, custom).
- Smart Excel: POST crm/inventory/detect (project + type per sheet), units import accepts `sheet`. Plan photo: tesseract.js in the browser (free, nothing sent outside) → POST projects-hub/:id/units/add.
- Hub units hide buyer names unless crm.bookings / crm.leads.all or own booking.
- App: screens/project_center.dart (read-only Command Center + live cost sheet), "Project details" on project cards; Sales menu items hidden per users.menu_hidden (myHidden).

## v1.2.3 — own payment plan per client, agreement value, full booking edit, mobile Sales theme (Dec 2026)
- Migration 055: crm_bookings.agreement_value, custom_plan; crm_receipts.edited_at/by; crm_booking_schedule.fixed_due; crm_booking_history.
- POST crm/bookings accepts agreement_value, buyer_address, custom_stages [{stage, pct|amount, when booking|days|date|stage, days, due_date}] (total must equal price − discount), payments [{paid_on, amount, mode, reference}].
- backend/src/modules/booking-edit.ts: GET crm/bookings/:id/edit-info, PUT …/details (price change keeps instalment shares + recalculates charges; booking date moves day-based dues, not fixed dates), PUT …/plan, POST …/payments, PUT crm/receipts/:rid, POST crm/receipts/:rid/remove, POST …/transfer (crm.leads.all). Every change needs a reason and is kept in crm_booking_history.
- Web: components/BookingEdit.tsx (StagesEditor, PaymentsEditor, BookingEditor); New booking form has 4 steps; booking window → "Edit booking".
- App: bookSheet has agreement value, project/own plan, several payments. Sales app colours = website "Premium Navy & Orange" (light): kGold is now orange #E8611A, kNavy #0F1B2D, white cards on #F3F4F7.
- Booking form PDF already uses the company's 12-page form (backend/assets/booking-form-original.pdf) – the file sent on 15 Dec is identical.

## v1.2.5 — PR #43 and #32 taken over (Dec 2026)
- PR #43 (Inventory screen) was not merged (old base, conflicts, duplicated the Projects menu). Its screen `components/InventoryHub.tsx` now lives inside the Command Center tab "Availability & clients" (`fixedPid`) and on /projects-hub/ below the project cards (`embed`, all projects): KPIs, availability donut, project-wise table, unit list, layout view, bookings & clients grouped per project, unit side drawer. CSS block "Inventory Management (project-wise)" in globals.css.
- Bug fix from #43: putting an available unit on hold now saves hold_until / hold_by (the old CASE read the old status); inventory list returns hold_by_name. Checked in tests/e2e/crm.test.mjs.
- PR #32 (CI hardening): main already had read-only permissions, write only for release, tests gate release, screenshots as artifact. Added: no signing key on pull_request runs. Versions stay 1.2.x; flutter analyze stays non-fatal for warnings.

## v1.2.8 – Update A (mobile Sales design, role screens, inventory) and v1.2.9 – Update D (payments)
- Version: only pushes to `main` make a build number (build.yml). PRs and other branches use `pr-check.yml` (own numbering). 118 = 1.2.8.
- A: mobile Sales CRM in SDI logo orange (#E97039) on white cards; every Sales tab / More tile is shown only with its right and respects the website Customize-menu (hidden hrefs); admin "View as a role" (RolePreview in common.dart, orange banner to go back); floor-wise inventory with full cost per unit and "share available units".
- D (migration 056, `backend/src/modules/payments.ts`, `admin-web/components/Payments.tsx`):
  - Full payment details on every receipt: paid by, payer name, payer bank/branch, a/c LAST 4 digits only, cheque/DD no. & date, into which company account, for which instalment, proof file (`POST /crm/payment-proof`).
  - Receipts entered by people without `crm.receipts` wait for Accounts ("Receipts to verify"). Cash ≥ ₹2 lakh per person per day is refused (s.269ST).
  - Cheque register `/crm/cheques/`: post-dated → in hand → deposited → cleared (makes the receipt) / bounced (optional bounce charge added to the schedule) / returned / cancelled; failed UPI/RTGS attempts are logged too.
  - Bank statement Excel match (UTR / cheque no. + amount; "same amount ±3 days" only if ticked) – dry run first, then confirm.
  - Company bank accounts (+ UPI ID) – UPI QR on the demand letter and on the statement of account `/crm/soa/?id=`.
  - Client page `/crm/client/?phone=`: all bookings of one person, milestones, dues, money still held in cancelled bookings.
  - Cancelled booking → "Move money to another booking" (refund row mode Transfer + receipt mode Transfer).
  - Booking editor: agreement date, registry date, registry no.
- Still to do in D: token/EOI, joint owners, document checklist, late-payment interest, TDS 1% (16B), GST split, collection forecast, daily owner WhatsApp report, possession only after dues, cheque photo OCR, mobile payment detail fields.

## v1.2.10 – shorter menu + "Today – my work"
- `admin-web/lib/menu-merge.ts`: pages that do one job show as ONE menu entry (Leave, Attendance, Shifts & roster, Departments & designations, Payroll & salary slips, Expenses & reimbursements, Accounts & ledgers, All projects, Inventory & units, Customers, Collections & dues, Home loans, Users roles & permissions). The pages are unchanged; Shell shows them as tabs (`.page-tabs`) on top. Rights and Customize-menu still work per page.
- `/today/` (website, first menu entry, opened once per session instead of `/`) and `TodayCard`/`TodayPage` in the app (`android-app/lib/screens/today.dart`, on employee home and Sales home) – both from `GET /me/today` (`backend/src/modules/today.ts`, read-only): my tasks, follow-ups, site visits, instalments due (own clients; all clients with crm.receipts), receipts to verify, cheques to deposit / not cleared / bounced, on leave today, missed punch-outs, papers ending; counts of approvals, leave requests, team late follow-ups/tasks, unassigned leads. One-tap Call / WhatsApp / Seen in bank / Deposited / Cleared.
- Website no longer sends people with only Sales / Loan rights to the employee preview `/m/` – they now get the website with their Sales menu.

## v1.2.12 – Shree AI phase 1, festival calendar, festive look, natural voice
- Shree AI phase 1 (see `docs/SHREE_AI.md`): central approval for every change Shree prepares (`shree-core.ts`, table `ai_action_requests`), read tools (`shree-tools.ts`), saved private chats with remembered project. Task / meeting commands now wait for approval.
- Festival calendar (`festivals.ts`, migration 058, 177 festivals 2026–2029 from Drik Panchang + central govt list; Eid/Muharram/Milad marked tentative). Page `/festivals/` (admins add / edit / hide; "make company holiday" uses `POST /m/holidays`). App: `FestivalBanner` + `FestivalsPage` in `today.dart`. Add 2030+ dates on the page each year.
- Festive look: `GET /festivals/today` returns `season` (christmas 15–26 Dec, newyear 27 Dec–1 Jan, diwali Dhanteras-1 → +5, holi, navratri, uttarayan 13–15 Jan, eid, national days, any festival day). Website sets `body[data-fest]` (Shree button dressed, banner with snow on Today); app shows the banner; Shree greets with it ("hello" and chat opening).
- Shree answers festivals: "Diwali kab hai", "aane wale tyohar", "is mahine ke tyohar" (not "Diwali par chutti chahiye").
- Natural voice: website `admin-web/lib/voice.ts` (best free browser voice – Edge "Natural"/"Online" first, money and numbers spoken the Indian way, sentence-by-sentence, ⚙ voice + speed in Shree), app `ShreeVoice.natural()` + network (most natural) voices first + speed slider in Me → Shree's voice.

## v1.2.13 – everything pending from 17 Dec
- **Shree agents** (`shree-agents.ts`): master Shree picks HR / Sales / Finance / Project / Inventory / Customer / Report (+ Developer for admins). Read-only, rights-checked, fixed SQL. Reports: `daily_report`, `monthly_report` (this vs last month), `collection_forecast` (from schedules, labelled as a plan with its assumption). Replies start with the agent name; `agent` field in `/assistant/ask`. Chat history (🕘) on website and app.
- **Payments** (`booking-extras.ts`, migration 059): token / EOI register → "Add to booking" makes a receipt with the token's date & mode; joint owners (main buyer keeps a share); buyer document checklist with uploads; late-payment interest (rate & grace days in `system_settings.crm_late_interest`, default 12 % / 15 days, only added when someone presses "Add to booking"); add-ons as schedule charges; TDS 1 % register (≥ ₹50 lakh) + Form 16B per TDS receipt; GST part of money received (ratio from cost sheet, marked approximate); `/reports/daily-text` → WhatsApp (owner sends it himself). Possession "handed over" is blocked while money is due unless a manager (`crm.price.approve`) gives a reason (history line). App booking form takes UTR / cheque no., payer bank, a/c last 4.
- **Smart sales** (`smart-sales.ts`, migrations 060/061): `/crm/pipeline/` board (drag a card to change stage, tick for bulk assign / stage / follow-up – managers, saved views in the browser), mic-to-text on lead remarks (website), photo at site-visit check-in (app).
- **Live 3D** (`admin-web/components/Live3D.tsx`, three.js): tower (floors × units round the core, per wing) or layout (marked boxes) with live status; drag / pinch / tap. "Client 3D link" → public `/p3d/?t=…` (`GET /public/3d/:token`, status only – no names, no prices; managers can turn it off). App: 3D button on the units page opens / shares the link.
- **Festivals 2030** (migration 062, Hindupad + TrueCalendar; Eid/Bakrid/Milad tentative).
- **Off-site backup** (agent issue #4): `deployment/offsite-backup.sh` copies the newest dump + files to an encrypted rclone remote (Google Drive); one-time owner setup steps at the top of the file; Backups page shows the last Drive copy.
- Sales reset knows the new tables (tokens, owners, docs, cheques).
- Not done on purpose: cheque-photo reading by AI (would send bank details to a free outside AI), OTP confirmation and automatic UPI receipt entry (need a paid SMS / payment gateway the owner chooses).

## v1.2.14 – projects and inventory in one place
- Menu: one entry "Projects & inventory" (`lib/menu-merge.ts`, key `projects`) for All projects, Projects & units, Inventory overview, Bulk edit units, 3D & site plan, Project charges, Project templates, Projects (sites) and Project register – the pages show as tabs on top. "Create project" stays as its own quick link (active only on `?new=1`).
- Project page (Command Center) has two more tabs: "Live units & booking" (`CrmInventory fixedPid`) and "3D & site plan" (`ProjectsPlan fixedPid`), so units, hold / book, Excel upload, bulk update and 3D are done without leaving the project.

## v1.2.15 – Unit generator + Excel template inside the project
- Project → Inventory tab: **Unit generator** (`admin-web/components/UnitGenerator.tsx`). Building: wings × floors (0 = ground, label `AG01`) × units per floor, a type/area/price/facing per unit position (A101 = wing A, floor 1, unit 01). Plots/villas/shops: prefix + number range (+ 01/001 digits). Always **Preview** first (count, sample, which numbers already exist), then Create.
- Backend `backend/src/modules/unit-tools.ts`: `POST crm/projects/:id/units/generate` (crm.inventory.manage; `dry_run` default true; max 1,500; existing unit numbers never touched; prices from non-approvers go to price approval) and `GET crm/projects/:id/units/template[?with_units=1]` (xlsx with headings for the project type that match the Excel importer + "How to fill" sheet; `with_units=1` = current units, so edit + upload again = bulk edit).
- Buttons: "Excel template", "Current units → Excel". Test: `tests/e2e/zzzzz-unit-generator.test.mjs` (full suite 167/167).

## v1.2.16 – Bulk edit of bookings & payments, Excel with all data, team commission
- `backend/src/modules/bulk-edit.ts`: `GET crm/bulk-edit/export[?project_id]` (one xlsx: sheet "Bookings" = customer + deal columns, sheet "Payments" = every receipt, "How to fill"), `POST crm/bulk-edit/preview` (the edited file, or JSON `{cust_rows, deal_rows, pay_rows}` from tick boxes) and `POST crm/bulk-edit/apply` (`confirm:true`, reason → batch id in every booking history line). Deal changes go through `BookingEditController.details` (same rights: price → crm.field.price, loan → crm.field.loan); customer columns through the existing customers-bulk checks; payments through `editReceipt` / `verify` / `payments` (Accounts only). A Payments row without Receipt ID + Booking ID = new payment. Nothing is deleted from Excel; blank money/date/hidden cells never wipe values. `GET crm/receipts` = all payments (filters).
- Website: Bookings → "Bulk edit – deals & payments" (ticked rows or Excel); Payments & cheques → "All payments" tab (tick → Mark verified / change mode, bank, instalment).
- `backend/src/modules/partner-team.ts` + migration 063: team commission setting `crm.team_commission` (off / differential / levels, default off), `GET crm/partners/:id/team`, `POST crm/partners/:id/team-payouts` (kind='team', never above earned), partner app `GET/POST partner/team` (sub-broker request = inactive associate until a manager approves with own %). Own-commission "paid" sums now count only that associate's own payouts. Associate tree: rule card, requests, "Team" and "Sub-broker" buttons. Partner website/app: "My team".
- Tests: `tests/e2e/zzzzz-bulk-edit.test.mjs` (full suite 169/169).

## v1.2.18 – Project master: Smart upload of any file, unit types & floor plans, Project / Inventory tab groups
- Project page: tabs split into **Project** (overview, details, unit types & floor plans, about, project by, amenities, documents, charges, payment plans, JV, construction, custom) and **Inventory** (inventory, live units & booking, availability, 3D & 2D plans, sales). Sales menu: "Projects (master)" → /projects-hub/.
- **Smart upload** (`admin-web/components/ProjectSmart.tsx`, `admin-web/lib/project-read.ts`): many files at once. Recognises each file (brochure, cost sheet, RERA / NA / 7-12, floor plans, site layout, renders, photos, video, .glb 3D model, inventory Excel) by name and text. PDFs are read in the browser with pdfjs (worker at `public/pdf.worker.min.js` = pdfjs-dist legacy worker; picture-only pages via tesseract.js). Finds RERA no., survey / TP / FP no., PIN, city, address, land / construction area (sq m and sq yd changed to sq ft), BHK types, floors (G+n), towers/wings, total units, possession date, amenities, specifications, location advantages, unit types with areas and unit lists. Everything is shown for a check (empty fields pre-ticked; lists only add new lines) before "Save everything". Excel files then open the existing inventory check (`SmartExcelUpload initialFile`), plan photos can be read for unit numbers (`PlanOcr initialFile`). Nothing goes to an outside service.
- **Unit types & floor plans** = `projects.profile.unit_types.types[]` (new allowed profile section): columns by project type (row house: plot + construction area; building: carpet / saleable + floors; plots: plot area), units, price from, floor plan picture from the library or uploaded.
- Tests: unit types in `tests/e2e/zzzzz-unit-generator.test.mjs` (suite 170/170); brochure reader checked with a sample brochure in the browser.

## v1.2.19 – Project Excel (all project details in one file; inventory stays separate)
- `backend/src/modules/project-excel.ts`: `GET projects-hub/excel/sample?type=` (blank, by project type), `GET projects-hub/:id/excel` (filled), `POST projects-hub/excel/preview` and `/apply` (multipart file, optional `project_id`). Sheets: "Project" (Field | Value | How to fill – basic, location, structure, dates, legal, developer, about, amenities; lists separated by ;), "Unit types", "Media" (logo, cover, layout, brochure, floor plans, renders, photos, video links, RERA / NA / approvals / land papers – file names or links), "How to fill". No Project ID row → creates the project (`ProjectHubController.create`), then `update`. Blank cells never wipe values; another project's file is refused. Links are saved as library docs; the website uploads the attached files named in "Media" to `/projects-hub/:id/docs` (with logo / cover / plan / brochure slot).
- Website `ProjectExcel.tsx`: Projects list → "Project Excel (details)" (sample + new project); project page → "Project Excel – all details" (download with data + upload). `unit-tools.ts` now exports `unitsSheet()` (inventory template unchanged).
- Test `tests/e2e/zzzzz-project-excel.test.mjs` (suite 171/171).

## Projects-first menu, project inventory on every Sales page, society formation (migration 066)
- Menu order (owner, 27 Dec 2026): Overview → HR → Accounts → Administration → **Projects** (all project + inventory pages: units, inventory overview, 3D & 2D plans, bulk edit, charges, price approvals) → Pre-sales → Sales (bookings, customers, reports) → Post-sales → Construction. Inventory links were removed from `lib/sales-nav.ts`; they live in the Projects group of `Shell.tsx` only.
- `components/ProjectInventory.tsx` (`mode` presales | booking | postsales) sits on top of Leads, Site visits, Bookings, Collections, Dues and Payments & cheques. Project chosen once (`localStorage sdi.invProject`, shared by all pages), collapsible per page. Booking mode: free unit → `UnitDrawer` (hold / Create booking with that unit), booked unit → booking. Post-sales mode: only booked / sold units coloured by money due (paid / due / more than half due) → `BookingModal`. Same APIs as InventoryHub (`crm/projects`, `crm/inventory/units`, `crm/bookings`); money only with crm.bookings / crm.receipts. CSS prefix `pjv-` (`pinv-` is the public inventory-share page).
- Society formation: `backend/src/modules/society.ts`, tables `project_society` (details + steps jsonb) and `project_society_members` (form, ID copies, share money, deposit, bye-laws per booked / sold unit – never ID numbers). API `GET/PUT projects/:id/society`, `PUT projects/:id/society/members/:unitId`. Web: Post-sales → Society formation (`/society/`) and project page tab "Society formation" (`components/Society.tsx`). Test `tests/e2e/zzzzz-society.test.mjs`.
- Ayodhya Villa customer data stays out of this repo: import it with Bookings → Import bookings (Excel with UNIT NO. / CUSTOMER / CONTACT NO. / AGREEMENT VALUE / TOTAL PENDING).

## Easier projects and bookings (28 Dec 2026)
- `components/EasyView.tsx`: `NumCards` (number cards, also used as filters), `UnitMap` (wing → floor rows, top floor first; plain grid when a project has no floors), `BookingStages` (Booked → Agreement → Registered → Possession from booked_on / agreement_date / registry_date / handover), `openItems` (what is still pending for one booking). Display only, no new API.
- Booking window (`BookingModal`): stages + 4 number cards on top, then tabs Summary, Payments, Cost sheet / owners / KYC, Customer & loan, Documents & letters, Possession. All earlier functions are kept, only moved. `PostSales` takes `part` ('pay' | 'docs').
- Project page: 5 steps (Overview, Units & booking, Price & payment plans, Project details, Site & documents) with the old pages under them; `?tab=` links unchanged. The Overview starts with the unit map (`ProjectInventory fixedPid`).
- Customer portal opens on "My home" (4 cards, schedule, updates, documents). The phone app is not changed.

## Menu, booking steps, leads (28 Dec 2026, second part)
- Menu (`Shell.tsx`): one group open at a time; the arrow closes every group, also the one with the current page (that was not possible before). `ctx.tsx` and `Shell.tsx` keep user, theme, counts, open group and scroll place between pages, so the menu does not blink or restart. Order is fixed in `ORDER`; Administration (with Sales setup inside) is always last. More pages that do one job are one entry with tabs (`lib/menu-merge.ts`).
- Inventory is only inside a project (Projects → project → Inventory). `/crm/inventory/`, `/crm/overview/`, `/crm/units/`, `/crm/plans/`, `/crm/charges/`, stacking, pricing and unit-data pages keep their address, show a way back to the project, and are not in the menu. People who only have `crm.leads.own` cannot open projects, so they get "Available units" instead (`unless`).
- Bookings (`BookingDesk.tsx`): project → building (only with more than one block) → unit (only with units) → full booking on the page (`BookingModal inline`) with earlier bookings of the unit; without a unit: totals, bookings and the "Cancelled" history of the project. `?project=` and `?unit=` work as links.
- Leads: number cards, source cards, Hot / Warm / Cold; phones show cards with call and WhatsApp buttons. Telecalling: same filters, tap a name to call that person next.

## Department agents + festivals that hide themselves (migration 067, 28 Dec 2026)
- `backend/src/modules/data-agents.ts`: agents hr, projects, sales, postsales, accounts, society. `RULES` = which empty field each agent asks for (find SQL + guarded UPDATE that writes only while the field is still empty). Add a field = add a rule. Never add Aadhaar / PAN / bank fields; answers that look like those numbers are refused.
- Questions in `agent_questions` (open / skipped 7 days / answered / filled elsewhere). Scan every morning after 9:30 IST (`DataAgentsDaily`, one notification per person), at most every 6 hours on use, or "Check now".
- Who is asked: setting `data_agents` (roles per agent; default Admin + Super Admin; Super Admin always). Page Administration -> Department agents (`/agents/`), pop-up `AgentAsk` in Shell, Shree chat on website and app: "agent ke sawal", "jawab ...", "sawal chhodo" (`agentChat`). Every answer is in the audit log (`agent_fill`).
- Not done: questions on WhatsApp (owner: later; needs the WhatsApp Business API with an approved template).
- Festivals: Christmas look only 24-25 Dec, New Year 31 Dec-1 Jan, others only on their dates. `FestivalDaily` sends one greeting to all staff on the morning of a festival and deletes it the next day. No greeting on Good Friday / Muharram, and none for tentative moon dates until HR unticks "tentative" on the Festival calendar page.

## Pre-sales AI calling and customer messages (migration 068, 28 Dec 2026)
- `backend/src/modules/presales.ts`, page Pre-sales → AI calling & messages (`/crm/presales-ai/`, `components/PresalesAI.tsx`). `PresalesCore.tick()` runs every minute.
- Calls: `crm_ai_calls`. Voice service = Bolna (`POST /call`, result read by polling `GET /executions/:id`; no public webhook). New leads from the chosen sources, created after calling was switched on, no human call yet, within the enquiry days, inside the hours, 3 at a time, daily limit. The answers fill empty lead fields, `crm_calls`, a site visit (only a clear future date and time) and a brochure request. AI never closes a lead. "Do not call" (said on the call, STOP on WhatsApp, or the button on the lead) = `crm_leads.do_not_call`, blocks calls and automatic messages.
- Calling cannot be switched on without agent ID, key and the tick that the AI calls are declared on DLT.
- Messages: `crm_outbox`, one row per message (`dedupe`). Brochure starts as `needs_ok` – never remove this step (owner). Visit fixed / day before / 2 hours before / thank you are made from `crm_visits`; a moved or cancelled visit skips the old ones. Automatic sending uses the WhatsApp Business connection of the attendance report plus one approved template per message (body variables {{1}}…); otherwise status `manual` = one tap on wa.me.
- Outside production the voice and WhatsApp addresses point to 127.0.0.1:54398 (fake server in `tests/e2e/zzzzz-presales-ai.test.mjs`), so a test copy can never call a customer.
- Not done: Android app page (notifications arrive there), two-way WhatsApp chat.

## Full version in the Android app, phone menu bar (28 Dec 2026)
- Website on phones (≤ 860px): bottom bar `.mbar` with every menu group (slide left / right); a group opens its pages in a sheet (`.gsheet`), both in `Shell.tsx`. Every menu page must fit 390px (check `documentElement.scrollWidth`).
- Android: `lib/screens/office_web.dart` (`flutter_inappwebview`) shows the website itself inside the app, logged in with the app's token (set only for our own server, before the page starts). Anything added to the website is in the app at once – no second copy of office screens. Everyone whose rights open the website gets it (`Office.allowed`, same list as `Shell.tsx`); Admin and Super Admin start there.
- One frame: the website reports its groups (`admin-web/lib/app-bridge.ts` → `sdiMenu`) and the app draws them in its own bar together with Home, Attendance, Leave, Money, Me (`shell.dart` `_BottomBar`). In the app the website hides its own bar and Shree button (`html.in-app`, user agent `SDIApp/<build>`). "Phone tools" keeps what needs the phone: compass, live location, site work, role preview, the call app.
- Handed to the phone: files and Excel (`sdiSave`, `/api/...` links), printing (Android print), calls / WhatsApp / maps, camera, microphone, location, language, dark mode, log out, Back key (`sdiBack`).
- Without internet, or with an older server, the app's own screens stay as before.
- Admin may now also see Backups and press "Update now" (was Super Admin only). Still only Super Admin: reset sales data, change a Super Admin account, approve high-risk rights.

