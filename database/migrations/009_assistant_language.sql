-- 009: voice assistant "Shree" question log (90); per-user app language (1, 84)
CREATE TABLE IF NOT EXISTS assistant_log (
  id bigserial PRIMARY KEY, user_id integer REFERENCES users(id), question text NOT NULL, intent text, reply text, at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_log_at_idx ON assistant_log(at DESC);
ALTER TABLE users ADD COLUMN IF NOT EXISTS language text NOT NULL DEFAULT 'hi' CHECK (language IN ('hi','en','gu'));
