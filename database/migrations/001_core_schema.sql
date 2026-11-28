-- =====================================================================
-- SHREE DESHIK INFRA HRMS — Core schema (all 24 modules)
-- PostgreSQL 14+. Money stored as NUMERIC(14,2). Timestamps are timestamptz (server time).
-- =====================================================================
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------- Files (Module 17, 19, 20, 21, 23) ----------
CREATE TABLE files (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  original_name text NOT NULL,
  stored_name   text NOT NULL UNIQUE,
  mime_type     text NOT NULL,
  size_bytes    integer NOT NULL CHECK (size_bytes > 0),
  sha256        text NOT NULL,
  purpose       text NOT NULL,            -- receipt | selfie | audio | logo | favicon | document | payslip | task | asset_invoice
  owner_employee_id integer,
  uploaded_by   integer,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX files_owner_idx ON files(owner_employee_id);

-- ---------- Roles & users (Module 24) ----------
CREATE TABLE roles (
  id          serial PRIMARY KEY,
  key         text NOT NULL UNIQUE,      -- super_admin, hr_manager, accountant, site_manager, department_head, employee, or custom
  name        text NOT NULL,
  permissions text[] NOT NULL DEFAULT '{}',
  is_system   boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------- Organisation (Module 2, 3) ----------
CREATE TABLE companies (
  id serial PRIMARY KEY, name text NOT NULL, legal_name text, gstin text, address text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE departments (
  id serial PRIMARY KEY, company_id integer REFERENCES companies(id), name text NOT NULL,
  parent_id integer REFERENCES departments(id), head_employee_id integer, is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(company_id, name)
);
CREATE TABLE designations (
  id serial PRIMARY KEY, name text NOT NULL UNIQUE, level integer NOT NULL DEFAULT 1,
  is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE projects (
  id serial PRIMARY KEY, company_id integer REFERENCES companies(id), code text UNIQUE, name text NOT NULL,
  client_name text, start_date date, end_date date, status text NOT NULL DEFAULT 'active' CHECK (status IN ('planned','active','on_hold','completed')),
  budget numeric(14,2), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sites (
  id serial PRIMARY KEY, project_id integer REFERENCES projects(id), name text NOT NULL, address text,
  latitude numeric(10,7), longitude numeric(10,7), geofence_radius_m integer NOT NULL DEFAULT 200 CHECK (geofence_radius_m > 0),
  is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- Shifts & policies (Module 6, 7, 8, 12) — NO hardcoded hours ----------
CREATE TABLE shifts (
  id serial PRIMARY KEY, name text NOT NULL UNIQUE,
  shift_type text NOT NULL DEFAULT 'custom' CHECK (shift_type IN ('general','morning','evening','night','field','site','custom')),
  start_time time NOT NULL, end_time time NOT NULL, break_minutes integer NOT NULL DEFAULT 0 CHECK (break_minutes >= 0),
  grace_minutes integer NOT NULL DEFAULT 0 CHECK (grace_minutes >= 0),
  is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);

-- Versioned policies. kind = 'attendance' | 'salary' | 'leave_salary'. rules = JSON validated by the payroll engine.
CREATE TABLE policies (
  id serial PRIMARY KEY,
  policy_key text NOT NULL,                 -- stable key across versions, e.g. 'site-staff-salary'
  kind text NOT NULL CHECK (kind IN ('attendance','salary')),
  name text NOT NULL,
  version integer NOT NULL,
  rules jsonb NOT NULL,
  effective_from date NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_approval','active','superseded','rejected')),
  change_reason text,
  created_by integer, approved_by integer, approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(policy_key, kind, version)
);
CREATE INDEX policies_key_idx ON policies(policy_key, status, effective_from);

-- ---------- Employees (Module 1) ----------
CREATE SEQUENCE employee_code_seq START 1;
CREATE TABLE employees (
  id serial PRIMARY KEY,
  employee_code text NOT NULL UNIQUE,      -- SDI-0001
  first_name text NOT NULL, last_name text,
  email text UNIQUE, phone text, photo_file_id uuid REFERENCES files(id),
  date_of_birth date, gender text, address text,
  joining_date date NOT NULL, exit_date date,
  employment_type text NOT NULL DEFAULT 'full_time' CHECK (employment_type IN ('full_time','part_time','contract','intern','consultant','daily_wage')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('onboarding','active','on_notice','exited','suspended')),
  company_id integer REFERENCES companies(id),
  department_id integer REFERENCES departments(id),
  designation_id integer REFERENCES designations(id),
  project_id integer REFERENCES projects(id),
  site_id integer REFERENCES sites(id),
  shift_id integer REFERENCES shifts(id),
  reporting_manager_id integer REFERENCES employees(id),
  senior_id integer REFERENCES employees(id),
  attendance_policy_key text,
  salary_policy_key text,
  -- Individual working requirement (Module 6): any of these may be null; engine uses what's set
  daily_hours numeric(5,2), weekly_hours numeric(6,2), monthly_hours numeric(7,2),
  weekly_off_days smallint[] NOT NULL DEFAULT '{0}',   -- 0=Sunday..6=Saturday, per employee
  monthly_salary numeric(14,2) NOT NULL DEFAULT 0 CHECK (monthly_salary >= 0),
  salary_basis text NOT NULL DEFAULT 'monthly' CHECK (salary_basis IN ('monthly','daily','hourly')),
  daily_rate numeric(12,2), hourly_rate numeric(12,2),
  -- Encrypted sensitive data (AES-256-GCM, app-level)
  bank_account_enc text, ifsc text, bank_name text, pan_enc text, aadhaar_enc text,
  emergency_contact_name text, emergency_contact_phone text,
  gps_consent_at timestamptz, gps_consent_revoked_at timestamptz,
  self_editable_fields text[] NOT NULL DEFAULT '{phone,address,emergency_contact_name,emergency_contact_phone}',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX employees_dept_idx ON employees(department_id);
CREATE INDEX employees_site_idx ON employees(site_id);
CREATE INDEX employees_mgr_idx ON employees(reporting_manager_id);
ALTER TABLE departments ADD CONSTRAINT departments_head_fk FOREIGN KEY (head_employee_id) REFERENCES employees(id);
ALTER TABLE files ADD CONSTRAINT files_owner_fk FOREIGN KEY (owner_employee_id) REFERENCES employees(id);

CREATE TABLE employee_transfers (
  id serial PRIMARY KEY, employee_id integer NOT NULL REFERENCES employees(id),
  from_department_id integer, to_department_id integer, from_site_id integer, to_site_id integer,
  from_project_id integer, to_project_id integer, effective_date date NOT NULL, reason text,
  created_by integer, created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id serial PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role_id integer NOT NULL REFERENCES roles(id),
  employee_id integer UNIQUE REFERENCES employees(id),
  is_active boolean NOT NULL DEFAULT true,
  must_change_password boolean NOT NULL DEFAULT false,
  failed_logins integer NOT NULL DEFAULT 0, locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Approver mapping (Module 11): company head / HR people etc.
CREATE TABLE org_approvers (
  id serial PRIMARY KEY,
  approver_type text NOT NULL CHECK (approver_type IN ('hr','company_head','super_admin','accountant')),
  user_id integer NOT NULL REFERENCES users(id),
  UNIQUE(approver_type, user_id)
);

-- ---------- Holidays & weekly offs (Module 10) ----------
CREATE TABLE holidays (
  id serial PRIMARY KEY, holiday_date date NOT NULL, name text NOT NULL,
  scope text NOT NULL DEFAULT 'company' CHECK (scope IN ('company','department','site','employee')),
  department_id integer REFERENCES departments(id), site_id integer REFERENCES sites(id), employee_id integer REFERENCES employees(id),
  is_paid boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX holidays_date_idx ON holidays(holiday_date);

-- ---------- Attendance (Module 4) ----------
CREATE TABLE attendance (
  id serial PRIMARY KEY,
  employee_id integer NOT NULL REFERENCES employees(id),
  work_date date NOT NULL,
  punch_in_at timestamptz, punch_out_at timestamptz,
  in_lat numeric(10,7), in_lng numeric(10,7), in_accuracy_m numeric(8,2), in_within_geofence boolean, in_site_id integer REFERENCES sites(id),
  out_lat numeric(10,7), out_lng numeric(10,7), out_accuracy_m numeric(8,2), out_within_geofence boolean,
  in_selfie_file_id uuid REFERENCES files(id), out_selfie_file_id uuid REFERENCES files(id),
  worked_minutes integer, late_minutes integer NOT NULL DEFAULT 0, early_minutes integer NOT NULL DEFAULT 0,
  overtime_minutes integer NOT NULL DEFAULT 0,
  day_status text CHECK (day_status IN ('present','half_day','short_hours','absent','on_leave','holiday','weekly_off','missed_punch')),
  duty_type text NOT NULL DEFAULT 'office' CHECK (duty_type IN ('office','site','field','wfh')),
  source text NOT NULL DEFAULT 'mobile' CHECK (source IN ('mobile','web','admin','correction')),
  device_info text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(employee_id, work_date)
);
CREATE INDEX attendance_date_idx ON attendance(work_date);

CREATE TABLE attendance_corrections (
  id serial PRIMARY KEY, employee_id integer NOT NULL REFERENCES employees(id), work_date date NOT NULL,
  requested_in time, requested_out time, reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(), decided_at timestamptz
);
CREATE TABLE attendance_history (   -- audit trail of every change
  id bigserial PRIMARY KEY, attendance_id integer NOT NULL REFERENCES attendance(id), changed_by integer,
  change_type text NOT NULL, before jsonb, after jsonb, reason text, created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- GPS (Module 5) ----------
CREATE TABLE gps_sessions (
  id serial PRIMARY KEY, employee_id integer NOT NULL REFERENCES employees(id), attendance_id integer REFERENCES attendance(id),
  started_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz,
  distance_m numeric(12,2) NOT NULL DEFAULT 0, point_count integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended'))
);
CREATE UNIQUE INDEX gps_one_active_session ON gps_sessions(employee_id) WHERE status = 'active';
CREATE TABLE gps_points (
  id bigserial PRIMARY KEY, session_id integer NOT NULL REFERENCES gps_sessions(id), employee_id integer NOT NULL REFERENCES employees(id),
  latitude numeric(10,7) NOT NULL, longitude numeric(10,7) NOT NULL, accuracy_m numeric(8,2),
  recorded_at timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT now(), battery_pct smallint, nearest_site_id integer REFERENCES sites(id)
);
CREATE INDEX gps_points_session_idx ON gps_points(session_id, recorded_at);
CREATE INDEX gps_points_emp_idx ON gps_points(employee_id, recorded_at DESC);
CREATE TABLE site_visits (
  id serial PRIMARY KEY, employee_id integer NOT NULL REFERENCES employees(id), site_id integer NOT NULL REFERENCES sites(id),
  session_id integer REFERENCES gps_sessions(id), arrived_at timestamptz NOT NULL, left_at timestamptz
);

-- ---------- Leave (Module 10, 11, 12) ----------
CREATE TABLE leave_types (
  id serial PRIMARY KEY, code text NOT NULL UNIQUE, name text NOT NULL,
  is_paid boolean NOT NULL DEFAULT true,
  deducts_balance boolean NOT NULL DEFAULT true,
  annual_quota numeric(6,2) NOT NULL DEFAULT 0,
  allow_half_day boolean NOT NULL DEFAULT true, allow_hourly boolean NOT NULL DEFAULT false,
  requires_attachment boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE leave_balances (
  id serial PRIMARY KEY, employee_id integer NOT NULL REFERENCES employees(id), leave_type_id integer NOT NULL REFERENCES leave_types(id),
  year integer NOT NULL, allocated numeric(6,2) NOT NULL DEFAULT 0, used numeric(6,2) NOT NULL DEFAULT 0,
  UNIQUE(employee_id, leave_type_id, year)
);
CREATE TABLE leave_requests (
  id serial PRIMARY KEY, employee_id integer NOT NULL REFERENCES employees(id),
  request_kind text NOT NULL CHECK (request_kind IN ('full_day','half_day','hourly','emergency','late_arrival','early_departure','short_break','wfh')),
  leave_type_id integer REFERENCES leave_types(id),
  from_date date NOT NULL, to_date date NOT NULL, from_time time, to_time time, hours numeric(5,2),
  half_day_session text CHECK (half_day_session IN ('first_half','second_half')),
  days numeric(6,2) NOT NULL DEFAULT 0,
  reason text NOT NULL, attachment_file_id uuid REFERENCES files(id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  is_paid boolean,               -- resolved from leave type/policy at approval
  decided_at timestamptz, decision_comment text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (to_date >= from_date)
);
CREATE INDEX leave_req_emp_idx ON leave_requests(employee_id, from_date);

-- ---------- Generic approval engine (Module 11, 16, 18, 4 corrections, 7 policies) ----------
CREATE TABLE approval_workflows (
  id serial PRIMARY KEY,
  request_type text NOT NULL,   -- leave, expense, attendance_correction, policy_change, payroll, asset_return, exit
  name text NOT NULL,
  scope_department_id integer REFERENCES departments(id),   -- null = company-wide default
  mode text NOT NULL DEFAULT 'sequential' CHECK (mode IN ('single','sequential','parallel')),
  steps jsonb NOT NULL,         -- [{ "approver": "reporting_manager" | "senior" | "department_head" | "hr" | "company_head" | "super_admin" | "accountant" | "user:12" }]
  notify jsonb NOT NULL DEFAULT '[]',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE approval_tasks (
  id serial PRIMARY KEY,
  request_type text NOT NULL, request_id integer NOT NULL,
  workflow_id integer REFERENCES approval_workflows(id),
  step_index integer NOT NULL, approver_kind text NOT NULL, approver_user_id integer NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','pending','approved','rejected','skipped')),
  comment text, decided_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX approval_tasks_user_idx ON approval_tasks(approver_user_id, status);
CREATE INDEX approval_tasks_req_idx ON approval_tasks(request_type, request_id);

-- ---------- Notifications (Module 19, 11) ----------
CREATE TABLE notifications (
  id bigserial PRIMARY KEY, user_id integer NOT NULL REFERENCES users(id),
  title text NOT NULL, body text, category text NOT NULL DEFAULT 'general', ref_type text, ref_id integer,
  is_read boolean NOT NULL DEFAULT false, push_status text NOT NULL DEFAULT 'not_sent', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications(user_id, is_read, created_at DESC);
CREATE TABLE device_tokens (
  id serial PRIMARY KEY, user_id integer NOT NULL REFERENCES users(id), platform text NOT NULL, token text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- Allowances (Module 15) ----------
CREATE TABLE allowance_types (
  id serial PRIMARY KEY, code text NOT NULL UNIQUE, name text NOT NULL,
  calc_method text NOT NULL CHECK (calc_method IN ('fixed_monthly','per_day','per_km','per_trip','actual_claim','custom')),
  default_amount numeric(12,2) NOT NULL DEFAULT 0, is_taxable boolean NOT NULL DEFAULT true, is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE employee_allowances (
  id serial PRIMARY KEY,
  allowance_type_id integer NOT NULL REFERENCES allowance_types(id),
  scope text NOT NULL DEFAULT 'employee' CHECK (scope IN ('employee','department','designation','project')),
  employee_id integer REFERENCES employees(id), department_id integer REFERENCES departments(id),
  designation_id integer REFERENCES designations(id), project_id integer REFERENCES projects(id),
  amount numeric(12,2) NOT NULL CHECK (amount >= 0), monthly_limit numeric(12,2),
  effective_from date NOT NULL, effective_to date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','discontinued')),
  notes text, created_by integer, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE allowance_usage (   -- km / trips / days captured for variable allowances
  id serial PRIMARY KEY, employee_allowance_id integer NOT NULL REFERENCES employee_allowances(id), employee_id integer NOT NULL REFERENCES employees(id),
  usage_date date NOT NULL, quantity numeric(10,2) NOT NULL CHECK (quantity >= 0), note text,
  status text NOT NULL DEFAULT 'approved' CHECK (status IN ('pending','approved','rejected')), created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- Expenses & reimbursements (Module 16, 17, 18) ----------
CREATE TABLE expense_categories (
  id serial PRIMARY KEY, code text NOT NULL UNIQUE, name text NOT NULL, max_amount numeric(12,2), requires_receipt boolean NOT NULL DEFAULT true, is_active boolean NOT NULL DEFAULT true
);
CREATE SEQUENCE expense_no_seq START 1;
CREATE TABLE expense_claims (
  id serial PRIMARY KEY, claim_no text NOT NULL UNIQUE,
  employee_id integer NOT NULL REFERENCES employees(id),
  category_id integer NOT NULL REFERENCES expense_categories(id),
  project_id integer REFERENCES projects(id), site_id integer REFERENCES sites(id),
  expense_date date NOT NULL, purpose text NOT NULL, description text, vendor text,
  submitted_amount numeric(12,2) NOT NULL CHECK (submitted_amount > 0),
  approved_amount numeric(12,2) CHECK (approved_amount >= 0),
  paid_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','under_review','info_requested','approved','rejected','payment_processing','paid')),
  pay_via text NOT NULL DEFAULT 'direct' CHECK (pay_via IN ('direct','payroll')),
  payroll_run_id integer,
  review_comment text, submitted_at timestamptz, decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (paid_amount <= COALESCE(approved_amount, 0))
);
CREATE INDEX expense_emp_idx ON expense_claims(employee_id, status);
CREATE TABLE expense_attachments (
  id serial PRIMARY KEY, claim_id integer NOT NULL REFERENCES expense_claims(id), file_id uuid NOT NULL REFERENCES files(id),
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(claim_id, file_id)
);
CREATE TABLE reimbursement_payments (
  id serial PRIMARY KEY, claim_id integer NOT NULL REFERENCES expense_claims(id),
  amount numeric(12,2) NOT NULL CHECK (amount > 0), payment_date date NOT NULL,
  method text NOT NULL CHECK (method IN ('bank_transfer','upi','cash','cheque','payroll')),
  reference text NOT NULL, paid_by integer NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(method, reference)                       -- duplicate transaction reference blocked
);
CREATE TABLE work_logs (
  id serial PRIMARY KEY, employee_id integer NOT NULL REFERENCES employees(id), log_date date NOT NULL,
  activity_type text NOT NULL CHECK (activity_type IN ('site_visit','client_meeting','vendor_meeting','purchase','travel','office_work','other')),
  project_id integer REFERENCES projects(id), site_id integer REFERENCES sites(id),
  title text NOT NULL, description text, hours numeric(5,2), km_travelled numeric(8,2), achievements text,
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('draft','submitted','reviewed')), created_at timestamptz NOT NULL DEFAULT now()
);

-- Double-entry style ledger: one row per business event; uniqueness prevents duplicate accounting.
CREATE TABLE ledger_entries (
  id bigserial PRIMARY KEY, employee_id integer REFERENCES employees(id), project_id integer REFERENCES projects(id),
  entry_date date NOT NULL, entry_kind text NOT NULL CHECK (entry_kind IN ('expense_approved','reimbursement_paid','salary_net','advance_given','advance_recovered','allowance','adjustment','asset_recovery')),
  debit numeric(14,2) NOT NULL DEFAULT 0, credit numeric(14,2) NOT NULL DEFAULT 0,
  ref_type text NOT NULL, ref_id integer NOT NULL, narration text, created_by integer, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(ref_type, ref_id, entry_kind)
);
CREATE INDEX ledger_emp_idx ON ledger_entries(employee_id, entry_date);
CREATE INDEX ledger_proj_idx ON ledger_entries(project_id, entry_date);

-- ---------- Payroll (Module 8, 9) ----------
CREATE TABLE salary_advances (
  id serial PRIMARY KEY, employee_id integer NOT NULL REFERENCES employees(id),
  kind text NOT NULL DEFAULT 'advance' CHECK (kind IN ('advance','loan')),
  principal numeric(12,2) NOT NULL CHECK (principal > 0), monthly_installment numeric(12,2) NOT NULL CHECK (monthly_installment > 0),
  recovered numeric(12,2) NOT NULL DEFAULT 0, issued_on date NOT NULL, status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed')),
  approved_by integer, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE payroll_adjustments (   -- incentives, bonuses, one-off deductions — each with reason & approver
  id serial PRIMARY KEY, employee_id integer NOT NULL REFERENCES employees(id), period text NOT NULL,  -- 'YYYY-MM'
  kind text NOT NULL CHECK (kind IN ('earning','deduction')), label text NOT NULL, amount numeric(12,2) NOT NULL CHECK (amount > 0),
  reason text NOT NULL, created_by integer, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE payroll_runs (
  id serial PRIMARY KEY, period text NOT NULL UNIQUE, period_start date NOT NULL, period_end date NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_approval','approved','locked')),
  total_gross numeric(14,2) NOT NULL DEFAULT 0, total_deductions numeric(14,2) NOT NULL DEFAULT 0, total_net numeric(14,2) NOT NULL DEFAULT 0,
  employee_count integer NOT NULL DEFAULT 0,
  created_by integer, approved_by integer, approved_at timestamptz, locked_by integer, locked_at timestamptz,
  payslips_published boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE payroll_items (
  id serial PRIMARY KEY, payroll_run_id integer NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE,
  employee_id integer NOT NULL REFERENCES employees(id),
  salary_policy_id integer REFERENCES policies(id), attendance_policy_id integer REFERENCES policies(id),
  gross numeric(14,2) NOT NULL, total_deductions numeric(14,2) NOT NULL, net numeric(14,2) NOT NULL,
  breakdown jsonb NOT NULL,       -- full explainable calculation
  UNIQUE(payroll_run_id, employee_id)
);
ALTER TABLE expense_claims ADD CONSTRAINT expense_payroll_fk FOREIGN KEY (payroll_run_id) REFERENCES payroll_runs(id);

-- ---------- Assets (Module 13, 14) ----------
CREATE TABLE asset_categories (
  id serial PRIMARY KEY, code text NOT NULL UNIQUE, name text NOT NULL, is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE assets (
  id serial PRIMARY KEY, asset_code text NOT NULL UNIQUE, category_id integer NOT NULL REFERENCES asset_categories(id),
  name text NOT NULL, brand text, model text, serial_no text, imei text, phone_number text, registration_no text,
  purchase_date date, purchase_cost numeric(12,2), warranty_until date, invoice_file_id uuid REFERENCES files(id),
  condition text NOT NULL DEFAULT 'good' CHECK (condition IN ('new','good','fair','damaged','lost','scrapped')),
  status text NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock','assigned','in_repair','retired','lost')),
  current_employee_id integer REFERENCES employees(id), project_id integer REFERENCES projects(id), site_id integer REFERENCES sites(id),
  notes text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX assets_serial_uniq ON assets(serial_no) WHERE serial_no IS NOT NULL AND serial_no <> '';
CREATE TABLE asset_assignments (
  id serial PRIMARY KEY, asset_id integer NOT NULL REFERENCES assets(id), employee_id integer NOT NULL REFERENCES employees(id),
  issued_at timestamptz NOT NULL DEFAULT now(), issued_by integer REFERENCES users(id), issue_condition text NOT NULL,
  project_id integer REFERENCES projects(id), site_id integer REFERENCES sites(id),
  acknowledged_at timestamptz, returned_at timestamptz, return_condition text, received_by integer REFERENCES users(id),
  transferred_to_assignment_id integer REFERENCES asset_assignments(id), notes text
);
CREATE UNIQUE INDEX asset_one_open_assignment ON asset_assignments(asset_id) WHERE returned_at IS NULL;
CREATE TABLE asset_repairs (
  id serial PRIMARY KEY, asset_id integer NOT NULL REFERENCES assets(id), sent_on date NOT NULL, vendor text, issue text NOT NULL,
  cost numeric(12,2), returned_on date, created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- Audio studio & reminders (Module 19, 20) ----------
CREATE TABLE audio_clips (
  id serial PRIMARY KEY, file_id uuid NOT NULL REFERENCES files(id), title text NOT NULL,
  category text NOT NULL CHECK (category IN ('good_morning','good_afternoon','attendance_success','checkout_thanks','attendance_reminder','late_alert','missing_attendance','break_alert','duty_ending','custom_ringtone','announcement')),
  source text NOT NULL CHECK (source IN ('company_upload','company_recording','employee_upload','employee_recording','licensed_library')),
  license_note text, owner_employee_id integer REFERENCES employees(id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('pending_review','active','inactive')),
  duration_sec numeric(7,2), created_by integer, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE audio_assignments (   -- company default per event, optionally scoped
  id serial PRIMARY KEY, event_key text NOT NULL, clip_id integer NOT NULL REFERENCES audio_clips(id),
  scope text NOT NULL DEFAULT 'company' CHECK (scope IN ('company','department','designation')),
  department_id integer REFERENCES departments(id), designation_id integer REFERENCES designations(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE employee_audio_prefs (
  employee_id integer NOT NULL REFERENCES employees(id), event_key text NOT NULL, clip_id integer REFERENCES audio_clips(id),
  enabled boolean NOT NULL DEFAULT true, PRIMARY KEY(employee_id, event_key)
);
CREATE TABLE reminder_rules (
  id serial PRIMARY KEY, event_key text NOT NULL UNIQUE, name text NOT NULL,
  anchor text NOT NULL CHECK (anchor IN ('shift_start','shift_end','fixed_time')),
  offset_minutes integer NOT NULL DEFAULT 0, fixed_time time, repeat_count integer NOT NULL DEFAULT 0, repeat_every_minutes integer NOT NULL DEFAULT 5,
  skip_if_punched boolean NOT NULL DEFAULT true, skip_on_leave boolean NOT NULL DEFAULT true, escalate_to_manager boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE reminder_deliveries (
  id bigserial PRIMARY KEY, employee_id integer NOT NULL REFERENCES employees(id), event_key text NOT NULL,
  scheduled_for timestamptz NOT NULL, status text NOT NULL CHECK (status IN ('scheduled','sent','skipped','failed','acknowledged')),
  skip_reason text, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(employee_id, event_key, scheduled_for)
);

-- ---------- Branding & themes (Module 21) ----------
CREATE TABLE branding (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  company_name text NOT NULL, tagline text, logo_file_id uuid REFERENCES files(id), favicon_file_id uuid REFERENCES files(id),
  updated_by integer, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE themes (
  id serial PRIMARY KEY, name text NOT NULL UNIQUE, target text NOT NULL DEFAULT 'both' CHECK (target IN ('admin','employee','both')),
  light jsonb NOT NULL, dark jsonb NOT NULL, default_mode text NOT NULL DEFAULT 'light' CHECK (default_mode IN ('light','dark','system')),
  is_active_admin boolean NOT NULL DEFAULT false, is_active_employee boolean NOT NULL DEFAULT false,
  created_by integer, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX themes_one_active_admin ON themes((true)) WHERE is_active_admin;
CREATE UNIQUE INDEX themes_one_active_employee ON themes((true)) WHERE is_active_employee;
CREATE TABLE branding_history (
  id serial PRIMARY KEY, snapshot jsonb NOT NULL, changed_by integer, created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- Tasks & performance (Module 22) ----------
CREATE TABLE tasks (
  id serial PRIMARY KEY, title text NOT NULL, description text, assigned_to integer NOT NULL REFERENCES employees(id),
  assigned_by integer REFERENCES users(id), project_id integer REFERENCES projects(id), site_id integer REFERENCES sites(id),
  priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high','urgent')),
  due_date date, status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','submitted','completed','reopened','cancelled')),
  completion_note text, attachment_file_id uuid REFERENCES files(id), approved_by integer, completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE appraisals (
  id serial PRIMARY KEY, employee_id integer NOT NULL REFERENCES employees(id), period text NOT NULL, reviewer_id integer REFERENCES users(id),
  rating numeric(3,1) CHECK (rating BETWEEN 0 AND 5), strengths text, improvements text, status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','shared','acknowledged')),
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(employee_id, period)
);
CREATE TABLE trainings (
  id serial PRIMARY KEY, title text NOT NULL, trainer text, training_date date, description text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE training_attendees (
  training_id integer NOT NULL REFERENCES trainings(id), employee_id integer NOT NULL REFERENCES employees(id),
  status text NOT NULL DEFAULT 'enrolled' CHECK (status IN ('enrolled','attended','absent')), PRIMARY KEY(training_id, employee_id)
);

-- ---------- HR lifecycle (Module 23) ----------
CREATE TABLE job_openings (
  id serial PRIMARY KEY, title text NOT NULL, department_id integer REFERENCES departments(id), designation_id integer REFERENCES designations(id),
  site_id integer REFERENCES sites(id), positions integer NOT NULL DEFAULT 1, status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','on_hold','closed')),
  description text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE candidates (
  id serial PRIMARY KEY, opening_id integer REFERENCES job_openings(id), full_name text NOT NULL, phone text, email text,
  resume_file_id uuid REFERENCES files(id), stage text NOT NULL DEFAULT 'applied' CHECK (stage IN ('applied','screening','interview','offered','joined','rejected')),
  notes text, converted_employee_id integer REFERENCES employees(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE employee_documents (
  id serial PRIMARY KEY, employee_id integer NOT NULL REFERENCES employees(id), doc_type text NOT NULL, file_id uuid NOT NULL REFERENCES files(id),
  expiry_date date, verified_by integer, verified_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE onboarding_items (
  id serial PRIMARY KEY, employee_id integer NOT NULL REFERENCES employees(id), item text NOT NULL, done boolean NOT NULL DEFAULT false, done_at timestamptz
);
CREATE TABLE warnings (
  id serial PRIMARY KEY, employee_id integer NOT NULL REFERENCES employees(id), issued_on date NOT NULL, subject text NOT NULL, details text,
  issued_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE announcements (
  id serial PRIMARY KEY, title text NOT NULL, body text NOT NULL, audience text NOT NULL DEFAULT 'all' CHECK (audience IN ('all','department','site')),
  department_id integer REFERENCES departments(id), site_id integer REFERENCES sites(id),
  publish_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz, created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE exit_requests (
  id serial PRIMARY KEY, employee_id integer NOT NULL REFERENCES employees(id),
  exit_type text NOT NULL CHECK (exit_type IN ('resignation','termination','retirement','contract_end','absconding')),
  submitted_on date NOT NULL, last_working_day date, reason text,
  status text NOT NULL DEFAULT 'initiated' CHECK (status IN ('initiated','approved','clearance','settled','withdrawn')),
  assets_cleared boolean NOT NULL DEFAULT false, finance_cleared boolean NOT NULL DEFAULT false,
  settlement jsonb, settled_by integer, settled_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- Settings & audit (Module 24) ----------
CREATE TABLE system_settings (
  key text PRIMARY KEY, value jsonb NOT NULL, updated_by integer, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE audit_logs (
  id bigserial PRIMARY KEY, user_id integer, action text NOT NULL, entity text NOT NULL, entity_id text,
  before jsonb, after jsonb, ip text, user_agent text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_entity_idx ON audit_logs(entity, entity_id);
CREATE INDEX audit_created_idx ON audit_logs(created_at DESC);

-- Prevent modification of locked payroll at the database level
CREATE OR REPLACE FUNCTION forbid_locked_payroll_change() RETURNS trigger AS $$
BEGIN
  IF (SELECT status FROM payroll_runs WHERE id = COALESCE(NEW.payroll_run_id, OLD.payroll_run_id)) = 'locked' THEN
    RAISE EXCEPTION 'Payroll run is locked; use an authorized adjustment in a later period';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$ LANGUAGE plpgsql;
CREATE TRIGGER payroll_items_lock BEFORE INSERT OR UPDATE OR DELETE ON payroll_items FOR EACH ROW EXECUTE FUNCTION forbid_locked_payroll_change();
