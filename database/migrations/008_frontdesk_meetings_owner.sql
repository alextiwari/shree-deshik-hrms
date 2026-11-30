-- 008: Reception / visitors (87), meetings with Sir (88), founder experience (86)
INSERT INTO roles(key, name, permissions, is_system) VALUES ('reception', 'Reception', ARRAY['visitors.manage','meetings.request'], true) ON CONFLICT (key) DO NOTHING;
UPDATE roles SET permissions = permissions || ARRAY['meetings.request'] WHERE key IN ('accountant','hr_manager') AND is_system AND cardinality(permissions) > 0 AND NOT ('meetings.request' = ANY(permissions));
ALTER TABLE employees ADD COLUMN IF NOT EXISTS anniversary_date date;

CREATE TABLE IF NOT EXISTS visitors (
  id serial PRIMARY KEY, name text NOT NULL, phone text, company text, photo_file_id uuid REFERENCES files(id),
  blacklisted boolean NOT NULL DEFAULT false, blacklist_reason text, visits_count integer NOT NULL DEFAULT 0, last_visit_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS visitors_phone_uq ON visitors(phone) WHERE phone IS NOT NULL;

CREATE TABLE IF NOT EXISTS meetings (
  id serial PRIMARY KEY, kind text NOT NULL DEFAULT 'meeting' CHECK (kind IN ('meeting','busy')),
  host_user_id integer NOT NULL REFERENCES users(id), title text NOT NULL, visitor_name text, visitor_phone text, visitor_company text, visitor_id integer REFERENCES visitors(id),
  purpose text, project_id integer REFERENCES projects(id), priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal','important','very_important')),
  start_at timestamptz NOT NULL, end_at timestamptz NOT NULL, status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','declined','cancelled','done','missed')),
  requested_by integer REFERENCES users(id), decided_by integer REFERENCES users(id), decided_at timestamptz, decision_note text, redirect_to_user integer REFERENCES users(id),
  outcome_note text, reminded_15 boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(), CHECK (end_at > start_at)
);
CREATE INDEX IF NOT EXISTS meetings_host_time_idx ON meetings(host_user_id, start_at) WHERE status IN ('requested','approved');

CREATE TABLE IF NOT EXISTS visits (
  id serial PRIMARY KEY, visitor_id integer NOT NULL REFERENCES visitors(id), host_user_id integer REFERENCES users(id), meeting_id integer REFERENCES meetings(id),
  purpose text, project_id integer REFERENCES projects(id), people_count integer NOT NULL DEFAULT 1, vehicle_no text, photo_file_id uuid REFERENCES files(id),
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','send_in','wait','redirected','declined','in_meeting','left')),
  response_note text, redirect_to_user integer REFERENCES users(id), responded_at timestamptz, called_in_at timestamptz, checkout_at timestamptz,
  outcome_note text, created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS visits_day_idx ON visits(created_at DESC);

INSERT INTO system_settings(key, value) VALUES
  ('meeting_settings', '{"gap_minutes": 10, "day_start": "09:00", "day_end": "20:00", "reminder_minutes": 15}'),
  ('owner_digest', '{"evening_time": "19:00", "morning_time": "09:00", "night_time": "20:00"}')
ON CONFLICT (key) DO NOTHING;
