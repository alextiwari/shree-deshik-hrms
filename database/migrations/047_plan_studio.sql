-- 047 — Plan Studio: version history of each project's site plan (with the units' shapes at that time) and an uploaded 3D model.
-- Saving a plan never changes unit status, bookings or payments.
CREATE TABLE IF NOT EXISTS project_plan_versions (
  id serial PRIMARY KEY, project_id integer NOT NULL REFERENCES projects(id) ON DELETE CASCADE, version integer NOT NULL,
  site_plan jsonb, sale_info jsonb, units jsonb NOT NULL DEFAULT '[]', plan_file_id uuid REFERENCES files(id), brochure_file_id uuid REFERENCES files(id),
  note text, status text NOT NULL DEFAULT 'published' CHECK (status IN ('draft','published')),
  created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (project_id, version)
);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS model_file_id uuid REFERENCES files(id);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS model_meta jsonb;
