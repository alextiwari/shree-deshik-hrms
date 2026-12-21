# SDIHRMS Final Navigation & Module Specification

Status: Approved product-structure proposal; implementation must be verified page-by-page.
Target branch: sdihrms/complete-real-estate-workflows
Production impact: None. Do not deploy or change production from this specification.

## 1. Navigation principles

- Organize the product around the real-estate lifecycle, not around the history of individual pages.
- Keep one canonical menu entry for each capability. Reuse the same project, unit, lead, customer, booking, receipt and vendor records across departments.
- Keep the employee's daily work (Today, My Tasks, My Approvals, My Team, Meetings) in a compact workspace area.
- Put setup/configuration under the owning department or System Control Center; do not duplicate master screens under Sales and Projects.
- Do not add dead links. A menu item is shown only when its route exists and the current user has permission.
- Preserve existing route URLs and permission keys during navigation refactoring.
- Keep external portal roles (customer, channel partner, vendor, loan agent) on their dedicated portal navigation.
- Use sentence case, consistent line icons, collapsible groups and mobile drawer behaviour.
- Menus are navigation only; all authorization remains enforced by backend permissions.
- English, Hindi and Gujarati labels must be maintained using the existing i18n system.

## 2. Final top-level order

1. Workspace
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
14. HR & Administration
15. Reports & Analytics
16. System Control Center (restricted)

## 3. Menu details

### 01. Workspace
- Today – My Work
- Executive Dashboard
- My Dashboard
- My Approvals
- My Tasks
- My Team
- Daily Checklists
- Meetings & Calendar
- Reception
- Notifications

Keep Festival Calendar as a utility link in Workspace or dashboard, not a business lifecycle department.

### 02. Project Management
- All Projects
- Create Project
- Project Templates
- Project Command Center
- Project Profile & Details
- Project Categories & Types
- Project Phases
- Towers / Buildings / Wings
- Floors & Blocks
- Unit Types & Floor Plans
- Project Custom Fields
- Project Documents & Media
- RERA & Statutory Details
- JV & Ownership
- Project Team
- Project Budget & Feasibility
- Project Timeline & Milestones
- Project Approvals

Existing project routes must be reused. Project Categories & Fields remains canonical here. Category configuration is project-aware and must not be duplicated in Sales.

### 03. Inventory Management
- Inventory Dashboard
- All Units
- Unit Details
- Unit Generator
- Bulk Import / Excel
- Stacking Plan
- Floor-wise Availability
- 2D & 3D Plans
- Unit Status & Holds
- Parking & Amenities
- Pricing & Rate Plans
- Project Charges
- Price Revision History
- Price Approvals (approval action may be surfaced in Sales and My Approvals)
- Inventory Reports

Project-level inventory should also be accessible from that project's Command Center. Avoid a second independent copy of project inventory.

### 04. Marketing Management
- Marketing Dashboard
- Campaigns
- Campaign Calendar
- Digital / Social Campaigns
- Facebook & Instagram
- Google Ads
- WhatsApp Campaigns
- Property Portals
- Creative & Media Library
- Marketing Budget
- Campaign Performance / ROI
- Lead Source Performance

### 05. CRM & Pre-Sales
- CRM Dashboard
- All Leads
- Add Lead
- Lead Import
- Lead Assignment
- Assignment Rules
- Lead Pipeline
- Lead Qualification
- Calling / Telecalling
- Follow-ups & Reminders
- WhatsApp / Email Communication
- Site Visits
- Walk-ins
- Missed / Overdue Leads
- Lost Leads & Reasons
- Lead Re-activation
- Customer Requirements
- Lead Activity Timeline
- CRM Reports

Lead Sources belongs under CRM configuration or Marketing attribution, with one canonical master and shared reporting.

### 06. Sales & Booking
- Sales Dashboard
- Sales Opportunities
- Unit Recommendations
- Cost Sheet
- Quotations
- Negotiations
- Discount Requests
- Unit Hold Requests
- EOI / Token
- Booking Register
- New Booking
- Booking Approvals
- Allotment
- Booking Transfers
- Cancellation Requests
- Refund Requests
- Sales Targets & Incentives
- Sales Team Performance
- Sales Reports

Unit master, stacking, unit details, categories and base pricing do not belong here; Sales consumes Inventory data.

### 07. Channel Partner Management
- Partner Dashboard
- All Partners
- Add Partner
- Partner Categories
- KYC & Agreements
- Partner Lead Registration
- Partner Lead Tracking
- Associate / Sub-broker Tree
- Commission Rules
- Commission Calculation
- Commission Approvals
- Commission Payouts
- Partner Statements
- Partner Performance

