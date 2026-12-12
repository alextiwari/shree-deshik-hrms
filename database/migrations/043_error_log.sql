-- 043 (ported from PR #3) — system error log: every unexpected server error (HTTP 500), website crash and background failure is kept here
-- (grouped by fingerprint, personal data masked) and the Super Admin / Admin get an alert at most once per hour per error.
CREATE TABLE IF NOT EXISTS error_log (
  id          bigserial PRIMARY KEY,
  fingerprint text NOT NULL UNIQUE,
  source      text NOT NULL DEFAULT 'api',      -- api | web | process
  method      text,
  path        text,
  message     text NOT NULL,
  stack       text,
  user_id     integer REFERENCES users(id) ON DELETE SET NULL,
  app_build   integer,
  count       integer NOT NULL DEFAULT 1,
  first_at    timestamptz NOT NULL DEFAULT now(),
  last_at     timestamptz NOT NULL DEFAULT now(),
  alerted_at  timestamptz,
  resolved_at timestamptz,
  resolved_by integer REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS error_log_last_at ON error_log(last_at DESC);
