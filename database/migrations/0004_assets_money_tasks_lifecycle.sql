-- Phase 3: Modules 13–18 (assets, allowances, expenses, bills, payments, ledgers), 22 (tasks, work logs, appraisals, training), 23 (HR lifecycle)
-- Money columns are NUMERIC(12,2). Every amount keeps submitted / approved / paid separate (Module 18).

-- ============ Module 13: assets & inventory ============
CREATE TABLE asset_categories (
  id          BIGSERIAL PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  track_imei  BOOLEAN NOT NULL DEFAULT false,
  is_active   BOOLEAN NOT NULL DEFAULT true
);
CREATE SEQUENCE asset_code_seq;
CREATE TABLE assets (
  id              BIGSERIAL PRIMARY KEY,
  asset_code      TEXT NOT NULL UNIQUE,
  category_id     BIGINT NOT NULL REFERENCES asset_categories(id),
  name            TEXT NOT NULL,
  brand           TEXT, model TEXT,
  serial_no       TEXT, imei TEXT,
  purchase_date   DATE, purchase_cost NUMERIC(12,2) CHECK (purchase_cost >= 0), vendor TEXT,
  warranty_until  DATE,
  condition       TEXT NOT NULL DEFAULT 'good' CHECK (condition IN ('new','good','fair','damaged','not_working')),
  status          TEXT NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock','assigned','in_repair','retired','lost')),
  project_id      BIGINT REFERENCES projects(id), site_id BIGINT REFERENCES sites(id),
  current_employee_id BIGINT REFERENCES employees(id),
  invoice_file_id BIGINT REFERENCES files(id),
  notes           TEXT,
  created_by      BIGINT REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX assets_serial_uq ON assets (category_id, lower(serial_no)) WHERE serial_no IS NOT NULL AND serial_no <> '';
CREATE UNIQUE INDEX assets_imei_uq ON assets (imei) WHERE imei IS NOT NULL AND imei <> '';
CREATE INDEX assets_holder_idx ON assets(current_employee_id);

-- ============ Module 14: assignment, return, repair, recovery ============
CREATE TABLE asset_assignments (
  id               BIGSERIAL PRIMARY KEY,
  asset_id         BIGINT NOT NULL REFERENCES assets(id),
  employee_id      BIGINT NOT NULL REFERENCES employees(id),
  project_id       BIGINT REFERENCES projects(id), site_id BIGINT REFERENCES sites(id),
  issued_on        DATE NOT NULL, issued_by BIGINT NOT NULL REFERENCES users(id),
  issue_condition  TEXT NOT NULL, issue_note TEXT,
  expected_return  DATE,
  acknowledged_at  TIMESTAMPTZ, ack_note TEXT,
  returned_on      DATE, return_condition TEXT, received_by BIGINT REFERENCES users(id), return_note TEXT,
  closed_reason    TEXT CHECK (closed_reason IN ('returned','transferred','lost')),
  -- recovery for damage / loss needs authorised review and a lawful basis (never automatic)
  recovery_amount  NUMERIC(12,2) CHECK (recovery_amount >= 0),
  recovery_reason  TEXT,
  recovery_status  TEXT NOT NULL DEFAULT 'none' CHECK (recovery_status IN ('none','proposed','approved','waived','settled')),
  recovery_proposed_by BIGINT REFERENCES users(id), recovery_decided_by BIGINT REFERENCES users(id), recovery_decided_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX asset_one_open_assignment ON asset_assignments(asset_id) WHERE returned_on IS NULL AND closed_reason IS NULL;
CREATE INDEX asset_assignments_emp_idx ON asset_assignments(employee_id);

CREATE TABLE asset_events (
  id        BIGSERIAL PRIMARY KEY,
  asset_id  BIGINT NOT NULL REFERENCES assets(id),
  event     TEXT NOT NULL,      -- created, updated, issued, acknowledged, returned, transferred, repair_out, repair_in, retired, lost, recovery_*
  detail    JSONB NOT NULL DEFAULT '{}',
  cost      NUMERIC(12,2),
  by_user   BIGINT REFERENCES users(id),
  at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX asset_events_asset_idx ON asset_events(asset_id);

-- ============ Module 15: allowances & benefits ============
CREATE TABLE allowance_types (
  id           BIGSERIAL PRIMARY KEY,
  code         TEXT NOT NULL UNIQUE,
  name         TEXT NOT NULL,
  -- fixed_monthly & per_present_day are paid in payroll automatically;
  -- per_km, per_trip & actual_claim are claimed through expense claims (rate & cap come from here)
  calc_method  TEXT NOT NULL CHECK (calc_method IN ('fixed_monthly','per_present_day','per_km','per_trip','actual_claim')),
  default_rate NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (default_rate >= 0),
  monthly_cap  NUMERIC(12,2) CHECK (monthly_cap >= 0),
  prorate      BOOLEAN NOT NULL DEFAULT true,     -- fixed monthly: pro-rata by payable days
  is_active    BOOLEAN NOT NULL DEFAULT true,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE allowance_assignments (
  id                BIGSERIAL PRIMARY KEY,
  allowance_type_id BIGINT NOT NULL REFERENCES allowance_types(id),
  scope_type        TEXT NOT NULL CHECK (scope_type IN ('employee','department','designation','project')),
  scope_id          BIGINT NOT NULL,
  rate              NUMERIC(12,2) NOT NULL CHECK (rate >= 0),
  monthly_cap       NUMERIC(12,2) CHECK (monthly_cap >= 0),
  effective_from    DATE NOT NULL,
  effective_to      DATE,
  status            TEXT NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval','active','paused','discontinued','rejected')),
  note              TEXT,
  created_by        BIGINT NOT NULL REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_by       BIGINT REFERENCES users(id), approved_at TIMESTAMPTZ,
  CHECK (effective_to IS NULL OR effective_to >= effective_from)
);
CREATE TABLE allowance_assignment_history (
  id            BIGSERIAL PRIMARY KEY,
  assignment_id BIGINT NOT NULL REFERENCES allowance_assignments(id),
  action        TEXT NOT NULL, detail JSONB NOT NULL DEFAULT '{}',
  by_user       BIGINT REFERENCES users(id), at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Salary advances / loans – recovered through payroll in instalments
CREATE TABLE salary_advances (
  id               BIGSERIAL PRIMARY KEY,
  employee_id      BIGINT NOT NULL REFERENCES employees(id),
  kind             TEXT NOT NULL DEFAULT 'advance' CHECK (kind IN ('advance','loan')),
  amount           NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  monthly_recovery NUMERIC(12,2) NOT NULL CHECK (monthly_recovery > 0),
  start_period     CHAR(7) NOT NULL,
  reason           TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval','active','closed','rejected')),
  created_by       BIGINT NOT NULL REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_by      BIGINT REFERENCES users(id), approved_at TIMESTAMPTZ,
  paid_on          DATE, payment_reference TEXT
);
CREATE TABLE advance_recoveries (
  id          BIGSERIAL PRIMARY KEY,
  advance_id  BIGINT NOT NULL REFERENCES salary_advances(id),
  period      CHAR(7), source TEXT NOT NULL CHECK (source IN ('payroll','fnf','manual')),
  amount      NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (advance_id, period, source)
);

-- ============ Modules 16–18: work logs, expenses, bills, payments ============
CREATE TABLE expense_categories (
  id                BIGSERIAL PRIMARY KEY,
  code              TEXT NOT NULL UNIQUE,
  name              TEXT NOT NULL,
  unit              TEXT NOT NULL DEFAULT 'amount' CHECK (unit IN ('amount','km','trip')),
  rate              NUMERIC(12,2) CHECK (rate >= 0),           -- per km / per trip
  per_claim_limit   NUMERIC(12,2) CHECK (per_claim_limit >= 0),
  requires_receipt  BOOLEAN NOT NULL DEFAULT true,
  allowance_type_id BIGINT REFERENCES allowance_types(id),    -- links km / trip / actual-claim allowances
  is_active         BOOLEAN NOT NULL DEFAULT true
);
CREATE TABLE work_logs (
  id           BIGSERIAL PRIMARY KEY,
  employee_id  BIGINT NOT NULL REFERENCES employees(id),
  log_date     DATE NOT NULL,
  activity     TEXT NOT NULL CHECK (activity IN ('site_visit','client_meeting','vendor_meeting','purchase','travel','office_work','site_work','other')),
  project_id   BIGINT REFERENCES projects(id), site_id BIGINT REFERENCES sites(id),
  start_time   TIME, end_time TIME,
  from_place   TEXT, to_place TEXT, distance_km NUMERIC(8,2) CHECK (distance_km >= 0),
  description  TEXT NOT NULL,
  outcome      TEXT,
  task_id      BIGINT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX work_logs_emp_idx ON work_logs(employee_id, log_date);

CREATE TABLE expense_claims (
  id               BIGSERIAL PRIMARY KEY,
  claim_no         TEXT UNIQUE,
  employee_id      BIGINT NOT NULL REFERENCES employees(id),
  title            TEXT NOT NULL,
  project_id       BIGINT REFERENCES projects(id), site_id BIGINT REFERENCES sites(id),
  status           TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','under_review','info_requested','approved','rejected','payment_processing','paid','cancelled')),
  submitted_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  approved_amount  NUMERIC(12,2),
  paid_amount      NUMERIC(12,2) NOT NULL DEFAULT 0,
  pay_via          TEXT CHECK (pay_via IN ('direct','payroll')),
  payroll_period   CHAR(7),
  submitted_at     TIMESTAMPTZ,
  reviewer_id      BIGINT REFERENCES users(id),
  decided_by       BIGINT REFERENCES users(id), decided_at TIMESTAMPTZ, decision_comment TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (paid_amount <= COALESCE(approved_amount, 0) OR paid_amount = 0)
);
CREATE INDEX expense_claims_emp_idx ON expense_claims(employee_id);
CREATE INDEX expense_claims_status_idx ON expense_claims(status);

CREATE TABLE expense_items (
  id              BIGSERIAL PRIMARY KEY,
  claim_id        BIGINT NOT NULL REFERENCES expense_claims(id) ON DELETE CASCADE,
  expense_date    DATE NOT NULL,
  category_id     BIGINT NOT NULL REFERENCES expense_categories(id),
  description     TEXT NOT NULL,
  purpose         TEXT,
  quantity        NUMERIC(10,2),                  -- km or trips
  rate            NUMERIC(12,2),
  amount          NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  approved_amount NUMERIC(12,2) CHECK (approved_amount >= 0),
  adjust_reason   TEXT,
  project_id      BIGINT REFERENCES projects(id), site_id BIGINT REFERENCES sites(id),
  work_log_id     BIGINT REFERENCES work_logs(id),
  CHECK (approved_amount IS NULL OR approved_amount <= amount)
);
CREATE INDEX expense_items_claim_idx ON expense_items(claim_id);
CREATE INDEX expense_items_project_idx ON expense_items(project_id);

-- Original receipts are never overwritten; removing one keeps the history row
CREATE TABLE expense_attachments (
  id          BIGSERIAL PRIMARY KEY,
  claim_id    BIGINT NOT NULL REFERENCES expense_claims(id),
  item_id     BIGINT REFERENCES expense_items(id) ON DELETE SET NULL,
  file_id     BIGINT NOT NULL REFERENCES files(id),
  uploaded_by BIGINT NOT NULL REFERENCES users(id),
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  removed_at  TIMESTAMPTZ, removed_by BIGINT REFERENCES users(id)
);
CREATE TABLE expense_events (
  id          BIGSERIAL PRIMARY KEY,
  claim_id    BIGINT NOT NULL REFERENCES expense_claims(id),
  action      TEXT NOT NULL, from_status TEXT, to_status TEXT,
  comment     TEXT, by_user BIGINT REFERENCES users(id), at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE SEQUENCE payment_no_seq;
CREATE SEQUENCE expense_claim_seq;
CREATE SEQUENCE task_no_seq;
CREATE TABLE expense_payments (
  id          BIGSERIAL PRIMARY KEY,
  payment_no  TEXT NOT NULL UNIQUE,
  claim_id    BIGINT NOT NULL REFERENCES expense_claims(id),
  amount      NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  paid_on     DATE NOT NULL,
  method      TEXT NOT NULL CHECK (method IN ('bank_transfer','upi','cash','cheque','payroll')),
  reference   TEXT,
  paid_by     BIGINT NOT NULL REFERENCES users(id),
  note        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- the same bank / UPI / cheque reference can never be recorded twice
CREATE UNIQUE INDEX expense_payments_ref_uq ON expense_payments (method, lower(reference)) WHERE reference IS NOT NULL AND method <> 'cash';

-- ============ Module 22: tasks, appraisals, training ============
CREATE TABLE tasks (
  id                BIGSERIAL PRIMARY KEY,
  task_no           TEXT UNIQUE,
  group_id          BIGINT,                         -- same task assigned to a team = one row per person, shared group
  title             TEXT NOT NULL,
  description       TEXT,
  project_id        BIGINT REFERENCES projects(id), site_id BIGINT REFERENCES sites(id),
  assigned_to       BIGINT NOT NULL REFERENCES employees(id),
  assigned_by       BIGINT NOT NULL REFERENCES users(id),
  priority          TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high','urgent')),
  due_date          DATE,
  requires_approval BOOLEAN NOT NULL DEFAULT true,
  status            TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','submitted','completed','reopened','cancelled')),
  progress          SMALLINT NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  completed_at      TIMESTAMPTZ, approved_by BIGINT REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX tasks_assignee_idx ON tasks(assigned_to, status);
CREATE TABLE task_updates (
  id       BIGSERIAL PRIMARY KEY,
  task_id  BIGINT NOT NULL REFERENCES tasks(id),
  by_user  BIGINT NOT NULL REFERENCES users(id),
  status   TEXT, progress SMALLINT, note TEXT,
  at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE task_attachments (
  id        BIGSERIAL PRIMARY KEY,
  task_id   BIGINT NOT NULL REFERENCES tasks(id),
  update_id BIGINT REFERENCES task_updates(id),
  file_id   BIGINT NOT NULL REFERENCES files(id),
  uploaded_by BIGINT NOT NULL REFERENCES users(id), uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE work_logs ADD CONSTRAINT work_logs_task_fk FOREIGN KEY (task_id) REFERENCES tasks(id);

CREATE TABLE appraisals (
  id               BIGSERIAL PRIMARY KEY,
  employee_id      BIGINT NOT NULL REFERENCES employees(id),
  period_label     TEXT NOT NULL,                 -- e.g. "FY 2026-27 H1"
  period_from      DATE NOT NULL, period_to DATE NOT NULL,
  reviewer_id      BIGINT NOT NULL REFERENCES users(id),
  ratings          JSONB NOT NULL DEFAULT '{}',   -- {"Quality":4,"Timeliness":3,...} 1–5
  overall          NUMERIC(3,2),
  strengths        TEXT, improvements TEXT, goals TEXT,
  task_summary     JSONB NOT NULL DEFAULT '{}',   -- snapshot of task metrics at sharing time
  status           TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','shared','acknowledged')),
  employee_comment TEXT, acknowledged_at TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(), shared_at TIMESTAMPTZ,
  CHECK (period_to >= period_from)
);
CREATE TABLE trainings (
  id          BIGSERIAL PRIMARY KEY,
  title       TEXT NOT NULL, trainer TEXT, mode TEXT NOT NULL DEFAULT 'classroom' CHECK (mode IN ('classroom','on_site','online')),
  start_date  DATE NOT NULL, end_date DATE NOT NULL, description TEXT,
  created_by  BIGINT REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);
CREATE TABLE training_participants (
  training_id BIGINT NOT NULL REFERENCES trainings(id),
  employee_id BIGINT NOT NULL REFERENCES employees(id),
  status      TEXT NOT NULL DEFAULT 'nominated' CHECK (status IN ('nominated','attended','completed','absent')),
  score       NUMERIC(5,2), feedback TEXT, certificate_file_id BIGINT REFERENCES files(id),
  PRIMARY KEY (training_id, employee_id)
);

-- ============ Module 23: HR lifecycle ============
CREATE TABLE job_openings (
  id             BIGSERIAL PRIMARY KEY,
  title          TEXT NOT NULL,
  department_id  BIGINT REFERENCES departments(id), designation_id BIGINT REFERENCES designations(id), project_id BIGINT REFERENCES projects(id),
  positions      INT NOT NULL DEFAULT 1 CHECK (positions > 0),
  status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','on_hold','closed')),
  description    TEXT,
  created_by     BIGINT REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE candidates (
  id                BIGSERIAL PRIMARY KEY,
  opening_id        BIGINT NOT NULL REFERENCES job_openings(id),
  full_name         TEXT NOT NULL, mobile TEXT NOT NULL, email TEXT,
  source            TEXT,
  stage             TEXT NOT NULL DEFAULT 'applied' CHECK (stage IN ('applied','screening','interview','offered','hired','rejected','withdrawn')),
  interview_at      TIMESTAMPTZ,
  expected_salary   NUMERIC(12,2), offered_salary NUMERIC(12,2),
  resume_file_id    BIGINT REFERENCES files(id),
  notes             TEXT,
  hired_employee_id BIGINT REFERENCES employees(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE candidate_events (
  id BIGSERIAL PRIMARY KEY, candidate_id BIGINT NOT NULL REFERENCES candidates(id),
  from_stage TEXT, to_stage TEXT NOT NULL, note TEXT, by_user BIGINT REFERENCES users(id), at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE onboarding_items (
  id          BIGSERIAL PRIMARY KEY,
  employee_id BIGINT NOT NULL REFERENCES employees(id),
  item        TEXT NOT NULL,
  sort        INT NOT NULL DEFAULT 0,
  done_at     TIMESTAMPTZ, done_by BIGINT REFERENCES users(id), note TEXT,
  UNIQUE (employee_id, item)
);
CREATE TABLE employee_documents (
  id          BIGSERIAL PRIMARY KEY,
  employee_id BIGINT NOT NULL REFERENCES employees(id),
  doc_type    TEXT NOT NULL CHECK (doc_type IN ('id_proof','address_proof','pan_card','photo','offer_letter','appointment_letter','education','experience','bank_proof','contract','relieving_letter','other')),
  title       TEXT NOT NULL,
  file_id     BIGINT NOT NULL REFERENCES files(id),
  expires_on  DATE,
  uploaded_by BIGINT NOT NULL REFERENCES users(id), uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  verified_by BIGINT REFERENCES users(id), verified_at TIMESTAMPTZ,
  removed_at  TIMESTAMPTZ, removed_by BIGINT REFERENCES users(id)
);
CREATE INDEX employee_documents_emp_idx ON employee_documents(employee_id);
CREATE TABLE hr_warnings (
  id           BIGSERIAL PRIMARY KEY,
  employee_id  BIGINT NOT NULL REFERENCES employees(id),
  level        TEXT NOT NULL CHECK (level IN ('verbal','written','final')),
  subject      TEXT NOT NULL, details TEXT NOT NULL,
  issued_on    DATE NOT NULL, issued_by BIGINT NOT NULL REFERENCES users(id),
  acknowledged_at TIMESTAMPTZ, employee_response TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE announcements (
  id          BIGSERIAL PRIMARY KEY,
  title       TEXT NOT NULL, body TEXT NOT NULL,
  audience    TEXT NOT NULL DEFAULT 'all' CHECK (audience IN ('all','department','project','site')),
  audience_id BIGINT,
  pinned      BOOLEAN NOT NULL DEFAULT false,
  publish_at  TIMESTAMPTZ NOT NULL DEFAULT now(), expires_on DATE,
  created_by  BIGINT NOT NULL REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE announcement_reads (
  announcement_id BIGINT NOT NULL REFERENCES announcements(id), user_id BIGINT NOT NULL REFERENCES users(id),
  read_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (announcement_id, user_id)
);

CREATE TABLE employee_exits (
  id                 BIGSERIAL PRIMARY KEY,
  employee_id        BIGINT NOT NULL REFERENCES employees(id),
  exit_type          TEXT NOT NULL CHECK (exit_type IN ('resignation','termination','retirement','contract_end','absconding')),
  reason             TEXT NOT NULL,
  submitted_on       DATE NOT NULL,
  notice_days        INT NOT NULL DEFAULT 30 CHECK (notice_days >= 0),
  requested_last_day DATE NOT NULL,
  approved_last_day  DATE,
  status             TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','accepted','rejected','withdrawn','clearance','settlement','closed')),
  initiated_by       BIGINT NOT NULL REFERENCES users(id),
  decided_by         BIGINT REFERENCES users(id), decided_at TIMESTAMPTZ, decision_comment TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_open_exit ON employee_exits(employee_id) WHERE status NOT IN ('rejected','withdrawn','closed');
CREATE TABLE exit_clearance (
  id          BIGSERIAL PRIMARY KEY,
  exit_id     BIGINT NOT NULL REFERENCES employee_exits(id),
  item_key    TEXT NOT NULL,            -- asset:<id>, expenses, advance:<id>, leave, handover, access, manager
  label       TEXT NOT NULL,
  owner_role  TEXT NOT NULL,            -- who signs off
  blocking    BOOLEAN NOT NULL DEFAULT true,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','cleared','waived')),
  note        TEXT, by_user BIGINT REFERENCES users(id), at TIMESTAMPTZ,
  UNIQUE (exit_id, item_key)
);
CREATE TABLE fnf_settlements (
  id           BIGSERIAL PRIMARY KEY,
  exit_id      BIGINT NOT NULL UNIQUE REFERENCES employee_exits(id),
  lines        JSONB NOT NULL,          -- [{kind:'earning'|'deduction', code, label, detail, amount}]
  earnings     NUMERIC(12,2) NOT NULL, deductions NUMERIC(12,2) NOT NULL, net NUMERIC(12,2) NOT NULL,
  status       TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','paid')),
  prepared_by  BIGINT NOT NULL REFERENCES users(id), prepared_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_by  BIGINT REFERENCES users(id), approved_at TIMESTAMPTZ,
  paid_on      DATE, payment_method TEXT, payment_reference TEXT, paid_by BIGINT REFERENCES users(id)
);
-- a paid settlement can never change
CREATE OR REPLACE FUNCTION fnf_guard() RETURNS trigger AS $$
BEGIN IF OLD.status = 'paid' THEN RAISE EXCEPTION 'settlement is paid and final'; END IF; RETURN COALESCE(NEW, OLD); END $$ LANGUAGE plpgsql;
CREATE TRIGGER fnf_paid_final BEFORE UPDATE OR DELETE ON fnf_settlements FOR EACH ROW EXECUTE FUNCTION fnf_guard();

-- leave encashment on exit is per leave type and off by default (policy decision)
ALTER TABLE leave_types ADD COLUMN encashable_on_exit BOOLEAN NOT NULL DEFAULT false;
