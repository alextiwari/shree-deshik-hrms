# SDIHRMS Complete Real Estate ERP/CRM Product Blueprint

Status: Initial product blueprint
Target branch: sdihrms/complete-real-estate-workflows
Production impact: None. This document only; no production code or data changed.

## Product objective

Extend the existing SDIHRMS monorepo into a complete, easy-to-learn real-estate operating system. Reuse existing business logic and data models wherever possible. Do not create duplicate modules or replace working systems without a verified gap analysis.

Benchmark capabilities against the publicly described Sell.Do and SellXpert feature sets. This is a product-direction benchmark, not a claim of exhaustive access to proprietary competitor functionality.

## Product principles

1. Existing-system-first: inspect current routes, schema, screens, permissions, tests and documentation before implementation.
2. One source of truth: project, unit, lead, customer, booking, receipt and ledger identities must be shared across modules.
3. Workflow-led navigation: show employees their next action, not an overwhelming list of unrelated menus.
4. Configurable project structures: support residential, commercial, industrial, villa, row-house, apartment, plotting and custom project types.
5. Server-side security: UI visibility never replaces backend permission checks.
6. Financial integrity: unverified receipts must not be counted as verified collections or posted as final ledger entries.
7. Auditability: approvals, status changes, financial edits and sensitive actions must be attributable and timestamped.
8. Safe delivery: feature branch, additive migrations only, automated tests, review and explicit release approval. Never change production directly.
9. Localization: English, Hindi and Gujarati; keep translations consistent across web and Android.
10. Training safety: practice data must be isolated from real customer, booking and finance data.

## Top-level navigation taxonomy

1. Executive Dashboard
2. Project Management
3. Inventory Management
4. Marketing Management
5. CRM & Pre-Sales
6. Sales & Booking
7. Channel Partner Management
8. Booking & Documentation
9. Accounts & Finance
10. Loan & Legal Management
11. Construction Management
12. Procurement & Store
13. Post-Sales & Customer Portal
14. HRMS & Administration

System Control Center (restricted): workflow builder, approval matrix, custom fields, notification rules, integrations, audit logs, security, backup and system configuration.

Menus are permission-filtered. Employees see only modules they can use. Each role gets a task-oriented dashboard and contextual help.

## End-to-end project lifecycle

### A. Project creation and launch
- Create project profile, code, name, logo, developer, address, map location and project category.
- Select or define project structure: phase, tower/building, floor, unit, shop, villa, row house or plot.
- Configure RERA and statutory details, ownership/JV, landowner-builder shares and project documents.
- Configure area definitions (carpet, built-up, saleable, plot) and units of measurement.
- Configure pricing: fixed, rate-based, hybrid or formula-based; preserve existing Project Engine pricing rules.
- Configure charges and taxes as fixed rupee values, percentage, per-area rate or formula, with applicability and effective dates.
- Configure payment plan templates and milestones.
- Upload brochure, floor plans, 2D/3D plans, approvals and legal documents.
- Review validation, approvals and publish.
- On publish, make approved inventory available to marketing and sales according to access rules.

### B. Inventory setup
- Bulk create/import units with preview, validation and duplicate detection.
- Configure unit code, type, floor, area, facing, base rate, final price, parking, amenities and applicable charges.
- Support 2D/3D visual mapping where assets exist.
- Maintain availability states: Draft, Available, Soft Hold, EOI/Token, Booking Pending Approval, Booked, Agreement Pending, Registered, Possession Ready, Handed Over, Blocked, Cancelled.
- Enforce hold expiry and release rules with an auditable event history.
- Support JV ownership and unit-wise ownership allocation.

### C. Marketing and lead generation
- Manage campaigns, channel, source, medium, project, budget, creative, landing page and campaign dates.
- Capture leads from website, Meta/Facebook/Instagram, WhatsApp, property portals, phone, walk-in, channel partners and CSV/XLS import.
- Normalize and deduplicate leads; retain source attribution and consent/opt-out state.
- Track spend, lead volume, qualified leads, site visits, bookings, collections and ROI.

