-- 017 Sales CRM (Pre-sales → Sales → Post-sales) inside SDI HRMS + one person can hold many roles.

-- ---------- Many roles per person ----------
-- users.role_id stays the main role; these are extra roles whose rights are added on top (e.g. Sales Executive + Telecaller).
CREATE TABLE IF NOT EXISTS user_extra_roles (
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id integer NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role_id)
);

INSERT INTO roles(key, name, permissions, is_system) VALUES
 ('sales_manager', 'Sales Manager', ARRAY['crm.leads.own','crm.leads.all','crm.telecall','crm.inventory','crm.inventory.manage','crm.bookings','reports.read','meetings.request'], true),
 ('sales_executive', 'Sales Executive', ARRAY['crm.leads.own','crm.inventory','crm.bookings'], true),
 ('telecaller', 'Telecaller', ARRAY['crm.leads.own','crm.telecall','crm.inventory'], true)
ON CONFLICT (key) DO NOTHING;
-- Accountant sees bookings and records buyer payments (only roles already filled; empty roles are filled from code).
UPDATE roles SET permissions = permissions || ARRAY['crm.inventory','crm.bookings','crm.receipts']
 WHERE key='accountant' AND cardinality(permissions) > 0 AND NOT ('crm.bookings' = ANY(permissions));

-- ---------- Projects used for selling ----------
ALTER TABLE projects ADD COLUMN IF NOT EXISTS crm_type text CHECK (crm_type IN ('plot','row_house','apartment','farm_land','commercial'));
ALTER TABLE projects ADD COLUMN IF NOT EXISTS location text;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS for_sale boolean NOT NULL DEFAULT false;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS progress_pct integer NOT NULL DEFAULT 0 CHECK (progress_pct BETWEEN 0 AND 100);

CREATE TABLE IF NOT EXISTS crm_units (
  id serial PRIMARY KEY,
  project_id integer NOT NULL REFERENCES projects(id),
  label text NOT NULL,
  config text,                       -- 3BHK Villa, 2BHK, Residential plot, Shed …
  area_sqft numeric(10,2),
  rate numeric(14,2),                -- total basic price of the unit
  facing text CHECK (facing IN ('East','West','North','South','North-East','North-West','South-East','South-West')),
  floor integer,
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('available','hold','booked','sold','blocked')),
  hold_until timestamptz, hold_by integer REFERENCES users(id),
  note text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, label)
);

CREATE TABLE IF NOT EXISTS crm_partners (
  id serial PRIMARY KEY, name text NOT NULL, contact_person text, phone text, email text, rera_no text,
  commission_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (commission_pct >= 0 AND commission_pct <= 20),
  is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crm_leads (
  id serial PRIMARY KEY,
  name text NOT NULL,
  phone text NOT NULL,
  phone10 text GENERATED ALWAYS AS (right(regexp_replace(phone, '\D', '', 'g'), 10)) STORED,
  alt_phone text, email text, city text, address text, profession text, dob date,
  project_id integer REFERENCES projects(id),
  source text NOT NULL DEFAULT 'Walk-in',
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','very_interested','warm','cold','in_followup','ready_to_visit','visit_done','negotiation','booked','lost')),
  budget numeric(14,2), interest text,
  owner_user_id integer REFERENCES users(id),
  partner_id integer REFERENCES crm_partners(id),
  next_followup_at timestamptz,
  score integer NOT NULL DEFAULT 40,
  lost_reason text,
  created_by integer REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), last_activity_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_leads_phone10_uq ON crm_leads(phone10);
CREATE INDEX IF NOT EXISTS crm_leads_owner_idx ON crm_leads(owner_user_id, status);
CREATE INDEX IF NOT EXISTS crm_leads_next_idx ON crm_leads(next_followup_at);

CREATE TABLE IF NOT EXISTS crm_activities (
  id serial PRIMARY KEY, lead_id integer NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('created','note','call','status','followup','visit','assign','booking','quote')),
  text text, data jsonb, by_user integer REFERENCES users(id), at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_activities_lead_idx ON crm_activities(lead_id, at DESC);

CREATE TABLE IF NOT EXISTS crm_visits (
  id serial PRIMARY KEY, lead_id integer NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE,
  project_id integer REFERENCES projects(id),
  visit_at timestamptz NOT NULL,
  by_user integer REFERENCES users(id),
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','done_good','warm','cold','not_interested','cancelled')),
  remark text, created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_visits_at_idx ON crm_visits(visit_at);

CREATE TABLE IF NOT EXISTS crm_calls (
  id serial PRIMARY KEY, lead_id integer NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE,
  by_user integer REFERENCES users(id), at timestamptz NOT NULL DEFAULT now(),
  direction text NOT NULL DEFAULT 'out' CHECK (direction IN ('out','in')),
  duration_sec integer NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  outcome text NOT NULL CHECK (outcome IN ('connected','interested','callback','not_reachable','not_interested','wrong_number')),
  note text
);
CREATE INDEX IF NOT EXISTS crm_calls_user_idx ON crm_calls(by_user, at);

CREATE TABLE IF NOT EXISTS crm_bookings (
  id serial PRIMARY KEY,
  lead_id integer REFERENCES crm_leads(id),
  unit_id integer NOT NULL REFERENCES crm_units(id),
  buyer_name text NOT NULL, phone text NOT NULL, email text,
  price numeric(14,2) NOT NULL CHECK (price > 0), discount numeric(14,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  booked_on date NOT NULL,
  plan text NOT NULL DEFAULT 'Construction linked',
  owner_user_id integer REFERENCES users(id), partner_id integer REFERENCES crm_partners(id),
  loan_bank text, loan_amount numeric(14,2), loan_status text CHECK (loan_status IN ('docs_pending','in_process','sanctioned','disbursed')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled')),
  note text, created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (discount < price)
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_bookings_unit_active_uq ON crm_bookings(unit_id) WHERE status='active';

CREATE TABLE IF NOT EXISTS crm_receipts (
  id serial PRIMARY KEY, booking_id integer NOT NULL REFERENCES crm_bookings(id),
  receipt_no text UNIQUE, paid_on date NOT NULL, amount numeric(14,2) NOT NULL CHECK (amount > 0),
  mode text NOT NULL CHECK (mode IN ('RTGS','NEFT','UPI','Cheque','Cash','Home loan','DD')),
  reference text, note text, created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);

-- Follow-up / visit reminders are sent once per scheduled time
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS reminded_for timestamptz;
ALTER TABLE crm_visits ADD COLUMN IF NOT EXISTS reminded boolean NOT NULL DEFAULT false;
-- Where an automatic lead came from (Facebook lead id, WhatsApp message id …) so the same lead is never added twice
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS external_ref text;
CREATE UNIQUE INDEX IF NOT EXISTS crm_leads_external_uq ON crm_leads(external_ref) WHERE external_ref IS NOT NULL;
