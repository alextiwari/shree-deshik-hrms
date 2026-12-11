# SDIHRMS — Complete Real Estate ERP Master Scope

Status: Product scope and implementation blueprint. This document does not claim that every listed feature is implemented.
Repository: alextiwari/shree-deshik-hrms
Development branch: feature/pending-erp-modules
Production policy: no changes to main or live production without owner approval.

## Product goal
Build one integrated, multi-project real-estate operating system for Shree Deshik Infra, covering the full lifecycle from land acquisition and feasibility through development, sales, collections, construction, handover, society operations and financial close.

## Product principles
- One source of truth for projects, units, customers, vendors, employees, contracts, documents and transactions.
- Reuse existing modules and tables; do not duplicate working capabilities.
- All business records are linked to project, phase, tower/block, unit, customer/vendor and cost centre where relevant.
- Server-side permission checks, maker-checker approvals, immutable audit history and reversible financial postings.
- Indian timezone, INR, configurable GST/TDS/PF/ESI/statutory rules; statutory rates require CA/legal validation.
- English, Hindi and Gujarati user experience.
- Mobile-first workflows for sales and site teams; customer, broker and vendor self-service portals.
- No secrets or sensitive customer identity data sent to external AI services.
- AI assistant proposes actions, shows a preview and waits for explicit confirmation before writes.
- New migrations only; never edit an applied migration. Add automated tests for every workflow.
- Work only on feature branches; never merge, deploy or modify production without explicit owner approval.

## End-to-end lifecycle
1. Land sourcing, title/legal due diligence, ownership, survey, zoning, encumbrance and acquisition costs.
2. Feasibility, project budgeting, approvals, RERA, permissions, finance and launch readiness.
3. Project setup, phases, towers/blocks, floors, plots/shops/units, amenities, rate cards and inventory.
4. Marketing, channel attribution, campaigns, enquiries, lead capture, lead scoring and follow-up.
5. Site visits, quotations, cost sheets, negotiation, price approvals, booking, unit hold and cancellation.
6. KYC/document collection, agreement, e-sign integration, allotment and customer onboarding.
7. Payment plans, demand notes, receipts, refunds, overdue reminders, bank/loan coordination and reconciliation.
8. Procurement, vendor onboarding, purchase requests, comparative statements, purchase orders and goods receipt.
9. Construction planning, BOQ, budgets, work orders, contractor RA bills, labour, materials, DPR, QA/QC and safety.
10. Project progress, delay/risk tracking, change orders, cost-to-complete and margin reporting.
11. Completion/occupancy approvals, snagging, handover checklist, possession, keys, meter and warranty records.
12. Post-possession maintenance, complaints, service requests, AMC, society/association handover and closure.

## Functional modules

### A. Corporate administration and master data
- Legal entities, branches, departments, designations, users, roles, granular permissions and approval matrices.
- Projects, phases, sites, cost centres, financial years, numbering series, tax and payment masters.
- Configurable workflows, forms, custom fields, templates, notifications and audit logs.

### B. Land and legal
- Land parcels, survey numbers, area/measurement, owners, brokers, title chain and ownership shares.
- Due diligence checklist, title/encumbrance documents, legal opinions, disputes and risk register.
- LOI, MOU, sale deed, acquisition milestones, payments, land cost allocation and approvals.
- Permission/approval tracker with authority, application number, submission, expiry and renewal alerts.

### C. Project feasibility and development
- Project feasibility, unit mix, saleable/carpet/built-up areas, development potential and scenario model.
- Project budget, cash flow, funding plan, expected revenue, break-even, margin and sensitivity.
- RERA registration/details, compliance calendar, disclosures and document vault.
- Project launch gates and stage-wise approvals.

### D. Project, unit and inventory
- Residential, commercial, industrial, plotted, row-house and mixed-use project types.
- Towers, blocks, floors, shops, offices, plots, row houses and configurable unit attributes.
- Interactive 2D/3D site plan, unit availability, hold, booking, blocked, sold, cancelled and handover status.
- Rate cards, floor/location premiums, PLC, discounts, approval limits, inventory history and bulk import/export.

### E. Marketing and lead CRM
- Website forms, calls, walk-ins, referrals, campaigns and supported portal/social lead integrations.
- Lead deduplication, source attribution, assignment rules, SLA, call logs, follow-ups and lost reasons.
- Campaign budget, spend, leads, conversion, cost per lead and ROI.
- Broker/channel partner onboarding, RERA details, project access, commission rules and statements.

### F. Sales, booking and agreements
- Quotation, configurable cost sheet, negotiation history and discount approval.
- Unit hold with expiry, booking form, token, booking cancellation and refund workflow.
- Customer/co-applicant profiles, KYC checklist, agreement generation, versioning and e-sign provider integration.
- Allotment letter, demand letter, receipt, NOC and customer ledger.

