-- ============================================================================
-- Migration 0002 · Shifts & roster (6), Rules engine (7), Attendance (4),
-- holidays / weekly offs (10 – base), Payroll runs (8)
-- ============================================================================

-- ---------- shifts (Module 6) – no fixed 8-hour rule anywhere ----------
CREATE TABLE shifts (
  id            BIGSERIAL PRIMARY KEY,
  name          TEXT NOT NULL UNIQUE,
  shift_type    TEXT NOT NULL DEFAULT 'General'
                CHECK (shift_type IN ('General','Morning','Evening','Night','Site duty','Field duty','Custom')),
  start_time    TIME NOT NULL,
  end_time      TIME NOT NULL,                    -- end < start  ⇒ crosses midnight
  break_minutes INT  NOT NULL DEFAULT 0 CHECK (break_minutes >= 0),
  grace_minutes INT  NOT NULL DEFAULT 0 CHECK (grace_minutes >= 0),
  weekly_offs   SMALLINT[] NOT NULL DEFAULT '{0}', -- 0 = Sunday … 6 = Saturday
  is_active     BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE employee_shifts (
  id             BIGSERIAL PRIMARY KEY,
  employee_id    BIGINT NOT NULL REFERENCES employees(id),
  shift_id       BIGINT NOT NULL REFERENCES shifts(id),
  effective_from DATE NOT NULL,
  effective_to   DATE,
  weekly_offs    SMALLINT[],                       -- individual weekly offs (overrides shift)
  created_by     BIGINT REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_to >= effective_from)
);
CREATE INDEX employee_shifts_emp_idx ON employee_shifts(employee_id, effective_from);

-- ---------- holidays ----------
CREATE TABLE holidays (
  id           BIGSERIAL PRIMARY KEY,
  holiday_date DATE NOT NULL,
  name         TEXT NOT NULL,
  scope_type   TEXT NOT NULL DEFAULT 'company' CHECK (scope_type IN ('company','department','project','site')),
  scope_id     BIGINT,
  is_optional  BOOLEAN NOT NULL DEFAULT false,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (holiday_date, scope_type, scope_id)
);

-- ---------- attendance rules (Module 7) – versioned, effective-dated ----------
CREATE TABLE attendance_rules (
  id                     BIGSERIAL PRIMARY KEY,
  rule_key               TEXT NOT NULL,                 -- groups versions of one rule
  version                INT  NOT NULL,
  name                   TEXT NOT NULL,
  status                 TEXT NOT NULL DEFAULT 'draft'
                         CHECK (status IN ('draft','pending_approval','approved','rejected')),
  effective_from         DATE NOT NULL,
  daily_required_min     INT NOT NULL CHECK (daily_required_min BETWEEN 0 AND 1440),
  weekly_required_min    INT NOT NULL DEFAULT 0 CHECK (weekly_required_min >= 0),
  monthly_required_min   INT NOT NULL DEFAULT 0 CHECK (monthly_required_min >= 0),
  full_day_min           INT NOT NULL CHECK (full_day_min BETWEEN 1 AND 1440),
  half_day_min           INT NOT NULL CHECK (half_day_min BETWEEN 0 AND 1440),
  late_free_per_month    INT NOT NULL DEFAULT 0,
  late_penalty_type      TEXT NOT NULL DEFAULT 'none' CHECK (late_penalty_type IN ('none','half_day','fixed_amount')),
  late_penalty_amount    NUMERIC(10,2) NOT NULL DEFAULT 0,
  early_free_per_month   INT NOT NULL DEFAULT 0,
  early_penalty_type     TEXT NOT NULL DEFAULT 'none' CHECK (early_penalty_type IN ('none','half_day','fixed_amount')),
  early_penalty_amount   NUMERIC(10,2) NOT NULL DEFAULT 0,
  missing_punch_action   TEXT NOT NULL DEFAULT 'flag' CHECK (missing_punch_action IN ('flag')),
  overtime_enabled       BOOLEAN NOT NULL DEFAULT false,
  overtime_after_min     INT NOT NULL DEFAULT 0,
  overtime_rate          NUMERIC(4,2) NOT NULL DEFAULT 1,
  holiday_duty_rate      NUMERIC(4,2) NOT NULL DEFAULT 1,
  per_day_basis          TEXT NOT NULL DEFAULT 'calendar' CHECK (per_day_basis IN ('calendar','fixed_26','fixed_30')),
  max_deduction_percent  NUMERIC(5,2) NOT NULL DEFAULT 50,
  notes                  TEXT,
  created_by             BIGINT REFERENCES users(id),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  submitted_at           TIMESTAMPTZ,
  approved_by            BIGINT REFERENCES users(id),
  approved_at            TIMESTAMPTZ,
  rejection_reason       TEXT,
  UNIQUE (rule_key, version),
  CHECK (half_day_min <= full_day_min)
);
CREATE INDEX attendance_rules_key_idx ON attendance_rules(rule_key, status, effective_from);

CREATE TABLE rule_assignments (
  id             BIGSERIAL PRIMARY KEY,
  rule_key       TEXT NOT NULL,
  scope_type     TEXT NOT NULL CHECK (scope_type IN ('company','department','designation','project','site','employee')),
  scope_id       BIGINT,
  effective_from DATE NOT NULL,
  effective_to   DATE,
  created_by     BIGINT REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((scope_type = 'company') = (scope_id IS NULL))
);
CREATE INDEX rule_assignments_scope_idx ON rule_assignments(scope_type, scope_id);

