-- v1.2.2: charge engine (charges that depend on other charges, Jantri, slabs, formulas, GST on a charge),
-- project templates and company letter templates.
ALTER TABLE crm_project_charges DROP CONSTRAINT IF EXISTS crm_project_charges_calc_check;
ALTER TABLE crm_project_charges ADD CONSTRAINT crm_project_charges_calc_check CHECK (calc IN ('pct','fixed','per_sqft','pct_of','slab','formula'));
ALTER TABLE crm_project_charges ADD COLUMN IF NOT EXISTS base text NOT NULL DEFAULT 'agreement';
ALTER TABLE crm_project_charges ADD COLUMN IF NOT EXISTS of_charges text[];
ALTER TABLE crm_project_charges ADD COLUMN IF NOT EXISTS slabs jsonb;
ALTER TABLE crm_project_charges ADD COLUMN IF NOT EXISTS formula text;
ALTER TABLE crm_project_charges ADD COLUMN IF NOT EXISTS gst_pct numeric(5,2);
ALTER TABLE crm_project_charges ADD COLUMN IF NOT EXISTS min_amt numeric(14,2);
ALTER TABLE crm_project_charges ADD COLUMN IF NOT EXISTS max_amt numeric(14,2);
ALTER TABLE crm_project_charges ADD COLUMN IF NOT EXISTS round_to integer;
ALTER TABLE crm_booking_charges ADD COLUMN IF NOT EXISTS base_amount numeric(14,2);
ALTER TABLE crm_booking_charges ADD COLUMN IF NOT EXISTS gst_amount numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE crm_booking_charges ADD COLUMN IF NOT EXISTS explain text;

CREATE TABLE IF NOT EXISTS project_templates (
  id serial PRIMARY KEY,
  name text NOT NULL,
  crm_type text,
  description text,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,      -- charges, plans, amenities, profile sections, doc categories, jantri
  source_project_id integer REFERENCES projects(id) ON DELETE SET NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_by integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS project_templates_name ON project_templates (lower(name)) WHERE is_active;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS template_id integer REFERENCES project_templates(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS letter_templates (
  id serial PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('receipt','allotment','demand','noc','possession','welcome','cancellation','custom')),
  project_id integer REFERENCES projects(id) ON DELETE CASCADE,   -- NULL = all projects
  title text NOT NULL,
  body text NOT NULL,
  footer text,
  show_schedule boolean NOT NULL DEFAULT false,
  show_cost_sheet boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  updated_by integer REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS letter_templates_one ON letter_templates (kind, COALESCE(project_id, 0), lower(title)) WHERE is_active;
