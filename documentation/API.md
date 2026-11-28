# API (Phase 1) – base `/api/v1`, JSON, `Authorization: Bearer <accessToken>`

Validation errors return `400` with messages; missing/expired login `401`; missing permission `403`. Unknown fields are rejected.

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | /health | public | API + database check |
| POST | /auth/login | public | `{login, password}` (login or employee code). 5 wrong attempts → 15-minute lock |
| POST | /auth/change-password | any | `{current, next}` – min 10 chars, letters + numbers |
| GET | /auth/me | any | current user |
| GET/POST | /users · PATCH /users/:id | users.manage | accounts & roles (Super Admin only) |
| GET/PUT | /company | read: any · write: org.write | name, tagline |
| GET/POST/PATCH | /departments, /designations, /projects, /sites | org.read / org.write | organisation & geofenced sites |
| GET | /hierarchy | org.read | reporting tree |
| GET | /employees?q&departmentId&status&projectId&page | employees.read | list (salary only for HR/Accounts/Super Admin) |
| GET | /employees/export.csv | employees.read | CSV (formula-safe) |
| GET/POST/PATCH | /employees, /employees/:id | employees.read / write | profile; org changes saved to transfer history |
| POST | /employees/import | employees.write | `{rows:[…]}` all-or-nothing |
| GET/PATCH | /me/profile | own | self-service (mobile, email, address, emergency contact) |
| POST | /me/gps-consent | own | `{consent}` – required for GPS attendance |
| GET/POST/PATCH | /shifts | write: shifts.write | shifts (any timing, night shifts, breaks, grace, weekly offs) |
| POST | /shifts/assign | shifts.write | `{employeeIds, shiftId, effectiveFrom, weeklyOffs?}` |
| GET | /roster?from&days | attendance.team | duty roster (team-scoped) |
| GET/POST/DELETE | /holidays | write: shifts.write | company / department / project / site holidays |
| GET/POST | /rules | rules.read / write | rule versions; POST creates draft v1 |
| POST | /rules/:ruleKey/versions | rules.write | new version (draft) |
| PATCH | /rules/:id | rules.write | edit draft/rejected |
| POST | /rules/:id/submit · /approve · /reject | write / approve | approval flow – creator cannot approve; locked payroll periods protected |
| POST | /rules/:id/preview | rules.read | `{employeeId, period}` compare with current rule, nothing saved |
| GET/POST/DELETE | /rules/assignments | rules.read / write | company / department / designation / project / site / employee |
| GET | /rules/resolve?employeeId&date | rules.read | which rule applies |
| POST | /attendance/punch-in · /punch-out | own | multipart: `lat, lng, accuracyM, source, deviceId, selfie?` |
| GET | /attendance/me?month | own | own month (same engine as payroll) |
| GET | /attendance/daily?date | attendance.team | register (team-scoped) |
| GET | /attendance/calendar?employeeId&month | attendance.team | day statuses with reasons |
| PUT | /attendance/:employeeId/:date | attendance.edit | HR edit, reason required, history kept |
| GET | /attendance/:employeeId/:date/history | attendance.team | change history |
| POST/GET | /attendance/corrections | own / team | correction requests |
| POST | /attendance/corrections/:id/decide | corrections.decide | `{approve, comment}` – not own, team only |
| GET | /payroll/preview?employeeId&period | payroll.read | itemised salary with rule per line |
| POST | /payroll/runs | payroll.calculate | `{period}` calculate / recalculate (not if locked) |
| POST | /payroll/runs/:period/approve | payroll.approve | calculator cannot approve |
| POST | /payroll/runs/:period/lock | payroll.lock | after month end; warnings need `{acknowledgeWarnings, reason}` |
| GET | /payroll/runs · /payroll/runs/:period | payroll.read | runs & lines |
| GET | /me/payslips · /me/payslips/:period | own | finalised payslips only |

