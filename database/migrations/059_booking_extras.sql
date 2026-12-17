-- Booking extras: token / EOI before a booking, joint owners, buyer document checklist, Form 16B (TDS) tracking.
-- New tables / columns only. Rollback: DROP TABLE crm_tokens, crm_booking_owners, crm_booking_docs; ALTER TABLE crm_receipts DROP COLUMN form16b_file_id, DROP COLUMN form16b_on.
CREATE TABLE IF NOT EXISTS crm_tokens (
  id serial PRIMARY KEY, token_no text NOT NULL UNIQUE,
  lead_id integer REFERENCES crm_leads(id), name text NOT NULL, phone text NOT NULL,
  project_id integer REFERENCES projects(id), unit_id integer REFERENCES crm_units(id),
  amount numeric(14,2) NOT NULL CHECK (amount > 0), mode text NOT NULL, reference text, paid_on date NOT NULL,
  valid_till date, status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','converted','refunded','cancelled')),
  booking_id integer REFERENCES crm_bookings(id), receipt_id integer REFERENCES crm_receipts(id), note text,
  created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz
);
CREATE TABLE IF NOT EXISTS crm_booking_owners (
  id serial PRIMARY KEY, booking_id integer NOT NULL REFERENCES crm_bookings(id) ON DELETE CASCADE,
  name text NOT NULL, phone text, relation text, share_pct numeric(5,2) CHECK (share_pct > 0 AND share_pct <= 100),
  created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_booking_docs (
  id serial PRIMARY KEY, booking_id integer NOT NULL REFERENCES crm_bookings(id) ON DELETE CASCADE,
  doc_key text NOT NULL, status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','received','verified','na')),
  file_id uuid REFERENCES files(id), note text, updated_by integer REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (booking_id, doc_key)
);
ALTER TABLE crm_receipts ADD COLUMN IF NOT EXISTS form16b_file_id uuid REFERENCES files(id);
ALTER TABLE crm_receipts ADD COLUMN IF NOT EXISTS form16b_on date;
