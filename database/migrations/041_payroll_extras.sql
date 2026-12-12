-- 041 — older ideas, batch B: WhatsApp payslip status (#10), overtime approval (#16), incentive rules + bonus batches (#18),
-- F&F statement (#20), PF / ESI / PT / TDS reports (#22).

-- #10 payslip shared on WhatsApp (who / when)
ALTER TABLE payroll_items ADD COLUMN IF NOT EXISTS wa_sent_at timestamptz;
ALTER TABLE payroll_items ADD COLUMN IF NOT EXISTS wa_sent_by integer REFERENCES users(id);
-- a locked payroll stays frozen; only the "shared on WhatsApp" mark may change
CREATE OR REPLACE FUNCTION forbid_locked_payroll_change() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - 'wa_sent_at' - 'wa_sent_by') = (to_jsonb(OLD) - 'wa_sent_at' - 'wa_sent_by') THEN RETURN NEW; END IF;
  IF (SELECT status FROM payroll_runs WHERE id = COALESCE(NEW.payroll_run_id, OLD.payroll_run_id)) = 'locked' THEN
    RAISE EXCEPTION 'Payroll run is locked; use an authorized adjustment in a later period';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$ LANGUAGE plpgsql;

-- #16 overtime approval: only approved minutes go to payroll
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS ot_status text CHECK (ot_status IN ('approved','rejected'));
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS ot_approved_minutes integer CHECK (ot_approved_minutes >= 0);
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS ot_decided_by integer REFERENCES users(id);
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS ot_decided_at timestamptz;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS ot_note text;
-- overtime already worked before this rule keeps counting as it did
UPDATE attendance SET ot_status='approved', ot_approved_minutes=overtime_minutes, ot_note='(before approval rule)' WHERE overtime_minutes > 0 AND ot_reason IS NOT NULL AND ot_status IS NULL;
UPDATE system_settings SET value = value || '{"overtime_needs_approval": true}'::jsonb WHERE key='punch_out_reminder' AND NOT (value ? 'overtime_needs_approval');

-- #18 sales incentive rules (set by the company; nothing assumed) and bonus batches
CREATE TABLE IF NOT EXISTS incentive_rules (
  id serial PRIMARY KEY, name text NOT NULL, project_id integer REFERENCES projects(id), basis text NOT NULL CHECK (basis IN ('percent','fixed')),
  value numeric(12,2) NOT NULL CHECK (value > 0), trigger text NOT NULL DEFAULT 'booking' CHECK (trigger IN ('booking','payment')), payment_pct integer CHECK (payment_pct BETWEEN 1 AND 100),
  valid_from date, valid_to date, is_active boolean NOT NULL DEFAULT true, created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (basis <> 'percent' OR value <= 20), CHECK (trigger <> 'payment' OR payment_pct IS NOT NULL)
);
CREATE TABLE IF NOT EXISTS incentive_entries (
  id serial PRIMARY KEY, rule_id integer NOT NULL REFERENCES incentive_rules(id), booking_id integer NOT NULL REFERENCES crm_bookings(id), employee_id integer NOT NULL REFERENCES employees(id),
  base numeric(14,2) NOT NULL, amount numeric(12,2) NOT NULL CHECK (amount > 0), earned_on date NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')), period text, adjustment_id integer REFERENCES payroll_adjustments(id) ON DELETE SET NULL,
  decided_by integer REFERENCES users(id), decided_at timestamptz, note text, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (rule_id, booking_id)
);
CREATE TABLE IF NOT EXISTS bonus_batches (
  id serial PRIMARY KEY, title text NOT NULL, period text NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'), basis text NOT NULL CHECK (basis IN ('fixed','percent')),
  value numeric(12,2) NOT NULL CHECK (value > 0), status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','approved','rejected')),
  note text, created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), decided_by integer REFERENCES users(id), decided_at timestamptz,
  CHECK (basis <> 'percent' OR value <= 100)
);
CREATE TABLE IF NOT EXISTS bonus_lines (
  id serial PRIMARY KEY, batch_id integer NOT NULL REFERENCES bonus_batches(id) ON DELETE CASCADE, employee_id integer NOT NULL REFERENCES employees(id),
  amount numeric(12,2) NOT NULL CHECK (amount >= 0), adjustment_id integer REFERENCES payroll_adjustments(id) ON DELETE SET NULL, UNIQUE (batch_id, employee_id)
);

-- #22 statutory numbers (not secret IDs like Aadhaar / bank): UAN for PF, IP number for ESIC
ALTER TABLE employees ADD COLUMN IF NOT EXISTS uan text;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS esic_ip text;
