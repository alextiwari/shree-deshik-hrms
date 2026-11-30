-- 010: advance / loan requests (3), help & complaint box (6), company rules & training with "I have read" (21), urgent messages with ring (96)
CREATE TABLE IF NOT EXISTS advance_requests (
  id serial PRIMARY KEY, employee_id integer NOT NULL REFERENCES employees(id), kind text NOT NULL DEFAULT 'advance' CHECK (kind IN ('advance','loan')),
  amount numeric(12,2) NOT NULL CHECK (amount > 0), installments integer NOT NULL DEFAULT 1 CHECK (installments BETWEEN 1 AND 36), reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')), decided_by integer REFERENCES users(id), decided_at timestamptz, decision_note text,
  approved_amount numeric(12,2), advance_id integer REFERENCES salary_advances(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS complaints (
  id serial PRIMARY KEY, employee_id integer REFERENCES employees(id), anonymous boolean NOT NULL DEFAULT false, category text NOT NULL DEFAULT 'other'
    CHECK (category IN ('salary','attendance','safety','behaviour','facility','app','suggestion','other')),
  subject text NOT NULL, body text NOT NULL, photo_file_id uuid REFERENCES files(id), status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved','closed')),
  reply text, replied_by integer REFERENCES users(id), replied_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS company_policies (
  id serial PRIMARY KEY, title text NOT NULL, body text NOT NULL, kind text NOT NULL DEFAULT 'rule' CHECK (kind IN ('rule','training','safety')),
  file_id uuid REFERENCES files(id), require_ack boolean NOT NULL DEFAULT true, is_active boolean NOT NULL DEFAULT true, version integer NOT NULL DEFAULT 1,
  created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS policy_acks (
  policy_id integer NOT NULL REFERENCES company_policies(id) ON DELETE CASCADE, employee_id integer NOT NULL REFERENCES employees(id), version integer NOT NULL, acked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (policy_id, employee_id, version)
);
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS urgent boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS announcement_reads (announcement_id integer NOT NULL REFERENCES announcements(id) ON DELETE CASCADE, user_id integer NOT NULL REFERENCES users(id), read_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (announcement_id, user_id));
INSERT INTO company_policies(title, kind, body) SELECT * FROM (VALUES
  ('Attendance rules', 'rule', '1. हर दिन app से selfie के साथ punch in और punch out करें।\n2. Site पर पहुँचकर ही punch करें।\n3. देर से आने पर manager को पहले बताएँ।\n4. किसी और के phone से punch करना मना है।'),
  ('Site safety rules', 'safety', '1. Helmet और safety shoes हमेशा पहनें।\n2. ऊँचाई पर काम करते समय safety belt लगाएँ।\n3. बिजली के तारों से दूर रहें।\n4. कोई दुर्घटना हो तो तुरंत supervisor को बताएँ।')
) v(a,b,c) WHERE NOT EXISTS (SELECT 1 FROM company_policies);
