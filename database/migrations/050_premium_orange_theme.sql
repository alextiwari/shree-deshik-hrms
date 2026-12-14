-- 050 — "Premium Navy & Orange" theme (light + dark): the colour code of the new Sales CRM design (navy sidebar,
-- orange brand accent, green / amber / red for status). Becomes the admin website theme when the company is still on a
-- built-in theme; a theme the company made itself stays active. Switch any time in Branding & Themes.
INSERT INTO themes(name, target, light, dark, default_mode) VALUES ('Premium Navy & Orange', 'admin',
  '{"primary":"#E8611A","primaryText":"#FFFFFF","secondary":"#0F1B2D","accent":"#F59E0B","background":"#F3F4F7","surface":"#FFFFFF","surfaceAlt":"#F7F8FA","text":"#0F1B2D","textMuted":"#5D6779","border":"#E2E6ED","success":"#15803D","warning":"#B45309","danger":"#DC2626","sidebar":"#0F1B2D","sidebarText":"#E7ECF4"}',
  '{"primary":"#F7833A","primaryText":"#1A1208","secondary":"#B9C8E0","accent":"#F59E0B","background":"#0A111D","surface":"#111B2B","surfaceAlt":"#0E1726","text":"#E7ECF4","textMuted":"#97A3B6","border":"#22314A","success":"#4ADE80","warning":"#FBBF24","danger":"#F87171","sidebar":"#070D18","sidebarText":"#D5DCEB"}',
  'light') ON CONFLICT (name) DO NOTHING;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM themes WHERE is_active_admin AND name NOT IN ('Shree Deshik Corporate', 'Premium Navy & Gold', 'Premium Navy & Orange')) THEN
    UPDATE themes SET is_active_admin = false WHERE is_active_admin;
    UPDATE themes SET is_active_admin = true WHERE name = 'Premium Navy & Orange';
  END IF;
END $$;
