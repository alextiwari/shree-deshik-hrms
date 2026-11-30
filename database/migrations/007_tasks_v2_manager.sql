-- 007: Task system v2 (points 34, 44–65) + Manager tools (27, 29, 30, 32, 33, 35, 36, 38, 40, 77)

-- Tasks: follow-up person, sub-tasks, dependency, private, recurring, budget, timer, photos, rating, site check
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_status_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_status_check CHECK (status IN ('open','in_progress','paused','submitted','completed','reopened','cancelled'));
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS follow_up_by integer REFERENCES employees(id);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS parent_id integer REFERENCES tasks(id);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS depends_on integer REFERENCES tasks(id);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS is_private boolean NOT NULL DEFAULT false;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS group_key text;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS recurrence jsonb;           -- {"every":"daily|weekly|monthly","weekday":1,"day":5}
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS recurring_from integer REFERENCES tasks(id);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS next_run date;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS template_id integer;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS require_photo boolean NOT NULL DEFAULT false;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS require_at_site boolean NOT NULL DEFAULT false;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS budget numeric(12,2);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS spent numeric(12,2) NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS rating smallint CHECK (rating BETWEEN 1 AND 5);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS rating_note text;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS started_at timestamptz;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS timer_started_at timestamptz;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS time_spent_minutes integer NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS before_file_id uuid REFERENCES files(id);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS after_file_id uuid REFERENCES files(id);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS start_lat numeric(10,7);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS start_lng numeric(10,7);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS due_time time;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS escalated_on date;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS tasks_assigned_idx ON tasks(assigned_to, status);
CREATE INDEX IF NOT EXISTS tasks_due_idx ON tasks(due_date) WHERE status NOT IN ('completed','cancelled');

CREATE TABLE IF NOT EXISTS task_checklist (
  id serial PRIMARY KEY, task_id integer NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, text text NOT NULL, position integer NOT NULL DEFAULT 0,
  done boolean NOT NULL DEFAULT false, done_at timestamptz, done_by integer REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS task_comments (
  id bigserial PRIMARY KEY, task_id integer NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, user_id integer REFERENCES users(id),
  kind text NOT NULL DEFAULT 'comment' CHECK (kind IN ('comment','photo','voice','file','system','expense')), body text, file_id uuid REFERENCES files(id),
  amount numeric(12,2), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS task_comments_task_idx ON task_comments(task_id, id);
CREATE TABLE IF NOT EXISTS task_templates (
  id serial PRIMARY KEY, title text NOT NULL, description text, priority text NOT NULL DEFAULT 'medium', checklist jsonb NOT NULL DEFAULT '[]',
  require_photo boolean NOT NULL DEFAULT false, require_at_site boolean NOT NULL DEFAULT false, is_active boolean NOT NULL DEFAULT true,
  created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO task_templates(title, description, checklist, require_photo, require_at_site) SELECT * FROM (VALUES
  ('Site safety round', 'Daily safety check of the site', '["Helmets & shoes worn","Scaffolding checked","First-aid box ready","Electric lines safe"]'::jsonb, true, true),
  ('Material receipt check', 'Check quantity & quality of material received', '["Count matches challan","Quality OK","Photo of material","Entry in Material Stock"]'::jsonb, true, true),
  ('Client site visit', 'Show the site / unit to the client', '["Client details noted","Unit shown","Brochure given","Follow-up date fixed"]'::jsonb, false, true),
  ('Bank / office work', 'Bank, government office or vendor visit', '["Documents taken","Work done","Receipt / acknowledgement photo"]'::jsonb, true, false)
) v(a,b,c,d,e) WHERE NOT EXISTS (SELECT 1 FROM task_templates);

-- Approvals delegation (33): while on leave, someone else approves for me
CREATE TABLE IF NOT EXISTS approval_delegations (
  id serial PRIMARY KEY, from_user integer NOT NULL REFERENCES users(id), to_user integer NOT NULL REFERENCES users(id),
  from_date date NOT NULL, to_date date NOT NULL, note text, created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz,
  CHECK (to_date >= from_date), CHECK (from_user <> to_user)
);

-- Site daily report / DPR (36, 5, 77)
CREATE TABLE IF NOT EXISTS site_daily_reports (
  id serial PRIMARY KEY, site_id integer NOT NULL REFERENCES sites(id), report_date date NOT NULL, submitted_by integer REFERENCES users(id),
  weather text, work_stopped boolean NOT NULL DEFAULT false, stop_reason text, labour_count integer, work_done text NOT NULL, tomorrow_plan text, issues text,
  photo_ids uuid[] NOT NULL DEFAULT '{}', reviewed_by integer REFERENCES users(id), reviewed_at timestamptz, review_note text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (site_id, report_date)
);

-- Manager alerts (40): late / outside site / not punched out go to the reporting manager
INSERT INTO system_settings(key, value) VALUES
  ('manager_alerts', '{"late": true, "outside_site": true, "not_punched_out": true}'),
  ('task_settings', '{"escalate_overdue": true, "whatsapp_links": true}')
ON CONFLICT (key) DO NOTHING;

ALTER TABLE work_logs ADD COLUMN IF NOT EXISTS review_note text;
ALTER TABLE work_logs ADD COLUMN IF NOT EXISTS rating smallint;