### D. CRM and pre-sales
- Lead inbox, qualification, priority/scoring, project interest, budget, configuration, location and timeline.
- Manual and rule-based automatic assignment, round-robin and reassignment with history.
- Calling queue, call outcome, notes, tasks, reminders, follow-up cadence and escalation.
- SLA monitoring, missed-lead handling, duplicate merge and lost reason/reactivation.
- Lead activity timeline and communication history.
- Convert qualified lead to site visit, quotation or booking without re-entering customer data.

### E. Site visit and sales
- Schedule visits, assign executive, record customer attendees and visit purpose.
- Verify visit using permitted GPS/geofence and/or OTP; record check-in/out and evidence with privacy controls.
- Capture feedback, interest, objections, competitor/project comparison and next action.
- Recommend available units and generate configurable cost sheets.
- Track negotiation, discounts and approvals with a complete audit trail.
- Generate quotation and share customer-facing documents.

### F. Hold, EOI, allotment and booking
- Check live unit availability before hold.
- Create timed hold with configurable duration (default business setting may be 24 hours), reason and owner.
- Record EOI/token and payment proof; define refund/adjustment rules.
- Allot unit only after required validations and approvals.
- Create booking with customer/co-applicant, KYC, price, charges, discounts, broker attribution, payment plan, terms and documents.
- Booking approval must be permission-controlled; update inventory and customer record transactionally.
- Prevent double booking and race conditions at database level.

### G. Collections and accounts
- Generate demand schedule from booking payment plan and approved construction milestones.
- Record payment mode, amount, payer, bank reference, cheque details and proof.
- Receipt lifecycle: Entered/Unverified, Under Review, Verified, Rejected, Reversed/Refunded.
- Only verified receipts count as collections and feed final customer ledger/account posting.
- Support PDC, in-hand, deposited, cleared and bounced cheque states.
- Customer ledger, outstanding, aging, reminders, receipts, refunds, credit notes, reconciliation, GST/TDS and accounting integration.
- Maker-checker controls for receipt verification, refunds, write-offs and material financial changes.

### H. Loan, legal and registration
- Multiple bank/financial institution configurations per project.
- Loan application, assigned agent, document checklist, queries, legal/technical checks, sanction, disbursement and rejection.
- Track agreement drafting, review, execution, stamp duty, registration appointment and registered document upload.
- Track customer, bank, legal team and channel partner responsibilities with deadlines.

### I. Construction and procurement (parallel workstream)
- Project budget, BOQ, WBS, milestones, schedule, DPR, site diary and progress photos.
- Contractor/vendor onboarding, work orders, measurement book, RA bills, quality checks, snag/defect tracking.
- Material indent, approval, RFQ, purchase order, goods receipt (GRN), stock, material issue/return and supplier invoice.
- Compare budget vs committed vs actual cost.
- Construction milestone completion may trigger configured customer demands; it must not auto-verify a payment.

### J. Post-sales, possession and society
- Customer 360 view: booking, documents, ledger, loan, construction, communication and service tickets.
- Construction updates and customer notifications.
- Agreement/registration completion, final demand, dues clearance, snag inspection and rectification.
- Possession approval, possession letter, meter/utility details, keys and handover checklist.
- Warranty, maintenance, society handover, complaints, vendor service and referral tracking.

## Employee Experience Layer (EXL)

- Role-specific dashboards with My Tasks, overdue work, next action, targets and alerts.
- Guided workflows with progress, required fields, validation and clear next steps.
- Quick actions, global search, smart filters, saved views and activity timeline.
- Contextual help: What is this? How do I use it? What happens next?
- First-login tour, demo workspace, short tutorials and training progress.
- Demo data must be isolated and visibly labelled; never create real receipts/bookings in training mode.
- Mobile-friendly layouts and accessible controls.
- Support English, Hindi and Gujarati.
- Show only authorized modules and actions; do not expose locked menus by default.

