# Leave Management Module — Shree Deshik Infra

Implements the **Employee Leave Management Policy** (Office Staff & Site Staff, January–December year) on the existing HRMS: one database, one approval system, one payroll engine. Works on the web dashboard, the Windows desktop app (same screens) and the Android app.

## 1. Policy → system

| Policy | How it works in the system |
|---|---|
| §1 Leave categories | CL, SL, EL, CO, ML, PL, LWP leave types + Half Day and WFH request kinds. Admin can add/edit types (Leave Management → Leave types). |
| §2 CL | 7 days credited 1 Jan, lapses 31 Dec, no carry forward. Apply ≥ 2 days ahead; **Emergency** tick skips the notice rule. |
| §3 SL | 7 days credited 1 Jan, lapses 31 Dec. Medical certificate required above 3 days (configurable). Can be applied up to 15 days after (late sick leave). |
| §4 EL | 1 day per 20 days worked, only if **240+ days worked** in the calendar year; credited in the next year; maximum **63 days**. Apply ≥ 15 days ahead. EL refused after ≥ 15 days notice is flagged — excess above 63 then becomes *encashment due* (Sec 18(6)). |
| §5 Festival holidays | Holidays have a type (national / festival). Check shows *x of 8* for the year; one click adds 26 Jan, 15 Aug, 2 Oct. Work on a national/festival holiday → comp-off **and** double wages posted to payroll. |
| §6 Application rules | Unique request number `LV-2026-000123`; employee + reporting manager notified; leave counts as approved only after the last approval; employee sees status and approval trail; cannot cancel approved leave that has started (HR can). |
| §7 Approval hierarchy | Each employee has a **staff category**. Office Staff → Department Head → HR. Site Engineer → Project Manager → Real Estate Manager. Site Supervisor → Project Manager → HR. Site Labour → Site Supervisor → Project Manager. Senior Management → Management → Director. Each step has a fallback if nobody is set. |
| §8 Half day | First half (before lunch) / second half (after lunch); deducts 0.5. Late arrival / early departure remain separate permissions. |
| §9 WFH | Not a leave. Needs approval; a WFH punch is refused without an approved WFH request. WFH report shows attendance + daily work report for every WFH day. |
| §10 LWP | Unpaid type; approved LWP flows into payroll as unpaid days (loss of pay). |
| §11 Comp-off | Employee claims for a weekly off / holiday worked (attendance must be punched). Approval → credit with expiry (default 90 days); used earliest-expiry first; expired days removed automatically. |
| §12 Unauthorized absence | Every day the system marks yesterday's absences without leave, notifies employee, manager and HR. HR records contact & explanation, regularises as LWP / paid leave, or refers for disciplinary action (only after an explanation is recorded). |
| §13 F&F | Exit clearance shows EL encashment (EL days × monthly salary ÷ 26, configurable). Settling the exit posts the encashment once. CL/SL are not encashed. |
| §14 Employee dashboard | **My Leave** (web/desktop) and the **Leave** tab (Android): CL/SL/EL/CO balances, availed, pending, approved, rejected, LWP days, comp-off, this month’s attendance, balance history. |
| §15 Admin controls | Leave types, quotas, credit rules, policy settings, approvals, all records, department/site reports, holiday calendar, balance adjustment with audit log, Excel & PDF. |
| §16 Automatic rules | Request IDs, notifications, attendance updated on approval, LWP to payroll, yearly CL/SL reset, EL carry forward, Sundays/holidays excluded, half day = 0.5, duplicate requests blocked, every approval/rejection/adjustment logged. |
| §17 Reports | Daily, Monthly, Employee Ledger, Department, Site, Annual, LWP & Salary Deduction, Pending Approval, EL Carry Forward (+ Unauthorized Absence, Comp-off, WFH). Excel and PDF. |
| §18 Management control | Balance changes, policy changes, exceptional approval and eligibility only for users with *leave.manage*; everything in the audit trail. |

## 2. How the numbers are calculated

**Leave ledger.** Every credit, deduction, lapse, carry forward, adjustment and encashment is one ledger row. Balances are rebuilt from the ledger, so every number can be explained line by line (Balances & ledger → click an employee). Database unique keys make it impossible to credit a year twice or deduct an approved request twice, even if a job is re-run.

**Days in a request.** Weekly offs and holidays inside the dates are not counted (Sec 18(9)). A request crossing 31 December is charged to each year separately.

**Pending requests reserve balance.** With 7 CL and 5 days pending, only 2 more CL can be applied.

**EL example.** Worked 250 days in 2026 → eligible (≥ 240) → 250 ÷ 20 = **12 days** EL for 2027. If the 2026 closing EL was 55, then 55 + 12 = 67 → **63 carried**, 4 lapse (or are *encashment due* if EL applied ≥ 15 days ahead was refused that year).
*Days worked* = present days + worked half days. Leave of types marked “counts as worked” (EL taken, maternity) counts toward the 240 days but earns no EL (Sec 18(8)). Paid holidays can be counted via a setting.

