-- 052 — exact project location (pin on the map / phone GPS at the site). Used for the Google Maps button and WhatsApp location.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS latitude double precision CHECK (latitude BETWEEN -90 AND 90);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS longitude double precision CHECK (longitude BETWEEN -180 AND 180);
