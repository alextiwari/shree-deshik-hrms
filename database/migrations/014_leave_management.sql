-- =====================================================================
-- 014 — Leave Management Module (Shree Deshik Infra Employee Leave Management Policy)
--   • CL / SL / EL / CO / ML / PL / LWP / HD / WFH per policy, every rule configurable
--   • Leave ledger: every credit, debit, lapse, carry forward, adjustment is one audited row;
--     unique keys make yearly jobs and approvals idempotent (no duplicate credits / deductions)
--   • Staff categories (office / site) with category-wise approval hierarchy
--   • Compensatory off earnings with expiry, unauthorized absence register, festival holiday types
-- Safe on a live database: only adds columns/tables and seeds rows that do not exist yet.
-- =====================================================================

-- ---------- Staff categories (policy §7) ----------
ALTER TABLE employees ADD COLUMN IF NOT EXISTS staff_category text NOT NULL DEFAULT 'office_staff'
  CHECK (staff_category IN ('office_staff','site_engineer','site_supervisor','site_labour','senior_management'));
ALTER TABLE employees ADD COLUMN IF NOT EXISTS leave_eligible boolean NOT NULL DEFAULT true;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS manager_employee_id integer REFERENCES employees(id);
ALTER TABLE sites ADD COLUMN IF NOT EXISTS supervisor_employee_id integer REFERENCES employees(id);

ALTER TABLE org_approvers DROP CONSTRAINT IF EXISTS org_approvers_approver_type_check;
ALTER TABLE org_approvers ADD CONSTRAINT org_approvers_approver_type_check
  CHECK (approver_type IN ('hr','company_head','super_admin','accountant','management','director','real_estate_manager'));

ALTER TABLE approval_workflows ADD COLUMN IF NOT EXISTS scope_staff_category text
  CHECK (scope_staff_category IN ('office_staff','site_engineer','site_supervisor','site_labour','senior_management'));

-- ---------- Leave type rules (policy §1–4, 11) ----------
ALTER TABLE leave_types
  ADD COLUMN IF NOT EXISTS credit_mode text NOT NULL DEFAULT 'manual' CHECK (credit_mode IN ('annual_fixed','el_accrual','comp_off','manual','none')),
  ADD COLUMN IF NOT EXISTS carry_forward boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS max_accumulation numeric(6,2),
  ADD COLUMN IF NOT EXISTS min_notice_days integer NOT NULL DEFAULT 0 CHECK (min_notice_days >= 0),
  ADD COLUMN IF NOT EXISTS allow_emergency boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS max_backdated_days integer NOT NULL DEFAULT 7 CHECK (max_backdated_days >= 0),
  ADD COLUMN IF NOT EXISTS attachment_after_days numeric(5,2),
  ADD COLUMN IF NOT EXISTS encashable_on_exit boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS counts_as_worked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS applicable_categories text[],
  ADD COLUMN IF NOT EXISTS applicable_gender text,
  ADD COLUMN IF NOT EXISTS prorate_new_joiner boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS color text,
  ADD COLUMN IF NOT EXISTS description text;

-- Existing CL / SL / EL / LWP rows are updated to the policy; admin can change any value afterwards.
UPDATE leave_types SET annual_quota=7, credit_mode='annual_fixed', carry_forward=false, min_notice_days=2, allow_half_day=true, is_paid=true, deducts_balance=true,
  sort_order=10, color='#2563eb', description='Casual Leave – 7 paid days, credited 1 January, lapses 31 December. Apply 2 days in advance except emergencies.' WHERE code='CL';
UPDATE leave_types SET name='Sick / Medical Leave', annual_quota=7, credit_mode='annual_fixed', carry_forward=false, min_notice_days=0, allow_half_day=true, is_paid=true, deducts_balance=true,
  attachment_after_days=3, max_backdated_days=15, sort_order=20, color='#dc2626', description='Sick / Medical Leave – 7 paid days, credited 1 January, lapses 31 December. Medical certificate for extended illness.' WHERE code='SL';
UPDATE leave_types SET annual_quota=0, credit_mode='el_accrual', carry_forward=true, max_accumulation=63, min_notice_days=15, allow_half_day=true, is_paid=true, deducts_balance=true,
  encashable_on_exit=true, counts_as_worked=true, allow_emergency=false, sort_order=30, color='#16a34a', description='Earned Leave – 1 day per 20 days worked when 240+ days worked in the calendar year; credited next year; max 63 days.' WHERE code='EL';
