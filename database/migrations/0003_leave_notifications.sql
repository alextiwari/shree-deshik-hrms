-- ============================================================================
-- Migration 0003 · Leave & holidays (10), Smart leave & permissions (11),
-- Leave salary policy integration (12), notifications, company head
-- ============================================================================
ALTER TABLE company ADD COLUMN head_employee_id BIGINT REFERENCES employees(id);

-- rule fields for permissions (Module 12) – configurable, defaults = no deduction
ALTER TABLE attendance_rules
  ADD COLUMN permission_free_min_month INT NOT NULL DEFAULT 0 CHECK (permission_free_min_month >= 0),
  ADD COLUMN permission_excess_action  TEXT NOT NULL DEFAULT 'none' CHECK (permission_excess_action IN ('none','deduct_hourly')),
  ADD COLUMN permission_waives_marks   BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN lop_when_balance_exhausted BOOLEAN NOT NULL DEFAULT true;

-- ---------- leave types (Module 10) ----------
CREATE TABLE leave_types (
  id                BIGSERIAL PRIMARY KEY,
  code              TEXT NOT NULL UNIQUE,
  name              TEXT NOT NULL,
  category          TEXT NOT NULL CHECK (category IN ('leave','permission','wfh')),
  permission_kind   TEXT CHECK (permission_kind IN ('late_coming','early_going','short_break','hourly','other')),
  is_paid           BOOLEAN NOT NULL DEFAULT true,
  is_emergency      BOOLEAN NOT NULL DEFAULT false,
  deducts_balance   BOOLEAN NOT NULL DEFAULT true,
  annual_quota      NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (annual_quota >= 0),
  allow_half_day    BOOLEAN NOT NULL DEFAULT true,
  allow_hourly      BOOLEAN NOT NULL DEFAULT false,
  requires_document BOOLEAN NOT NULL DEFAULT false,
  color             TEXT NOT NULL DEFAULT '#E06C37',
  is_active         BOOLEAN NOT NULL DEFAULT true,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((category = 'permission') = (permission_kind IS NOT NULL))
);

CREATE TABLE leave_balances (
  id            BIGSERIAL PRIMARY KEY,
  employee_id   BIGINT NOT NULL REFERENCES employees(id),
  leave_type_id BIGINT NOT NULL REFERENCES leave_types(id),
  year          INT NOT NULL,
  opening       NUMERIC(6,2) NOT NULL DEFAULT 0,
  adjusted      NUMERIC(6,2) NOT NULL DEFAULT 0,
  used          NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (used >= 0),
  pending       NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (pending >= 0),
  UNIQUE (employee_id, leave_type_id, year)
);

