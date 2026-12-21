# SDIHRMS Initial Feature Gap Audit

Date: 2026-12-21
Base inspected: main
Working branch: sdihrms/complete-real-estate-workflows
Method: static source/documentation review only. No live database, deployed server, customer data or production environment was accessed.

Status legend: Existing = documented/implemented in inspected source; Partial = present but needs coverage or integration review; Needs Fix = concrete issue found in static review; Not Yet Verified = inspect additional files/screens/tests before claiming complete.

| Area | Current evidence | Status | Next action |
|---|---|---|---|
| Dynamic project categories and fields | Project Engine documentation, project-engine module, field templates and project overrides | Existing | Verify project creation wizard UX and category-specific setup |
| Pricing modes and price history | Fixed/rate/hybrid/formula, approval and price history documented | Existing | Preserve rules; add integration tests for cost sheet and taxes |
| Inventory stacking and unit data | Stacking plan, unit data sheet, bulk upload documented | Existing | Audit lifecycle states, concurrency and 2D/3D visual mapping |
| Lead capture and CRM | CRM controller supports lead sources, assignment, scoring, calls, follow-ups and visits | Existing | Map all routes to user journeys and improve guided UX |
| Site visit verification | CRM visit functionality and GPS services exist | Partial | Verify GPS/geofence/OTP evidence, privacy, offline behaviour and manager review |
| Booking and payment schedules | Booking and booking-edit modules, custom stages and schedule helpers exist | Existing | Audit end-to-end booking state machine and approval UX |
| Receipt verification | Non-Accounts users create unverified receipts; Accounts can verify | Existing | Enforce verified-only downstream aggregation |
| Accounts auto-posting of CRM receipts | accounts.ts source query for crm_receipts does not filter verified_at; spec posts every returned receipt | Needs Fix | Add verified_at IS NOT NULL to source query; handle previously posted unverified source vouchers with safe reversal/repost strategy; add regression tests |
| Accounts receivables report | accounts/receivables query sums all crm_receipts without verified_at filter | Needs Fix | Sum only verified receipts; test unverified receipt does not inflate received amount |
| Booking schedule/payment balance calculations | scheduleOf is used by CRM and booking-edit; not fully traced in this pass | Not Yet Verified | Trace receipt inclusion rules and all consumers before editing |
| Refunds and booking-to-booking money transfer | Payments module includes refunds and transfer flows | Partial | Verify approval, verified-receipt basis and accounting reversal rules |
| Channel partners | CRM tables and partner functionality exist | Existing | Audit portal, commission calculation, TDS and payout lifecycle |
| Loan processing | CRM/post-sales docs describe loan tracking | Partial | Inspect bank application screens, agent portal and status transitions |
| Legal/agreement/registration | Unit handover fields and booking documents exist | Partial | Map document generation, signing, registration and audit trail |
| Construction | Operations module covers site checks, progress, drawings and related operations | Partial | Audit BOQ, milestones, contractor billing, quality and customer demand triggers |
| Procurement/store | Operations, materials and supplier modules exist | Partial | Map indent → approval → PO → GRN → stock → issue → supplier bill |
| Post-sales/customer service | Customer portal, booking schedules and post-sales capabilities documented | Partial | Audit tickets, possession checklist, warranty and maintenance workflows |
| HRMS/attendance/payroll | Existing modules and handover docs describe HRMS | Existing | Preserve existing workflows; add EXL navigation and training |
| Role-based permissions | Existing role + extra roles + grants/revokes; server-side @Perm rules | Existing | Build permission-to-menu matrix; test every route |
| Employee Experience Layer | No single integrated guided workflow/training layer verified in this pass | Partial | Design and implement over existing modules |
| Workflow builder | No configurable general-purpose workflow engine verified in this pass | Not Yet Verified | Inspect existing task/notification/approval primitives before proposing new schema |
| Multi-language | Existing web and Android translation conventions | Existing | Audit missing strings in newly added screens |
| AI assistant | Existing rule-based Shree assistant; paid AI API not allowed by handover | Existing | Keep free/rule-based unless owner explicitly changes decision |

## Confirmed high-priority financial issue

In `backend/src/modules/accounts.ts`, the `crm_receipts` source query selects receipts without a `verified_at IS NOT NULL` predicate, and its source mapper creates a receipt voucher for each selected row. In `backend/src/modules/payments.ts`, `insertReceipt()` deliberately creates receipts with `verified_at = NULL` for users without `crm.receipts`; Accounts verification is a separate endpoint. The receivables summary also sums all `crm_receipts` rows without a verification filter.

This is a static code finding, not proof of a live financial misstatement. Before modifying production behaviour:
1. inspect source-sync idempotency and reversal semantics;
2. inspect all receipt-derived balance and schedule calculations;
3. create isolated test fixtures for verified and unverified receipts;
4. ensure unverified rows never post or count as received;
5. safely reverse any already-synced unverified source voucher if such rows can exist;
6. add E2E regression tests and run full CI.

## Immediate engineering sequence

1. Finish the read-only map of existing Project Engine, CRM, booking, payments, accounts and UI routes.
2. Fix and test verified-only receipt treatment as P0.
3. Implement the project setup wizard by composing existing project/category/pricing/charges/document functions.
4. Implement a consistent inventory state machine and hold/allotment controls.
5. Add workflow-led CRM and booking navigation, preserving existing APIs.
6. Add post-sales, loan, legal, construction and procurement journeys after their existing capabilities are mapped.
7. Add the Employee Experience Layer and role-based training mode.
8. Add cross-module dashboards, alerts and analytics.

## Safety

- No production code or data changed during this audit.
- Do not edit existing SQL migrations; add a new numbered migration only if required.
- Never merge stale feature branches wholesale.
- Every functional change needs unit/E2E coverage and server-side permission checks.
- No deployment or merge to main without explicit owner approval.