-- ---------- attendance (Module 4) – server timestamps ----------
CREATE TABLE attendance_records (
  id                 BIGSERIAL PRIMARY KEY,
  employee_id        BIGINT NOT NULL REFERENCES employees(id),
  work_date          DATE NOT NULL,
  punch_in_at        TIMESTAMPTZ,
  in_lat             NUMERIC(9,6), in_lng NUMERIC(9,6), in_accuracy_m INT,
  in_site_id         BIGINT REFERENCES sites(id),
  in_distance_m      INT, in_inside_geofence BOOLEAN,
  in_selfie_file_id  BIGINT REFERENCES files(id),
  punch_out_at       TIMESTAMPTZ,
  out_lat            NUMERIC(9,6), out_lng NUMERIC(9,6), out_accuracy_m INT,
  out_site_id        BIGINT REFERENCES sites(id),
  out_distance_m     INT, out_inside_geofence BOOLEAN,
  out_selfie_file_id BIGINT REFERENCES files(id),
  source             TEXT NOT NULL DEFAULT 'android' CHECK (source IN ('android','ios','web','desktop','admin')),
  device_id          TEXT,
  flags              TEXT[] NOT NULL DEFAULT '{}',   -- outside_geofence, low_accuracy, manual …
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (employee_id, work_date),
  CHECK (punch_out_at IS NULL OR punch_in_at IS NULL OR punch_out_at > punch_in_at)
);
CREATE INDEX attendance_records_date_idx ON attendance_records(work_date);

CREATE TABLE attendance_changes (
  id            BIGSERIAL PRIMARY KEY,
  attendance_id BIGINT NOT NULL REFERENCES attendance_records(id),
  changed_by    BIGINT REFERENCES users(id),
  reason        TEXT NOT NULL,
  before_data   JSONB,
  after_data    JSONB,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE attendance_corrections (
  id               BIGSERIAL PRIMARY KEY,
  employee_id      BIGINT NOT NULL REFERENCES employees(id),
  work_date        DATE NOT NULL,
  correction_type  TEXT NOT NULL CHECK (correction_type IN ('missed_punch_in','missed_punch_out','wrong_time','wrong_site')),
  requested_in     TIMESTAMPTZ,
  requested_out    TIMESTAMPTZ,
  reason           TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  decided_by       BIGINT REFERENCES users(id),
  decided_at       TIMESTAMPTZ,
  decision_comment TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX attendance_corrections_status_idx ON attendance_corrections(status);

-- ---------- payroll (Module 8) ----------
CREATE TABLE payroll_runs (
  id            BIGSERIAL PRIMARY KEY,
  period        CHAR(7) NOT NULL UNIQUE CHECK (period ~ '^\d{4}-\d{2}$'),
  status        TEXT NOT NULL CHECK (status IN ('calculated','approved','locked')),
  calculated_by BIGINT REFERENCES users(id), calculated_at TIMESTAMPTZ,
  approved_by   BIGINT REFERENCES users(id), approved_at   TIMESTAMPTZ,
  locked_by     BIGINT REFERENCES users(id), locked_at     TIMESTAMPTZ,
  totals        JSONB NOT NULL DEFAULT '{}'
);

CREATE TABLE payroll_lines (
  id             BIGSERIAL PRIMARY KEY,
  run_id         BIGINT NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE,
  employee_id    BIGINT NOT NULL REFERENCES employees(id),
  rule_id        BIGINT REFERENCES attendance_rules(id),
  gross          NUMERIC(12,2) NOT NULL,
  payable_days   NUMERIC(6,2)  NOT NULL,
  days_in_period INT NOT NULL,
  earnings       NUMERIC(12,2) NOT NULL,
  deductions     NUMERIC(12,2) NOT NULL,
  net            NUMERIC(12,2) NOT NULL,
  breakdown      JSONB NOT NULL,         -- every line: label, detail, amount, rule
  warnings       JSONB NOT NULL DEFAULT '[]',
  UNIQUE (run_id, employee_id)
);

-- locked payroll can never be edited
CREATE OR REPLACE FUNCTION payroll_lines_guard() RETURNS trigger AS $$
DECLARE st TEXT;
BEGIN
  SELECT status INTO st FROM payroll_runs WHERE id = COALESCE(NEW.run_id, OLD.run_id);
  IF st = 'locked' THEN RAISE EXCEPTION 'payroll run is locked'; END IF;
  RETURN COALESCE(NEW, OLD);
END $$ LANGUAGE plpgsql;
CREATE TRIGGER payroll_lines_locked BEFORE INSERT OR UPDATE OR DELETE ON payroll_lines FOR EACH ROW EXECUTE FUNCTION payroll_lines_guard();

CREATE OR REPLACE FUNCTION payroll_runs_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'locked' THEN RAISE EXCEPTION 'payroll run is locked'; END IF;
  RETURN COALESCE(NEW, OLD);
END $$ LANGUAGE plpgsql;
CREATE TRIGGER payroll_runs_locked BEFORE UPDATE OR DELETE ON payroll_runs FOR EACH ROW EXECUTE FUNCTION payroll_runs_guard();
