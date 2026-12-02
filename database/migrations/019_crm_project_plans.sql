-- 019: Full lead details, project profile (logo, photos, brochure, amenities) and clickable site plans.
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS details jsonb NOT NULL DEFAULT '{}'::jsonb;

-- unit facts read from brochures / inventory sheets
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS category text;            -- Flat, Shop, Row house, Plot, Office, Shed …
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS block text;
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS carpet_sqft numeric(10,2);
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS saleable_sqft numeric(10,2);
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS shape jsonb;              -- [x1,y1,x2,y2] on the layout image (0–1000 scale)

-- project profile + site plan
ALTER TABLE projects ADD COLUMN IF NOT EXISTS logo_file_id uuid REFERENCES files(id);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS cover_file_id uuid REFERENCES files(id);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS plan_file_id uuid REFERENCES files(id);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS brochure_file_id uuid REFERENCES files(id);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS sale_info jsonb NOT NULL DEFAULT '{}'::jsonb;   -- address, developer, architect, rera, contacts, amenities[]
ALTER TABLE projects ADD COLUMN IF NOT EXISTS site_plan jsonb NOT NULL DEFAULT '{}'::jsonb;   -- {kind:'layout'|'tower', aspect, amenities:[{name,icon,box}], roads:[...]}
