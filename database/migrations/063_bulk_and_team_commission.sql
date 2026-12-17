-- 1.2.16: team commission for associates under associates, sub-broker requests from the partner app.
ALTER TABLE crm_partner_payouts ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'own';
ALTER TABLE crm_partner_payouts DROP CONSTRAINT IF EXISTS crm_partner_payouts_kind_check;
ALTER TABLE crm_partner_payouts ADD CONSTRAINT crm_partner_payouts_kind_check CHECK (kind IN ('own','team'));
ALTER TABLE crm_partners ADD COLUMN IF NOT EXISTS requested_by_partner_id integer REFERENCES crm_partners(id) ON DELETE SET NULL;
ALTER TABLE crm_partners ADD COLUMN IF NOT EXISTS requested_at timestamptz;
