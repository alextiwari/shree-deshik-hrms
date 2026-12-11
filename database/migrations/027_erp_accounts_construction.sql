-- 027 ERP layer: double-entry accounts (chart of accounts, vouchers, auto-posting, bank reconciliation),
--     construction (stages, work orders with retention, RA bills, daily progress reports, issues / defects / inspections),
--     project budgets, project master fields + archive, sales targets & incentives, booking refunds,
--     partner commission basis, vendor / contractor portal logins, document expiry.

-- ---------------------------------------------------------------- permissions & roles
INSERT INTO roles(key, name, permissions, is_system) VALUES
 ('vendor', 'Vendor / Contractor (external)', ARRAY['vendor.portal'], true),
 ('purchase_officer', 'Purchase Team', ARRAY['purchase.manage','materials.read','materials.write','construction.view','meetings.request'], true),
 ('site_engineer', 'Site Engineer', ARRAY['materials.read','materials.write','construction.manage','construction.view','tasks.manage','attendance.read'], true)
ON CONFLICT (key) DO NOTHING;
UPDATE roles SET permissions = array_cat(permissions, ARRAY['accounts.read','accounts.post','accounts.manage','construction.view']) WHERE key='accountant' AND is_system AND cardinality(permissions) > 0 AND NOT ('accounts.read' = ANY(permissions));
UPDATE roles SET permissions = array_cat(permissions, ARRAY['construction.manage','construction.view']) WHERE key='site_manager' AND is_system AND cardinality(permissions) > 0 AND NOT ('construction.view' = ANY(permissions));
UPDATE roles SET permissions = array_cat(permissions, ARRAY['sales.targets']) WHERE key='sales_manager' AND is_system AND cardinality(permissions) > 0 AND NOT ('sales.targets' = ANY(permissions));
UPDATE roles SET permissions = array_cat(permissions, ARRAY['accounts.read','construction.view']) WHERE key='auditor' AND is_system AND cardinality(permissions) > 0 AND NOT ('accounts.read' = ANY(permissions));