### 08. Booking & Documentation
- Booking Documents
- Customer KYC
- Co-applicants & Joint Owners
- Booking Forms
- Allotment Letters
- Cost Sheets & Payment Plan Agreements
- Agreement for Sale
- Sale Deed
- NOC
- Stamp Duty & Registration
- Document Checklists
- Document Verification
- Letter & Document Templates
- Digital Signature Status

A document template may be centrally configured, but operational documents appear against the project, booking or customer record.

### 09. Accounts & Finance
- Finance Dashboard
- Demand Generation
- Installment Schedules
- Installments Due
- Payment Entry
- Receipts to Verify
- Verified Receipts
- Cheque Register
- Bank & Cash
- Customer Ledger
- Receivables / Outstanding
- Refunds & Adjustments
- Broker Commission Payables
- Vendor Payments
- Expense Management
- GST / TDS
- Bank Reconciliation
- Journal & Vouchers
- Accounting Ledgers
- Financial Statements
- Finance Reports

Financial rule: unverified receipts remain pending and must not count as verified collections or final ledger postings. Refund and commission eligibility must use verified collection rules. Preserve maker-checker permissions and audit history.

### 10. Loan & Legal Management
- Loan Dashboard
- Banks & Financial Institutions
- Loan Applications
- Customer Loan Tracking
- Loan Agents
- Sanction & Disbursement
- Legal Case Register
- Title / Ownership Verification
- Property Legal Checklist
- RERA & Statutory Compliance
- NOC Tracking
- Agreement & Registration Tracking
- Legal Document Expiry
- Loan / Legal Reports

### 11. Construction Management
- Construction Dashboard
- Project Execution Plans
- WBS & Activities
- Construction Schedule
- Sites & Geofences
- Daily Progress Report
- Site Diary
- Work Progress
- Contractors
- Work Orders
- Measurement Book
- RA Bills
- Quality Inspections
- Safety
- Site Photos & Videos
- Snag / Defect Tracking
- Construction Cost Control
- Construction Reports

### 12. Procurement & Store
- Procurement Dashboard
- Material Indents
- Indent Approvals
- Vendors & Suppliers
- RFQ
- Comparative Statements
- Purchase Orders
- Goods Receipt (GRN)
- Material Stock
- Material Issue / Return
- Stock Transfers
- Material Consumption
- Vendor Bills
- Purchase Payments
- Asset Register
- Stock & Procurement Reports

### 13. Post-Sales & Customer Portal
- Customer Dashboard
- All Customers
- Customer 360 Profile
- Customer Portal
- Construction Updates
- Payment Reminders
- Customer Requests
- Complaints & Service Tickets
- Snag & Rectification
- Possession Readiness
- Possession Approvals
- Handover Checklist
- Key / Utility Handover
- Warranty
- Maintenance
- Society Handover
- Customer Feedback
- Referrals

### 14. HR & Administration
- HR Dashboard
- Employees
- Recruitment & Onboarding
- Departments
- Designations
- Attendance
- GPS Attendance
- Shift & Office Hours
- Leave
- Overtime
- Payroll
- Salary Structure
- Incentives
- Performance Appraisal
- Employee Documents
- Policies & Training
- Employee Requests
- HR Reports

Keep payroll and employee salary accounting connected to Accounts, but do not duplicate HR workflows under Accounts. Existing permissions must be preserved.

### 15. Reports & Analytics
- Executive MIS
- Project Reports
- Inventory Reports
- Marketing & ROI Reports
- Lead & CRM Reports
- Sales Reports
- Booking Reports
- Collection & Outstanding Reports
- Channel Partner Reports
- Loan & Legal Reports
- Construction Reports
- Procurement Reports
- Customer / Post-Sales Reports
- HR Reports
- Custom Report Builder
- Export & Scheduled Reports

Department dashboards may show their own relevant reports; this is a central cross-department reporting catalogue, not duplicate data storage.

### 16. System Control Center (restricted)
- Company Profile & Branding
- Branch / Office Setup
- Users
- Roles & Permissions
- Approval Matrix
- Workflow Automation
- Master Data Management
- Category & Custom Field Builder
- Document / Letter Templates
- Numbering & Prefix Rules
- Notification Rules
- WhatsApp / Email / SMS Integrations
- API & Webhooks
- Audit Logs
- System Errors
- Backup & Restore
- Security Settings
- Menu Customization

## 4. Canonical ownership of shared masters

