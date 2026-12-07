-- 023 Home-loan agent monitoring & disbursement: loan files per customer/unit, agents (internal / external), document checklist with versions,
--     workflow stages with history, bank applications & queries, legal/technical, sanction, disbursements, daily agent reports, commission.
INSERT INTO roles(key, name, permissions, is_system) VALUES
 ('loan_manager', 'Loan Manager', ARRAY['loan.manage','loan.work','loan.view','crm.inventory','reports.read','meetings.request'], true),
 ('loan_team', 'Loan Team (internal)', ARRAY['loan.work','loan.view','crm.inventory'], true),
 ('auditor', 'Auditor (read only)', ARRAY['loan.view','reports.read','crm.inventory'], true),
 ('loan_agent', 'Loan Agent (external)', ARRAY['loan.agent'], true)
ON CONFLICT (key) DO NOTHING;
UPDATE roles SET permissions = array_cat(permissions, ARRAY['loan.view']) WHERE key='accountant' AND NOT ('loan.view' = ANY(permissions));

CREATE TABLE IF NOT EXISTS loan_agents (
  id serial PRIMARY KEY, name text NOT NULL, phone text NOT NULL, email text, firm text,
  kind text NOT NULL DEFAULT 'external' CHECK (kind IN ('external','internal')),
  user_id integer REFERENCES users(id),
  commission_kind text NOT NULL DEFAULT 'pct' CHECK (commission_kind IN ('pct','fixed')),   -- % of disbursed amount or ₹ per disbursed file
  commission_value numeric(12,2) NOT NULL DEFAULT 0,
  report_by time NOT NULL DEFAULT '20:00',          -- daily report deadline
  is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS loan_agents_phone_uq ON loan_agents(right(regexp_replace(phone, '\D', '', 'g'), 10));

CREATE TABLE IF NOT EXISTS loan_files (
  id serial PRIMARY KEY,
  booking_id integer REFERENCES crm_bookings(id),
  project_id integer NOT NULL REFERENCES projects(id),
  unit_id integer REFERENCES crm_units(id),
  customer_name text NOT NULL, phone text NOT NULL, email text,
  customer_type text NOT NULL DEFAULT 'salaried' CHECK (customer_type IN ('salaried','self_employed')),
  co_applicant text, co_applicant_type text CHECK (co_applicant_type IN ('salaried','self_employed')),
  loan_required numeric(14,2),
  stage text NOT NULL DEFAULT 'agent_assigned',
  agent_id integer REFERENCES loan_agents(id),
  assigned_from date, assigned_to date,
  next_action text, next_followup_at timestamptz,
  consent_at timestamptz,            -- customer agreed to share documents for the loan
  created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz
);
CREATE INDEX IF NOT EXISTS loan_files_agent ON loan_files(agent_id) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS loan_files_project ON loan_files(project_id);
CREATE UNIQUE INDEX IF NOT EXISTS loan_files_booking_uq ON loan_files(booking_id) WHERE booking_id IS NOT NULL AND closed_at IS NULL;

CREATE TABLE IF NOT EXISTS loan_stage_log (
  id serial PRIMARY KEY, file_id integer NOT NULL REFERENCES loan_files(id) ON DELETE CASCADE,
  stage text NOT NULL, status text NOT NULL DEFAULT 'started', remarks text, next_action text, evidence_file_id uuid REFERENCES files(id),
  by_user integer REFERENCES users(id), at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS loan_docs (
  id serial PRIMARY KEY, file_id integer NOT NULL REFERENCES loan_files(id) ON DELETE CASCADE,
  applicant text NOT NULL DEFAULT 'main' CHECK (applicant IN ('main','co','project')),
  name text NOT NULL,
  status text NOT NULL DEFAULT 'not_received' CHECK (status IN ('not_received','received','uploaded','under_verification','approved','rejected','reupload','na')),
  current_file uuid REFERENCES files(id), version integer NOT NULL DEFAULT 0, note text,
  updated_by integer REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (file_id, applicant, name)
);
CREATE TABLE IF NOT EXISTS loan_doc_versions (
  id serial PRIMARY KEY, doc_id integer NOT NULL REFERENCES loan_docs(id) ON DELETE CASCADE, file uuid NOT NULL REFERENCES files(id), version integer NOT NULL,
  uploaded_by integer REFERENCES users(id), at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS loan_apps (
  id serial PRIMARY KEY, file_id integer NOT NULL REFERENCES loan_files(id) ON DELETE CASCADE,
  bank text NOT NULL, branch text, officer text, officer_phone text, app_no text,
  applied_amount numeric(14,2), sanctioned_amount numeric(14,2), rate numeric(5,2), tenure_months integer, emi numeric(12,2),
  status text NOT NULL DEFAULT 'applied' CHECK (status IN ('applied','processing','query','sanctioned','rejected','withdrawn')),
  legal_status text NOT NULL DEFAULT 'pending' CHECK (legal_status IN ('pending','in_progress','cleared','issue')),
  technical_status text NOT NULL DEFAULT 'pending' CHECK (technical_status IN ('pending','in_progress','cleared','issue')),
  sanction_file uuid REFERENCES files(id), sanction_date date, sanction_conditions text,
  applied_on date, created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS loan_queries (
  id serial PRIMARY KEY, app_id integer NOT NULL REFERENCES loan_apps(id) ON DELETE CASCADE,
  query text NOT NULL, raised_on date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date, resolution text, resolved_on date,
  by_user integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS loan_disbursements (
  id serial PRIMARY KEY, app_id integer NOT NULL REFERENCES loan_apps(id) ON DELETE CASCADE,
  requested_amount numeric(14,2), approved_amount numeric(14,2), disbursed_amount numeric(14,2),
  disbursed_on date, utr text, account text, receipt_file uuid REFERENCES files(id),
  reconciled boolean NOT NULL DEFAULT false, crm_receipt_id integer REFERENCES crm_receipts(id),
  note text, by_user integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS loan_reports (
  id serial PRIMARY KEY, file_id integer NOT NULL REFERENCES loan_files(id) ON DELETE CASCADE,
  agent_id integer REFERENCES loan_agents(id), by_user integer NOT NULL REFERENCES users(id),
  report_date date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
  activity text NOT NULL, customer_visit text, phone_call text, bank_visit text, docs_collected text, docs_pending text, bank_update text, bank_query text,
  work text, next_action text, next_followup date, remarks text, no_activity_reason text,
  evidence uuid[] NOT NULL DEFAULT '{}', lat numeric(10,7), lng numeric(10,7), accuracy_m numeric(8,2),
  correction_of integer REFERENCES loan_reports(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS loan_reports_day ON loan_reports(report_date, agent_id);
CREATE TABLE IF NOT EXISTS loan_commission_payouts (
  id serial PRIMARY KEY, agent_id integer NOT NULL REFERENCES loan_agents(id), amount numeric(14,2) NOT NULL CHECK (amount > 0),
  paid_on date NOT NULL, reference text, note text, by_user integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
-- reports cannot be silently changed
CREATE OR REPLACE FUNCTION loan_reports_no_update() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'Loan reports cannot be changed – add a correction'; END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS loan_reports_lock ON loan_reports;
CREATE TRIGGER loan_reports_lock BEFORE UPDATE ON loan_reports FOR EACH ROW EXECUTE FUNCTION loan_reports_no_update();
