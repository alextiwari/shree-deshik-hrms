# Automated test results

Run: 2026-11-28T10:42:55.527Z  ·  Node v22.23.5  ·  PostgreSQL (real database, migrations applied fresh)

**Passed: 137  ·  Failed: 0  ·  Skipped: 0**

| Suite | Test | Result |
|---|---|---|
| Module 5 – GPS only during duty, honest about missing data | punch-in starts a tracking session and tells the phone the interval | Passed |
| Module 5 – GPS only during duty, honest about missing data | site manager watches live over WebSocket – only own team | Passed |
| Module 5 – GPS only during duty, honest about missing data | points: quality checks, duplicates, time window, distance, site visit | Passed |
| Module 5 – GPS only during duty, honest about missing data | live view: team-scoped, stale data shown as stale | Passed |
| Module 5 – GPS only during duty, honest about missing data | route playback is team-scoped and logged | Passed |
| Module 5 – GPS only during duty, honest about missing data | withdrawing consent stops tracking at once | Passed |
| Module 5 – GPS only during duty, honest about missing data | punch-out with no flags at all works (regression: flag merge returned NULL) | Passed |
| Module 5 – GPS only during duty, honest about missing data | punch-out ends tracking; later points are refused | Passed |
| Module 5 – GPS only during duty, honest about missing data | housekeeping: retention deletes old points; forgotten punch-out ends after the maximum duty length | Passed |
| Module 5 – GPS only during duty, honest about missing data | settings: only Super Admin; changes audited; daily report | Passed |
| Modules 19–20 – sound studio | company sounds need a licence and real audio; employees keep personal sounds private | Passed |
| Modules 19–20 – sound studio | assignment: company → department override → personal choice | Passed |
| Module 20 – smart reminders | built-in attendance reminders exist | Passed |
| Module 20 – smart reminders | “time to punch in”: sent only to those not yet punched in, with their sound; never twice | Passed |
| Module 20 – smart reminders | “attendance not marked”: repeats stop once the person punches in; escalates to the manager | Passed |
| Module 20 – smart reminders | holidays and weekly offs are respected | Passed |
| Module 20 – smart reminders | company reminder by department with the department sound | Passed |
| Module 20 – smart reminders | personal reminders: private, future-only, no escalation; offline schedule; phone delivery log | Passed |
| Module 20 – smart reminders | scheduler lock prevents two servers sending at once | Passed |
| Module 21 – branding & theme builder | public branding works before login | Passed |
| Module 21 – branding & theme builder | only Super Admin; raster images only (no SVG) | Passed |
| Module 21 – branding & theme builder | contrast check blocks unreadable themes; publish archives the old one; history kept | Passed |
| Module 21 – branding & theme builder | company name & app name | Passed |
| Module 24 – reports, exports, dashboard | catalogue depends on role | Passed |
| Module 24 – reports, exports, dashboard | attendance summary is team-scoped; bad parameters rejected | Passed |
| Module 24 – reports, exports, dashboard | CSV is formula-safe; Excel opens with a header row; PDF is a PDF; exports are audited | Passed |
| Module 24 – reports, exports, dashboard | every report exports in every format (Super Admin) | Passed |
| Module 24 – reports, exports, dashboard | dashboard shows live GPS and what is waiting for me | Passed |
| Modules 13–14 – assets, assignment, return, recovery | inventory: categories, IMEI rules, duplicates, employee cannot add | Passed |
| Modules 13–14 – assets, assignment, return, recovery | invoice upload checks file content; download works | Passed |
| Modules 13–14 – assets, assignment, return, recovery | issue → employee notified → only the receiver can acknowledge; cannot issue twice | Passed |
| Modules 13–14 – assets, assignment, return, recovery | transfer closes the old assignment and opens a new one | Passed |
| Modules 13–14 – assets, assignment, return, recovery | damaged return → in repair; recovery is only proposed and needs a different, authorised person | Passed |
| Modules 13–14 – assets, assignment, return, recovery | repair history and cost; unreturned report; summary | Passed |
| Module 15 – allowances & advances flow into payroll | types; assignments need approval by someone else; most specific scope wins | Passed |
| Module 15 – allowances & advances flow into payroll | payroll preview shows allowance lines with their calculation | Passed |
| Module 15 – allowances & advances flow into payroll | pause stops the allowance; resume restores it; history kept | Passed |
| Module 15 – allowances & advances flow into payroll | advance: maker-checker, then recovered in payroll | Passed |
| Modules 16–18 – work logs, claims, receipts, review, payment, ledgers | categories (amount / per-km linked to allowance) and work logs | Passed |
| Modules 16–18 – work logs, claims, receipts, review, payment, ledgers | draft → receipts required → submit (number + reviewers notified) | Passed |
| Modules 16–18 – work logs, claims, receipts, review, payment, ledgers | who can see and review | Passed |
| Modules 16–18 – work logs, claims, receipts, review, payment, ledgers | request info → employee edits and resubmits; reviewer sees policy warnings | Passed |
| Modules 16–18 – work logs, claims, receipts, review, payment, ledgers | approve a verified amount – reductions need a reason | Passed |
| Modules 16–18 – work logs, claims, receipts, review, payment, ledgers | payment: part payments, no overpayment, duplicate reference blocked | Passed |
| Modules 16–18 – work logs, claims, receipts, review, payment, ledgers | claim paid through payroll cannot also be paid directly | Passed |
| Modules 16–18 – work logs, claims, receipts, review, payment, ledgers | ledgers keep submitted / approved / paid / payable apart; statement; CSV | Passed |
| Payroll lock settles advances and payroll reimbursements exactly once | calculate → approve → lock | Passed |
| Payroll lock settles advances and payroll reimbursements exactly once | allowances and advances cannot start inside a locked month | Passed |
| Module 22 – tasks, performance, appraisals, training | team task: one row per person; only own team | Passed |
| Module 22 – tasks, performance, appraisals, training | progress with photo → submitted for approval → reopen needs a note → complete | Passed |
| Module 22 – tasks, performance, appraisals, training | performance summary, appraisal share & acknowledge | Passed |
| Module 22 – tasks, performance, appraisals, training | training: nominate and record completion | Passed |
| Module 23 – recruitment, onboarding, documents, warnings, announcements | recruitment → offer → hire creates the employee and onboarding checklist | Passed |
| Module 23 – recruitment, onboarding, documents, warnings, announcements | documents are visible only to HR and the employee | Passed |
| Module 23 – recruitment, onboarding, documents, warnings, announcements | warnings: issued, notified, acknowledged only by the employee | Passed |
| Module 23 – recruitment, onboarding, documents, warnings, announcements | announcements reach only their audience | Passed |
| Module 23 – exit, clearance and Full & Final | setup: Rahul holds a laptop and has an approved, unpaid claim | Passed |
| Module 23 – exit, clearance and Full & Final | employee resigns; HR accepts; checklist built from real records | Passed |
| Module 23 – exit, clearance and Full & Final | asset item clears itself only when the asset is returned | Passed |
| Module 23 – exit, clearance and Full & Final | F&F prepared with every line explained; approval is maker-checker and needs full clearance | Passed |
| Module 23 – exit, clearance and Full & Final | payment closes everything: advance, claim, employee Exited, login disabled at once | Passed |
| Module 23 – exit, clearance and Full & Final | payroll does not pay the final month again | Passed |
| Module 23 – exit, clearance and Full & Final | every Phase 3 money action is in the audit log | Passed |
| Security & authentication | health is public, everything else needs login | Passed |
| Security & authentication | Super Admin logs in; wrong password rejected | Passed |
| Security & authentication | account locks after 5 failed attempts | Passed |
| Security & authentication | audit log is append-only in the database | Passed |
| Organisation (Module 2) & Projects/Sites (Module 3) | departments, designations, duplicates rejected | Passed |
| Organisation (Module 2) & Projects/Sites (Module 3) | project and geofenced site; invalid coordinates rejected | Passed |
| Employees (Module 1) & users (Module 24) | automatic IDs, encrypted bank account, validation | Passed |
| Employees (Module 1) & users (Module 24) | create team with reporting lines; circular hierarchy blocked | Passed |
| Employees (Module 1) & users (Module 24) | transfer history recorded when organisation changes | Passed |
| Employees (Module 1) & users (Module 24) | bulk import is all-or-nothing | Passed |
| Employees (Module 1) & users (Module 24) | user accounts per role; first login must change password | Passed |
| Employees (Module 1) & users (Module 24) | role permissions: salary hidden from site manager, employee blocked from admin APIs | Passed |
| Employees (Module 1) & users (Module 24) | self-service: employee edits allowed fields only | Passed |
| Employees (Module 1) & users (Module 24) | CSV export escapes spreadsheet formulas | Passed |
| Shifts & roster (Module 6) – employee-specific hours | create office, site, part-time and night shifts; invalid break rejected | Passed |
| Shifts & roster (Module 6) – employee-specific hours | assign shifts with effective dates; roster shows them | Passed |
| Rules engine (Module 7) – versions, approval, preview | HR drafts and submits; HR cannot approve; Super Admin approves | Passed |
| Rules engine (Module 7) – versions, approval, preview | maker-checker: Super Admin cannot approve own rule | Passed |
| Rules engine (Module 7) – versions, approval, preview | part-time 4-hour rule and scoped assignments (company / department / employee) | Passed |
| Rules engine (Module 7) – versions, approval, preview | new version stays pending; current version keeps applying | Passed |
| Attendance & GPS (Module 4) | GPS punch requires consent | Passed |
| Attendance & GPS (Module 4) | fake image rejected; real selfie + inside geofence punch-in with server time | Passed |
| Attendance & GPS (Module 4) | outside geofence and low accuracy are flagged; punch-out stops tracking | Passed |
| Attendance & GPS (Module 4) | daily register is scoped to the team | Passed |
| Different working-hour policies in the calendar | load previous month attendance | Passed |
| Different working-hour policies in the calendar | 4 hours = full day for part-time, but 7h30 = half day for office staff | Passed |
| Different working-hour policies in the calendar | HR edit needs a reason; punch-out before punch-in rejected | Passed |
| Attendance corrections | employee requests, manager approves, attendance updated with history | Passed |
| Payroll (Module 8) – calculate, approve, lock | preview explains every deduction with its rule | Passed |
| Payroll (Module 8) – calculate, approve, lock | maker-checker approval, locking rules, locked payroll is immutable | Passed |
| Payroll (Module 8) – calculate, approve, lock | locked month: attendance and rules cannot change it retroactively | Passed |
| Payroll (Module 8) – calculate, approve, lock | employee sees only finalised payslips | Passed |
| Payroll (Module 8) – calculate, approve, lock | rule preview compares a draft with the current rule (nothing saved) | Passed |
| Payroll (Module 8) – calculate, approve, lock | every change is in the audit log | Passed |
| Module 10 – leave types & balances | HR configures paid, unpaid, emergency, permission and WFH types | Passed |
| Module 10 – leave types & balances | balances start from the yearly quota | Passed |
| Module 11 – configurable workflows | default sequential, department-specific parallel, emergency any-one, permission single-level | Passed |
| Module 11 – applying and approving | half-day request routes to manager first; HR notified only; self-approval blocked | Passed |
| Module 11 – applying and approving | balance is reserved; overlapping request blocked | Passed |
| Module 11 – applying and approving | sequential: manager → HR; rejection needs a reason; employee told who decided | Passed |
| Module 11 – applying and approving | parallel stage needs every approver; a person appears only once | Passed |
| Module 11 – applying and approving | emergency: only a date, everyone alerted, any one approver decides | Passed |
| Module 11 – applying and approving | Super Admin direct decision is recorded as an override | Passed |
| Module 11 – applying and approving | cancel releases the reserved balance | Passed |
| Module 11 – applying and approving | documents: required type flags missing papers; file visible to approver only | Passed |
| Module 12 – leave in attendance & payroll | approved leave shows as Leave, never Absent, and is paid | Passed |
| Module 12 – leave in attendance & payroll | unpaid leave is deducted with its reason; pending leave is never deducted | Passed |
| Module 12 – leave in attendance & payroll | balance exhausted → extra days become unpaid (policy: LOP when balance runs out) | Passed |
| Module 12 – leave in attendance & payroll | approved work from home counts as a paid working day | Passed |
| Module 12 – leave in attendance & payroll | advance late-coming permission is matched with the actual punch | Passed |
| Module 9 – payslips & locking | finalise payroll, then employee downloads a real PDF payslip | Passed |
| Module 9 – payslips & locking | no leave changes inside a locked month | Passed |
| Notifications & dashboard | unread count, mark read, device registration | Passed |
| Notifications & dashboard | dashboard KPIs; leave calendar; employees cannot see admin dashboard | Passed |
| Notifications & dashboard | audit log readable by HR, not by accountant | Passed |
| Engine – working-hour policies (no fixed 8-hour rule) | 8h rule: 7h30 worked is half day, 8h is full day | Passed |
| Engine – working-hour policies (no fixed 8-hour rule) | 4h part-time rule: 4h worked is a full day | Passed |
| Engine – working-hour policies (no fixed 8-hour rule) | night shift crossing midnight is measured correctly | Passed |
| Engine – working-hour policies (no fixed 8-hour rule) | late beyond grace is marked; within grace is not | Passed |
| Engine – working-hour policies (no fixed 8-hour rule) | missing punch-out on a past day is flagged, never deducted | Passed |
| Engine – working-hour policies (no fixed 8-hour rule) | absent, holiday, weekly off, pending correction | Passed |
| Engine – working-hour policies (no fixed 8-hour rule) | overtime after configured minutes | Passed |
| Engine – payroll | full attendance = full salary, every deduction itemised | Passed |
| Engine – payroll | absent day + half day + late rule | Passed |
| Engine – payroll | fixed amount late penalty and 26-day basis | Passed |
| Engine – payroll | rule validation | Passed |
| Engine – payroll | geo helpers | Passed |
| Engine – Module 12 leave & permission integration | approved late permission waives the late mark; outside window does not | Passed |
| Engine – Module 12 leave & permission integration | permission minutes are credited and excess beyond free limit is deducted hourly | Passed |
| Engine – Module 12 leave & permission integration | WFH pays the day; unpaid full-day leave deducts; paid leave does not | Passed |
| Engine – Module 12 leave & permission integration | half-day paid leave + half day worked = full pay | Passed |
| Phase 3 engine – allowances & extras | fixed monthly allowance is pro-rated by payable days and by its effective window | Passed |
| Phase 3 engine – allowances & extras | per-day allowance counts worked days only (half day = 0.5, weekly off / leave = 0) and respects the cap | Passed |
| Phase 3 engine – allowances & extras | recoveries never push net pay below zero | Passed |
