-- 048 — Sales masters (one place to add the lists used in forms), a company-wide charge library that can be copied
-- into any project's charges, a public "what is still for sale" link per project, and a payment-statement share link.
CREATE TABLE IF NOT EXISTS crm_masters (
  id serial PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('interest','budget','facing','document_type','bank','locality','amenity','lead_tag')),
  name text NOT NULL, alias text, sort integer NOT NULL DEFAULT 0, is_active boolean NOT NULL DEFAULT true,
  created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_masters_kind_name ON crm_masters(kind, lower(name));
-- common starting values (general words only – edit or switch off any of them in Sales → Masters)
INSERT INTO crm_masters(kind, name, sort) SELECT k, n, s FROM (VALUES
  ('interest','1 BHK',1),('interest','2 BHK',2),('interest','3 BHK',3),('interest','4 BHK',4),('interest','Row house',5),('interest','Villa / Bungalow',6),('interest','Duplex',7),('interest','Plot',8),('interest','Shop',9),('interest','Office',10),('interest','Industrial plot',11),
  ('budget','Up to ₹25 lakh',1),('budget','₹25 – 50 lakh',2),('budget','₹50 lakh – 1 crore',3),('budget','₹1 – 2 crore',4),('budget','Above ₹2 crore',5),
  ('facing','East',1),('facing','West',2),('facing','North',3),('facing','South',4),('facing','North-East',5),('facing','North-West',6),('facing','South-East',7),('facing','South-West',8),
  ('document_type','Photo',1),('document_type','Address proof',2),('document_type','Cheque copy',3),('document_type','Booking form',4),('document_type','Allotment letter',5),('document_type','Agreement',6),('document_type','Bank sanction letter',7),('document_type','NOC',8),
  ('bank','State Bank of India',1),('bank','HDFC Bank',2),('bank','ICICI Bank',3),('bank','Axis Bank',4),('bank','Bank of Baroda',5),('bank','LIC Housing Finance',6),('bank','Kotak Mahindra Bank',7),
  ('amenity','Swimming pool',1),('amenity','Garden',2),('amenity','Gym',3),('amenity','Club house',4),('amenity','Temple',5),('amenity','Children''s play area',6),('amenity','24×7 security',7),('amenity','Power backup',8),('amenity','Entrance gate',9)
) v(k, n, s) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS crm_charge_templates (
  id serial PRIMARY KEY, name text NOT NULL, calc text NOT NULL CHECK (calc IN ('pct','fixed','per_sqft')), value numeric(14,2) NOT NULL CHECK (value >= 0),
  paid_to text NOT NULL DEFAULT 'builder' CHECK (paid_to IN ('builder','government','other')), applies_to text, optional boolean NOT NULL DEFAULT false,
  note text, is_active boolean NOT NULL DEFAULT true, created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
-- names only: the amount is set by the company before copying a charge into a project
INSERT INTO crm_charge_templates(name, calc, value, paid_to, note) SELECT n, c, 0, t, 'Set the amount before using' FROM (VALUES
  ('DG set / power backup','fixed','builder'),('Maintenance deposit','fixed','builder'),('Club house membership','fixed','builder'),
  ('Electricity meter & connection','fixed','other'),('Legal & documentation','fixed','builder'),('Car parking','fixed','builder'),
  ('Development charges','per_sqft','builder'),('Stamp duty','pct','government'),('Registration fee','pct','government')
) v(n, c, t) WHERE NOT EXISTS (SELECT 1 FROM crm_charge_templates);

CREATE TABLE IF NOT EXISTS crm_inventory_shares (
  token text PRIMARY KEY, project_id integer NOT NULL REFERENCES projects(id) ON DELETE CASCADE, show_price boolean NOT NULL DEFAULT false,
  show_plan boolean NOT NULL DEFAULT true, note text, expires_at timestamptz NOT NULL, revoked boolean NOT NULL DEFAULT false,
  created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), opened integer NOT NULL DEFAULT 0, last_opened_at timestamptz
);

ALTER TABLE crm_share_links DROP CONSTRAINT IF EXISTS crm_share_links_kind_check;
ALTER TABLE crm_share_links ADD CONSTRAINT crm_share_links_kind_check CHECK (kind IN ('quotation','demand','statement'));
