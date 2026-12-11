-- 028 Inventory CRUD & bulk management: unit history (old → new values), recycle bin (soft delete + restore), background import jobs,
--     admin-only bulk delete right.
CREATE TABLE IF NOT EXISTS crm_unit_history (
  id serial PRIMARY KEY, unit_id integer NOT NULL, project_id integer REFERENCES projects(id), label text,
  action text NOT NULL,                     -- add | update | bulk_edit | import | duplicate | delete | restore | price_request
  old jsonb, new jsonb, reason text, batch text, by_user integer REFERENCES users(id), at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_unit_history_unit_idx ON crm_unit_history(unit_id, at DESC);
CREATE INDEX IF NOT EXISTS crm_unit_history_proj_idx ON crm_unit_history(project_id, at DESC);

-- Deleted units are moved here whole (same id) so every other screen keeps working unchanged; restore puts them back.
CREATE TABLE IF NOT EXISTS crm_units_bin (
  id integer PRIMARY KEY, project_id integer NOT NULL REFERENCES projects(id), label text NOT NULL, data jsonb NOT NULL,
  reason text NOT NULL, batch text, deleted_by integer REFERENCES users(id), deleted_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crm_import_jobs (
  id serial PRIMARY KEY, kind text NOT NULL DEFAULT 'units', project_id integer REFERENCES projects(id), file_name text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  total integer NOT NULL DEFAULT 0, processed integer NOT NULL DEFAULT 0, added integer NOT NULL DEFAULT 0, updated integer NOT NULL DEFAULT 0,
  skipped integer NOT NULL DEFAULT 0, errors jsonb NOT NULL DEFAULT '[]', message text,
  by_user integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz
);
