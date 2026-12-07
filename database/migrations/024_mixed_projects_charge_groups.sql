-- Residential + commercial (shops on ground / first floor) projects; charge groups
ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_crm_type_check;
ALTER TABLE projects ADD CONSTRAINT projects_crm_type_check CHECK (crm_type IN ('plot','row_house','apartment','farm_land','commercial','mixed','industrial'));
ALTER TABLE crm_project_charges ADD COLUMN IF NOT EXISTS grp text;
