-- 040 — older ideas, batch A: vehicle paper expiry dates (#8), monthly employee rating (#30).
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS insurance_until date;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS puc_until date;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS fitness_until date;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS permit_until date;

CREATE TABLE IF NOT EXISTS employee_ratings (
  id serial PRIMARY KEY, employee_id integer NOT NULL REFERENCES employees(id) ON DELETE CASCADE, month text NOT NULL CHECK (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5), note text, rated_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, month)
);
