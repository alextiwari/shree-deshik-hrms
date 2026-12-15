-- v1.2.3: per-client payment plan at booking, agreement value, full booking edit with history.
ALTER TABLE crm_bookings ADD COLUMN IF NOT EXISTS agreement_value numeric(14,2) CHECK (agreement_value IS NULL OR agreement_value >= 0);
ALTER TABLE crm_bookings ADD COLUMN IF NOT EXISTS custom_plan boolean NOT NULL DEFAULT false;
ALTER TABLE crm_receipts ADD COLUMN IF NOT EXISTS edited_at timestamptz;
ALTER TABLE crm_receipts ADD COLUMN IF NOT EXISTS edited_by integer REFERENCES users(id) ON DELETE SET NULL;
CREATE TABLE IF NOT EXISTS crm_booking_history (
  id serial PRIMARY KEY,
  booking_id integer NOT NULL REFERENCES crm_bookings(id) ON DELETE CASCADE,
  kind text NOT NULL,                 -- details, plan, receipt_edit, receipt_remove, transfer, receipts_added
  summary text NOT NULL,
  old jsonb, new jsonb,
  reason text,
  by_user integer REFERENCES users(id) ON DELETE SET NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_booking_history_b ON crm_booking_history (booking_id, at DESC);
-- instalments due on a fixed calendar date (own plan) do not move when the booking date is corrected
ALTER TABLE crm_booking_schedule ADD COLUMN IF NOT EXISTS fixed_due boolean NOT NULL DEFAULT false;