### G. Customer and broker portals
- Customer login, unit/booking details, documents, payment schedule, receipts, dues and construction updates.
- Service requests, complaints, appointment booking, possession checklist and notices.
- Broker lead submission, approved inventory, booking status, commission eligibility and payout statements.
- Strict record-level access isolation.

### H. Collections, banking and home loans
- Instalment schedules by date, construction milestone and agreement terms.
- Demand generation, reminders, overdue ageing, promise-to-pay and collection follow-up.
- Receipts by cash/bank/UPI/cheque subject to controls, refunds, allocations and bank reconciliation.
- Home-loan case tracking, document checklist, bank applications, sanction, disbursement and reconciliation.
- Payment gateway integration only after provider credentials, security review and owner approval.

### I. Procurement, vendors and stores
- Purchase indent, budget check, RFQ, comparative statement, approval, PO and amendments.
- Vendor KYC, GST/PAN, contracts, rate agreements, performance and blacklisting controls.
- Goods receipt, inspection, stock ledger, warehouse/site stores, transfers, returns and material issue.
- Material consumption against BOQ/work package and wastage tracking.

### J. Construction and project controls
- WBS, baseline schedule, milestones, dependencies, Gantt view and look-ahead plans.
- BOQ, estimates, project budget, commitments, actuals, forecast and cost-to-complete.
- Work orders, contractor agreements, measurement book, RA bills, retention, advances and deductions.
- Daily progress reports with geo/time-stamped photos, labour attendance and equipment logs.
- QA/QC inspections, checklists, snag/defect register, NCR, safety incidents and corrective actions.
- Change orders, delay reasons, EOT, risk register and weekly progress reporting.

### K. Finance and statutory accounting
- Double-entry ledger, chart of accounts, journal, cash/bank books and project-wise cost centres.
- Customer receivables, vendor payables, advances, retention, fixed assets and depreciation.
- GST, TDS and other configurable statutory reports, subject to CA validation.
- Project profitability, P&L, balance sheet, trial balance, cash flow, budget variance and audit exports.
- Period close/lock, maker-checker, reversal-only corrections and bank reconciliation.

### L. HR, payroll and workforce
- Employee lifecycle, attendance, GPS/site check-in, shifts, leave, payroll and payslips.
- Site-wise labour deployment, contractor labour, overtime approval and cost allocation.
- Incentives, ratings, training, safety induction, full & final settlement and statutory settings.
- Employee/vendor/contractor document expiry and renewal workflows.

### M. Handover, maintenance and society operations
- Completion/occupancy documents, unit snag clearance and customer handover.
- Keys, meter readings, warranties, manuals, asset registers and possession acknowledgements.
- Defect liability, warranty claims, maintenance tickets, SLA, vendor visits and closure evidence.
- Society/association contacts, common-area assets, maintenance charges and handover records.

### N. Document and contract management
- Central document vault, categories, versions, access controls, expiry dates and reminders.
- Project, land, customer, booking, vendor, employee and construction document linking.
- Templates, generated PDFs, approval trail, e-sign integration and retention policy.

### O. Executive intelligence and AI
- Founder dashboard: portfolio, bookings, collections, cash, profitability, construction, risks and approvals.
- Daily/weekly/monthly MIS with drill-down to source transactions.
- Rule-based Shree assistant for business queries and safe action previews.
- AI-assisted document extraction and summaries only with redaction, access controls and human review.
- No autonomous financial posting, price changes, payments, approvals or production deployment.

### P. Security, reliability and integrations
- MFA/TOTP, new-device alerts, session controls, least privilege and sensitive-field masking.
- Encrypted secrets and identity/bank data, secure file access, rate limits and audit logs.
- Automated encrypted backups, off-site backup, restore drills, retention and disaster recovery.
- CI checks, unit/integration/e2e tests, dependency/security scans and release artifacts.
- Email, WhatsApp, SMS, maps, e-sign, payment gateway, property portals and accounting exports via approved providers.
- Integration credentials and paid services are configured only by the owner/admin; never request secrets in chat.

## Key dashboards
- Founder/Executive: portfolio KPIs, project margin, cash position, collections, construction health, risks and pending approvals.
- Project Manager: schedule, milestones, budget, commitments, actuals, labour, materials, quality and blockers.
- Sales Head: pipeline, source ROI, team performance, inventory, bookings, discounts and collections.
- Accounts: receivables, payables, bank reconciliation, tax, cash flow and project ledgers.
- Site: daily progress, manpower, materials, work orders, inspections and safety.
- Customer: booking, dues, receipts, documents, progress and service tickets.

