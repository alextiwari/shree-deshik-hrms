-- Family & health insurance, nickname login, password reset by email code, mail settings, office timings, wider self-edit.

ALTER TABLE users ADD COLUMN IF NOT EXISTS nickname text;
CREATE UNIQUE INDEX IF NOT EXISTS users_nickname_uq ON users(lower(nickname)) WHERE nickname IS NOT NULL AND nickname <> '';

CREATE TABLE IF NOT EXISTS employee_family (
  id serial PRIMARY KEY, employee_id integer NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  name text NOT NULL, relation text NOT NULL, date_of_birth date, aadhaar_enc text, phone text, notes text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS employee_family_uq ON employee_family(employee_id, lower(name));

CREATE TABLE IF NOT EXISTS insurance_policies (
  id serial PRIMARY KEY, employee_id integer NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  insurer text NOT NULL DEFAULT 'Care Health Insurance', plan text, policy_no text NOT NULL UNIQUE, cover_type text,
  start_date date, end_date date, premium numeric(12,2), payment_mode text, sum_insured text,
  nominee text, nominee_share text, medical_notes text, source_pdf text, file_id uuid REFERENCES files(id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS insurance_members (
  id serial PRIMARY KEY, policy_id integer NOT NULL REFERENCES insurance_policies(id) ON DELETE CASCADE,
  name text NOT NULL, relation text, date_of_birth date, medical_note text
);

CREATE TABLE IF NOT EXISTS password_reset_codes (
  id serial PRIMARY KEY, user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE, code_hash text NOT NULL, sent_to text,
  attempts integer NOT NULL DEFAULT 0, expires_at timestamptz NOT NULL, used_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO system_settings(key, value) VALUES ('mail', '{"host": "smtp.hostinger.com", "port": 465, "secure": true, "user": "", "from_name": "SDI HRMS"}') ON CONFLICT (key) DO NOTHING;

-- Employees may edit their own contact, bank, PAN, Aadhaar and nickname (HR / Accountant are told when bank or ID changes).
UPDATE employees SET self_editable_fields = ARRAY(SELECT DISTINCT unnest(self_editable_fields || '{phone,email,address,emergency_contact_name,emergency_contact_phone,bank_name,ifsc,bank_account,pan,aadhaar,date_of_birth}'::text[]));
ALTER TABLE employees ALTER COLUMN self_editable_fields SET DEFAULT '{phone,email,address,emergency_contact_name,emergency_contact_phone,bank_name,ifsc,bank_account,pan,aadhaar,date_of_birth}';

-- Office timings: everyone 10:00–19:00 with 30 min grace; Ramesh bhai & Bhavin bhai 09:30–19:00, no grace.
INSERT INTO shifts(name, shift_type, start_time, end_time, break_minutes, grace_minutes) VALUES ('Office 10–7', 'general', '10:00', '19:00', 0, 30) ON CONFLICT (name) DO NOTHING;
INSERT INTO shifts(name, shift_type, start_time, end_time, break_minutes, grace_minutes) VALUES ('Office 9:30–7 (no grace)', 'general', '09:30', '19:00', 0, 0) ON CONFLICT (name) DO NOTHING;
UPDATE employees SET shift_id = (SELECT id FROM shifts WHERE name='Office 10–7') WHERE status <> 'exited';
UPDATE employees SET shift_id = (SELECT id FROM shifts WHERE name='Office 9:30–7 (no grace)')
  WHERE status <> 'exited' AND (lower(first_name) LIKE 'ramesh%' OR lower(first_name) LIKE 'bhavin%' OR lower(COALESCE(last_name,'')) LIKE '%bhavin%');
