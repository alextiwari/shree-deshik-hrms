-- 004 (Phase 1): per-person rights, Founder/Director roles, attendance-exempt flag, selfie rules, material stock & transfers

-- (86) Per-person rights on top of the role: grant or revoke single permissions, optionally until a date
CREATE TABLE user_permissions (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('grant','revoke')),
  expires_at timestamptz,
  granted_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, permission)
);

-- Founder / Director: see everything, approve, assign tasks; cannot add employees or give anyone access (permissions filled at startup)
INSERT INTO roles(key, name, is_system) VALUES ('founder', 'Founder', true), ('director', 'Director', true) ON CONFLICT (key) DO NOTHING;

-- Owners / super-admin profile can be excluded from attendance counts, absent lists and the WhatsApp report
ALTER TABLE employees ADD COLUMN attendance_exempt boolean NOT NULL DEFAULT false;

-- (43) Punch selfie per person / group: required | optional | off  (NULL = follow the next rule)
ALTER TABLE employees ADD COLUMN selfie_mode text CHECK (selfie_mode IN ('required','optional','off'));
CREATE TABLE selfie_rules (
  id serial PRIMARY KEY,
  scope text NOT NULL CHECK (scope IN ('designation','department','site')),
  designation_id integer REFERENCES designations(id) ON DELETE CASCADE, department_id integer REFERENCES departments(id) ON DELETE CASCADE, site_id integer REFERENCES sites(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('required','optional','off')),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- (42) profile photo from gallery allowed?
INSERT INTO system_settings(key, value) VALUES ('profile_photo', '{"allow_gallery": true}') ON CONFLICT (key) DO NOTHING;

-- (67-72) Material stock per site, IN / OUT / USED / TRANSFER / ADJUST with photos, receipt confirmation and notifications
CREATE TABLE materials (
  id serial PRIMARY KEY, name text NOT NULL UNIQUE, unit text NOT NULL DEFAULT 'nos', category text,
  min_stock numeric(14,3) NOT NULL DEFAULT 0, is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE material_movements (
  id serial PRIMARY KEY,
  movement_no text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('in','used','out','transfer','adjust')),
  material_id integer NOT NULL REFERENCES materials(id),
  site_id integer REFERENCES sites(id),           -- in / used / out / adjust
  from_site_id integer REFERENCES sites(id), to_site_id integer REFERENCES sites(id),   -- transfer
  quantity numeric(14,3) NOT NULL CHECK (quantity <> 0),
  rate numeric(14,2), amount numeric(14,2), supplier text, bill_no text,
  vehicle_no text, driver_name text, note text,
  photo_file_id uuid REFERENCES files(id), bill_file_id uuid REFERENCES files(id),
  status text NOT NULL DEFAULT 'done' CHECK (status IN ('done','in_transit','received','cancelled')),
  received_qty numeric(14,3), received_note text, received_by integer REFERENCES users(id), received_at timestamptz,
  movement_date date NOT NULL DEFAULT CURRENT_DATE,
  created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'transfer' AND from_site_id IS NOT NULL AND to_site_id IS NOT NULL AND from_site_id <> to_site_id) OR (kind <> 'transfer' AND site_id IS NOT NULL)),
  CHECK (kind = 'adjust' OR quantity > 0)
);
CREATE INDEX material_movements_site_idx ON material_movements(site_id, material_id);
CREATE INDEX material_movements_from_idx ON material_movements(from_site_id, material_id);
CREATE INDEX material_movements_to_idx ON material_movements(to_site_id, material_id);
CREATE SEQUENCE material_movement_seq;

-- Stock per site: IN + received transfers − USED − OUT − transfers sent (deducted when sent) ± adjustments
CREATE VIEW material_stock AS
SELECT site_id, material_id, sum(q) qty FROM (
  SELECT site_id, material_id, CASE WHEN kind IN ('in','adjust') THEN quantity ELSE -quantity END q FROM material_movements WHERE kind IN ('in','used','out','adjust') AND status <> 'cancelled'
  UNION ALL SELECT from_site_id, material_id, -quantity FROM material_movements WHERE kind='transfer' AND status <> 'cancelled'
  UNION ALL SELECT to_site_id, material_id, received_qty FROM material_movements WHERE kind='transfer' AND status='received'
) x GROUP BY site_id, material_id;

-- Who gets material notifications (role keys); Super Admin can change in System Settings
INSERT INTO system_settings(key, value) VALUES ('material_notify', '{"roles": ["super_admin","admin","founder","director","accountant"], "low_stock_alert": true}') ON CONFLICT (key) DO NOTHING;

-- Starter material list (edit freely in Materials → Items)
INSERT INTO materials(name, unit, category, min_stock) VALUES
 ('Cement (OPC 53)', 'bag', 'Cement', 50), ('Cement (PPC)', 'bag', 'Cement', 50), ('TMT Steel 8 mm', 'kg', 'Steel', 200), ('TMT Steel 10 mm', 'kg', 'Steel', 200),
 ('TMT Steel 12 mm', 'kg', 'Steel', 200), ('TMT Steel 16 mm', 'kg', 'Steel', 200), ('Red bricks', 'nos', 'Bricks & blocks', 2000), ('AAC blocks', 'nos', 'Bricks & blocks', 200),
 ('River sand', 'brass', 'Aggregates', 2), ('Grit / aggregate 20 mm', 'brass', 'Aggregates', 2), ('Binding wire', 'kg', 'Steel', 20)
ON CONFLICT (name) DO NOTHING;

-- Accountant: prepare & check money, not change salary or lock payroll (Admin can still grant more per person)
UPDATE roles SET permissions = ARRAY['employees.read','employees.sensitive','attendance.read','payroll.run','expenses.read_all','expenses.review','payments.record','ledger.read','reports.read','approvals.act','tasks.manage','materials.read']
WHERE key='accountant' AND is_system;
-- New material rights for existing system roles
UPDATE roles SET permissions = permissions || ARRAY['materials.read','materials.write'] WHERE key='site_manager' AND is_system AND cardinality(permissions) > 0 AND NOT ('materials.read' = ANY(permissions));
UPDATE roles SET permissions = permissions || ARRAY['materials.read','materials.write','materials.manage'] WHERE key='hr_manager' AND is_system AND cardinality(permissions) > 0 AND NOT ('materials.read' = ANY(permissions));
