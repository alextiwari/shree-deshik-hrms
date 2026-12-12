-- 046 — "Premium Navy & Gold" theme (light + dark, contrast checked). Used for the admin website when the company is still
-- on the built-in / corporate theme; a theme the company made itself stays active. Switch any time in Branding & Themes.
INSERT INTO themes(name, target, light, dark, default_mode) VALUES ('Premium Navy & Gold', 'admin',
  '{"primary":"#9A7120","primaryText":"#FFFFFF","secondary":"#0B1F3A","accent":"#C9A227","background":"#F5F6F8","surface":"#FFFFFF","surfaceAlt":"#FAF8F2","text":"#111C30","textMuted":"#5A6478","border":"#E4E1D8","success":"#15803D","warning":"#A16207","danger":"#B91C1C","sidebar":"#0B1F3A","sidebarText":"#EDE6D3"}',
  '{"primary":"#D4AF37","primaryText":"#14110A","secondary":"#9DB4E6","accent":"#E3C46B","background":"#070F1E","surface":"#0F1A2E","surfaceAlt":"#14223B","text":"#ECEFF6","textMuted":"#A6B0C6","border":"#22304D","success":"#3FBF7F","warning":"#E8A33A","danger":"#F06A5E","sidebar":"#050B17","sidebarText":"#E7DCC0"}',
  'light') ON CONFLICT (name) DO NOTHING;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM themes WHERE is_active_admin AND name NOT IN ('Shree Deshik Corporate', 'Premium Navy & Gold')) THEN
    UPDATE themes SET is_active_admin = false WHERE is_active_admin;
    UPDATE themes SET is_active_admin = true WHERE name = 'Premium Navy & Gold';
  END IF;
END $$;