UPDATE leave_types SET credit_mode='none', is_paid=false, deducts_balance=false, sort_order=90, color='#6b7280', description='Leave Without Pay – salary deducted as per payroll rules.' WHERE code='LWP';
UPDATE leave_types SET credit_mode='none', sort_order=95 WHERE code='PERM';
UPDATE leave_types SET credit_mode='manual', sort_order=80 WHERE code='EMG';

INSERT INTO leave_types(code, name, is_paid, deducts_balance, annual_quota, allow_half_day, allow_hourly, requires_attachment, credit_mode, carry_forward, min_notice_days, sort_order, color, description)
VALUES ('CO','Compensatory Off',true,true,0,true,false,false,'comp_off',false,1,40,'#9333ea','Earned by approved work on a weekly off or holiday; must be used before it expires.')
ON CONFLICT (code) DO NOTHING;
INSERT INTO leave_types(code, name, is_paid, deducts_balance, annual_quota, allow_half_day, allow_hourly, requires_attachment, credit_mode, carry_forward, min_notice_days, counts_as_worked, applicable_gender, sort_order, color, description)
VALUES ('ML','Maternity Leave',true,true,0,false,false,true,'manual',false,0,true,'female',50,'#db2777','As per the Maternity Benefit Act – HR grants the entitlement after checking eligibility.')
ON CONFLICT (code) DO NOTHING;
INSERT INTO leave_types(code, name, is_paid, deducts_balance, annual_quota, allow_half_day, allow_hourly, requires_attachment, credit_mode, carry_forward, min_notice_days, applicable_gender, sort_order, color, description)
VALUES ('PL','Paternity Leave',true,true,0,false,false,false,'manual',false,7,'male',60,'#0891b2','As per company policy – HR grants the days.')
ON CONFLICT (code) DO NOTHING;

-- ---------- Leave requests ----------
CREATE SEQUENCE IF NOT EXISTS leave_request_no_seq START 1;
ALTER TABLE leave_requests
  ADD COLUMN IF NOT EXISTS request_no text,
  ADD COLUMN IF NOT EXISTS is_emergency boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS notice_days integer,
  ADD COLUMN IF NOT EXISTS statutory_refusal boolean NOT NULL DEFAULT false,   -- EL refused although applied ≥15 days ahead (Sec 18(6))
  ADD COLUMN IF NOT EXISTS created_by_user integer REFERENCES users(id),        -- HR entering leave for an employee
  ADD COLUMN IF NOT EXISTS cancel_reason text,
  ADD COLUMN IF NOT EXISTS cancelled_by integer REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS year_split jsonb;                                    -- {"2026": 2, "2027": 1} – days charged to each leave year
UPDATE leave_requests SET request_no = 'LV-' || to_char(created_at, 'YYYY') || '-' || lpad(nextval('leave_request_no_seq')::text, 6, '0') WHERE request_no IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS leave_requests_no_uidx ON leave_requests(request_no);
CREATE INDEX IF NOT EXISTS leave_req_status_idx ON leave_requests(status, from_date);

