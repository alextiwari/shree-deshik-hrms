-- 033 — Help number shown under the login form (website + app). Empty = the line is hidden.
INSERT INTO system_settings(key, value) VALUES ('login_support', '{"phone": null}'::jsonb) ON CONFLICT (key) DO NOTHING;
