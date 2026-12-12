-- 042 — older ideas, batch C: unit quotation PDF + share links (#12), shift roster (#14).
CREATE TABLE IF NOT EXISTS crm_quotations (
  id serial PRIMARY KEY, quote_no text NOT NULL UNIQUE, unit_id integer NOT NULL REFERENCES crm_units(id), lead_id integer REFERENCES crm_leads(id),
  customer_name text NOT NULL, phone text, email text, price numeric(14,2) NOT NULL CHECK (price > 0), discount numeric(14,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  charges jsonb NOT NULL DEFAULT '[]', total numeric(14,2) NOT NULL, valid_until date NOT NULL, note text,
  created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), CHECK (discount < price)
);
CREATE INDEX IF NOT EXISTS crm_quotations_lead_idx ON crm_quotations(lead_id);
-- a link that opens one PDF without login (quotation or demand letter), random and time-limited
CREATE TABLE IF NOT EXISTS crm_share_links (
  token text PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('quotation','demand')), ref_id integer NOT NULL, expires_at timestamptz NOT NULL,
  created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), opened integer NOT NULL DEFAULT 0, last_opened_at timestamptz
);

-- #14 roster: a day-wise shift / site / off for an employee; overrides the normal shift and weekly off for that day
CREATE TABLE IF NOT EXISTS shift_roster (
  id serial PRIMARY KEY, employee_id integer NOT NULL REFERENCES employees(id) ON DELETE CASCADE, work_date date NOT NULL,
  shift_id integer REFERENCES shifts(id), site_id integer REFERENCES sites(id), is_off boolean NOT NULL DEFAULT false, note text,
  created_by integer REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (employee_id, work_date),
  CHECK (is_off OR shift_id IS NOT NULL OR site_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS shift_roster_date_idx ON shift_roster(work_date);
