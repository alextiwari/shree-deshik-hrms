# Backend API Documentation

Base URL: `https://<your-domain>/api` · JSON over HTTPS · Auth: `Authorization: Bearer <JWT>` from `POST /api/auth/login` (email **or** employee ID + password).

- Errors: `{statusCode, message, errors?[]}` — 400 validation, 401 not logged in, 403 no permission, 404, 409 business-rule conflict (duplicate payment, locked payroll, overlap…).
- Files: multipart field `file`; type checked by content (magic bytes), not extension. Downloads: `GET /api/files/:id` (authorized) — add `?download=1` for attachment.
- Realtime: Socket.IO at `/api/ws` (auth `{token}`), events `notification`, `attendance`, `gps:update`, `gps:stopped`, `branding`.
- Generic masters: `/api/m/:resource` (GET list with `?search=` & filters, GET one, POST, PATCH, DELETE→deactivate) for: departments, designations, projects, sites, shifts, holidays, leave_types, leave_balances, expense_categories, asset_categories, assets, allowance_types, employee_allowances, allowance_usage, announcements, job_openings, candidates, trainings, warnings, appraisals, reminder_rules, approval_workflows, org_approvers, salary_advances, payroll_adjustments, companies.

**155 routes** (extracted from the running server):

## Employee self-service (/api/me/*) — used by Android app & employee web
| Method | Path |
|---|---|
| GET | `/api/me/allowances` |
| POST | `/api/me/allowances/:id/usage` |
| GET | `/api/me/announcements` |
| GET | `/api/me/assets` |
| POST | `/api/me/assets/:assignmentId/acknowledge` |
| GET | `/api/me/attendance` |
| GET | `/api/me/attendance/corrections` |
| POST | `/api/me/attendance/corrections` |
| POST | `/api/me/attendance/punch-in` |
| POST | `/api/me/attendance/punch-out` |
| GET | `/api/me/attendance/today` |
| GET | `/api/me/audio` |
| POST | `/api/me/audio/clips` |
| POST | `/api/me/audio/prefs` |
| POST | `/api/me/device-token` |
| GET | `/api/me/documents` |
| POST | `/api/me/documents` |
| GET | `/api/me/expenses` |
| POST | `/api/me/expenses` |
| PATCH | `/api/me/expenses/:id` |
| POST | `/api/me/expenses/:id/attachments` |
| POST | `/api/me/expenses/:id/submit` |
| GET | `/api/me/expenses/summary` |
| POST | `/api/me/files` |
| POST | `/api/me/gps-consent` |
| POST | `/api/me/gps/points` |
| GET | `/api/me/leave` |
| POST | `/api/me/leave` |
| POST | `/api/me/leave/:id/cancel` |
| GET | `/api/me/leave/:id/trail` |
| GET | `/api/me/leave/balances` |
| GET | `/api/me/ledger` |
| GET | `/api/me/notifications` |
| POST | `/api/me/notifications/read` |
| GET | `/api/me/payslips` |
| GET | `/api/me/payslips/:id` |
| POST | `/api/me/photo` |
| GET | `/api/me/profile` |
| PATCH | `/api/me/profile` |
| GET | `/api/me/reminders/today` |
| POST | `/api/me/resignation` |
| POST | `/api/me/selfie` |
| GET | `/api/me/tasks` |
| POST | `/api/me/tasks/:id/status` |
| GET | `/api/me/worklogs` |
| POST | `/api/me/worklogs` |

## approvals
| Method | Path |
|---|---|
| POST | `/api/approvals/:id/decide` |
| GET | `/api/approvals/inbox` |

## assets
| Method | Path |
|---|---|
| POST | `/api/assets/:id/assign` |
| GET | `/api/assets/:id/history` |
| POST | `/api/assets/:id/repair` |
| POST | `/api/assets/:id/repair-complete` |
| POST | `/api/assets/:id/return` |
| POST | `/api/assets/:id/transfer` |

## assets-report
| Method | Path |
|---|---|
| GET | `/api/assets-report/unreturned` |

## assets-summary
| Method | Path |
|---|---|
| GET | `/api/assets-summary` |

## attendance
| Method | Path |
|---|---|
| PATCH | `/api/attendance/:id` |
| GET | `/api/attendance/:id/history` |
| GET | `/api/attendance/daily` |
| POST | `/api/attendance/manual` |
| GET | `/api/attendance/monthly` |

## attendance-corrections
| Method | Path |
|---|---|
| GET | `/api/attendance-corrections` |

## audio
| Method | Path |
|---|---|
| GET | `/api/audio/assignments` |
| POST | `/api/audio/assignments` |
| DELETE | `/api/audio/assignments/:id` |
| GET | `/api/audio/clips` |
| POST | `/api/audio/clips` |
| PATCH | `/api/audio/clips/:id` |

## audit-logs
| Method | Path |
|---|---|
| GET | `/api/audit-logs` |

## auth
| Method | Path |
|---|---|
| POST | `/api/auth/change-password` |
| POST | `/api/auth/login` |
| GET | `/api/auth/me` |