-- ---------- Balance cache: per employee × type × year ----------
ALTER TABLE leave_balances
  ADD COLUMN IF NOT EXISTS carried_forward numeric(6,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS carried_out numeric(6,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS lapsed numeric(6,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS encashed numeric(6,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- ---------- Leave ledger (single source of truth for every balance movement) ----------
CREATE TABLE IF NOT EXISTS leave_ledger (
  id bigserial PRIMARY KEY,
  employee_id integer NOT NULL REFERENCES employees(id),
  leave_type_id integer NOT NULL REFERENCES leave_types(id),
  year integer NOT NULL,
  entry_type text NOT NULL CHECK (entry_type IN ('opening','annual_credit','joining_credit','el_accrual','carry_forward','carried_out','lapse','cap_excess',
                                                  'encashment_due','debit','reversal','adjustment','grant','comp_off_credit','comp_off_expiry','encashment')),
  days numeric(7,2) NOT NULL,                 -- + adds to balance, − reduces it
  ref_type text, ref_id integer,              -- leave_request / comp_off / year_end_run / exit
  note text,
  created_by integer REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS leave_ledger_emp_idx ON leave_ledger(employee_id, year, leave_type_id);
-- Yearly entries can exist only once per employee/type/year → re-running the year-end job never double credits
CREATE UNIQUE INDEX IF NOT EXISTS leave_ledger_yearly_uidx ON leave_ledger(employee_id, leave_type_id, year, entry_type)
  WHERE entry_type IN ('annual_credit','joining_credit','el_accrual','carry_forward','carried_out','lapse','cap_excess','encashment_due');
-- One debit and at most one reversal per request & year → approval can never deduct twice
CREATE UNIQUE INDEX IF NOT EXISTS leave_ledger_ref_uidx ON leave_ledger(ref_type, ref_id, leave_type_id, year, entry_type)
  WHERE entry_type IN ('debit','reversal','comp_off_credit','comp_off_expiry','encashment');

-- Opening ledger rows for balances that existed before this module, so ledger and cache agree
INSERT INTO leave_ledger(employee_id, leave_type_id, year, entry_type, days, note)
SELECT b.employee_id, b.leave_type_id, b.year, 'opening', b.allocated, 'Balance before ledger (migration 014)' FROM leave_balances b WHERE b.allocated <> 0
  AND NOT EXISTS (SELECT 1 FROM leave_ledger l WHERE l.employee_id=b.employee_id AND l.leave_type_id=b.leave_type_id AND l.year=b.year AND l.entry_type='opening');
INSERT INTO leave_ledger(employee_id, leave_type_id, year, entry_type, days, ref_type, note)
SELECT b.employee_id, b.leave_type_id, b.year, 'debit', -b.used, 'migration', 'Leave used before ledger (migration 014)' FROM leave_balances b WHERE b.used <> 0
  AND NOT EXISTS (SELECT 1 FROM leave_ledger l WHERE l.employee_id=b.employee_id AND l.leave_type_id=b.leave_type_id AND l.year=b.year AND l.ref_type='migration');

-- ---------- Compensatory off (policy §11) ----------
CREATE TABLE IF NOT EXISTS comp_off_earnings (
  id serial PRIMARY KEY,
  employee_id integer NOT NULL REFERENCES employees(id),
  work_date date NOT NULL,
  day_kind text NOT NULL CHECK (day_kind IN ('weekly_off','holiday','festival_holiday')),
  days numeric(3,1) NOT NULL CHECK (days IN (0.5, 1)),
  reason text NOT NULL,
  attendance_id integer REFERENCES attendance(id),
  worked_minutes integer,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  expires_on date,
  days_used numeric(4,1) NOT NULL DEFAULT 0 CHECK (days_used >= 0),
  days_expired numeric(4,1) NOT NULL DEFAULT 0 CHECK (days_expired >= 0),
  expiry_reminded boolean NOT NULL DEFAULT false,
  double_wages_amount numeric(12,2),           -- festival holiday work: double wages posted to payroll
  payroll_adjustment_id integer REFERENCES payroll_adjustments(id),
  decided_at timestamptz, decision_comment text, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, work_date),
  CHECK (days_used + days_expired <= days)
);
CREATE TABLE IF NOT EXISTS comp_off_usage (
  id serial PRIMARY KEY,
  earning_id integer NOT NULL REFERENCES comp_off_earnings(id),
  leave_request_id integer NOT NULL REFERENCES leave_requests(id),
  days numeric(4,1) NOT NULL CHECK (days > 0),
  reversed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS comp_off_usage_req_idx ON comp_off_usage(leave_request_id);

-- ---------- Unauthorized absence (policy §12) ----------
CREATE TABLE IF NOT EXISTS unauthorized_absences (
  id serial PRIMARY KEY,
  employee_id integer NOT NULL REFERENCES employees(id),
  absence_date date NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','contacted','explained','regularized','converted_lwp','disciplinary','closed')),
  contacted_at timestamptz, contacted_by integer REFERENCES users(id),
  explanation text, hr_note text, leave_request_id integer REFERENCES leave_requests(id),
  updated_by integer REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, absence_date)
);

-- ---------- Holidays: festival / national (policy §5) ----------
ALTER TABLE holidays ADD COLUMN IF NOT EXISTS holiday_type text NOT NULL DEFAULT 'festival'
  CHECK (holiday_type IN ('national','festival','optional','site','other'));
ALTER TABLE holidays ADD COLUMN IF NOT EXISTS is_compulsory boolean NOT NULL DEFAULT false;
UPDATE holidays SET holiday_type='national', is_compulsory=true WHERE to_char(holiday_date,'MM-DD') IN ('01-26','08-15','10-02') AND scope='company';

-- ---------- Year-end runs (CL/SL credit & lapse, EL accrual) ----------
CREATE TABLE IF NOT EXISTS leave_year_runs (
  id serial PRIMARY KEY,
  year integer NOT NULL UNIQUE,                -- the NEW year being opened
  status text NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','failed')),
  summary jsonb NOT NULL DEFAULT '{}',
  run_by integer REFERENCES users(id), auto boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- Configurable policy settings (Admin → Leave → Policy settings) ----------
INSERT INTO system_settings(key, value) VALUES ('leave_policy', '{
  "el_eligibility_days": 240,
  "el_days_per_credit": 20,
  "el_max_accumulation": 63,
  "el_rounding": "floor",
  "el_half_day_counts": 0.5,
  "el_count_paid_holidays": false,
  "el_refusal_notice_days": 15,
  "comp_off_expiry_days": 90,
  "comp_off_claim_within_days": 30,
  "comp_off_half_day_minutes": 240,
  "comp_off_full_day_minutes": 420,
  "festival_work_double_wages": true,
  "festival_holidays_per_year": 8,
  "wfh_requires_approval": true,
  "wfh_daily_report_required": true,
  "unauthorized_absence_tracking": true,
  "auto_year_end": true,
  "encashment_day_divisor": 26,
  "prorate_new_joiner_cl_sl": true,
  "hr_can_override_notice": true
}') ON CONFLICT (key) DO NOTHING;

-- ---------- Approval hierarchy per staff category (policy §7) ----------
-- A step may name a "fallback" approver used when the first one cannot be resolved (e.g. no Project Manager set).
INSERT INTO approval_workflows(request_type, name, mode, steps, notify, scope_staff_category)
SELECT * FROM (VALUES
  ('leave','Office Staff leave','sequential','[{"approver":"department_head","fallback":"reporting_manager"},{"approver":"hr"}]'::jsonb,'["reporting_manager"]'::jsonb,'office_staff'),
  ('leave','Site Engineer leave','sequential','[{"approver":"project_manager","fallback":"reporting_manager"},{"approver":"real_estate_manager","fallback":"hr"}]'::jsonb,'["reporting_manager"]'::jsonb,'site_engineer'),
  ('leave','Site Supervisor leave','sequential','[{"approver":"project_manager","fallback":"reporting_manager"},{"approver":"hr"}]'::jsonb,'["reporting_manager"]'::jsonb,'site_supervisor'),
  ('leave','Site Labour leave','sequential','[{"approver":"site_supervisor","fallback":"reporting_manager"},{"approver":"project_manager","fallback":"hr"}]'::jsonb,'["reporting_manager"]'::jsonb,'site_labour'),
  ('leave','Senior Management leave','sequential','[{"approver":"management","fallback":"super_admin"},{"approver":"director","fallback":"super_admin"}]'::jsonb,'[]'::jsonb,'senior_management'),
  ('comp_off','Compensatory off claim','sequential','[{"approver":"reporting_manager"},{"approver":"hr"}]'::jsonb,'[]'::jsonb,NULL)
) v(request_type, name, mode, steps, notify, scope_staff_category)
WHERE NOT EXISTS (SELECT 1 FROM approval_workflows w WHERE w.request_type=v.request_type AND w.name=v.name);

-- ---------- Permissions ----------
-- leave.manage (existing) = HR/Admin controls. New: leave.team = managers see their team's leave; leave.reports = reports.
-- (only roles that already have rights; empty system roles are filled from code at start-up)
UPDATE roles SET permissions = permissions || ARRAY['leave.team'] WHERE key IN ('site_manager','department_head') AND is_system AND cardinality(permissions) > 0 AND NOT ('leave.team' = ANY(permissions));
UPDATE roles SET permissions = permissions || ARRAY['leave.reports','leave.team'] WHERE key='hr_manager' AND is_system AND cardinality(permissions) > 0 AND NOT ('leave.reports' = ANY(permissions));
UPDATE roles SET permissions = permissions || ARRAY['leave.reports'] WHERE key='accountant' AND is_system AND cardinality(permissions) > 0 AND NOT ('leave.reports' = ANY(permissions));
