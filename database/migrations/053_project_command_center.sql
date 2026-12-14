-- 053 — Project Command Center: one profile per project (details, about, developer, structure, dates, jantri, custom sections),
-- JV partners / deals / unit-wise ownership with history, a documents & media library, project-specific payment plans.
-- Nothing here changes existing data: every column is new and optional.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS profile jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS is_jv boolean NOT NULL DEFAULT false;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS created_by integer REFERENCES users(id);

CREATE TABLE IF NOT EXISTS project_partners (
  id serial PRIMARY KEY, project_id integer NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL, company text, kind text NOT NULL DEFAULT 'land_owner' CHECK (kind IN ('builder','land_owner','co_builder','investor','other')),
  phone text, email text, address text, pan text, gst text, note text, color text,
  is_active boolean NOT NULL DEFAULT true, created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_partners_project ON project_partners(project_id);

CREATE TABLE IF NOT EXISTS jv_deals (
  id serial PRIMARY KEY, project_id integer NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL, ref_no text, basis text NOT NULL DEFAULT 'units' CHECK (basis IN ('units','carpet','saleable','construction','plot','value','revenue','manual')),
  agreement_date date, effective_date date, shares jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{partner_id, pct}]
  applies text, terms text, status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','archived')),
  created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jv_deals_project ON jv_deals(project_id);

ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS construction_sqft numeric(10,2);
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS jantri_rate numeric(12,2);
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS owner_kind text CHECK (owner_kind IN ('builder','land_owner','partner','joint','unallocated'));
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS owner_partner_id integer REFERENCES project_partners(id) ON DELETE SET NULL;
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS owner_deal_id integer REFERENCES jv_deals(id) ON DELETE SET NULL;
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS owner_note text;
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS owner_at timestamptz;

CREATE TABLE IF NOT EXISTS unit_owner_history (
  id serial PRIMARY KEY, unit_id integer NOT NULL REFERENCES crm_units(id) ON DELETE CASCADE, project_id integer NOT NULL,
  old_kind text, old_partner_id integer, new_kind text, new_partner_id integer, deal_id integer, reason text,
  by_user integer REFERENCES users(id), at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS unit_owner_history_project ON unit_owner_history(project_id, at DESC);

CREATE TABLE IF NOT EXISTS project_docs (
  id serial PRIMARY KEY, project_id integer NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  category text NOT NULL, title text NOT NULL, file_id uuid REFERENCES files(id), url text, tags text[] NOT NULL DEFAULT '{}',
  published boolean NOT NULL DEFAULT true, uploaded_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (file_id IS NOT NULL OR url IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS project_docs_project ON project_docs(project_id, category);

ALTER TABLE crm_payment_plans ADD COLUMN IF NOT EXISTS project_id integer REFERENCES projects(id) ON DELETE CASCADE;
-- the same plan name may exist once company-wide and once per project
ALTER TABLE crm_payment_plans DROP CONSTRAINT IF EXISTS crm_payment_plans_name_key;
CREATE UNIQUE INDEX IF NOT EXISTS crm_payment_plans_name_project ON crm_payment_plans(COALESCE(project_id, 0), lower(name));
