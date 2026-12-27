-- 066 Co-operative housing society formation per project (owner's request, Dec 2026).
-- One row per project with the formation checklist, plus one row per unit for the member's paperwork.
-- Nothing here changes bookings, units or money.
CREATE TABLE IF NOT EXISTS project_society (
  project_id   INT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  name         TEXT,
  reg_no       TEXT,
  reg_date     DATE,
  chief_promoter TEXT,
  status       TEXT NOT NULL DEFAULT 'planning',          -- planning | applied | registered | handed_over
  steps        JSONB NOT NULL DEFAULT '{}'::jsonb,         -- { step_key: { done: bool, date: 'YYYY-MM-DD', note: text, by: name } }
  notes        TEXT,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by   INT
);
CREATE TABLE IF NOT EXISTS project_society_members (
  project_id   INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  unit_id      INT NOT NULL REFERENCES crm_units(id) ON DELETE CASCADE,
  form         BOOLEAN NOT NULL DEFAULT false,              -- membership application signed
  share_paid   BOOLEAN NOT NULL DEFAULT false,              -- share money + entrance fee
  deposit_paid BOOLEAN NOT NULL DEFAULT false,              -- maintenance deposit
  bylaws_signed BOOLEAN NOT NULL DEFAULT false,
  kyc          BOOLEAN NOT NULL DEFAULT false,              -- ID / address proof copies received (copies only – numbers are never stored here)
  remark       TEXT,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by   INT,
  PRIMARY KEY (project_id, unit_id)
);
