-- 044 — Booking form with two templates: 'original' (the company's own 12-page form, filled in place) and 'premium' (redesign; legal pages kept as in the original).
-- Generating or printing a form never changes the booking, the unit or any payment.
ALTER TABLE crm_bookings ADD COLUMN IF NOT EXISTS form_template text CHECK (form_template IN ('original','premium'));
-- Extra details printed on the form only (city, PIN, occupation, co-applicant …). Never Aadhaar / PAN / bank account numbers – those are written by hand on the printed form.
ALTER TABLE crm_bookings ADD COLUMN IF NOT EXISTS form_details jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS crm_booking_forms (
  id serial PRIMARY KEY, booking_id integer NOT NULL REFERENCES crm_bookings(id) ON DELETE CASCADE,
  template text NOT NULL CHECK (template IN ('original','premium')), document_id integer REFERENCES crm_documents(id) ON DELETE SET NULL,
  file_id uuid REFERENCES files(id), version integer NOT NULL, generated_by integer REFERENCES users(id), generated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (booking_id, version)
);
INSERT INTO system_settings(key, value) VALUES ('booking_form', '{"default_template":"original"}') ON CONFLICT (key) DO NOTHING;