## Phase 2 – leave, approvals, notifications, payslips, dashboard
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET/POST/PUT | /leave/types · /leave/types/:id | read: any · write: rules.write | category leave / permission / wfh, paid, quota, half-day, hourly, document, colour |
| GET/POST/PUT | /leave/workflows · /leave/workflows/:id | rules.write | scope, types, steps `{stepOrder, approverType, parallelRule, isFinalAuthority}`, notifyRoles, emergency |
| POST | /leave/requests | own | JSON or multipart (`documents`); durationType full_day / half_day / multi_day / hourly / custom_time |
| POST | /leave/emergency | own | `{startDate, endDate?, reason?}` – only the date is required |
| GET | /leave/requests | own / team | filters: status, emergency, category, employeeId, departmentId, projectId, from, to, awaitingMe, mine |
| GET | /leave/requests/:id | own / approver / HR | approval chain, attachments, history |
| POST | /leave/requests/:id/approve · /reject | current-stage approver (Super Admin: `override`) | `{comment, override?}` – reject needs a comment |
| POST | /leave/requests/:id/cancel | employee / HR | cancels pending or revokes approved (not in locked month) |
| GET | /leave/files/:fileId | same as request | document download |
| GET | /leave/calendar?month | team | requests + holidays |
| GET | /leave/balances?employeeId&year | own / employees.read | opening, adjusted, used, pending, available |
| POST | /leave/balances/adjust | employees.write | `{employeeId, leaveTypeId, year, days, reason}` |
| GET | /notifications · /notifications/count | own | `?unread=true` |
| POST | /notifications/:id/read · /read-all · /devices | own | device token for FCM |
| GET | /dashboard/summary | dashboard | live KPIs |
| GET | /audit?limit | audit.read | append-only log |
| GET | /me/payslips/:period/pdf | own | locked months only |
| GET | /payroll/runs/:period/payslips/:employeeId/pdf | payroll.read | locked months only |

## Phase 3 – assets, allowances, expenses, ledgers, tasks, HR lifecycle
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET/POST/PUT | /assets/categories | assets.read / assets.write | `trackImei` = IMEI or serial required |
| GET/POST/PUT | /assets · /assets/:id | assets.read / assets.write | filters status, categoryId, employeeId, projectId, q, warrantyWithinDays; detail has custody history, events, repair cost |
| POST/GET | /assets/:id/invoice | assets.write / assets.read | multipart `file` |
| POST | /assets/:id/issue · /transfer · /return · /repair · /lost · /retire | assets.write | return/lost may *propose* `recoveryAmount` + `recoveryReason` |
| POST | /assets/assignments/:id/acknowledge | the receiving employee | |
| POST | /assets/assignments/:id/recovery | assets.recovery.decide (not the proposer) | `{decision: approve|waive, comment, amount?}` |
| GET | /assets/summary · /assets/reports/unreturned · /assets/recoveries · /me/assets | | |
| GET/POST/PUT | /allowances/types | write: allowances.write | calcMethod fixed_monthly, per_present_day, per_km, per_trip, actual_claim |
| GET/POST | /allowances/assignments | allowances.read / write | scope employee/department/designation/project, rate, cap, dates – starts as pending_approval |
| POST | /allowances/assignments/:id/approve · /reject · /status | allowances.approve (not creator) / allowances.write | status: pause, resume, discontinue |
| GET | /allowances/assignments/:id/history · /allowances/employee/:id · /me/allowances | | |
| GET/POST | /advances · /advances/:id · /me/advances | allowances.read / write | `{employeeId, kind, amount, monthlyRecovery, startPeriod, reason}` |
| POST | /advances/:id/decide | allowances.approve (not creator) | |
| GET/POST/PUT | /expenses/categories | expenses.config | unit amount / km / trip, rate or linked allowance, per-claim limit, receipt required |
| GET/POST/DELETE | /work-logs | own (team read for managers) | |
| POST/PUT | /expenses/claims · /expenses/claims/:id | own | items[]: expenseDate, categoryId, description, amount or quantity, workLogId |
| POST | /expenses/claims/:id/attachments | own (draft / info requested) or reviewer | multipart `files[]`, optional `itemId` |
| GET/DELETE | /expenses/attachments/:id | owner / reviewer / team manager | delete = recorded removal |
| POST | /expenses/claims/:id/submit · /cancel | own | |
| POST | /expenses/claims/:id/review | expenses.review (not own) | `{action: start|request_info|approve|reject, comment, items:[{id, approvedAmount, adjustReason}]}` |
| POST | /expenses/claims/:id/schedule | expenses.pay | `{payVia: direct|payroll, payrollPeriod}` |
| POST | /expenses/claims/:id/payments | expenses.pay (not own) | `{amount, paidOn, method, reference}` – no overpayment, no duplicate reference |
| GET | /expenses/claims (mine, status=open|payable|…, employeeId, projectId, from, to) · /expenses/claims/:id | own / team / review | detail includes policy warnings |
| GET | /ledgers/employees · /ledgers/employees/:id · /ledgers/projects · /ledgers/export.csv?type= | ledgers.read (statement: also self) | |
| POST/GET | /tasks · /tasks/:id | tasks.assign (own team) / assignee | `assigneeIds[]` → one task per person |
| POST | /tasks/:id/update | assignee | multipart: status, progress, note, `photos[]` |
| POST | /tasks/:id/review | assigner / HR | `{decision: complete|reopen|cancel, note}` |
| GET | /performance/summary · /performance/team | performance.write | |
| POST/PUT/GET | /appraisals · /appraisals/:id · /appraisals/:id/share · /appraisals/:id/acknowledge · /me/appraisals | performance.write / employee | |
| POST/GET/PUT | /trainings · /trainings/:id/participants(/:employeeId) · /me/trainings | training.manage | |
| GET/POST/PUT | /recruitment/openings · /recruitment/candidates(/:id) · /stage · /hire · /resume | recruitment.manage | hire needs employees.write |
| GET/POST | /onboarding · /onboarding/:employeeId(/items) · /onboarding/items/:id | employees.write (self: read) | |
| GET/POST | /employees/:id/documents · /documents/:id/verify · /documents/:id/file · DELETE /documents/:id · /documents/expiring | hr.documents or self | |
| GET/POST | /hr/warnings · /hr/warnings/:id/acknowledge · /me/warnings | hr.warnings / employee | |
| GET/POST | /announcements · /announcements/:id/read | announcements.write to post | audience all / department / project / site |
| POST/GET | /exits · /exits/:id · /me/exit | self (resignation) / exits.manage / exits.clear | |
| POST | /exits/:id/decide · /withdraw · /refresh · /clearance/:itemId | exits.manage / owner of the item | |
| POST | /exits/:id/fnf/prepare · /fnf/approve · /fnf/pay | exits.manage / fnf.approve (not preparer) / fnf.pay | |

