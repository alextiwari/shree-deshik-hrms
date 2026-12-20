-- 064 Project engine: categories / subcategories made by the Super Admin, a field builder (fields per category, project-wise
-- changes, show-if rules), unit pricing modes (fixed / rate / hybrid / formula) with reverse rates, area units and inventory codes.
-- Safe on live data: only new tables and new nullable columns; old projects are linked to the matching category by their crm_type.
-- crm_units.rate keeps meaning "base price of the unit" so bookings, charges and cost sheets keep working unchanged.

-- ---------- area units (stored in sq ft, shown in any unit) ----------
CREATE TABLE IF NOT EXISTS measurement_units (
  code text PRIMARY KEY,
  name text NOT NULL,
  to_sqft numeric(18,6) NOT NULL CHECK (to_sqft > 0),   -- 1 unit = to_sqft square feet
  note text,
  sort integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true
);
INSERT INTO measurement_units(code, name, to_sqft, note, sort) VALUES
 ('sqft', 'Sq.ft.', 1, NULL, 1),
 ('sqm', 'Sq.m.', 10.763910, '1 m² = 10.7639 sq ft', 2),
 ('sqyd', 'Sq.yd.', 9, '1 sq yd = 9 sq ft', 3),
 ('gaj', 'Gaj', 9, 'Same as sq yd', 4),
 ('sqin', 'Sq.in.', 0.006944, '144 sq in = 1 sq ft', 5),
 ('guntha', 'Guntha', 1089, '1 guntha = 121 sq yd (Gujarat / Maharashtra)', 6),
 ('acre', 'Acre', 43560, NULL, 7),
 ('hectare', 'Hectare', 107639.104, NULL, 8),
 ('bigha', 'Bigha', 17424, 'Differs by region – check and edit for your area', 9),
 ('decimal', 'Decimal (cent)', 435.6, '1/100 acre', 10)
ON CONFLICT (code) DO NOTHING;

