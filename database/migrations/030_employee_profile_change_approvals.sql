-- 030 — Employee profile changes must be approved before sensitive data is applied.
CREATE TABLE IF NOT EXISTS employee_profile_change_requests (
  id serial PRIMARY KEY,
  employee_id integer NOT NULL REFERENCES employees(id),
  changes_enc text NOT NULL,
  changed_fields text[] NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by integer REFERENCES users(id),
  decision_comment text
);
CREATE INDEX IF NOT EXISTS employee_profile_change_employee_idx
  ON employee_profile_change_requests(employee_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS employee_profile_change_status_idx
  ON employee_profile_change_requests(status, submitted_at);
INSERT INTO approval_workflows(request_type,name,mode,steps,notify,is_active)
SELECT 'profile_change','Employee profile change review','sequential',
       '[{"approver":"hr","fallback":"super_admin"}]'::jsonb,'[]'::jsonb,true
WHERE NOT EXISTS (SELECT 1 FROM approval_workflows WHERE request_type='profile_change' AND is_active);
