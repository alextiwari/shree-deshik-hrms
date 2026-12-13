-- 049 — Sales CRM in one place: more master lists (sub-locality, street, direction, associate designation) and the
-- associate tree (who brought whom). Only the tree is recorded here; level-wise commission is NOT calculated yet
-- (needs the owner's decision on the formula).
ALTER TABLE crm_masters DROP CONSTRAINT IF EXISTS crm_masters_kind_check;
ALTER TABLE crm_masters ADD CONSTRAINT crm_masters_kind_check CHECK (kind IN ('interest','budget','facing','document_type','bank','locality','amenity','lead_tag','sublocality','street','direction','cp_designation'));
INSERT INTO crm_masters(kind, name, sort) SELECT k, n, s FROM (VALUES
  ('direction','East',1),('direction','West',2),('direction','North',3),('direction','South',4),
  ('cp_designation','Associate',1),('cp_designation','Senior associate',2),('cp_designation','Team leader',3),('cp_designation','Manager',4),('cp_designation','Director',5)
) v(k, n, s) ON CONFLICT DO NOTHING;

ALTER TABLE crm_partners ADD COLUMN IF NOT EXISTS sponsor_id integer REFERENCES crm_partners(id);
ALTER TABLE crm_partners ADD COLUMN IF NOT EXISTS designation text;
ALTER TABLE crm_partners ADD COLUMN IF NOT EXISTS joined_on date;
ALTER TABLE crm_partners ADD COLUMN IF NOT EXISTS whatsapp text;
ALTER TABLE crm_partners ADD COLUMN IF NOT EXISTS address text;
ALTER TABLE crm_partners ADD COLUMN IF NOT EXISTS nominee_name text;
ALTER TABLE crm_partners ADD COLUMN IF NOT EXISTS nominee_relation text;
ALTER TABLE crm_partners ADD COLUMN IF NOT EXISTS nominee_phone text;
ALTER TABLE crm_partners ADD COLUMN IF NOT EXISTS rera_valid_till date;
CREATE INDEX IF NOT EXISTS crm_partners_sponsor ON crm_partners(sponsor_id);
ALTER TABLE crm_partners DROP CONSTRAINT IF EXISTS crm_partners_not_own_sponsor;
ALTER TABLE crm_partners ADD CONSTRAINT crm_partners_not_own_sponsor CHECK (sponsor_id IS NULL OR sponsor_id <> id);
