-- Phase 4: Module 5 (GPS tracking during duty), 19–20 (sound studio & smart reminders), 21 (branding & themes)

-- ============ Module 5: GPS ============
CREATE TABLE gps_settings (
  id                SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  ping_interval_sec INT NOT NULL DEFAULT 120 CHECK (ping_interval_sec BETWEEN 30 AND 3600),
  stale_after_min   INT NOT NULL DEFAULT 15 CHECK (stale_after_min BETWEEN 2 AND 240),
  min_accuracy_m    INT NOT NULL DEFAULT 100 CHECK (min_accuracy_m BETWEEN 5 AND 2000),  -- worse points are kept but not used for distance
  retention_days    INT NOT NULL DEFAULT 90 CHECK (retention_days BETWEEN 7 AND 730),
  max_session_hours INT NOT NULL DEFAULT 16 CHECK (max_session_hours BETWEEN 4 AND 24),     -- forgotten punch-out never means endless tracking
  updated_by        BIGINT REFERENCES users(id), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO gps_settings (id) VALUES (1);

-- one tracking session per duty (punch-in → punch-out); no session = no tracking
CREATE TABLE gps_sessions (
  id             BIGSERIAL PRIMARY KEY,
  employee_id    BIGINT NOT NULL REFERENCES employees(id),
  attendance_id  BIGINT NOT NULL UNIQUE REFERENCES attendance_records(id),
  started_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at       TIMESTAMPTZ,
  end_reason     TEXT CHECK (end_reason IN ('punch_out','consent_withdrawn','max_duration','admin')),
  points         INT NOT NULL DEFAULT 0,
  distance_m     NUMERIC(12,1) NOT NULL DEFAULT 0,
  last_point_id  BIGINT,
  last_seen_at   TIMESTAMPTZ
);
CREATE UNIQUE INDEX gps_one_open_session ON gps_sessions(employee_id) WHERE ended_at IS NULL;

CREATE TABLE gps_points (
  id             BIGSERIAL PRIMARY KEY,
  session_id     BIGINT NOT NULL REFERENCES gps_sessions(id) ON DELETE CASCADE,
  employee_id    BIGINT NOT NULL REFERENCES employees(id),
  recorded_at    TIMESTAMPTZ NOT NULL,            -- device fix time
  received_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  lat            NUMERIC(9,6) NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng            NUMERIC(9,6) NOT NULL CHECK (lng BETWEEN -180 AND 180),
  accuracy_m     INT NOT NULL CHECK (accuracy_m >= 0),
  speed_mps      NUMERIC(6,2), battery_pct SMALLINT CHECK (battery_pct BETWEEN 0 AND 100),
  is_mocked      BOOLEAN NOT NULL DEFAULT false,   -- device reported a mock-location provider
  site_id        BIGINT REFERENCES sites(id),      -- inside this site's geofence
  quality        TEXT NOT NULL DEFAULT 'ok' CHECK (quality IN ('ok','low_accuracy','mocked','jump')),
  UNIQUE (session_id, recorded_at)
);
CREATE INDEX gps_points_emp_time ON gps_points(employee_id, recorded_at);

CREATE TABLE gps_site_visits (
  id          BIGSERIAL PRIMARY KEY,
  session_id  BIGINT NOT NULL REFERENCES gps_sessions(id) ON DELETE CASCADE,
  employee_id BIGINT NOT NULL REFERENCES employees(id),
  site_id     BIGINT NOT NULL REFERENCES sites(id),
  entered_at  TIMESTAMPTZ NOT NULL, left_at TIMESTAMPTZ
);
CREATE INDEX gps_visits_emp ON gps_site_visits(employee_id, entered_at);

-- ============ Modules 19–20: sounds & reminders ============
CREATE TABLE sound_library (
  id               BIGSERIAL PRIMARY KEY,
  name             TEXT NOT NULL,
  category         TEXT NOT NULL CHECK (category IN ('greeting','check_in','check_out','late','missing_attendance','break','duty_end','leave','task','approval','general','ringtone')),
  file_id          BIGINT NOT NULL REFERENCES files(id),
  duration_sec     NUMERIC(6,1) CHECK (duration_sec >= 0),
  owner_employee_id BIGINT REFERENCES employees(id),     -- NULL = company library; set = personal sound (private to that person)
  license_note     TEXT,                                 -- company sounds: source / licence is mandatory
  is_active        BOOLEAN NOT NULL DEFAULT true,
  uploaded_by      BIGINT NOT NULL REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (owner_employee_id IS NOT NULL OR (license_note IS NOT NULL AND length(license_note) >= 5))
);
-- which company sound plays for which event, by audience (most specific wins: employee > designation > department > company)
CREATE TABLE sound_assignments (
  id          BIGSERIAL PRIMARY KEY,
  event_key   TEXT NOT NULL CHECK (event_key IN ('greeting_morning','greeting_afternoon','greeting_evening','check_in_success','check_out_thanks','late_alert','missing_attendance','break_alert','duty_end','leave_update','task_assigned','approval_request','reminder','announcement')),
  sound_id    BIGINT NOT NULL REFERENCES sound_library(id),
  scope_type  TEXT NOT NULL DEFAULT 'company' CHECK (scope_type IN ('company','department','designation','employee')),
  scope_id    BIGINT,
  created_by  BIGINT REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((scope_type = 'company') = (scope_id IS NULL))
);
CREATE UNIQUE INDEX sound_assignment_uq ON sound_assignments(event_key, scope_type, COALESCE(scope_id, 0));
-- an employee's own choice per event (company-approved sound or their personal sound)
CREATE TABLE employee_sound_prefs (
  employee_id BIGINT NOT NULL REFERENCES employees(id),
  event_key   TEXT NOT NULL,
  sound_id    BIGINT REFERENCES sound_library(id),        -- NULL = phone default / silent handled by the phone
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (employee_id, event_key)
);

CREATE TABLE reminders (
  id                 BIGSERIAL PRIMARY KEY,
  title              TEXT NOT NULL,
  message            TEXT NOT NULL,
  event_key          TEXT NOT NULL DEFAULT 'reminder',
  owner_employee_id  BIGINT REFERENCES employees(id),      -- personal reminder (only for its owner)
  audience           TEXT NOT NULL DEFAULT 'all' CHECK (audience IN ('all','department','designation','employee','self')),
  audience_id        BIGINT,
  schedule_type      TEXT NOT NULL CHECK (schedule_type IN ('once','daily','weekly','shift_start','shift_end')),
  run_at             TIMESTAMPTZ,                          -- once
  time_of_day        TIME,                                 -- daily / weekly (IST)
  days_of_week       SMALLINT[] NOT NULL DEFAULT '{1,2,3,4,5,6}', -- 0 = Sunday
  offset_min         INT NOT NULL DEFAULT 0 CHECK (offset_min BETWEEN -240 AND 240), -- shift-relative: minus = before
  skip_when          TEXT[] NOT NULL DEFAULT '{}',          -- punched_in, punched_out, not_punched_in, off_day, on_leave
  repeat_every_min   INT CHECK (repeat_every_min BETWEEN 2 AND 120),
  max_repeats        SMALLINT NOT NULL DEFAULT 0 CHECK (max_repeats BETWEEN 0 AND 5),
  escalate_after_min INT CHECK (escalate_after_min BETWEEN 5 AND 480),   -- tell the reporting manager if still not done
  is_active          BOOLEAN NOT NULL DEFAULT true,
  created_by         BIGINT REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (schedule_type <> 'once' OR run_at IS NOT NULL),
  CHECK (schedule_type NOT IN ('daily','weekly') OR time_of_day IS NOT NULL)
);
CREATE TABLE reminder_deliveries (
  id          BIGSERIAL PRIMARY KEY,
  reminder_id BIGINT NOT NULL REFERENCES reminders(id) ON DELETE CASCADE,
  user_id     BIGINT NOT NULL REFERENCES users(id),
  slot        TIMESTAMPTZ NOT NULL,                 -- the scheduled time this delivery belongs to
  attempt     SMALLINT NOT NULL DEFAULT 1,          -- 1 = first, 2.. = repeats, 99 = escalation to manager
  status      TEXT NOT NULL CHECK (status IN ('sent','skipped','escalated')),
  reason      TEXT,
  sound_id    BIGINT REFERENCES sound_library(id),
  push_status TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (reminder_id, user_id, slot, attempt)
);
CREATE INDEX reminder_deliveries_time ON reminder_deliveries(created_at);
-- the delivery log of the phone (shown / tapped / blocked by OS) – honest record of what reached the person
CREATE TABLE device_delivery_log (
  id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id), delivery_id BIGINT REFERENCES reminder_deliveries(id),
  notification_id BIGINT, event TEXT NOT NULL CHECK (event IN ('received','shown','opened','dismissed','blocked_by_os','sound_failed')),
  detail TEXT, at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- built-in attendance reminders (company can edit / switch off)
INSERT INTO reminders (title, message, event_key, schedule_type, offset_min, skip_when, repeat_every_min, max_repeats, escalate_after_min) VALUES
 ('Time to punch in', 'Your shift starts in 10 minutes. Please punch in from the app when you reach.', 'greeting_morning', 'shift_start', -10, '{punched_in,off_day,on_leave}', NULL, 0, NULL),
 ('Attendance not marked', 'You have not punched in yet. Punch in now or apply for leave / permission.', 'missing_attendance', 'shift_start', 30, '{punched_in,off_day,on_leave}', 15, 2, 60),
 ('Duty ending – punch out', 'Your shift has ended. Please punch out before leaving – location tracking stops when you punch out.', 'duty_end', 'shift_end', 0, '{punched_out,not_punched_in,off_day,on_leave}', 30, 1, NULL);

-- ============ Module 21: branding & themes ============
CREATE TABLE brand_assets (
  id          BIGSERIAL PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('logo','logo_dark','favicon','login_background','app_icon')),
  file_id     BIGINT NOT NULL REFERENCES files(id),
  label       TEXT,
  uploaded_by BIGINT NOT NULL REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE themes (
  id             BIGSERIAL PRIMARY KEY,
  name           TEXT NOT NULL,
  target         TEXT NOT NULL CHECK (target IN ('admin','employee')),
  mode           TEXT NOT NULL DEFAULT 'light' CHECK (mode IN ('light','dark','system')),
  tokens         JSONB NOT NULL,                  -- {primary, secondary, accent, background, surface, text, muted, success, warning, danger, radius, font}
  logo_asset_id  BIGINT REFERENCES brand_assets(id), logo_dark_asset_id BIGINT REFERENCES brand_assets(id), favicon_asset_id BIGINT REFERENCES brand_assets(id),
  login_background_asset_id BIGINT REFERENCES brand_assets(id),
  status         TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  created_by     BIGINT REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_by   BIGINT REFERENCES users(id), published_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX one_published_theme ON themes(target) WHERE status = 'published';
CREATE TABLE theme_history (
  id BIGSERIAL PRIMARY KEY, theme_id BIGINT NOT NULL REFERENCES themes(id), action TEXT NOT NULL, tokens JSONB, by_user BIGINT REFERENCES users(id), at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE company ADD COLUMN app_name TEXT, ADD COLUMN support_phone TEXT, ADD COLUMN support_email TEXT;
-- default published themes = the approved Shree Deshik Infra design (orange / navy)
INSERT INTO themes (name, target, mode, tokens, status, published_at) VALUES
 ('Shree Deshik – default', 'admin', 'light', '{"primary":"#E06C37","secondary":"#0F172A","accent":"#F59E0B","background":"#F6F7FB","surface":"#FFFFFF","text":"#0F172A","muted":"#64748B","success":"#15803D","warning":"#B45309","danger":"#B91C1C","radius":14,"font":"Inter"}', 'published', now()),
 ('Shree Deshik – default', 'employee', 'light', '{"primary":"#E06C37","secondary":"#0F172A","accent":"#F59E0B","background":"#F6F7FB","surface":"#FFFFFF","text":"#0F172A","muted":"#64748B","success":"#15803D","warning":"#B45309","danger":"#B91C1C","radius":14,"font":"Inter"}', 'published', now());
