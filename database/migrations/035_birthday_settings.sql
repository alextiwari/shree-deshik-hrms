-- 035 — Birthday celebrations (#40): who gets the day-before alert, and whether everyone sees today's birthday card.
INSERT INTO system_settings(key, value) VALUES ('birthdays',
  '{"notify_roles": ["super_admin","admin","founder","director","hr_manager","accountant"], "announce": true}'::jsonb)
ON CONFLICT (key) DO NOTHING;