-- ---------- categories and subcategories ----------
CREATE TABLE IF NOT EXISTS project_categories (
  id serial PRIMARY KEY,
  parent_id integer REFERENCES project_categories(id) ON DELETE RESTRICT,
  code text NOT NULL,
  name text NOT NULL,
  description text,
  icon text,
  color text,
  unit_word text,                           -- what one unit is called: Flat, Villa, Shop, Plot …
  legacy_type text,                         -- old projects.crm_type this matches (one subcategory per old type) (for old projects and the unit Excel)
  default_price_mode text NOT NULL DEFAULT 'fixed' CHECK (default_price_mode IN ('fixed','rate','hybrid','formula')),
  default_area_basis text,
  default_status text NOT NULL DEFAULT 'available',
  project_id integer REFERENCES projects(id) ON DELETE CASCADE,   -- set = a category only for this project
  is_template boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_by integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE UNIQUE INDEX IF NOT EXISTS project_categories_code_uq ON project_categories (upper(code));

-- fields of a category (project_id set = an extra field only for that project)
CREATE TABLE IF NOT EXISTS category_fields (
  id serial PRIMARY KEY,
  category_id integer NOT NULL REFERENCES project_categories(id) ON DELETE CASCADE,
  project_id integer REFERENCES projects(id) ON DELETE CASCADE,
  key text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{0,39}$'),
  label text NOT NULL,
  type text NOT NULL CHECK (type IN ('text','textarea','number','decimal','currency','percentage','area','dropdown','multiselect','radio','checkbox','boolean','date','file','image','formula','address','table')),
  unit text,                                -- area: default unit code; number: free text like "kW", "ft"
  options jsonb NOT NULL DEFAULT '[]'::jsonb,
  placeholder text,
  default_value text,
  required boolean NOT NULL DEFAULT false,
  read_only boolean NOT NULL DEFAULT false,
  hidden boolean NOT NULL DEFAULT false,
  min_value numeric,
  max_value numeric,
  formula text,
  show_if jsonb,                            -- {"field":"config","op":"in","value":["G+1","G+2"]}
  grp text,
  sort integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS category_fields_key_uq ON category_fields (category_id, COALESCE(project_id, 0), key);

-- project-wise changes to a template field (hide, rename, make required, reorder) – the template itself is not touched
CREATE TABLE IF NOT EXISTS project_field_overrides (
  project_id integer NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  field_id integer NOT NULL REFERENCES category_fields(id) ON DELETE CASCADE,
  label text, hidden boolean, required boolean, sort integer,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, field_id)
);

-- every save of a category's setup is kept, so an older setup can be restored
CREATE TABLE IF NOT EXISTS category_config_versions (
  id serial PRIMARY KEY,
  category_id integer NOT NULL REFERENCES project_categories(id) ON DELETE CASCADE,
  project_id integer REFERENCES projects(id) ON DELETE CASCADE,
  version integer NOT NULL,
  snapshot jsonb NOT NULL,
  note text,
  by_user integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS category_config_versions_idx ON category_config_versions (category_id, created_at DESC);

ALTER TABLE projects ADD COLUMN IF NOT EXISTS category_id integer REFERENCES project_categories(id) ON DELETE SET NULL;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS subcategory_id integer REFERENCES project_categories(id) ON DELETE SET NULL;

-- ---------- units: category, custom values, pricing, code ----------
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS category_id integer REFERENCES project_categories(id) ON DELETE SET NULL;
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS attrs jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS price_mode text NOT NULL DEFAULT 'fixed';
ALTER TABLE crm_units DROP CONSTRAINT IF EXISTS crm_units_price_mode_check;
ALTER TABLE crm_units ADD CONSTRAINT crm_units_price_mode_check CHECK (price_mode IN ('fixed','rate','hybrid','formula'));
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS price_fixed numeric(14,2) CHECK (price_fixed IS NULL OR price_fixed >= 0);   -- fixed / hybrid base amount
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS price_rate numeric(14,4) CHECK (price_rate IS NULL OR price_rate >= 0);   -- ₹ per price_uom
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS price_basis text;          -- carpet / saleable / plot / construction / <field key>
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS price_uom text NOT NULL DEFAULT 'sqft';
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS price_components jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS price_formula text;
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS reverse_basis text;        -- which area the indicative ₹/sq ft is shown on
ALTER TABLE crm_units ADD COLUMN IF NOT EXISTS inv_code text;
CREATE UNIQUE INDEX IF NOT EXISTS crm_units_inv_code_uq ON crm_units (upper(inv_code)) WHERE inv_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_units_category_idx ON crm_units (category_id);

-- full price history (every computed / approved base price with how it was worked out)
CREATE TABLE IF NOT EXISTS unit_price_history (
  id serial PRIMARY KEY,
  unit_id integer NOT NULL REFERENCES crm_units(id) ON DELETE CASCADE,
  old_price numeric(14,2), new_price numeric(14,2),
  mode text, setup jsonb, explain text,
  status text NOT NULL DEFAULT 'applied' CHECK (status IN ('applied','waiting_approval')),
  by_user integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS unit_price_history_idx ON unit_price_history (unit_id, created_at DESC);

-- inventory code format (Super Admin can change it)
INSERT INTO system_settings(key, value) VALUES ('inventory_code',
 '{"prefix":"SDI","separator":"-","format":"{prefix}{sep}{project}{sep}{block}{sep}F{floor}{sep}{unit}","pad_floor":2,"pad_unit":2,"plot_format":"{prefix}{sep}{project}{sep}{cat}{sep}{unit}","pad_plot":3}')
ON CONFLICT (key) DO NOTHING;

-- ---------- default categories (editable) ----------
INSERT INTO project_categories(code, name, description, icon, color, sort) VALUES
 ('RES', 'Residential', 'Apartments, villas, row houses, plots', 'Home', '#E8611A', 1),
 ('COM', 'Commercial', 'Shops, offices, showrooms, malls', 'Store', '#0D9488', 2),
 ('IND', 'Industrial', 'Industrial plots, sheds, warehouses', 'Factory', '#475569', 3),
 ('MIX', 'Mixed-use', 'Residential and commercial in one project', 'Building', '#7C3AED', 4)
ON CONFLICT DO NOTHING;

WITH s(parent, code, name, unit_word, legacy, mode, basis, sort) AS (VALUES
 ('RES','APT','Apartment / Flat','Flat','apartment','rate','saleable',1),
 ('RES','VIL','Villa','Villa',NULL,'fixed','construction',2),
 ('RES','RH','Row House','Row house','row_house','fixed','construction',3),
 ('RES','DUP','Duplex / Triplex','Unit',NULL,'fixed','construction',4),
 ('RES','BUN','Bungalow','Bungalow',NULL,'fixed','plot',5),
 ('RES','RPL','Residential Plot','Plot','plot','rate','plot',6),
 ('RES','FARM','Farm Land','Plot','farm_land','rate','plot',7),
 ('COM','SHP','Shop','Shop','commercial','rate','saleable',1),
 ('COM','OFF','Office','Office',NULL,'rate','saleable',2),
 ('COM','SHW','Showroom','Showroom',NULL,'rate','saleable',3),
 ('COM','CPL','Commercial Plot','Plot',NULL,'rate','plot',4),
 ('IND','IPL','Industrial Plot','Plot','industrial','rate','plot',1),
 ('IND','SHD','Industrial Shed','Shed',NULL,'rate','construction',2),
 ('IND','WH','Warehouse','Warehouse',NULL,'rate','construction',3),
 ('MIX','RCT','Residential + Commercial Tower','Unit','mixed','rate','saleable',1))
INSERT INTO project_categories(parent_id, code, name, unit_word, legacy_type, default_price_mode, default_area_basis, sort)
SELECT p.id, s.code, s.name, s.unit_word, s.legacy, s.mode, s.basis, s.sort FROM s JOIN project_categories p ON upper(p.code)=s.parent
ON CONFLICT DO NOTHING;

-- standard fields. "area"-type fields whose key is carpet / saleable / plot / construction are kept in the unit's own columns.
WITH f(cat, key, label, type, unit, req, grp, sort, opts, show_if) AS (VALUES
 ('APT','config','BHK / configuration','dropdown',NULL,true,'Configuration',1,'["1 BHK","2 BHK","3 BHK","4 BHK","5 BHK","Studio","Penthouse"]',NULL),
 ('APT','carpet','Carpet area','area','sqft',true,'Areas',2,'[]',NULL),
 ('APT','builtup','Built-up area','area','sqft',false,'Areas',3,'[]',NULL),
 ('APT','saleable','Super built-up / saleable area','area','sqft',false,'Areas',4,'[]',NULL),
 ('APT','balcony','Balcony area','area','sqft',false,'Areas',5,'[]',NULL),
 ('APT','terrace','Terrace area','area','sqft',false,'Areas',6,'[]',NULL),
 ('APT','view','View','text',NULL,false,'Details',7,'[]',NULL),
 ('APT','parking','Parking','dropdown',NULL,false,'Details',8,'["None","Open","Covered","Stilt","Basement"]',NULL),
 ('APT','furnishing','Furnishing','dropdown',NULL,false,'Details',9,'["Unfurnished","Semi-furnished","Furnished"]',NULL),
 ('VIL','config','BHK','dropdown',NULL,true,'Configuration',1,'["2 BHK","3 BHK","4 BHK","5 BHK"]',NULL),
 ('VIL','structure','Floors','dropdown',NULL,true,'Configuration',2,'["G","G+1","G+2","G+3"]',NULL),
 ('VIL','plot','Land area','area','sqft',true,'Areas',3,'[]',NULL),
 ('VIL','construction','Construction area','area','sqft',true,'Areas',4,'[]',NULL),
 ('VIL','ground_floor','Ground floor area','area','sqft',false,'Areas',5,'[]',NULL),
 ('VIL','first_floor','First floor area','area','sqft',false,'Areas',6,'[]',NULL),
 ('VIL','second_floor','Second floor area','area','sqft',false,'Areas',7,'[]','{"field":"structure","op":"in","value":["G+2","G+3"]}'),
 ('VIL','third_floor','Third floor area','area','sqft',false,'Areas',8,'[]','{"field":"structure","op":"in","value":["G+3"]}'),
 ('VIL','garden','Garden area','area','sqft',false,'Areas',9,'[]',NULL),
 ('VIL','terrace','Terrace area','area','sqft',false,'Areas',10,'[]',NULL),
 ('VIL','parking','Parking','dropdown',NULL,false,'Details',11,'["None","Open","Covered"]',NULL),
 ('RH','config','BHK','dropdown',NULL,true,'Configuration',1,'["2 BHK","3 BHK","4 BHK"]',NULL),
 ('RH','structure','Floors','dropdown',NULL,true,'Configuration',2,'["G","G+1","G+2","G+3"]',NULL),
 ('RH','plot','Land area','area','sqft',true,'Areas',3,'[]',NULL),
 ('RH','construction','Construction area','area','sqft',true,'Areas',4,'[]',NULL),
 ('RH','ground_floor','Ground floor area','area','sqft',false,'Areas',5,'[]',NULL),
 ('RH','first_floor','First floor area','area','sqft',false,'Areas',6,'[]','{"field":"structure","op":"in","value":["G+1","G+2","G+3"]}'),
 ('RH','second_floor','Second floor area','area','sqft',false,'Areas',7,'[]','{"field":"structure","op":"in","value":["G+2","G+3"]}'),
 ('RH','frontage','Frontage','number','ft',false,'Details',8,'[]',NULL),
 ('RH','garden','Garden','boolean',NULL,false,'Details',9,'[]',NULL),
 ('RH','parking','Parking','dropdown',NULL,false,'Details',10,'["None","Open","Covered"]',NULL),
 ('RPL','plot','Plot area','area','sqft',true,'Areas',1,'[]',NULL),
 ('RPL','length','Length','number','ft',false,'Size',2,'[]',NULL),
 ('RPL','width','Width','number','ft',false,'Size',3,'[]',NULL),
 ('RPL','road_width','Road width','number','ft',false,'Size',4,'[]',NULL),
 ('RPL','corner','Corner plot','boolean',NULL,false,'Details',5,'[]',NULL),
 ('SHP','carpet','Carpet area','area','sqft',true,'Areas',1,'[]',NULL),
 ('SHP','saleable','Super built-up / saleable area','area','sqft',false,'Areas',2,'[]',NULL),
 ('SHP','frontage','Frontage','number','ft',false,'Details',3,'[]',NULL),
 ('SHP','shutter_width','Shutter width','number','ft',false,'Details',4,'[]',NULL),
 ('SHP','ceiling_height','Ceiling height','number','ft',false,'Details',5,'[]',NULL),
 ('SHP','road_facing','Road facing','boolean',NULL,false,'Details',6,'[]',NULL),
 ('OFF','carpet','Carpet area','area','sqft',true,'Areas',1,'[]',NULL),
 ('OFF','saleable','Super built-up / saleable area','area','sqft',false,'Areas',2,'[]',NULL),
 ('OFF','parking','Parking','dropdown',NULL,false,'Details',3,'["None","Open","Covered"]',NULL),
 ('IPL','plot','Plot area','area','sqft',true,'Areas',1,'[]',NULL),
 ('IPL','frontage','Frontage','number','ft',false,'Size',2,'[]',NULL),
 ('IPL','depth','Depth','number','ft',false,'Size',3,'[]',NULL),
 ('IPL','road_width','Road width','number','m',false,'Size',4,'[]',NULL),
 ('IPL','corner','Corner plot','boolean',NULL,false,'Details',5,'[]',NULL),
 ('IPL','zone','Industrial zone','text',NULL,false,'Details',6,'[]',NULL),
 ('IPL','usage','Permitted usage','text',NULL,false,'Details',7,'[]',NULL),
 ('IPL','power_load','Power load','number','kW',false,'Utilities',8,'[]',NULL),
 ('IPL','water','Water connection','boolean',NULL,false,'Utilities',9,'[]',NULL),
 ('SHD','plot','Plot area','area','sqft',true,'Areas',1,'[]',NULL),
 ('SHD','construction','Shed area','area','sqft',true,'Areas',2,'[]',NULL),
 ('SHD','height','Shed height','number','ft',false,'Details',3,'[]',NULL),
 ('SHD','power_load','Power load','number','kW',false,'Utilities',4,'[]',NULL),
 ('SHD','loading_dock','Loading dock','boolean',NULL,false,'Details',5,'[]',NULL))
INSERT INTO category_fields(category_id, key, label, type, unit, required, grp, sort, options, show_if)
SELECT c.id, f.key, f.label, f.type, f.unit, f.req, f.grp, f.sort, f.opts::jsonb, f.show_if::jsonb FROM f JOIN project_categories c ON upper(c.code)=f.cat
ON CONFLICT DO NOTHING;

-- subcategories that start with a similar one's fields (each can then be changed on its own)
WITH m(dst, src) AS (VALUES ('FARM','RPL'),('BUN','VIL'),('DUP','VIL'),('CPL','RPL'),('SHW','SHP'),('WH','SHD'),('RCT','APT'))
INSERT INTO category_fields(category_id, key, label, type, unit, options, required, grp, sort, show_if)
SELECT d.id, f.key, f.label, f.type, f.unit, f.options, f.required, f.grp, f.sort, f.show_if
  FROM m JOIN project_categories d ON upper(d.code)=m.dst JOIN project_categories s ON upper(s.code)=m.src JOIN category_fields f ON f.category_id=s.id AND f.project_id IS NULL
 WHERE NOT EXISTS (SELECT 1 FROM category_fields x WHERE x.category_id=d.id)
ON CONFLICT DO NOTHING;

-- link old projects to a category (only where not set yet)
UPDATE projects p SET subcategory_id = c.id, category_id = c.parent_id
  FROM project_categories c
 WHERE p.subcategory_id IS NULL AND p.crm_type IS NOT NULL AND c.legacy_type = p.crm_type
   AND c.id = (SELECT min(id) FROM project_categories x WHERE x.legacy_type = p.crm_type);

-- rights: Super Admin has '*'. Roles that already manage inventory may also manage categories (only filled roles).
UPDATE roles SET permissions = permissions || ARRAY['project.categories']
 WHERE cardinality(permissions) > 0 AND 'crm.inventory.manage' = ANY(permissions) AND NOT ('project.categories' = ANY(permissions)) AND key IN ('admin','founder','director');
