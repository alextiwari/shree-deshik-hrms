-- Clients: birthday / anniversary for wishes; brokers / CP: which projects' inventory they may see (NULL = all for-sale projects)
ALTER TABLE crm_bookings ADD COLUMN IF NOT EXISTS buyer_dob date;
ALTER TABLE crm_bookings ADD COLUMN IF NOT EXISTS buyer_anniversary date;
ALTER TABLE crm_bookings ADD COLUMN IF NOT EXISTS buyer_email text;
ALTER TABLE crm_partners ADD COLUMN IF NOT EXISTS project_ids integer[];