| Master / capability | Canonical owner | Other departments consume it |
| --- | --- | --- |
| Project type, project category, project fields | Project Management | Inventory, Marketing, Sales, Reports |
| Phase, tower, floor, unit type | Project Management | Inventory, Construction, Sales |
| Unit status, stacking, area, base price | Inventory Management | CRM, Sales, Booking, Reports |
| Rate plans and charge definitions | Inventory / Project Command Center | Sales cost sheet, Booking, Accounts |
| Lead source and attribution | CRM / Marketing shared master | Marketing, CRM, Reports |
| Lead status, lost reason, follow-up type | CRM & Pre-Sales | Sales, Reports |
| Booking status and booking documents | Booking & Documentation | Sales, Accounts, Post-Sales |
| Payment mode, receipt status, expense type | Accounts & Finance | Booking, Sales, Reports |
| Partner type and commission rules | Channel Partner Management | Sales, Accounts |
| Material, UOM, vendor type | Procurement & Store | Construction, Accounts |
| Department, designation, shift, leave type | HR & Administration | Workspace, Reports |
| Global permissions, workflows, notifications | System Control Center | All modules |

## 5. Duplicate and misplaced items from current sidebar

- Remove Stacking Plan, Pricing & Rate Plan, Unit Details Sheet and Categories & Fields from the Sales group. Keep their canonical entries under Inventory / Project Management.
- Keep Project Categories & Fields only in Project Management; Sales and Inventory consume the configured project types and fields.
- Move Sales Setup into the relevant configuration areas: Lead Sources under CRM, WhatsApp integration under System Control Center with CRM entry points, Booking Form under Booking & Documentation templates.
- Move Letter Formats to Booking & Documentation templates; allow controlled access from relevant workflows.
- Move Price Approvals to Inventory pricing approvals, with actionable approval notifications in My Approvals.
- Move Home Loans out of generic Sales/Post-Sales navigation to Loan & Legal Management; customer-specific loan details remain visible in Customer 360.
- Move Sites & Geofences to Construction Management; site visit check-in can reuse the same approved geofence service without duplicating setup.
- Move Material Stock, Purchase & Site Ops, and Asset Inventory to Procurement & Store. Construction can link to them.
- Move Document Centre to a shared document service, with context-specific document lists inside Project, Booking, Legal, HR and Post-Sales.
- Keep Reports & Analytics as a central reporting section and avoid duplicate report pages where a shared report can be filtered by module.

## 6. Project category catalogue

Suggested starting categories (admins can add more):
- Residential: Apartment / Flat, Row House, Villa / Bungalow, Duplex, Penthouse, Residential Plot, Farmhouse.
- Commercial: Shop, Showroom, Office, Commercial Complex, Business Centre, Commercial Plot.
- Industrial: Industrial Plot, Industrial Shed, Factory Unit, Warehouse, Logistics Park, Industrial Estate.
- Mixed-use: Residential + Commercial, Integrated Township, Redevelopment.
- Land / Other: Agricultural Land, NA Land, Farm Land, Custom Type.

Category-specific fields are configurable: text, number, currency, date, dropdown, multi-select, yes/no, file, area and formula (only through the approved safe formula engine). Fields support required/optional, validation, unit, default, visibility, sort order and active/inactive state. Do not hard-delete fields referenced by saved projects or units; archive or deactivate them.

## 7. Unit and inventory status catalogue

Use the existing backend lifecycle and status mappings; do not introduce a second incompatible status enum. Business labels may include:
- Draft
- Available
- Soft Hold
- EOI / Token
- Booking Pending Approval
- Booked
- Agreement Pending
- Registered
- Possession Ready
- Handed Over
- Blocked
- Cancelled

Status transitions must be validated server-side, permission-controlled and audited. A hold must have expiry, holder and history. A unit must never be double-booked.

## 8. Implementation and safety checklist

1. Audit every existing route, page, permission and API before changing navigation.
2. Map current pages to the canonical sections above; mark each as Existing, Partial, Missing, or Needs Fix.
3. Preserve URLs, permissions, role filtering, menu customization, mobile drawer and page tabs.
4. Do not render links to missing pages. Mark planned items in the implementation backlog instead.
5. Remove duplicate menu entries only after confirming the canonical route remains reachable.
6. Reuse existing Project Command Center, Project Engine, inventory, CRM, booking, payment and HR modules.
7. Add backend features only after verified gap analysis; use additive idempotent migrations and tests.
8. Test Founder, Director, Manager, Sales, Accounts, HR, Project Manager, partner and customer access separately.
9. Verify English, Hindi and Gujarati labels and mobile/desktop layout.
10. Run build, unit and E2E tests. Report exact results; never repeat an unverified test claim.
11. Keep all work on the development branch. Do not merge to main, deploy, or modify production without explicit owner approval.

## 9. Acceptance criteria

- No duplicate canonical menu entries.
- Every visible menu item opens a working, permission-checked route.
- Every role sees only authorized modules and actions.
- Existing data and route behaviour remain intact.
- Project categories and custom fields are managed centrally and consumed consistently by Inventory, CRM and Sales.
- A new project category can be configured without code changes for ordinary field configuration.
- Mobile navigation remains usable.
- All changed routes pass relevant tests.
