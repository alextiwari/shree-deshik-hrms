-- 029 Missed punch-out handling, unit variants, site QR check-in, two-step login, misc.
-- ---- missed punch-out: closed automatically at shift end; employee fills the real time; after the grace days the day counts as per setting
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS out_auto boolean NOT NULL DEFAULT false;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS out_missed text CHECK (out_missed IN ('pending','filled','resolved'));
INSERT INTO system_settings(key, value) VALUES ('missed_out', '{"close_after_hours": 4, "grace_days": 2, "after_grace": "half_day"}') ON CONFLICT (key) DO NOTHING;

-- ---- unit variants (1BHK / 2BHK / shop …) per project
CREATE TABLE IF NOT EXISTS crm_variants (
  id serial PRIMARY KEY, project_id integer NOT NULL REFERENCES projects(id), name text NOT NULL, category text, config text,
  carpet_sqft numeric(10,2), saleable_sqft numeric(10,2), area_sqft numeric(10,2), base_price numeric(14,2), rate_per_sqft numeric(12,2),
  planned_units integer, description text, sort integer NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (project_id, name)
);
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS variant_id integer REFERENCES crm_variants(id);
CREATE INDEX IF NOT EXISTS crm_units_variant_idx ON crm_units(variant_id);

-- ---- brochure reading results (kept for review)
CREATE TABLE IF NOT EXISTS crm_brochure_reads (
  id serial PRIMARY KEY, project_id integer NOT NULL REFERENCES projects(id), file_id uuid REFERENCES files(id), result jsonb NOT NULL,
  applied_at timestamptz, by_user integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);

-- ---- site visit QR (one secret per project)
ALTER TABLE projects ADD COLUMN IF NOT EXISTS visit_qr_token text;
CREATE TABLE IF NOT EXISTS crm_qr_checkins (
  id serial PRIMARY KEY, project_id integer NOT NULL REFERENCES projects(id), name text NOT NULL, phone text NOT NULL, lead_id integer REFERENCES crm_leads(id),
  visit_id integer REFERENCES crm_visits(id), people integer, note text, created_at timestamptz NOT NULL DEFAULT now()
);

-- ---- two-step login (authenticator app) for staff
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret text;            -- encrypted
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled boolean NOT NULL DEFAULT false;

-- ---- owner summary / buyer photo jobs remember when they last ran
CREATE TABLE IF NOT EXISTS job_runs (key text PRIMARY KEY, last_run date, info jsonb);
