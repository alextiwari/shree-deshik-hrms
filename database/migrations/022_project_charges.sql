-- Project-wise extra charges on a booking (GST, stamp duty, registration, DGVCL, gram panchayat, parking, DG backup, maintenance …)
CREATE TABLE IF NOT EXISTS crm_project_charges (
  id serial PRIMARY KEY,
  project_id integer NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL,
  calc text NOT NULL CHECK (calc IN ('pct','fixed','per_sqft')),   -- % of agreement value, fixed ₹, ₹ per sq ft
  value numeric(14,2) NOT NULL CHECK (value >= 0),
  paid_to text NOT NULL DEFAULT 'builder' CHECK (paid_to IN ('builder','government','other')),
  applies_to text,            -- NULL = all units, else a category (Flat, Shop, Row house, Plot …)
  optional boolean NOT NULL DEFAULT false,
  note text, sort integer NOT NULL DEFAULT 0, is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, name)
);
CREATE TABLE IF NOT EXISTS crm_booking_charges (
  id serial PRIMARY KEY,
  booking_id integer NOT NULL REFERENCES crm_bookings(id) ON DELETE CASCADE,
  name text NOT NULL, calc text NOT NULL, value numeric(14,2) NOT NULL, amount numeric(14,2) NOT NULL,
  paid_to text NOT NULL DEFAULT 'builder', sort integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS crm_booking_charges_bk ON crm_booking_charges(booking_id);
