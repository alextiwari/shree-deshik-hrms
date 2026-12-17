-- Client 3D link (status only). Turn off by clearing the token. Rollback: ALTER TABLE projects DROP COLUMN share3d_token.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS share3d_token text;
CREATE UNIQUE INDEX IF NOT EXISTS projects_share3d_uq ON projects(share3d_token) WHERE share3d_token IS NOT NULL;
