-- 034 — Issue #35: designation / department-wise daily work checklists.
-- Templates (editable, versioned) → one run per employee per scheduled day (items are copied into the run, so editing a template never changes history).
CREATE TABLE IF NOT EXISTS checklist_templates (
  id serial PRIMARY KEY,
  name text NOT NULL,
  description text,
  department_id integer REFERENCES departments(id),
  designation_id integer REFERENCES designations(id),
  frequency text NOT NULL DEFAULT 'daily' CHECK (frequency IN ('daily','weekdays','weekly','monthly')),
  weekdays integer[] NOT NULL DEFAULT '{}',          -- 0 = Sunday … 6 = Saturday (for 'weekdays' / 'weekly')
  month_day integer CHECK (month_day IS NULL OR month_day BETWEEN 1 AND 31),
  due_time time NOT NULL DEFAULT '18:00',
  review_required boolean NOT NULL DEFAULT false,      -- false: only Issue / missed items go to the manager
  skip_off_days boolean NOT NULL DEFAULT true,         -- no checklist on the employee's weekly off or a holiday
  is_active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_by integer REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS checklist_template_items (
  id serial PRIMARY KEY,
  template_id integer NOT NULL REFERENCES checklist_templates(id) ON DELETE CASCADE,
  position integer NOT NULL DEFAULT 0,
  title text NOT NULL,
  instructions text,
  kind text NOT NULL DEFAULT 'check' CHECK (kind IN ('check','number','text')),
  unit text,
  min_value numeric, max_value numeric,               -- a reading outside this range is raised as an issue
  required boolean NOT NULL DEFAULT true,
  evidence text NOT NULL DEFAULT 'none' CHECK (evidence IN ('none','optional','required')),
  link text NOT NULL DEFAULT 'none' CHECK (link IN ('none','vehicle_km_start','vehicle_km_end','vehicle_fuel_litres','vehicle_fuel_amount','stock_use')),
  material_id integer REFERENCES materials(id),        -- for link = stock_use
  is_active boolean NOT NULL DEFAULT true
);
-- Extra people (beyond the designation / department match), or people to leave out.
CREATE TABLE IF NOT EXISTS checklist_assignments (
  id serial PRIMARY KEY,
  template_id integer NOT NULL REFERENCES checklist_templates(id) ON DELETE CASCADE,
  employee_id integer NOT NULL REFERENCES employees(id),
  mode text NOT NULL DEFAULT 'include' CHECK (mode IN ('include','exclude')),
  effective_from date, effective_to date,
  created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_id, employee_id)
);
CREATE TABLE IF NOT EXISTS checklist_runs (
  id serial PRIMARY KEY,
  template_id integer NOT NULL REFERENCES checklist_templates(id),
  template_version integer NOT NULL,
  name text NOT NULL,
  employee_id integer NOT NULL REFERENCES employees(id),
  run_date date NOT NULL,
  due_time time NOT NULL,
  review_required boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','submitted','approved','returned')),
  issues integer NOT NULL DEFAULT 0,
  submitted_at timestamptz,
  reviewed_by integer REFERENCES users(id), reviewed_at timestamptz, review_comment text,
  reminded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_id, employee_id, run_date)
);
CREATE INDEX IF NOT EXISTS checklist_runs_date_idx ON checklist_runs(run_date, status);
CREATE INDEX IF NOT EXISTS checklist_runs_emp_idx ON checklist_runs(employee_id, run_date DESC);
CREATE TABLE IF NOT EXISTS checklist_run_items (
  id serial PRIMARY KEY,
  run_id integer NOT NULL REFERENCES checklist_runs(id) ON DELETE CASCADE,
  template_item_id integer REFERENCES checklist_template_items(id),
  position integer NOT NULL DEFAULT 0,
  title text NOT NULL, instructions text, kind text NOT NULL, unit text, min_value numeric, max_value numeric,
  required boolean NOT NULL, evidence text NOT NULL, link text NOT NULL, material_id integer,
  status text NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started','done','pending','issue','na')),
  value_num numeric, value_text text, file_id uuid REFERENCES files(id), remark text,
  posted_ref text,                                      -- vehicle log / stock movement created from this reading
  updated_at timestamptz, updated_by integer REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS checklist_run_items_run_idx ON checklist_run_items(run_id, position);

-- Pantry / stationery / cleaning stock uses the existing material stock at the employee's own site (e.g. Head Office) – no second ledger.

-- Ready-made templates (not linked to a designation yet: Admin picks the designation on the Checklists page)
DO $$
DECLARE t integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM checklist_templates) THEN
    INSERT INTO checklist_templates(name, description, due_time) VALUES ('Driver – daily vehicle check', 'Vehicle inspection, fuel and trip readings. A failed check must be marked Issue, not OK.', '10:00') RETURNING id INTO t;
    INSERT INTO checklist_template_items(template_id, position, title, kind, unit, required, evidence, link) VALUES
      (t,1,'Odometer at start of day','number','km',true,'optional','vehicle_km_start'),
      (t,2,'Tyres & stepney (air, cuts)','check',null,true,'none','none'),
      (t,3,'Lights, indicators, horn','check',null,true,'none','none'),
      (t,4,'Brakes','check',null,true,'none','none'),
      (t,5,'Engine oil & coolant level','check',null,true,'none','none'),
      (t,6,'Vehicle clean (inside & outside)','check',null,true,'optional','none'),
      (t,7,'Fuel filled today (litres, 0 if none)','number','litre',false,'optional','vehicle_fuel_litres'),
      (t,8,'Fuel amount paid (₹, 0 if none)','number','₹',false,'optional','vehicle_fuel_amount'),
      (t,9,'Trips today – destinations','text',null,false,'none','none'),
      (t,10,'Odometer at end of day','number','km',true,'optional','vehicle_km_end'),
      (t,11,'Service / insurance / PUC due soon?','check',null,false,'none','none');
    INSERT INTO checklist_templates(name, due_time) VALUES ('Receptionist – daily', '19:00') RETURNING id INTO t;
    INSERT INTO checklist_template_items(template_id, position, title, kind, required) VALUES
      (t,1,'Reception area ready (clean, lights, AC)','check',true),(t,2,'Visitor register updated','check',true),(t,3,'Calls / messages passed on','check',true),
      (t,4,'Meeting room booked & ready','check',false),(t,5,'Courier inward / outward entered','check',false),(t,6,'End-of-day handover note','text',false);
    INSERT INTO checklist_templates(name, due_time) VALUES ('Office peon / support – daily', '19:00') RETURNING id INTO t;
    INSERT INTO checklist_template_items(template_id, position, title, kind, required) VALUES
      (t,1,'Office opened on time','check',true),(t,2,'Drinking water filled','check',true),(t,3,'Documents delivered as asked','check',false),
      (t,4,'Meeting room set up','check',false),(t,5,'Office closed – lights, AC, locks','check',true);
    INSERT INTO checklist_templates(name, description, due_time) VALUES ('Pantry – daily stock', 'Enter how much was used today. Map each item to a material to reduce the stock of the employee''s site (e.g. Head Office) automatically.', '18:30') RETURNING id INTO t;
    INSERT INTO checklist_template_items(template_id, position, title, kind, unit, required, link) VALUES
      (t,1,'Milk used','number','litre',true,'stock_use'),(t,2,'Tea used','number','kg',true,'stock_use'),(t,3,'Coffee used','number','kg',false,'stock_use'),
      (t,4,'Sugar used','number','kg',true,'stock_use'),(t,5,'Biscuits used','number','packet',false,'stock_use'),(t,6,'Water jars used','number','jar',false,'stock_use'),
      (t,7,'Anything running short?','text',null,false,'none');
    INSERT INTO checklist_templates(name, due_time) VALUES ('Housekeeping – daily', '11:00') RETURNING id INTO t;
    INSERT INTO checklist_template_items(template_id, position, title, kind, required, evidence) VALUES
      (t,1,'Reception cleaned','check',true,'none'),(t,2,'Cabins cleaned','check',true,'none'),(t,3,'Meeting room cleaned','check',true,'none'),
      (t,4,'Washrooms cleaned','check',true,'optional'),(t,5,'Floors mopped','check',true,'none'),(t,6,'Dustbins emptied','check',true,'none'),(t,7,'Cleaning supplies running short?','text',false,'none');
    INSERT INTO checklist_templates(name, due_time) VALUES ('Security guard – shift', '20:00') RETURNING id INTO t;
    INSERT INTO checklist_template_items(template_id, position, title, kind, required, evidence) VALUES
      (t,1,'Entry / visitor register kept','check',true,'none'),(t,2,'Only authorised people let in','check',true,'none'),
      (t,3,'Security round 1 done','check',true,'optional'),(t,4,'Security round 2 done','check',true,'optional'),(t,5,'Any incident? (write details)','text',false,'optional');
  END IF;
END $$;
