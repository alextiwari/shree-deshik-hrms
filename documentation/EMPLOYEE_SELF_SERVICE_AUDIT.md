# Employee Mobile Self-Service — Repository Audit

Audit date: 12 Dec 2026
Repository: alextiwari/shree-deshik-hrms
Audited ref: feature/pending-erp-modules
Purpose: inspect existing implementation before adding employee profile update and approval workflows.
Scope: read-only repository inspection. No application code, database, main branch or production deployment changed by this audit.

## Executive result

The repository already contains a working-looking first-generation employee self-service foundation. It is not accurate to build a second profile or document centre from scratch. The next implementation must harden the existing profile update flow, introduce auditable approval requests for controlled/sensitive changes, and extend the existing employee document centre and mobile UI only where gaps are confirmed.

Status labels below mean source-code presence observed during this audit, not runtime verification.

## Existing source locations and observed capabilities

| Area | Source | Observed status |
|---|---|---|
| Employee mobile profile | `android-app/lib/screens/mydetails.dart` | Present: contact, address, emergency contact, DOB, bank, IFSC, PAN, Aadhaar, nickname; fields are gated by API-provided self-editable list. |
| Mobile family & insurance | `android-app/lib/screens/mydetails.dart` | Present: view/add/edit/remove own family records; view insurance policy and covered members. |
| Mobile profile entry | `android-app/lib/screens/more.dart`, `android-app/lib/screens/shell.dart` | Present: “My profile” in Me menu; employee app has a dedicated Me tab. |
| Profile API | `backend/src/modules/employees.ts` | Present: GET/PATCH `/me/profile`, POST `/me/photo`, GPS consent. |
| Family API | `backend/src/modules/people.ts` | Present: own family read/write endpoints and HR employee-scoped endpoints. |
| Sensitive storage | `backend/src/modules/employees.ts`, `backend/src/core/crypto.ts` | Present: bank account, PAN and Aadhaar are encrypted at rest; profile response masks them. |
| Employee admin screen | `admin-web/app/employees/page.tsx` | Present: profile/org/work/salary/bank/attendance/assets/docs/family/letters tabs; sensitive and salary permissions referenced in UI. |
| Document centre | `admin-web/app/documents/page.tsx` | Present: page mounts shared DocumentCentre component. Full component/API behavior still requires focused audit. |
| Approval inbox | `admin-web/app/approvals/page.tsx` | Present: generic approval inbox and approve/reject UI for existing request types. Employee profile-change type not yet verified as supported. |
| Employee information/policies | `backend/src/modules/selfservice.ts` | Present: policy read/acknowledgement, help/complaints and other employee self-service routes. |
| Database | `database/migrations/001_core_schema.sql`, `013_family_insurance_login_birthday.sql` | Present: employee master, encrypted identity/bank columns, self_editable_fields, family and insurance tables. |
| Mobile tests | `android-app/test/` | Test directory exists; profile-update-specific tests not yet verified. |
| API E2E tests | `tests/e2e/` | Existing suites cover CRM, ERP, loans, AI, workflows and leave; employee profile-change approval tests not found in directory listing. |

## Important findings / gaps to address

1. Current `PATCH /me/profile` writes every allowed field directly to the employee master. This includes bank account, PAN, Aadhaar, IFSC and date of birth when enabled in `self_editable_fields`. Notifications to HR/Accountant are sent after the update, but notification is not an approval gate.
2. Current mobile profile form submits changes directly to `PATCH /me/profile`; there is no observed “My Requests” approval timeline in this screen.
3. Family member add/edit/delete endpoints write directly to `employee_family`. The employee is correctly restricted to their own employee_id, but edits/removals do not yet follow the requested approval/verification workflow.
4. The profile API uses a server-side employee identity via `requireEmployee(u)` and limits fields to `SELF_ALLOWED`; preserve this ownership protection. Do not trust an employee ID supplied by the app.
5. Bank account, PAN and Aadhaar are encrypted and masked in the profile response. New workflows must retain this behavior and avoid sensitive values in notifications, logs, audit payloads and reviewer screens unless explicitly authorized.
6. Employee photo upload is a separate `POST /me/photo` path and updates the employee master immediately. Confirm file ownership/type checks and whether profile-photo changes need approval; low-risk photo changes may remain immediate subject to safe file validation.
7. Family/insurance data includes sensitive Aadhaar/medical details. Employee-facing family screens currently show data from the own-family bundle. Review masking and whether family Aadhaar should be hidden by default even from the mobile UI.
8. Generic approvals exist, but custom request type support and transactional application of profile changes have not yet been confirmed. Reuse the existing approval engine only if it can guarantee request ownership, reviewer authorization, immutable before/after values, and apply-once semantics.
9. Employee admin UI already has profile and documents tabs. Extend the existing screens/DocumentCentre instead of adding duplicate routes or tables.
10. No source-level or CI test run was performed during this remote read-only audit. GitHub source inspection alone does not prove build success or deployed behavior.

## Recommended first implementation slice

Deliver one coherent vertical slice before expanding every profile field:

- Introduce a dedicated employee profile-change request record (or reuse the generic approval engine only after proving it supports this use case).
- Keep low-risk contact/preferences edits configurable; make bank, IFSC, bank account, PAN, Aadhaar, DOB, legal name, address-proof and family/nominee changes request-based by default.
- Employee mobile: submit change request, attach evidence through the existing private file service, save draft where supported, see request status, answer HR clarification, and view decision.
- HR admin: review queue with employee identity, requested field names, masked current/new values, evidence preview, reason, approve/reject/need-more-info and effective date.
- Apply approved changes transactionally exactly once; preserve old value, new value, requester, reviewer, reason, evidence, timestamps and status in audit history.
- Ensure bank/payroll changes require the designated payroll role; identity documents and family details remain restricted.
- Keep official controlled fields (employee code, joining date, designation, department, manager, employment status, salary, attendance, permissions and project access) HR-controlled.
- Add backend unit/integration/E2E tests for ownership, role permissions, validation, masking, approval transitions, duplicate retries, file access and no-update-before-approval.
- Add Flutter widget tests for form validation and request-status rendering; run backend build and test suites plus Flutter analyze/test in a suitable CI/runtime.

## Migration and release constraints

- The branch currently contains migrations through `029_missed_punch_variants_extras.sql`. Confirm the exact latest migration again immediately before creating a new one.
- Never edit an applied migration. Use the next sequential migration only if the chosen design needs schema changes.
- Work only on `feature/pending-erp-modules`. Do not merge, deploy, update production data or trigger the production updater without separate explicit owner approval.
- Initial project portfolio remains restricted to Ayodhya Villa, Shree Deshik Industrial Park, Divine Enclave and Rukhmani Heights. Do not create new masters/data/workflows for excluded projects.

## Audit conclusion

Existing mobile profile, family/insurance, employee admin, document-centre and generic approvals foundations are present. The most important confirmed gap is that sensitive profile changes are currently saved directly and only notify HR afterwards. The first code change should close this approval gap while preserving the existing API/mobile experience. Remaining claims require runtime tests before being marked implemented.
