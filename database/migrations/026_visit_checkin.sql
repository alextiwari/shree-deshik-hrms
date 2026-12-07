-- Site visit check-in from the phone (time + location, with permission)
ALTER TABLE crm_visits ADD COLUMN IF NOT EXISTS checkin_at timestamptz;
ALTER TABLE crm_visits ADD COLUMN IF NOT EXISTS checkin_lat numeric(10,7);
ALTER TABLE crm_visits ADD COLUMN IF NOT EXISTS checkin_lng numeric(10,7);
