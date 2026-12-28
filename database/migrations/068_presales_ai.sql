-- 068 Pre-sales: AI pre-calling + WhatsApp messages for brochure, site visit and thank-you (owner, 28 Dec 2026).
-- Nothing is called or sent until the owner switches it on (setting crm_presales_ai).
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS do_not_call boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS crm_ai_calls (
  id serial PRIMARY KEY,
  lead_id integer NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','calling','done','no_answer','failed','cancelled')),
  attempt integer NOT NULL DEFAULT 1,
  due_at timestamptz NOT NULL DEFAULT now(),
  provider_ref text UNIQUE, started_at timestamptz, ended_at timestamptz, duration_sec integer,
  transcript text, recording_url text, result jsonb, error text,
  requested_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_ai_calls_open_uq ON crm_ai_calls(lead_id) WHERE status IN ('queued','calling');
CREATE INDEX IF NOT EXISTS crm_ai_calls_due_idx ON crm_ai_calls(status, due_at);
CREATE TABLE IF NOT EXISTS crm_outbox (
  id serial PRIMARY KEY,
  lead_id integer NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE,
  visit_id integer REFERENCES crm_visits(id) ON DELETE CASCADE,
  project_id integer REFERENCES projects(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('brochure','visit_fixed','visit_day','visit_soon','thanks')),
  dedupe text NOT NULL UNIQUE,
  asked_via text,                                -- brochure: where the customer asked (AI call, WhatsApp, staff)
  params jsonb NOT NULL DEFAULT '[]'::jsonb,     -- values for the approved template
  body text NOT NULL,                            -- the full message in words
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('needs_ok','queued','manual','sending','sent','failed','skipped')),
  error text, message_id text,
  decided_by integer REFERENCES users(id), decided_at timestamptz, sent_by integer REFERENCES users(id), sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_outbox_status_idx ON crm_outbox(status, created_at);
-- messages only for visits from now on (no thank-you for old visits)
INSERT INTO system_settings(key, value) VALUES ('crm_presales_since', jsonb_build_object('at', now())) ON CONFLICT (key) DO NOTHING;