## Phase 4 – GPS, sounds, reminders, branding, reports, live
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | /gps/config | any employee | ping interval, accuracy limit, whether a session is open |
| POST | /gps/points | the employee (own session only) | `{points:[{recordedAt, lat, lng, accuracyM, speedMps?, batteryPct?, isMocked?}]}` → `{trackingActive, accepted, rejected, intervalSec}`; `trackingActive:false` = phone must stop |
| GET | /gps/live · /gps/route?employeeId&date · /gps/report?date | gps.view (own team for managers) | route views are audit-logged |
| GET/PUT | /gps/settings | gps.settings | |
| GET | /me/gps/today | self | |
| POST | /me/gps-consent | self | `{consent}`; withdrawing ends the session at once |
| GET/POST/PUT | /sounds · /sounds/:id · /sounds/:id/file · POST /me/sounds | sounds.manage (list/play: everyone) | multipart `file, name, category, licenseNote, durationSec` |
| GET/POST/DELETE | /sounds/assignments(/:id) | sounds.manage | event → sound for company / department / designation / employee |
| GET/PUT/DELETE | /me/sounds/prefs(/:eventKey) | self | `{eventKey, soundId}` |
| GET/POST/PUT | /reminders · /reminders/:id · /reminders/:id/deliveries | reminders.manage (personal: self) | schedule once / daily / weekly / shift_start / shift_end + offset; skip rules; repeats; escalation |
| GET | /me/reminders/schedule?days · /me/today-status | self | used by the phone to schedule offline |
| POST | /me/delivery-log | self | `{deliveryId?, notificationId?, event, detail?}` |
| GET | /branding?target=admin\|employee · /branding/assets/:id | **public** | published theme + company name/logo |
| PUT | /branding/company · GET/POST /branding/assets | branding.write | raster images only |
| GET/POST/PUT | /themes · /themes/:id · /themes/:id/history · /themes/check · /themes/:id/duplicate · /themes/:id/publish | branding.write | publish blocked if contrast < 3:1 |
| GET | /reports · /reports/:key?month\|from&to\|date&departmentId&projectId&format=json\|csv\|xlsx\|pdf | reports.view + the report's own permission | every export audited |
| WS | /api/v1/live (socket.io, `auth.token` = access token) | logged-in | events `notification`, `gps` (after `watch` – own team only) |