## Implementation plan and release gates
1. Discovery and repository audit: map current routes, APIs, tables, permissions, tests and deployed status. Mark each requirement Done / Partial / Missing / Not verified.
2. Foundation and data integrity: master data, workflow engine, approval matrix, audit, document access, backup/restore and permission tests.
3. Land, feasibility and project controls.
4. Inventory, marketing, sales, booking and agreements.
5. Collections, home loans, customer/broker portals and accounting reconciliation.
6. Procurement, stores, construction, contractor and quality workflows.
7. Handover, maintenance, society operations and after-sales.
8. HR/workforce completion, executive MIS, AI assistant and integrations.
9. Full regression, security review, migration rehearsal, backup restore test, user acceptance and release checklist.

Each phase requires: written scope, schema/API/UI changes, permission tests, unit and e2e tests, migration safety review, documentation, screenshots or demo, and owner acceptance. A green CI run is not proof of production deployment. No production deployment without explicit owner approval.

## Acceptance criteria
- One project and unit record is consistent across CRM, booking, collections, loans, construction and accounts.
- Every financial transaction is traceable to source, project, customer/vendor and approval.
- No unauthorized cross-project, cross-customer or sensitive-data access.
- All critical workflows have automated tests and auditable history.
- Reports reconcile to underlying ledgers and source transactions.
- Mobile workflows are usable by field teams and portals enforce strict ownership.
- Backup restoration and rollback are demonstrated before production release.
- All features are clearly labelled implemented, partial, blocked or not verified; no false completion claims.

## Owner decisions still required before implementation
- Confirm which legal entity/entities and projects are in initial rollout.
- Confirm accounting/CA-approved chart of accounts, GST/TDS and statutory configurations.
- Select approved email, WhatsApp/SMS, payment gateway, maps and e-sign providers.
- Confirm land/legal workflow and approval authority matrix.
- Confirm customer data migration sources and opening balances.


## Approved initial project portfolio (owner confirmation: 12 Dec 2026)
The initial SDIHRMS rollout must include only these four projects:
1. Ayodhya Villa — Namdha, Vapi.
2. Shree Deshik Industrial Park — Kuchrva, Vapi.
3. Divine Enclave — Sanjan.
4. Rukhmani Heights — Daman.

Do not create new project masters, seed data, dashboards, budgets, inventory, or workflows for Santorini Villa or Ananta Industrial Park 1/2. Do not delete or alter any historical records for excluded projects without a separate explicit owner instruction. The ERP remains multi-project capable, with project-level access and a consolidated Founder dashboard across the four approved projects.


## Employee offer letter and onboarding workflow (owner request: 12 Dec 2026)
Build a complete, easy-to-use employee hiring and offer-letter workflow inside HRMS. This is a required HR module, not just a static sample document.

### Employee-wise offer letter builder
- Create and manage reusable company-approved offer letter templates; allow HR/Super Admin to edit wording, header, logo, footer, clauses and language.
- Generate an individual offer letter for every candidate/employee from saved profile data; never require retyping the same details.
- Candidate fields: full legal name, address/contact, applied designation, department, reporting manager, work location/site, joining date, employment type, probation duration, working days/hours, weekly off, salary structure, benefits, notice period, leave policy reference and special conditions.
- Salary breakup configurable by role and company policy: basic, HRA, allowances, gross, employer contributions and deductions where applicable. Show monthly and annual CTC clearly; do not invent statutory rates.
- Support English, Hindi and Gujarati templates, with editable preview before generation.
- Generate print-ready PDF with unique offer number, issue date, validity/expiry, authorized signatory and company details.
- Track Draft → Pending approval → Approved → Sent → Viewed/Downloaded → Accepted/Declined/Expired/Withdrawn; preserve versions and timestamps.
- Offer acceptance: record acceptance date, candidate confirmation and optional signed copy/e-sign provider integration after approval.
- Send through configured email/WhatsApp only when provider is connected; otherwise download/share PDF manually.
- Convert an accepted offer into an employee profile and onboarding checklist without duplicate data entry.

### Hiring approvals and employee onboarding
- Configurable approval matrix by designation, department, salary band and hiring location; maker-checker for offer approval and salary changes.
- HR dashboard: offers pending approval, sent offers awaiting response, joining due, expired offers and candidates not joined.
- Joining checklist: identity/address documents, education/experience proofs, bank/payroll details, emergency contact, policy acknowledgements, asset issue, access/role assignment and induction.
- Sensitive Aadhaar/PAN/bank details remain encrypted and masked; never include full sensitive numbers in offer PDFs, logs or AI prompts.
- Employee file: offer versions, acceptance, appointment letter, joining forms, documents, salary revisions, promotion/transfer history and exit/full-and-final records.
- Role-based access: HR manages candidate/employee records; authorized approvers approve offers and compensation; employees can view their own issued documents; sensitive fields remain restricted.
- Bulk generation from selected approved candidates, with an individual preview and audit trail for each letter; no bulk send without explicit confirmation.
- Reports/export: offer register, joining pipeline, department/designation headcount and compensation summary with permission checks.