-- ---------------------------------------------------------------- chart of accounts
CREATE TABLE IF NOT EXISTS acc_accounts (
  id serial PRIMARY KEY, code text NOT NULL UNIQUE, name text NOT NULL,
  type text NOT NULL CHECK (type IN ('asset','liability','equity','income','expense')),
  sys_key text UNIQUE, is_bank boolean NOT NULL DEFAULT false, is_cash boolean NOT NULL DEFAULT false,
  opening numeric(16,2) NOT NULL DEFAULT 0, is_active boolean NOT NULL DEFAULT true, note text, created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO acc_accounts(code, name, type, sys_key, is_bank, is_cash) VALUES
 ('1100','Cash in hand','asset','cash',false,true),
 ('1200','Bank account','asset','bank',true,false),
 ('1300','Customer receivables','asset','receivable',false,false),
 ('1400','GST input credit','asset','gst_input',false,false),
 ('1500','TDS receivable','asset','tds_receivable',false,false),
 ('1600','Staff advances','asset','staff_advance',false,false),
 ('1700','Material stock','asset','stock',false,false),
 ('1800','Retention with company (contractors)','asset','retention_asset',false,false),
 ('2100','Supplier payables','liability','payable',false,false),
 ('2200','Contractor payables','liability','contractor_payable',false,false),
 ('2250','Retention payable to contractors','liability','retention',false,false),
 ('2300','GST output payable','liability','gst_output',false,false),
 ('2400','TDS payable','liability','tds_payable',false,false),
 ('2500','Customer advances','liability','customer_advance',false,false),
 ('2600','Commission payable','liability','commission_payable',false,false),
 ('2700','Salary payable','liability','salary_payable',false,false),
 ('2750','Payroll deductions payable (PF / ESI / PT / TDS)','liability','payroll_deductions',false,false),
 ('3100','Capital','equity','capital',false,false),
 ('3200','Retained earnings','equity','retained',false,false),
 ('4100','Sales – property','income','sales',false,false),
 ('4200','Other income','income','other_income',false,false),
 ('5100','Purchases – materials','expense','purchases',false,false),
 ('5200','Contract labour & works','expense','labour',false,false),
 ('5300','Salaries & wages','expense','salary',false,false),
 ('5400','Staff expenses (reimbursed)','expense','staff_exp',false,false),
 ('5500','Sales commission','expense','commission',false,false),
 ('5600','Office & admin expenses','expense','admin_exp',false,false),
 ('5700','Bank charges','expense','bank_charges',false,false)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS acc_series (prefix text NOT NULL, fy text NOT NULL, n integer NOT NULL DEFAULT 0, PRIMARY KEY (prefix, fy));
CREATE TABLE IF NOT EXISTS acc_vouchers (
  id serial PRIMARY KEY, vno text NOT NULL UNIQUE,
  vtype text NOT NULL CHECK (vtype IN ('journal','payment','receipt','contra','expense','sales','purchase')),
  vdate date NOT NULL, project_id integer REFERENCES projects(id), narration text NOT NULL,
  source text, source_id integer,                 -- auto-posted from another module (e.g. crm_receipts / 12)
  status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','reversed')),
  reversal_of integer REFERENCES acc_vouchers(id), reversed_by integer REFERENCES acc_vouchers(id),
  created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS acc_vouchers_source_uq ON acc_vouchers(source, source_id) WHERE source IS NOT NULL AND status = 'posted' AND reversal_of IS NULL;
CREATE INDEX IF NOT EXISTS acc_vouchers_date_idx ON acc_vouchers(vdate);
CREATE TABLE IF NOT EXISTS acc_lines (
  id serial PRIMARY KEY, voucher_id integer NOT NULL REFERENCES acc_vouchers(id), account_id integer NOT NULL REFERENCES acc_accounts(id),
  debit numeric(16,2) NOT NULL DEFAULT 0 CHECK (debit >= 0), credit numeric(16,2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  party_type text CHECK (party_type IN ('customer','supplier','contractor','partner','employee','loan_agent','other')), party_id integer, party_name text,
  project_id integer REFERENCES projects(id), line_note text,
  cleared_on date, bank_ref text,                 -- bank reconciliation
  CHECK ((debit = 0) <> (credit = 0))
);
CREATE INDEX IF NOT EXISTS acc_lines_acc_idx ON acc_lines(account_id);
CREATE INDEX IF NOT EXISTS acc_lines_party_idx ON acc_lines(party_type, party_id);
CREATE INDEX IF NOT EXISTS acc_lines_voucher_idx ON acc_lines(voucher_id);

-- every voucher must balance (checked at commit, after all its lines are in)
CREATE OR REPLACE FUNCTION acc_check_balance() RETURNS trigger AS $$
DECLARE d numeric; c numeric; n integer;
BEGIN
  SELECT COALESCE(sum(debit),0), COALESCE(sum(credit),0), count(*) INTO d, c, n FROM acc_lines WHERE voucher_id = NEW.voucher_id;
  IF n < 2 OR d <> c THEN RAISE EXCEPTION 'Voucher % is not balanced (debit % / credit %)', NEW.voucher_id, d, c; END IF;
  RETURN NULL;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS acc_lines_balance ON acc_lines;
CREATE CONSTRAINT TRIGGER acc_lines_balance AFTER INSERT ON acc_lines DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION acc_check_balance();

-- posted entries are never edited or deleted: only bank-reconciliation fields may change; corrections are reversal vouchers
CREATE OR REPLACE FUNCTION acc_lines_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Posted accounting lines cannot be deleted – post a reversal'; END IF;
  IF NEW.voucher_id <> OLD.voucher_id OR NEW.account_id <> OLD.account_id OR NEW.debit <> OLD.debit OR NEW.credit <> OLD.credit
     OR NEW.party_type IS DISTINCT FROM OLD.party_type OR NEW.party_id IS DISTINCT FROM OLD.party_id OR NEW.project_id IS DISTINCT FROM OLD.project_id THEN
    RAISE EXCEPTION 'Posted accounting lines cannot be changed – post a reversal';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS acc_lines_guard ON acc_lines;
CREATE TRIGGER acc_lines_guard BEFORE UPDATE OR DELETE ON acc_lines FOR EACH ROW EXECUTE FUNCTION acc_lines_guard();
CREATE OR REPLACE FUNCTION acc_vouchers_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Vouchers cannot be deleted – post a reversal'; END IF;
  IF NEW.vdate <> OLD.vdate OR NEW.vtype <> OLD.vtype OR NEW.vno <> OLD.vno OR (OLD.status = 'reversed' AND NEW.status <> 'reversed') THEN
    RAISE EXCEPTION 'Posted vouchers cannot be changed – post a reversal';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS acc_vouchers_guard ON acc_vouchers;
CREATE TRIGGER acc_vouchers_guard BEFORE UPDATE OR DELETE ON acc_vouchers FOR EACH ROW EXECUTE FUNCTION acc_vouchers_guard();

INSERT INTO system_settings(key, value) VALUES ('accounts', '{"fy_start_month": 4, "locked_until": null, "auto_post": true}') ON CONFLICT (key) DO NOTHING;

-- link existing money tables to projects (for project ledgers & cost control)
ALTER TABLE supplier_bills ADD COLUMN IF NOT EXISTS project_id integer REFERENCES projects(id);
ALTER TABLE supplier_bills ADD COLUMN IF NOT EXISTS tds_amount numeric(14,2) NOT NULL DEFAULT 0;
UPDATE supplier_bills b SET project_id = s.project_id FROM purchase_orders po JOIN sites s ON s.id = po.site_id WHERE b.po_id = po.id AND b.project_id IS NULL;
ALTER TABLE contractor_payments ADD COLUMN IF NOT EXISTS project_id integer REFERENCES projects(id);
UPDATE contractor_payments p SET project_id = s.project_id FROM contractors c JOIN sites s ON s.id = c.site_id WHERE c.id = p.contractor_id AND p.project_id IS NULL;
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS pan text;
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS email text;
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS bank_details text;          -- visible only with purchase.manage
ALTER TABLE contractors ADD COLUMN IF NOT EXISTS pan text;
ALTER TABLE contractors ADD COLUMN IF NOT EXISTS gstin text;
ALTER TABLE contractors ADD COLUMN IF NOT EXISTS bank_details text;

-- ---------------------------------------------------------------- project master
ALTER TABLE projects ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS rera_no text;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS land_details text;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS total_units_planned integer;
CREATE TABLE IF NOT EXISTS proj_budget_lines (
  id serial PRIMARY KEY, project_id integer NOT NULL REFERENCES projects(id),
  category text NOT NULL CHECK (category IN ('land','approvals','material','labour','contract','overheads','marketing','finance','other')),
  head text NOT NULL, amount numeric(16,2) NOT NULL CHECK (amount >= 0), note text,
  created_by integer REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (project_id, head)
);

-- ---------------------------------------------------------------- construction
CREATE TABLE IF NOT EXISTS con_stages (
  id serial PRIMARY KEY, project_id integer NOT NULL REFERENCES projects(id), name text NOT NULL, seq integer NOT NULL DEFAULT 1,
  weight numeric(6,2) NOT NULL DEFAULT 1 CHECK (weight > 0), planned_start date, planned_end date, actual_start date, actual_end date,
  progress_pct integer NOT NULL DEFAULT 0 CHECK (progress_pct BETWEEN 0 AND 100),
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','in_progress','done','on_hold')),
  budget numeric(16,2), delay_alerted_on date, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (project_id, name)
);
CREATE TABLE IF NOT EXISTS con_work_orders (
  id serial PRIMARY KEY, wo_no text NOT NULL UNIQUE, project_id integer NOT NULL REFERENCES projects(id), stage_id integer REFERENCES con_stages(id),
  contractor_id integer NOT NULL REFERENCES contractors(id), title text NOT NULL, scope text,
  amount numeric(16,2) NOT NULL CHECK (amount > 0), gst_pct numeric(5,2) NOT NULL DEFAULT 0, retention_pct numeric(5,2) NOT NULL DEFAULT 5 CHECK (retention_pct BETWEEN 0 AND 20),
  tds_pct numeric(5,2) NOT NULL DEFAULT 1 CHECK (tds_pct BETWEEN 0 AND 10), advance numeric(16,2) NOT NULL DEFAULT 0,
  start_date date, end_date date,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','in_progress','completed','closed','cancelled')),
  approved_by integer REFERENCES users(id), created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS con_ra_bills (
  id serial PRIMARY KEY, work_order_id integer NOT NULL REFERENCES con_work_orders(id), bill_no text NOT NULL, bill_date date NOT NULL,
  work_value numeric(16,2) NOT NULL CHECK (work_value > 0), gst_amount numeric(16,2) NOT NULL DEFAULT 0, retention_amount numeric(16,2) NOT NULL DEFAULT 0,
  tds_amount numeric(16,2) NOT NULL DEFAULT 0, advance_recovery numeric(16,2) NOT NULL DEFAULT 0, net_payable numeric(16,2) NOT NULL,
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','approved','rejected','paid')),
  paid_amount numeric(16,2) NOT NULL DEFAULT 0, file_id uuid REFERENCES files(id), note text, decided_by integer REFERENCES users(id), decided_at timestamptz,
  created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (work_order_id, bill_no)
);
ALTER TABLE contractor_payments ADD COLUMN IF NOT EXISTS ra_bill_id integer REFERENCES con_ra_bills(id);
ALTER TABLE contractor_payments ADD COLUMN IF NOT EXISTS reference text;
CREATE TABLE IF NOT EXISTS con_dpr (
  id serial PRIMARY KEY, project_id integer NOT NULL REFERENCES projects(id), stage_id integer REFERENCES con_stages(id), report_date date NOT NULL,
  weather text, work_done text NOT NULL, labour_count integer NOT NULL DEFAULT 0 CHECK (labour_count >= 0), progress_pct integer CHECK (progress_pct BETWEEN 0 AND 100),
  materials text, issues text, photo_ids uuid[] NOT NULL DEFAULT '{}', by_user integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS con_dpr_proj_idx ON con_dpr(project_id, report_date);
CREATE TABLE IF NOT EXISTS con_issues (
  id serial PRIMARY KEY, project_id integer NOT NULL REFERENCES projects(id), stage_id integer REFERENCES con_stages(id), unit_id integer REFERENCES crm_units(id),
  kind text NOT NULL CHECK (kind IN ('issue','defect','inspection','pending_work','snag')), title text NOT NULL, detail text,
  severity text NOT NULL DEFAULT 'medium' CHECK (severity IN ('low','medium','high','critical')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved','closed')),
  result text CHECK (result IN ('pass','fail','partial')), assigned_to integer REFERENCES users(id), due_date date, photo_ids uuid[] NOT NULL DEFAULT '{}',
  resolution text, raised_by integer REFERENCES users(id), resolved_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- sales: targets, refunds, commission basis
CREATE TABLE IF NOT EXISTS crm_targets (
  id serial PRIMARY KEY, month date NOT NULL CHECK (extract(day FROM month) = 1), user_id integer REFERENCES users(id), project_id integer REFERENCES projects(id),
  leads integer NOT NULL DEFAULT 0, visits integer NOT NULL DEFAULT 0, bookings integer NOT NULL DEFAULT 0, value numeric(16,2) NOT NULL DEFAULT 0,
  incentive_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (incentive_pct BETWEEN 0 AND 10), created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_targets_uq ON crm_targets(month, COALESCE(user_id, 0), COALESCE(project_id, 0));
CREATE TABLE IF NOT EXISTS crm_refunds (
  id serial PRIMARY KEY, booking_id integer NOT NULL REFERENCES crm_bookings(id), amount numeric(14,2) NOT NULL CHECK (amount > 0), paid_on date NOT NULL,
  mode text NOT NULL CHECK (mode IN ('RTGS','NEFT','UPI','Cheque','Cash','DD')), reference text, reason text NOT NULL,
  created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE crm_partners ADD COLUMN IF NOT EXISTS commission_basis text NOT NULL DEFAULT 'collection' CHECK (commission_basis IN ('booking','collection'));

-- ---------------------------------------------------------------- vendor / contractor portal
ALTER TABLE users ADD COLUMN IF NOT EXISTS supplier_id integer REFERENCES suppliers(id);
ALTER TABLE users ADD COLUMN IF NOT EXISTS contractor_id integer REFERENCES contractors(id);

-- ---------------------------------------------------------------- documents: expiry
ALTER TABLE project_documents ADD COLUMN IF NOT EXISTS expires_on date;
