-- Payment follow-up log per booking (call / visit remark + next follow-up date) – used for buyers' pending amounts
CREATE TABLE IF NOT EXISTS crm_booking_followups (
  id serial PRIMARY KEY,
  booking_id integer NOT NULL REFERENCES crm_bookings(id) ON DELETE CASCADE,
  note text NOT NULL,
  next_at timestamptz,
  by_user integer REFERENCES users(id),
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_booking_followups_bk ON crm_booking_followups(booking_id, at DESC);
ALTER TABLE crm_bookings ADD COLUMN IF NOT EXISTS pay_followup_at timestamptz;
ALTER TABLE crm_bookings ADD COLUMN IF NOT EXISTS price_pending_only boolean NOT NULL DEFAULT false;