### Acceptance and safety rules
- No offer is sent until required approval is complete.
- No offer automatically changes payroll or employee status until candidate acceptance and HR confirmation.
- Every generated/revised/sent/accepted offer is auditable and retrievable.
- Existing employee and payroll records must not be overwritten during offer conversion.
- Add unit and e2e tests for permissions, approval, PDF generation, expiry, acceptance, duplicate prevention and onboarding conversion.


### Complete employee information and document pack (all information shared with an employee)
The employee portal and onboarding pack must provide every approved company document/information item that applies to that employee. HR can configure which items are mandatory, optional or not applicable by role, department, location and employment type.

**A. Before joining / hiring**
- Offer letter, role/designation and department details, reporting manager, work location/site, joining date and offer validity.
- Job description, responsibilities, targets/KPIs, probation and confirmation conditions.
- Monthly salary breakup, annual CTC, pay cycle, payment mode and applicable benefits/allowances.
- Working days, shift/office hours, grace rules, weekly off, break time, attendance and punch-in/out instructions.
- Required joining documents checklist and contact details for HR.

**B. At joining / employment documents**
- Appointment letter / employment agreement and signed acknowledgement.
- Employee handbook, code of conduct, discipline policy, anti-harassment/POSH policy and grievance/escalation process.
- Leave policy and leave balances/eligibility; attendance, late-coming, early-leaving and overtime rules.
- Holiday calendar, shift roster and weekly-off schedule.
- Salary structure, payslip access instructions, reimbursement/expense policy, incentive/commission policy where applicable.
- Probation review plan, confirmation letter, role-specific KPIs and performance review process.
- Confidentiality, data privacy, information security, acceptable-use and company property policies.
- Asset issue acknowledgement (phone, laptop, SIM, ID card, keys, tools, vehicle/PPE) and return rules.
- Site safety instructions, emergency contacts, incident reporting and required safety induction for site employees.

**C. Ongoing employee self-service**
- Personal profile and contact details; employee can request changes, with approval where required.
- Attendance and punch history, shift schedule, leave balances, leave applications and approval status.
- Monthly payslips, salary revision letters, tax declarations / tax documents and permitted payroll statements.
- Expense claims, advances, reimbursements and their approval/payment status.
- Company announcements, circulars, notices, holiday updates, training material and policy updates.
- Assigned tasks, work instructions, project/site details, reporting contacts and approved targets.
- Employee letters available to them: employment/appointment, confirmation, experience, salary certificate and other HR-approved letters.
- Benefits/insurance information and claim instructions only where the employee is eligible; sensitive family/medical details stay restricted.

**D. Exit / separation information**
- Resignation process, notice period, handover checklist, asset return, clearance/NOC workflow.
- Full-and-final statement, final payslip, experience/relieving letter and statutory documents where applicable.
- Post-exit contact and document access rules.

**E. Employee portal experience**
- A single “My Documents & Company Information” area with categories: My Job, My Salary, Attendance & Leave, Policies, Benefits, Assets, Training, Letters and Exit.
- Every item shows document title, issue/effective date, version, status (new/read/acknowledged/expired), and whether employee acknowledgement is required.
- Employee can preview/download their own documents and acknowledge receipt; HR sees acknowledgement date/time and version.
- Notifications for new documents, revised policies, upcoming expiry and pending acknowledgement.
- Hindi, English and Gujarati content where available; HR can upload approved translations and must not rely on unreviewed machine translation for legal terms.
- Mobile-friendly access; printable PDFs; employee can raise a correction/request against incorrect details.
- Role-based visibility: employees see only their own personal/payroll documents and company-wide documents intended for them. No access to another employee's personal, salary, identity, bank or medical data.

**F. Admin controls and safeguards**
- HR/Super Admin manages templates, document categories, policy versions, applicability rules and acknowledgement requirements.
- Maker-checker approval for salary, employment terms and policy changes; record who prepared, approved, issued and revised each document.
- Issued documents remain immutable; corrections create a new version with full audit history.
- Do not automatically disclose internal management notes, confidential appraisal comments, other employees' information, or restricted company financial data.
- Never expose full Aadhaar/PAN/bank numbers in employee-facing PDFs or notifications; keep sensitive records encrypted and masked.
- Tests must cover employee ownership, role visibility, document versions, acknowledgement tracking, language selection, downloads and notification permissions.
