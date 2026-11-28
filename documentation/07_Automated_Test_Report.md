# Automated Test Report — Preview Build 1.0.0-preview

Run date: 28 Nov 2026 · Environment: Linux, Node 22, PostgreSQL 17.2 (fresh database + demo seed) · Raw logs: `tests/reports/`

## Summary
| Suite | Passed | Failed | Not tested |
|---|---|---|---|
| Engine unit tests (payroll, GPS, reminders, themes, audio) | 28 | 0 | — |
| End-to-end API workflow tests (real HTTP + real PostgreSQL) | 16 | 0 | — |
| Admin web build (33 pages, static export) + browser render of every page | 33 | 0 | — |
| Android app (Flutter) compile / device tests | — | — | **Not tested** (Flutter/Android SDK download blocked in build sandbox) |
| Windows installer (Tauri) build | — | — | **Not tested** (requires Windows build host — CI job provided) |
| Docker image build | — | — | **Not tested** (no Docker daemon in sandbox) |
| Real-device GPS / background tracking / push notifications | — | — | **Not tested** (needs physical Android phone) |

## End-to-end workflows (16 / 16 passed)
| Result | Test |
|---|---|
| ✅ PASSED | login / authentication |
| ✅ PASSED | role-based permissions |
| ✅ PASSED | employee creation and editing (auto ID, login, salary authorization, audit) |
| ✅ PASSED | GPS consent is required, geofence evaluated, tracking stops after punch-out |
| ✅ PASSED | different working-hour policies per employee (no fixed 8 hours) |
| ✅ PASSED | attendance correction request → manager approval updates attendance |
| ✅ PASSED | multi-level sequential leave approval, balance, attendance calendar, notifications |
| ✅ PASSED | half-day, hourly permission, late-arrival permission, rejection, insufficient balance |
| ✅ PASSED | parallel approval workflow (configurable) |
| ✅ PASSED | expense: bill upload, multi-level approval with verified amount, payments, duplicate prevention, ledgers, downloads |
| ✅ PASSED | salary calculation, maker-checker approval, locking, payslip generation & download |
| ✅ PASSED | policy versioning: effective dates, preview, approval, no retroactive change to locked payroll |
| ✅ PASSED | asset assignment, acknowledgement, transfer, return, repair, exit clearance |
| ✅ PASSED | ringtone uploads, employee preferences, reminder scheduling |
| ✅ PASSED | branding, logo upload and theme changes apply without code changes |
| ✅ PASSED | tasks, work logs, dashboard KPIs, reports export |

Each E2E test asserts many rules, e.g. salary-change requires reason + audit, double punch-in blocked, no GPS stored without consent, tracking stops after punch-out, sequential/parallel approvals, approval cannot be acted on by others, leave balance & calendar update, payment duplicates/over-payment blocked, bill download allowed for accountant & blocked for other employees, maker-checker on payroll, locked payroll freezes attendance, payroll-reimbursement not double counted, policy back-dating into locked period blocked, assets cannot be double-assigned, exit clearance flags unreturned vehicle, non-audio uploads rejected, theme changes apply via public branding API.

## Unit tests (28 / 28 passed)
| Result | Test |
|---|---|
| ✅ PASSED | no fixed 8-hour rule: requirement comes from shift / employee / policy |
| ✅ PASSED | half day / absent thresholds and late detection |
| ✅ PASSED | overtime only beyond required + minimum |
| ✅ PASSED | overnight shift |
| ✅ PASSED | monthly calendar basis: full month = full salary; LOP for absent and unpaid leave |
| ✅ PASSED | late penalty: half-day after every 3 lates |
| ✅ PASSED | daily wage worker with paid holidays and per-km allowance with limit |
| ✅ PASSED | statutory PF/ESI/PT when enabled, deduction cap warning |
| ✅ PASSED | reimbursement through payroll is added once and outside deduction cap |
| ✅ PASSED | policy validators reject bad config |
| ✅ PASSED | haversine ~111km per degree latitude |
| ✅ PASSED | geofence inside/outside |
| ✅ PASSED | route distance ignores inaccurate and jitter points |
| ✅ PASSED | freshness is honest |
| ✅ PASSED | site visit detection |
| ✅ PASSED | coordinate validation rejects null island |
| ✅ PASSED | reminders use the employee shift (10:00 IST → 09:50 IST = 04:20Z) |
| ✅ PASSED | approved leave suppresses reminders |
| ✅ PASSED | greeting slots |
| ✅ PASSED | clip resolution order |
| ✅ PASSED | brand themes are valid with good contrast |
| ✅ PASSED | invalid colours rejected |
| ✅ PASSED | contrast math |
| ✅ PASSED | exports |
| ✅ PASSED | generated tone is a valid WAV with correct duration |
| ✅ PASSED | rejects non-audio |
| ✅ PASSED | mp3 detection |
| ✅ PASSED | manifest excludes inactive clips |

## Salary verification
Verified in tests: per-day rate = salary ÷ configured divisor (e.g. ₹26,000 ÷ 31 = ₹838.71), LOP = unpaid days × day rate, net = gross − deductions for every employee, PF 12% on capped PF wage, ESI only under gross ceiling, half-day-after-N late rule, daily-wage worker paid holidays, per-km allowance capped at monthly limit. Sample payslip: `documentation/Sample_Payslip_SDI-0006_2026-10.pdf`.

**Not claimed:** production readiness. Statutory rates (PF/ESI/PT, minimum wage, OT multiplier) are configurable defaults and must be confirmed by your CA/HR for your state and establishment.