**Salary.** Approved paid leave = paid day (no deduction). Approved LWP = unpaid day. Absence without leave stays unpaid unless regularised. Payroll for a locked month cannot be changed by leave approval or cancellation.

## 3. Before going live (one-time setup)

1. **Employees** → set each person’s *Staff category* (Office Staff / Site Engineer / Site Supervisor / Site Labour / Senior Management). Existing employees start as Office Staff.
2. **Projects** → set the *Project Manager* of each project. **Sites** → set the *Site Supervisor* of each site.
3. **Departments** → make sure each department has a *Head*.
4. **Leave Management → Approval hierarchy → Named approvers**: map the *Real Estate Manager*, *Management* and *Director* users (and HR if more than the HR role).
5. **Holidays** → publish the 5 festival holidays for 2027 and click *Add 26 Jan, 15 Aug, 2 Oct*.
6. **Policy settings** → review comp-off expiry, encashment divisor, pro-rating for new joiners, etc.
7. Check **Leave Management → Dashboard**: the yellow box lists anything still missing (employees without manager, sites without supervisor…).
8. In January the year opening runs automatically (CL/SL lapse & credit, EL accrual & carry forward). Use *Year-end & EL → Preview* first if you want to check it; running it again never doubles anything.

Existing balances are kept as an “opening balance” in the ledger; nothing already approved changes.

## 4. API (all under `/api`)

Employee: `GET me/leave/dashboard`, `GET me/leave/balances`, `GET me/leave`, `POST me/leave`, `POST me/leave/:id/cancel`, `GET me/leave/:id/trail`, `GET me/leave/ledger`, `GET me/holidays`, `POST me/comp-off`, `GET me/comp-off`.
Manager: `GET leave/team/dashboard`, `GET leave-requests` (own team), approvals via `GET approvals/inbox`, `POST approvals/:id/decide`.
HR/Admin: `GET leave/hr/dashboard`, `POST leave-requests` (enter for employee, optional exceptional approval), `POST leave-requests/:id/cancel`, `GET leave/balances`, `GET leave/ledger`, `POST leave/balances/adjust`, `GET|PUT leave/settings`, `GET leave/year-end/:year/preview`, `POST leave/year-end/:year/run`, `GET leave/el-forecast`, `POST leave/holidays/statutory/:year`, `GET leave/holidays/check/:year`, `GET|POST comp-off`, `GET leave/unauthorized`, `PATCH leave/unauthorized/:id`, `POST leave/unauthorized/:id/convert`, `POST leave/jobs/unauthorized|comp-off-expiry`, `GET leave/encashment/:employeeId`.
Reports: `GET leave/reports`, `GET leave/reports/:key?format=json|xlsx|pdf` (keys: daily, monthly, ledger, department, site, annual, lwp, pending, el_carry_forward, unauthorized, comp_off, wfh).

New rights: `leave.team` (managers see their team), `leave.reports` (reports). Existing `leave.manage` = HR/Admin control.

## 5. Legal notes — confirm with your labour consultant

* Figures follow the Gujarat Shops & Establishments Act 2019, Sec. 18. Since 16 Dec 2025 that Act applies in full only to establishments with **20 or more workers**; the policy’s own note asks to check coverage — the rules are all configurable either way.
* Maternity leave is granted by HR per the Maternity Benefit Act (not auto-credited); paternity days are per company policy.
* Holiday work: the system pays **2 × the daily rate** (monthly salary ÷ 26) as an extra earning and gives a comp-off. Confirm this matches how you read “double wages” before relying on it.
* Leave encashment uses monthly salary ÷ 26 (configurable).

## 6. Tests

`npm run test:e2e` — 47 end-to-end tests (32 existing + 15 for this module: notice rules, holiday exclusion, cross-year split, reservation, single debit/reversal, parallel duplicate submissions, approval hierarchy by category, paid vs LWP salary effect, comp-off & double wages & expiry, WFH rule, unauthorized absence, year-end lapse/credit/EL accrual/63 cap/encashment/idempotency, new-joiner pro-rating, dashboards, festival holidays, all reports in Excel & PDF).

## 7. Easy apply & popups (employee)

* **Apply in 4 taps:** What (Leave / Half day / WFH / Few hours) → Which leave (tiles show days left) → When (Today / Tomorrow / choose dates) → Reason (one-tap reasons or type / speak).
* **Live summary before sending:** working days, holidays & weekly offs not counted, balance left after the request, unpaid warning, document needed, and **who will approve** (names). Rule problems (notice, balance) show here in red before sending; an *Emergency* switch appears when notice is short.
* **"Request sent!" popup** with request number, dates and the approver's name.
* **"Congratulations! Your leave is approved" popup** (green, 🎉) as soon as the final approval is given — also "not approved" with the reason, and comp-off approved. Shown once per employee across Android, web and iPhone; checked on app open, when coming back to the app and every minute while it is open. English / हिंदी follows the app language.
* API: `POST me/leave/preview`, `GET me/leave/updates`, `POST me/leave/updates/seen`. Migration `015_leave_popups.sql` marks older decisions as already seen.
