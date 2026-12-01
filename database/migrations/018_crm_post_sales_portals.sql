-- 018 Sales CRM part 2: payment plans & demands (post-sales), buyer documents, construction updates, customer requests,
--     channel-partner payouts, and logins for channel partners and customers (website + mobile app portals).

-- ---------- Logins for people outside the company ----------
ALTER TABLE users ADD COLUMN IF NOT EXISTS login_phone text;           -- partners / customers log in with their mobile number
CREATE UNIQUE INDEX IF NOT EXISTS users_login_phone_uq ON users(login_phone) WHERE login_phone IS NOT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS crm_partner_id integer REFERENCES crm_partners(id);
INSERT INTO roles(key, name, permissions, is_system) VALUES
 ('channel_partner', 'Channel Partner', ARRAY['partner.portal'], true),
 ('customer', 'Customer (buyer)', ARRAY['customer.portal'], true)
ON CONFLICT (key) DO NOTHING;

-- ---------- Payment plans ----------
-- stages: [{ "name": "Booking amount", "pct": 10, "when": "booking" | "days" | "stage", "days": 30 }]
--   booking → due on the booking date · days → due N days after booking · stage → due when that construction stage is marked done
CREATE TABLE IF NOT EXISTS crm_payment_plans (
  id serial PRIMARY KEY, name text NOT NULL UNIQUE, stages jsonb NOT NULL, is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO crm_payment_plans(name, stages) VALUES
 ('Construction linked', '[{"name":"Booking amount","pct":10,"when":"booking"},{"name":"Agreement","pct":10,"when":"days","days":30},{"name":"Foundation / plinth","pct":15,"when":"stage"},{"name":"Slab / structure","pct":25,"when":"stage"},{"name":"Brickwork & plaster","pct":15,"when":"stage"},{"name":"Flooring & finishing","pct":15,"when":"stage"},{"name":"Possession","pct":10,"when":"stage"}]'),
 ('Down payment', '[{"name":"Booking amount","pct":10,"when":"booking"},{"name":"Down payment","pct":85,"when":"days","days":45},{"name":"Possession","pct":5,"when":"stage"}]'),
 ('Plot – 3 instalments', '[{"name":"Booking amount","pct":20,"when":"booking"},{"name":"2nd instalment","pct":40,"when":"days","days":60},{"name":"Sale deed","pct":40,"when":"days","days":120}]')
ON CONFLICT (name) DO NOTHING;
ALTER TABLE crm_bookings ADD COLUMN IF NOT EXISTS plan_id integer REFERENCES crm_payment_plans(id);

CREATE TABLE IF NOT EXISTS crm_booking_schedule (
  id serial PRIMARY KEY, booking_id integer NOT NULL REFERENCES crm_bookings(id) ON DELETE CASCADE,
  seq integer NOT NULL, stage text NOT NULL, pct numeric(6,2) NOT NULL, amount numeric(14,2) NOT NULL,
  trigger text NOT NULL CHECK (trigger IN ('booking','days','stage')), due_date date, demanded_at timestamptz, last_reminder_at timestamptz,
  UNIQUE (booking_id, seq)
);
CREATE TABLE IF NOT EXISTS crm_stage_done (
  project_id integer NOT NULL REFERENCES projects(id), stage text NOT NULL, done_on date NOT NULL, by_user integer REFERENCES users(id),
  PRIMARY KEY (project_id, stage)
);

-- ---------- What the buyer sees ----------
CREATE TABLE IF NOT EXISTS crm_documents (
  id serial PRIMARY KEY, booking_id integer NOT NULL REFERENCES crm_bookings(id) ON DELETE CASCADE, title text NOT NULL,
  file_id uuid NOT NULL REFERENCES files(id), visible_to_buyer boolean NOT NULL DEFAULT true, uploaded_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_project_updates (
  id serial PRIMARY KEY, project_id integer NOT NULL REFERENCES projects(id), text text NOT NULL, photo_file_id uuid REFERENCES files(id),
  created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_requests (
  id serial PRIMARY KEY, booking_id integer NOT NULL REFERENCES crm_bookings(id), user_id integer REFERENCES users(id),
  subject text NOT NULL, message text NOT NULL, status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','replied','closed')),
  reply text, replied_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), replied_at timestamptz
);

-- ---------- Channel partner commission payouts ----------
CREATE TABLE IF NOT EXISTS crm_partner_payouts (
  id serial PRIMARY KEY, partner_id integer NOT NULL REFERENCES crm_partners(id), booking_id integer REFERENCES crm_bookings(id),
  amount numeric(14,2) NOT NULL CHECK (amount > 0), paid_on date NOT NULL, reference text, created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
