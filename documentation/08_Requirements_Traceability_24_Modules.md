# Requirements Traceability — 24 Modules (from SHREE_DESHIK_INFRA_HRMS_24_MODULES.xlsx)
Legend: **Done & tested** = implemented and covered by automated E2E/unit tests · **Done** = implemented, rendered in browser, not deeply automated · **Partial** = see note.

| # | Module | Backend / DB | Admin UI | Employee app | Status |
|---|---|---|---|---|---|
| 1 | Employee Management & Self-Service | employees (auto SDI-xxxx, encrypted bank/PAN/Aadhaar), Excel import/export, self-edit whitelist | Employees (tabs) | Me → Profile | Done & tested |
| 2 | Company, Department, Designation & Hierarchy | companies, departments (parent, head), designations, reporting manager/senior, transfers | Departments, Designations | — | Done & tested (scoped access) |
| 3 | Project, Site & Workforce Deployment | projects, sites (geofence), manpower counts, project ledger | Projects, Sites | site in claims | Done |
| 4 | Attendance Management | punch in/out (server time, GPS, geofence, selfie id), statuses, corrections workflow, history, admin edit with reason, payroll-lock freeze | Attendance | Home, Attendance | Done & tested (selfie: API + setting; camera UI in app pending) |
| 5 | GPS Tracking & Route History | consent, sessions, points, distance, freshness, site visits, stop on punch-out, view audit | GPS Live Map | foreground tracking | Done & tested (device test pending) |
| 6 | Working Hours, Shift & Roster | shifts (overnight), employee daily/weekly/monthly hours, individual weekly offs | Shifts & Hours, Employee → Hours | shift on Home | Done & tested |
| 7 | Attendance Conditions & Rules Engine | versioned policies: thresholds, grace, missing punch, OT; preview; approval | Salary & Attendance Rules | — | Done & tested |
| 8 | Payroll & Salary Calculation | engine: monthly/daily/hourly, LOP, half-day, short hours, late/early, OT, allowances, adjustments, advances, PF/ESI/PT, cap warnings; maker-checker; lock | Payroll | — | Done & tested |
| 9 | Salary Slip & Employee Portal | PDF payslips only after lock; own-only access | Salary Slips | Money → Payslips | Done & tested |
| 10 | Leave, Holiday & Weekly-Off | leave types paid/unpaid, balances, holidays by scope | Leave & Holidays | Leave | Done & tested |
| 11 | Smart Leave, Emergency & Permission Workflow | 8 request kinds, 1/2/3/custom hours, attachments; single/sequential/parallel; approver kinds; notify-only | Approvals, Workflows | Leave → Apply | Done & tested |
| 12 | Leave Salary Policy & Permission Integration | approved leave → calendar & payroll; permissions waive late/early; paid/unpaid from type | — | — | Done & tested |
| 13 | Assets & Inventory | assets with serial/IMEI/reg/warranty/invoice, categories | Asset Inventory | — | Done & tested |
| 14 | Asset Assignment, Return & Exit Clearance | issue, acknowledge, transfer, return, repair, history, unreturned report, exit block | Assets, HR → Exits | Me → Assets | Done & tested |
| 15 | Allowances & Benefits | types (fixed/per-day/per-km/per-trip/actual/custom), scope, limits, dates, usage, into payroll | Allowances | Money → Allowances | Done & tested |
| 16 | Expense, Work Log & Reimbursement | claims with statuses Draft→Paid, work logs | Expense Claims, Tasks → Work logs | Money, Me → Work log | Done & tested |
| 17 | Bills, Receipt Capture & Download | camera/gallery/PDF, multi-attach, content sniffing, original download, duplicate-bill hash | Expense detail | New claim | Done & tested |
| 18 | Expense Approval, Payment & Ledgers | verified amount, request info, payments (unique ref, over-pay block), direct vs payroll, ledgers | Reimbursements, Ledgers | Money | Done & tested |
| 19 | Voice, Ringtone & Notification Studio | licensed clips, record, events, scope assignments, in-app + realtime notifications | Voice & Ringtone Studio | Sounds | Done & tested (FCM push pending credentials) |
| 20 | Custom Audio & Smart Reminders | employee uploads, prefs, offline manifest, shift-based plan skipping leave/holiday/punched | Reminder rules | Home reminders, local notifications | Done & tested (no guaranteed alarms) |
| 21 | Branding, Logo & Theme Builder | logo/favicon upload, name/tagline history, unlimited themes, contrast check, separate admin/employee | Branding & Themes | themed from server | Done & tested |
| 22 | Task, Work Activity & Performance | tasks with approval, work logs, appraisals, trainings | Tasks & Work Logs | Me → Tasks | Done & tested (tasks) |
| 23 | HR Lifecycle, Recruitment, Documents & Exit | openings, candidates→employee + onboarding, documents, warnings, announcements, resignation, clearance, F&F | HR Lifecycle | announcements | Done & tested (exit) |
| 24 | Dashboard, Roles, Reports, Security & Deployment | KPIs, 6 roles + custom, scoping, audit, JWT, bcrypt, lockout, AES-GCM, helmet, CSV/XLSX, Docker/Nginx/backup | Dashboard, Reports, Users, Settings, Audit | — | Done & tested (deployment stack not executed) |