## Roles and access

Use the existing role/permission model and extend only after audit. Candidate role profiles:
- Founder: enterprise overview and strategic approvals.
- Director: cross-functional oversight and assigned approvals.
- Manager: department/team operations and configured approvals.
- Sales Manager: team leads, assignment, inventory and sales approvals.
- Sales Executive/Telecaller: assigned leads, calls, visits and permitted bookings.
- Accounts: receipts, verification, ledger and finance tasks as explicitly granted.
- HR: employee, attendance and payroll workflows.
- Project Manager: construction, procurement and project execution.
- Channel Partner: own leads, permitted inventory and commission statements.
- Customer: own booking, documents, payment status and service requests.
- Super Admin: system configuration and full access.

Effective permissions must be enforced server-side using the existing role + extra role + grant/revoke rules.

## Workflow and automation engine

Each workflow definition should support:
- Trigger event, conditions, steps, assignee rules, due dates/SLA, approval requirements and notifications.
- Conditional branches, parallel tasks, retries, cancellation and escalation.
- Versioning, draft/publish, simulation and audit history.
- Per-project and per-category configuration without changing code for ordinary business-rule changes.
- Safe defaults and explicit permission checks.

Examples:
- Project approved -> inventory setup tasks -> marketing readiness -> sales enablement.
- Lead created -> dedupe -> assignment -> first-call SLA.
- Follow-up overdue -> reminder -> manager escalation.
- Visit completed -> feedback -> next action.
- Hold expiry -> notify owner -> release unit if policy permits.
- Booking approved -> unit booked + customer created + payment schedule generated.
- Receipt verified -> customer ledger updated and accounting sync triggered.
- Construction milestone approved -> eligible demand schedule generated.
- Possession checklist complete + dues clear -> possession approval.

Construction and marketing are parallel project workstreams; do not force them into a single sequential chain.

## Initial development phases

P0. Read-only audit and baseline: inventory existing modules, schemas, routes, screens, permissions, migrations and tests; document feature coverage and risks.
P1. Fix and test financial integrity, especially unverified receipt exclusion from collections/ledger sync.
P2. Project setup wizard and dynamic project configuration; reuse Project Engine.
P3. Inventory lifecycle, bulk import, holds, allotment and 2D/3D mapping.
P4. Marketing sources, lead routing, CRM, calling and follow-up workflows.
P5. Site visits, quotations, negotiation, booking and documents.
P6. Payment plans, demand, collections, verification, ledger, loan and legal.
P7. Construction, procurement, vendor and contractor workflows.
P8. Post-sales, possession, maintenance and customer/partner portals.
P9. Employee Experience Layer, training, localization and mobile refinement.
P10. Analytics, AI assistance and configurable automation.

## Definition of done for each feature

- Existing behaviour and data compatibility reviewed.
- Backend validation and server-side permissions implemented.
- Database migration is additive, idempotent and safe; never edit an existing migration.
- Unit and E2E tests cover success, failure, permissions, concurrency and relevant edge cases.
- UI includes loading, empty, error, success and permission states.
- English/Hindi/Gujarati strings are handled according to repository conventions.
- Audit events and notifications are added where appropriate.
- CI is green; changes are reviewed before merge or deployment.
- No production deployment or data mutation without explicit owner approval.

## Immediate next engineering tasks

1. Complete a read-only feature gap audit against the existing codebase and current main branch.
2. Trace receipt verification through booking schedules and accounting sync; add a regression test for unverified receipts.
3. Inspect Project Engine, CRM, booking, payment, permissions and admin-web screens before choosing implementation boundaries.
4. Produce a module-by-module matrix: Existing / Partial / Missing / Needs Fix / Reuse.
5. Implement only the highest-priority verified gap on this branch, with tests. Do not start a broad rewrite.
