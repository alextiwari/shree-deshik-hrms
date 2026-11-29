-- 005: app update policy (Super Admin can make the newest app version mandatory)
INSERT INTO system_settings(key, value) VALUES ('app_update', '{"force_latest": false, "min_build": 0, "notes": ""}') ON CONFLICT (key) DO NOTHING;
