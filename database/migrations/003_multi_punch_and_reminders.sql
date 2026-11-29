-- 003: several punch sessions per day, punch-out reminder log / declarations, punch location details

-- Each punch-in / punch-out pair (every punch is kept with time, place, accuracy and selfie). The attendance row keeps the FIRST punch-in
-- and the LAST punch-out of the day; that span is the working day. The gap between sessions is stored in attendance.gap_minutes for information
-- (deducted only if punch_out_reminder.deduct_gap_between_sessions = true).
CREATE TABLE attendance_sessions (
  id serial PRIMARY KEY,
  attendance_id integer NOT NULL REFERENCES attendance(id) ON DELETE CASCADE,
  employee_id integer NOT NULL REFERENCES employees(id),
  seq integer NOT NULL,
  in_at timestamptz NOT NULL, out_at timestamptz,
  in_lat numeric(10,7), in_lng numeric(10,7), in_accuracy_m numeric(8,2), in_within_geofence boolean, in_site_id integer REFERENCES sites(id), in_distance_m integer,
  out_lat numeric(10,7), out_lng numeric(10,7), out_accuracy_m numeric(8,2), out_within_geofence boolean, out_distance_m integer,
  in_selfie_file_id uuid REFERENCES files(id), out_selfie_file_id uuid REFERENCES files(id),
  out_source text NOT NULL DEFAULT 'mobile',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (attendance_id, seq)
);
CREATE INDEX attendance_sessions_emp_idx ON attendance_sessions(employee_id, in_at);
-- only one open session per employee
CREATE UNIQUE INDEX attendance_sessions_open_idx ON attendance_sessions(employee_id) WHERE out_at IS NULL;

ALTER TABLE attendance ADD COLUMN gap_minutes integer NOT NULL DEFAULT 0;
ALTER TABLE attendance ADD COLUMN session_count integer NOT NULL DEFAULT 0;
ALTER TABLE attendance ADD COLUMN in_distance_m integer;
ALTER TABLE attendance ADD COLUMN out_distance_m integer;

-- Backfill: every existing punch becomes session 1
INSERT INTO attendance_sessions(attendance_id, employee_id, seq, in_at, out_at, in_lat, in_lng, in_accuracy_m, in_within_geofence, in_site_id, out_lat, out_lng, out_accuracy_m, out_within_geofence, in_selfie_file_id, out_selfie_file_id)
SELECT id, employee_id, 1, punch_in_at, punch_out_at, in_lat, in_lng, in_accuracy_m, in_within_geofence, in_site_id, out_lat, out_lng, out_accuracy_m, out_within_geofence, in_selfie_file_id, out_selfie_file_id
FROM attendance WHERE punch_in_at IS NOT NULL;
UPDATE attendance a SET session_count = 1 WHERE punch_in_at IS NOT NULL;

-- Punch-out reminders: "still working" (dismiss) and the reason declared for staying beyond shift / missing punch-out
CREATE TABLE punch_out_declarations (
  id serial PRIMARY KEY,
  employee_id integer NOT NULL REFERENCES employees(id),
  attendance_id integer REFERENCES attendance(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('still_working','reason','forgot','auto_closed')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX punch_out_declarations_att_idx ON punch_out_declarations(attendance_id);

-- Reminder settings (Super Admin can edit in System Settings → punch_out_reminder)
INSERT INTO system_settings(key, value) VALUES
 ('punch_out_reminder', '{"enabled": true, "ring_at_shift_end": true, "repeat_every_minutes": 60, "ask_reason_after_minutes": 30, "allow_multiple_sessions": true, "deduct_gap_between_sessions": false, "min_accuracy_m": 50}')
ON CONFLICT (key) DO NOTHING;

-- Fingerprint login: a device secret kept in the phone's biometric-protected storage
CREATE TABLE trusted_devices (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  secret_hash text NOT NULL,
  device_name text,
  created_at timestamptz NOT NULL DEFAULT now(), last_used_at timestamptz, revoked_at timestamptz
);
CREATE INDEX trusted_devices_user_idx ON trusted_devices(user_id) WHERE revoked_at IS NULL;

-- "Forgot password" requests raised from the login screen; HR/Admin resolves with one click (Reset)
CREATE TABLE password_reset_requests (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','resolved','dismissed')),
  created_at timestamptz NOT NULL DEFAULT now(), resolved_at timestamptz, resolved_by integer REFERENCES users(id)
);
CREATE UNIQUE INDEX password_reset_one_pending ON password_reset_requests(user_id) WHERE status='pending';

-- "Admin" role the Super Admin can give to anyone: every right except creating / changing Super Admins (permissions filled at startup)
INSERT INTO roles(key, name, is_system) VALUES ('admin', 'Admin', true) ON CONFLICT (key) DO NOTHING;

-- Daily attendance report on WhatsApp (Super Admin sets numbers + times; sent via WhatsApp Business Cloud API)
CREATE TABLE whatsapp_report_log (
  id serial PRIMARY KEY, report_date date NOT NULL, slot text NOT NULL, phone text NOT NULL, recipient_name text,
  status text NOT NULL CHECK (status IN ('sent','failed','skipped')), error text, message_id text,
  present integer, absent integer, on_leave integer, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX whatsapp_report_log_idx ON whatsapp_report_log(report_date, slot);
INSERT INTO system_settings(key, value) VALUES ('whatsapp_report', '{"enabled": false, "recipients": [], "times": ["10:30", "19:00"], "template_name": "daily_attendance_report", "template_lang": "en", "phone_number_id": "", "api_version": "v23.0", "include_photos": true}')
ON CONFLICT (key) DO NOTHING;
