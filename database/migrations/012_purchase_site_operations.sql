-- 012: Update E – material request (18), suppliers (78), purchase orders (79), supplier bills & payments with GST,
-- contractors & labour attendance / payment (16), vehicles & fuel (19), safety (20) & quality (76) checks,
-- project progress % (73), drawings & documents (74). Machinery (75) uses Assets.
CREATE TABLE IF NOT EXISTS suppliers (id serial PRIMARY KEY, name text NOT NULL, phone text, gstin text, address text, category text, is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS material_requests (
  id serial PRIMARY KEY, req_no text UNIQUE, site_id integer NOT NULL REFERENCES sites(id), requested_by integer REFERENCES users(id), items jsonb NOT NULL, needed_by date, note text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','ordered','sent','received','cancelled')),
  decided_by integer REFERENCES users(id), decided_at timestamptz, decision_note text, po_id integer, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS purchase_orders (
  id serial PRIMARY KEY, po_no text UNIQUE, supplier_id integer NOT NULL REFERENCES suppliers(id), site_id integer NOT NULL REFERENCES sites(id), request_id integer REFERENCES material_requests(id),
  items jsonb NOT NULL, subtotal numeric(14,2) NOT NULL DEFAULT 0, gst_percent numeric(5,2) NOT NULL DEFAULT 18, gst_amount numeric(14,2) NOT NULL DEFAULT 0, total numeric(14,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','sent','received','cancelled')), expected_on date, notes text,
  created_by integer REFERENCES users(id), approved_by integer REFERENCES users(id), received_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS supplier_bills (
  id serial PRIMARY KEY, supplier_id integer NOT NULL REFERENCES suppliers(id), po_id integer REFERENCES purchase_orders(id), bill_no text, bill_date date NOT NULL, amount numeric(14,2) NOT NULL, gst_amount numeric(14,2) NOT NULL DEFAULT 0,
  file_id uuid REFERENCES files(id), paid numeric(14,2) NOT NULL DEFAULT 0, note text, created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS supplier_payments (id serial PRIMARY KEY, supplier_id integer NOT NULL REFERENCES suppliers(id), bill_id integer REFERENCES supplier_bills(id), amount numeric(14,2) NOT NULL CHECK (amount > 0), mode text, reference text, paid_on date NOT NULL, created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS contractors (id serial PRIMARY KEY, name text NOT NULL, phone text, trade text, site_id integer REFERENCES sites(id), daily_rate numeric(10,2), is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS labour_attendance (
  id serial PRIMARY KEY, contractor_id integer NOT NULL REFERENCES contractors(id), site_id integer NOT NULL REFERENCES sites(id), work_date date NOT NULL, workers integer NOT NULL CHECK (workers >= 0),
  rate numeric(10,2), amount numeric(12,2), note text, photo_file_id uuid REFERENCES files(id), marked_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (contractor_id, site_id, work_date)
);
CREATE TABLE IF NOT EXISTS contractor_payments (id serial PRIMARY KEY, contractor_id integer NOT NULL REFERENCES contractors(id), amount numeric(12,2) NOT NULL CHECK (amount > 0), paid_on date NOT NULL, mode text, note text, created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS vehicles (id serial PRIMARY KEY, number text NOT NULL UNIQUE, kind text, driver_employee_id integer REFERENCES employees(id), is_active boolean NOT NULL DEFAULT true);
CREATE TABLE IF NOT EXISTS vehicle_logs (
  id serial PRIMARY KEY, vehicle_id integer NOT NULL REFERENCES vehicles(id), log_date date NOT NULL, start_km numeric(10,1), end_km numeric(10,1), fuel_litres numeric(8,2), fuel_amount numeric(10,2),
  purpose text, site_id integer REFERENCES sites(id), driver_employee_id integer REFERENCES employees(id), bill_file_id uuid REFERENCES files(id), created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_km IS NULL OR start_km IS NULL OR end_km >= start_km)
);
CREATE TABLE IF NOT EXISTS site_checks (
  id serial PRIMARY KEY, site_id integer NOT NULL REFERENCES sites(id), kind text NOT NULL CHECK (kind IN ('safety','quality')), check_date date NOT NULL, title text, items jsonb NOT NULL,
  score integer, photo_ids uuid[] NOT NULL DEFAULT '{}', note text, done_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS project_progress (
  id serial PRIMARY KEY, project_id integer NOT NULL REFERENCES projects(id), stage text NOT NULL, percent integer NOT NULL CHECK (percent BETWEEN 0 AND 100), note text, photo_file_id uuid REFERENCES files(id),
  updated_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS project_documents (
  id serial PRIMARY KEY, project_id integer REFERENCES projects(id), site_id integer REFERENCES sites(id), title text NOT NULL, category text NOT NULL DEFAULT 'drawing' CHECK (category IN ('drawing','approval','agreement','plan','other')),
  file_id uuid NOT NULL REFERENCES files(id), version integer NOT NULL DEFAULT 1, uploaded_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO system_settings(key, value) VALUES ('site_checklists', '{
  "safety": ["Helmet सब पहने हुए", "Safety shoes", "ऊँचाई पर safety belt", "Scaffolding मज़बूत", "बिजली के तार सुरक्षित", "First-aid box भरा हुआ", "आग बुझाने का यंत्र", "रास्ते साफ़"],
  "quality": ["Cement / steel का brand और bill ठीक", "Concrete mix सही", "Curing हो रहा है", "Level और line ठीक", "Plaster / finishing साफ़", "Drawing के हिसाब से काम"],
  "stages": ["Foundation", "Plinth", "Structure / slabs", "Brick work", "Plaster", "Plumbing & electrical", "Flooring", "Finishing & painting", "Handover"]
}') ON CONFLICT (key) DO NOTHING;
UPDATE roles SET permissions = permissions || ARRAY['purchase.manage'] WHERE key='accountant' AND is_system AND cardinality(permissions) > 0 AND NOT ('purchase.manage' = ANY(permissions));