## branding
| Method | Path |
|---|---|
| PATCH | `/api/branding` |
| POST | `/api/branding/:kind` |
| GET | `/api/branding/history` |

## candidates
| Method | Path |
|---|---|
| POST | `/api/candidates/:id/convert` |

## dashboard
| Method | Path |
|---|---|
| GET | `/api/dashboard` |

## employees
| Method | Path |
|---|---|
| GET | `/api/employees` |
| POST | `/api/employees` |
| GET | `/api/employees/:id` |
| PATCH | `/api/employees/:id` |
| GET | `/api/employees/:id/documents` |
| POST | `/api/employees/:id/documents` |
| GET | `/api/employees/:id/onboarding` |
| POST | `/api/employees/:id/onboarding` |
| POST | `/api/employees/:id/transfer` |
| GET | `/api/employees/:id/transfers` |

## employees-export.xlsx
| Method | Path |
|---|---|
| GET | `/api/employees-export.xlsx` |

## employees-import
| Method | Path |
|---|---|
| POST | `/api/employees-import` |

## exits
| Method | Path |
|---|---|
| GET | `/api/exits` |
| POST | `/api/exits` |
| GET | `/api/exits/:id/clearance` |
| POST | `/api/exits/:id/settle` |

## expenses
| Method | Path |
|---|---|
| GET | `/api/expenses` |
| GET | `/api/expenses/:id` |
| POST | `/api/expenses/:id/payments` |
| POST | `/api/expenses/:id/request-info` |

## expenses-export.csv
| Method | Path |
|---|---|
| GET | `/api/expenses-export.csv` |

## files
| Method | Path |
|---|---|
| GET | `/api/files/:id` |

## gps
| Method | Path |
|---|---|
| GET | `/api/gps/live` |
| GET | `/api/gps/report` |
| GET | `/api/gps/route` |

## health
| Method | Path |
|---|---|
| GET | `/api/health` |

## leave-requests
| Method | Path |
|---|---|
| GET | `/api/leave-requests` |
| GET | `/api/leave-requests/:id/trail` |

## ledger
| Method | Path |
|---|---|
| GET | `/api/ledger/employee/:id` |
| GET | `/api/ledger/project/:id` |
| GET | `/api/ledger/projects` |
| GET | `/api/ledger/summary` |

## m
| Method | Path |
|---|---|
| GET | `/api/m/:res` |
| POST | `/api/m/:res` |
| DELETE | `/api/m/:res/:id` |
| GET | `/api/m/:res/:id` |
| PATCH | `/api/m/:res/:id` |

## onboarding
| Method | Path |
|---|---|
| POST | `/api/onboarding/:id/toggle` |

## payroll
| Method | Path |
|---|---|
| GET | `/api/payroll/items/:id` |
| GET | `/api/payroll/runs` |
| POST | `/api/payroll/runs` |
| GET | `/api/payroll/runs/:id` |
| POST | `/api/payroll/runs/:id/approve` |
| POST | `/api/payroll/runs/:id/lock` |
| POST | `/api/payroll/runs/:id/recalculate` |
| GET | `/api/payroll/runs/:id/register.csv` |
| POST | `/api/payroll/runs/:id/reject` |
| POST | `/api/payroll/runs/:id/submit` |

## payslips
| Method | Path |
|---|---|
| GET | `/api/payslips/:id.pdf` |

## permissions
| Method | Path |
|---|---|
| GET | `/api/permissions` |

## policies
| Method | Path |
|---|---|
| GET | `/api/policies` |
| POST | `/api/policies` |
| POST | `/api/policies/:id/preview` |
| POST | `/api/policies/:id/submit` |

## public
| Method | Path |
|---|---|
| GET | `/api/public/branding` |

## reports
| Method | Path |
|---|---|
| GET | `/api/reports/:name` |

## roles
| Method | Path |
|---|---|
| GET | `/api/roles` |
| POST | `/api/roles` |
| PATCH | `/api/roles/:id` |

## settings
| Method | Path |
|---|---|
| GET | `/api/settings` |
| PATCH | `/api/settings/:key` |

## setup
| Method | Path |
|---|---|
| POST | `/api/setup/initial-admin` |
| GET | `/api/setup/status` |

## tasks
| Method | Path |
|---|---|
| GET | `/api/tasks` |
| POST | `/api/tasks` |
| POST | `/api/tasks/:id/decide` |

## themes
| Method | Path |
|---|---|
| GET | `/api/themes` |
| POST | `/api/themes` |
| DELETE | `/api/themes/:id` |
| PATCH | `/api/themes/:id` |
| POST | `/api/themes/:id/activate` |
| POST | `/api/themes/validate` |

## users
| Method | Path |
|---|---|
| GET | `/api/users` |
| POST | `/api/users` |
| PATCH | `/api/users/:id` |
| POST | `/api/users/:id/reset-password` |

## worklogs
| Method | Path |
|---|---|
| GET | `/api/worklogs` |
| POST | `/api/worklogs/:id/review` |
