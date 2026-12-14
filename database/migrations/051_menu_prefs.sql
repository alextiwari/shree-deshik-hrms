-- 051 — each person's hidden menu items (Super Admin / Admin can also set them for others). Only tidies the menu; rights stay.
ALTER TABLE users ADD COLUMN IF NOT EXISTS menu_hidden text[] NOT NULL DEFAULT '{}';
