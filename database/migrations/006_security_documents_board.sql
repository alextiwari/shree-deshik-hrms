-- Security (device lock, login history, fake-GPS alerts), app version per phone, document verification
CREATE TABLE IF NOT EXISTS login_history (
  id bigserial PRIMARY KEY, user_id integer REFERENCES users(id), identifier text, at timestamptz NOT NULL DEFAULT now(),
  method text NOT NULL DEFAULT 'password', success boolean NOT NULL, ip text, device_id text, device_name text, app_build integer, user_agent text
);
CREATE INDEX IF NOT EXISTS login_history_user_idx ON login_history(user_id, at DESC);

CREATE TABLE IF NOT EXISTS security_events (
  id bigserial PRIMARY KEY, employee_id integer REFERENCES employees(id), user_id integer REFERENCES users(id), kind text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}', at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS security_events_at_idx ON security_events(at DESC);

ALTER TABLE employees ADD COLUMN IF NOT EXISTS bound_device_id text;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS bound_device_name text;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS bound_at timestamptz;

ALTER TABLE users ADD COLUMN IF NOT EXISTS last_app_build integer;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_device_name text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;

ALTER TABLE employee_documents ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending';
ALTER TABLE employee_documents ADD COLUMN IF NOT EXISTS remarks text;
UPDATE employee_documents SET status='verified' WHERE verified_at IS NOT NULL AND status='pending';

-- device_lock: one phone per employee for punching. Off by default; Admin turns it on in Settings → Security.
INSERT INTO system_settings(key, value) VALUES
  ('device_lock', '{"enabled": false, "notify_new_device": true}'),
  ('letter_settings', '{"signatory_name": "", "signatory_title": "Authorised Signatory", "address": ""}')
ON CONFLICT (key) DO NOTHING;
