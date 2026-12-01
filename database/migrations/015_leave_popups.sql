-- 015 — Leave popups: the employee sees each approval / rejection once ("Congratulations, leave approved")
ALTER TABLE leave_requests ADD COLUMN IF NOT EXISTS employee_seen_at timestamptz;
ALTER TABLE comp_off_earnings ADD COLUMN IF NOT EXISTS employee_seen_at timestamptz;
-- decisions made before this release are treated as already seen (no flood of old popups after the update)
UPDATE leave_requests SET employee_seen_at = now() WHERE employee_seen_at IS NULL AND status IN ('approved','rejected');
UPDATE comp_off_earnings SET employee_seen_at = now() WHERE employee_seen_at IS NULL AND status IN ('approved','rejected');
CREATE INDEX IF NOT EXISTS leave_req_unseen_idx ON leave_requests(employee_id) WHERE employee_seen_at IS NULL AND status IN ('approved','rejected');
