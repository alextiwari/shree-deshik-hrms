-- Charges collected through the payment schedule (dues), and price-list changes that need approval.
ALTER TABLE crm_project_charges ADD COLUMN IF NOT EXISTS collect text NOT NULL DEFAULT 'separate' CHECK (collect IN ('separate','booking','agreement','possession'));
ALTER TABLE crm_booking_schedule ADD COLUMN IF NOT EXISTS is_charge boolean NOT NULL DEFAULT false;
ALTER TABLE crm_booking_schedule ADD COLUMN IF NOT EXISTS trigger_stage text;   -- construction stage that raises this demand (charges: "Possession")
CREATE TABLE IF NOT EXISTS crm_price_requests (
  id serial PRIMARY KEY, unit_id integer NOT NULL REFERENCES crm_units(id) ON DELETE CASCADE,
  old_rate numeric(14,2), new_rate numeric(14,2) NOT NULL CHECK (new_rate >= 0), reason text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  requested_by integer REFERENCES users(id), decided_by integer REFERENCES users(id), decided_at timestamptz, note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_price_requests_open ON crm_price_requests(unit_id) WHERE status='pending';
UPDATE roles SET permissions = array_cat(permissions, ARRAY['crm.price.approve']) WHERE key IN ('sales_manager') AND NOT ('crm.price.approve' = ANY(permissions));
