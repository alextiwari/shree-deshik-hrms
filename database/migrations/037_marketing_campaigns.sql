-- 037 — Marketing campaigns (#39): admin-managed lead sources, campaigns, physical placements (hoardings, banners …), spends,
-- field checks, and source history on the ONE crm_leads table (no separate marketing lead list).
CREATE TABLE IF NOT EXISTS crm_lead_sources (
  id serial PRIMARY KEY, name text NOT NULL, kind text NOT NULL DEFAULT 'other' CHECK (kind IN ('digital','portal','physical','print','event','direct','partner','other')),
  is_active boolean NOT NULL DEFAULT true, is_system boolean NOT NULL DEFAULT false, created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_lead_sources_name_uq ON crm_lead_sources(lower(name));
INSERT INTO crm_lead_sources(name, kind, is_system) VALUES
  ('Facebook','digital',true), ('Instagram','digital',true), ('WhatsApp','digital',true), ('Website','digital',true), ('Google Ads','digital',true),
  ('99acres','portal',true), ('MagicBricks','portal',true), ('Housing.com','portal',true), ('NoBroker','portal',true), ('Square Yards','portal',true), ('PropTiger','portal',true),
  ('JustDial','portal',true), ('Google My Business','digital',true), ('YouTube','digital',true), ('LinkedIn','digital',true), ('Property expo','event',true), ('Newspaper','print',true),
  ('SMS','digital',true), ('Email','digital',true), ('Reference','direct',true), ('Walk-in','direct',true), ('Telecalling','direct',true), ('Channel partner','partner',true),
  ('Hoarding','physical',true), ('Banner / flex','physical',true), ('Pamphlet','print',true), ('Other','other',true)
ON CONFLICT DO NOTHING;
-- any source already used on a lead stays valid
INSERT INTO crm_lead_sources(name, kind) SELECT DISTINCT l.source, 'other' FROM crm_leads l WHERE NOT EXISTS (SELECT 1 FROM crm_lead_sources s WHERE lower(s.name)=lower(l.source)) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS crm_campaigns (
  id serial PRIMARY KEY, code text NOT NULL UNIQUE, name text NOT NULL,
  project_id integer REFERENCES projects(id), source text NOT NULL,
  ctype text NOT NULL DEFAULT 'digital' CHECK (ctype IN ('digital','portal','physical','print','event','other')),
  owner_user_id integer REFERENCES users(id), department text, agency text,
  start_date date, end_date date, budget numeric(14,2), status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','running','paused','completed','cancelled')),
  notes text, landing_note text, created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_campaign_placements (
  id serial PRIMARY KEY, campaign_id integer NOT NULL REFERENCES crm_campaigns(id) ON DELETE CASCADE, code text NOT NULL UNIQUE,
  kind text NOT NULL DEFAULT 'hoarding' CHECK (kind IN ('hoarding','banner','flex','pamphlet','expo','newspaper','event','other')),
  title text NOT NULL, address text, lat double precision, lng double precision, photo_file_id uuid REFERENCES files(id),
  vendor text, cost numeric(14,2), installed_on date, expires_on date, removed_on date, reminded_for date, notes text,
  created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_campaign_spends (
  id serial PRIMARY KEY, campaign_id integer NOT NULL REFERENCES crm_campaigns(id) ON DELETE CASCADE, placement_id integer REFERENCES crm_campaign_placements(id) ON DELETE SET NULL,
  amount numeric(14,2) NOT NULL CHECK (amount > 0), spent_on date NOT NULL, vendor text, note text, bill_file_id uuid REFERENCES files(id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')), reviewed_by integer REFERENCES users(id), reviewed_at timestamptz, review_note text,
  created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_placement_checks (
  id serial PRIMARY KEY, placement_id integer NOT NULL REFERENCES crm_campaign_placements(id) ON DELETE CASCADE,
  photo_file_id uuid REFERENCES files(id), lat double precision, lng double precision, condition text NOT NULL DEFAULT 'ok' CHECK (condition IN ('ok','damaged','missing','removed')),
  note text, by_user integer REFERENCES users(id), at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS campaign_id integer REFERENCES crm_campaigns(id) ON DELETE SET NULL;
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS placement_id integer REFERENCES crm_campaign_placements(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS crm_leads_campaign_idx ON crm_leads(campaign_id);
-- every enquiry (first and repeat) is a touch, so a repeat enquiry never loses where it came from
CREATE TABLE IF NOT EXISTS crm_lead_touches (
  id serial PRIMARY KEY, lead_id integer NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE, source text NOT NULL,
  campaign_id integer REFERENCES crm_campaigns(id) ON DELETE SET NULL, placement_id integer REFERENCES crm_campaign_placements(id) ON DELETE SET NULL,
  ref text, first boolean NOT NULL DEFAULT false, at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_lead_touches_lead_idx ON crm_lead_touches(lead_id);
CREATE INDEX IF NOT EXISTS crm_lead_touches_campaign_idx ON crm_lead_touches(campaign_id);
INSERT INTO crm_lead_touches(lead_id, source, first, at) SELECT l.id, l.source, true, l.created_at FROM crm_leads l WHERE NOT EXISTS (SELECT 1 FROM crm_lead_touches t WHERE t.lead_id=l.id);

-- marketing role and right
INSERT INTO roles(key, name, permissions, is_system) VALUES ('marketing', 'Marketing', ARRAY['crm.campaigns','crm.leads.own','crm.inventory','meetings.request'], true) ON CONFLICT (key) DO NOTHING;
UPDATE roles SET permissions = array_append(permissions, 'crm.campaigns') WHERE key='sales_manager' AND cardinality(permissions) > 0 AND NOT ('crm.campaigns' = ANY(permissions)); -- empty = filled from the code on start
