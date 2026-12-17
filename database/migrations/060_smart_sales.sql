-- Smart sales: photo at site-visit check-in. Rollback: ALTER TABLE crm_visits DROP COLUMN checkin_photo_id.
ALTER TABLE crm_visits ADD COLUMN IF NOT EXISTS checkin_photo_id uuid REFERENCES files(id);
