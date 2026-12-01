-- Late punch-in, early punch-out and overtime need a reason. Overtime is counted only when the employee gave a reason
-- for staying after shift end (or HR approved it). Settings live in punch_out_reminder.
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS late_reason text;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS early_reason text;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS ot_reason text;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS ot_reason_at timestamptz;
UPDATE system_settings SET value = '{"late_reason_required": true, "early_reason_required": true, "overtime_needs_reason": true, "pre_shift_reminder_minutes": 10}'::jsonb || value WHERE key='punch_out_reminder';
INSERT INTO system_settings(key, value) VALUES ('punch_out_reminder', '{"late_reason_required": true, "early_reason_required": true, "overtime_needs_reason": true, "pre_shift_reminder_minutes": 10}') ON CONFLICT (key) DO NOTHING;
-- Overtime already worked before this rule keeps counting
UPDATE attendance SET ot_reason = '(before reason rule)' WHERE overtime_minutes > 0 AND ot_reason IS NULL;