CREATE TABLE leave_balance_adjustments (
  id          BIGSERIAL PRIMARY KEY,
  balance_id  BIGINT NOT NULL REFERENCES leave_balances(id),
  days        NUMERIC(6,2) NOT NULL,
  reason      TEXT NOT NULL,
  created_by  BIGINT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- approval workflows (Module 11) ----------
CREATE TABLE approval_workflows (
  id                 BIGSERIAL PRIMARY KEY,
  name               TEXT NOT NULL,
  scope_type         TEXT NOT NULL DEFAULT 'default' CHECK (scope_type IN ('default','employee','reporting_manager','department','designation','project','site')),
  scope_id           BIGINT,
  leave_type_ids     BIGINT[],                  -- NULL = all types
  is_emergency       BOOLEAN NOT NULL DEFAULT false,
  allow_direct_admin BOOLEAN NOT NULL DEFAULT true,
  notify_roles       TEXT[] NOT NULL DEFAULT '{hr_manager}',   -- information only
  notify_employee_ids BIGINT[] NOT NULL DEFAULT '{}',
  priority           INT NOT NULL DEFAULT 0,
  is_active          BOOLEAN NOT NULL DEFAULT true,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((scope_type = 'default') = (scope_id IS NULL))
);
CREATE TABLE approval_workflow_steps (
  id                   BIGSERIAL PRIMARY KEY,
  workflow_id          BIGINT NOT NULL REFERENCES approval_workflows(id) ON DELETE CASCADE,
  step_order           INT NOT NULL CHECK (step_order BETWEEN 1 AND 10),
  approver_type        TEXT NOT NULL CHECK (approver_type IN ('reporting_manager','senior','department_head','hr_manager','company_head','super_admin','employee')),
  approver_employee_id BIGINT REFERENCES employees(id),
  parallel_rule        TEXT NOT NULL DEFAULT 'all' CHECK (parallel_rule IN ('all','any')),
  is_final_authority   BOOLEAN NOT NULL DEFAULT false,
  CHECK ((approver_type = 'employee') = (approver_employee_id IS NOT NULL))
);

-- ---------- leave requests ----------
CREATE TABLE leave_requests (
  id                 BIGSERIAL PRIMARY KEY,
  request_no         TEXT UNIQUE,
  employee_id        BIGINT NOT NULL REFERENCES employees(id),
  leave_type_id      BIGINT NOT NULL REFERENCES leave_types(id),
  duration_type      TEXT NOT NULL CHECK (duration_type IN ('multi_day','full_day','half_day','hourly','custom_time')),
  start_date         DATE NOT NULL,
  end_date           DATE NOT NULL,
  half_day_session   TEXT CHECK (half_day_session IN ('first_half','second_half')),
  start_time         TIME,
  end_time           TIME,
  total_days         NUMERIC(6,2) NOT NULL DEFAULT 0,
  total_minutes      INT NOT NULL DEFAULT 0,
  reason             TEXT NOT NULL,
  description        TEXT,
  is_emergency       BOOLEAN NOT NULL DEFAULT false,
  documentation_pending BOOLEAN NOT NULL DEFAULT false,
  status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','in_review','approved','rejected','cancelled')),
  workflow_id        BIGINT REFERENCES approval_workflows(id),
  current_step       INT,
  paid_days          NUMERIC(6,2),
  unpaid_days        NUMERIC(6,2),
  decided_by         BIGINT REFERENCES users(id),
  decided_at         TIMESTAMPTZ,
  decision_comment   TEXT,
  submitted_via      TEXT NOT NULL DEFAULT 'web' CHECK (submitted_via IN ('web','android','ios','desktop')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);
CREATE INDEX leave_requests_emp_idx ON leave_requests(employee_id, start_date);
CREATE INDEX leave_requests_status_idx ON leave_requests(status);

-- one row per date: the bridge to attendance & payroll
CREATE TABLE leave_request_days (
  id           BIGSERIAL PRIMARY KEY,
  request_id   BIGINT NOT NULL REFERENCES leave_requests(id) ON DELETE CASCADE,
  employee_id  BIGINT NOT NULL REFERENCES employees(id),
  leave_date   DATE NOT NULL,
  day_fraction NUMERIC(4,3) NOT NULL CHECK (day_fraction > 0 AND day_fraction <= 1),
  minutes      INT NOT NULL DEFAULT 0,
  is_paid      BOOLEAN NOT NULL DEFAULT false,
  UNIQUE (request_id, leave_date)
);
CREATE INDEX leave_request_days_emp_idx ON leave_request_days(employee_id, leave_date);

CREATE TABLE leave_approvals (
  id                 BIGSERIAL PRIMARY KEY,
  request_id         BIGINT NOT NULL REFERENCES leave_requests(id) ON DELETE CASCADE,
  step_order         INT NOT NULL,
  approver_user_id   BIGINT NOT NULL REFERENCES users(id),
  approver_type      TEXT NOT NULL,
  parallel_rule      TEXT NOT NULL DEFAULT 'all',
  is_final_authority BOOLEAN NOT NULL DEFAULT false,
  decision           TEXT NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending','approved','rejected','skipped')),
  comment            TEXT,
  is_override        BOOLEAN NOT NULL DEFAULT false,
  decided_at         TIMESTAMPTZ,
  UNIQUE (request_id, step_order, approver_user_id)
);

CREATE TABLE leave_attachments (
  id         BIGSERIAL PRIMARY KEY,
  request_id BIGINT NOT NULL REFERENCES leave_requests(id) ON DELETE CASCADE,
  file_id    BIGINT NOT NULL REFERENCES files(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- approved advance permissions compared with actual punches
CREATE TABLE attendance_permissions (
  id               BIGSERIAL PRIMARY KEY,
  request_id       BIGINT NOT NULL UNIQUE REFERENCES leave_requests(id) ON DELETE CASCADE,
  employee_id      BIGINT NOT NULL REFERENCES employees(id),
  permission_kind  TEXT NOT NULL,
  permission_date  DATE NOT NULL,
  window_start     TIME NOT NULL,
  window_end       TIME NOT NULL,
  compliance       TEXT NOT NULL DEFAULT 'pending' CHECK (compliance IN ('pending','within_window','exceeded','not_used')),
  variance_minutes INT NOT NULL DEFAULT 0
);
CREATE INDEX attendance_permissions_emp_idx ON attendance_permissions(employee_id, permission_date);

-- ---------- notifications (shared by every module) ----------
CREATE TABLE notifications (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id),
  title       TEXT NOT NULL,
  body        TEXT,
  module      TEXT NOT NULL,
  ref_id      BIGINT,
  is_approval_request BOOLEAN NOT NULL DEFAULT false,  -- false = information only
  is_read     BOOLEAN NOT NULL DEFAULT false,
  push_status TEXT NOT NULL DEFAULT 'skipped' CHECK (push_status IN ('sent','failed','skipped')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications(user_id, is_read, created_at DESC);

CREATE TABLE notification_devices (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id),
  fcm_token  TEXT NOT NULL UNIQUE,
  platform   TEXT NOT NULL CHECK (platform IN ('android','ios','web','desktop')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
