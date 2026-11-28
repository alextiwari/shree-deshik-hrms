-- ============================================================================
-- Shree Deshik Infra HRMS · Migration 0001 · Core, organisation, employees
-- Modules 1, 2, 3, 24 (users/roles/audit). PostgreSQL 14+.
-- ============================================================================
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------- files (selfies, documents, bills – shared by all modules) ----------
CREATE TABLE files (
  id            BIGSERIAL PRIMARY KEY,
  kind          TEXT NOT NULL,                        -- selfie | document | bill | audio | logo ...
  original_name TEXT NOT NULL,
  mime_type     TEXT NOT NULL,
  size_bytes    INT  NOT NULL CHECK (size_bytes >= 0),
  storage_path  TEXT NOT NULL UNIQUE,
  sha256        TEXT NOT NULL,
  uploaded_by   BIGINT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- company & organisation (Module 2) ----------
CREATE TABLE company (
  id         SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),   -- single company row
  name       TEXT NOT NULL,
  tagline    TEXT,
  timezone   TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE departments (
  id               BIGSERIAL PRIMARY KEY,
  name             TEXT NOT NULL UNIQUE,
  parent_id        BIGINT REFERENCES departments(id),
  head_employee_id BIGINT,
  is_active        BOOLEAN NOT NULL DEFAULT true,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE designations (
  id         BIGSERIAL PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE,
  level      INT NOT NULL DEFAULT 0,
  is_active  BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- projects & sites (Module 3) ----------
CREATE TABLE projects (
  id                  BIGSERIAL PRIMARY KEY,
  code                TEXT NOT NULL UNIQUE,
  name                TEXT NOT NULL,
  location            TEXT,
  project_type        TEXT NOT NULL DEFAULT 'Residential',
  status              TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Planning','Active','On hold','Completed')),
  budget              NUMERIC(14,2),
  manager_employee_id BIGINT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE sites (
  id         BIGSERIAL PRIMARY KEY,
  project_id BIGINT REFERENCES projects(id),
  name       TEXT NOT NULL,
  address    TEXT,
  latitude   NUMERIC(9,6) NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude  NUMERIC(9,6) NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  radius_m   INT NOT NULL DEFAULT 200 CHECK (radius_m BETWEEN 10 AND 5000),
  is_active  BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX sites_project_idx ON sites(project_id);

-- ---------- employees (Module 1) ----------
CREATE SEQUENCE employee_code_seq START 1;

CREATE TABLE employees (
  id                   BIGSERIAL PRIMARY KEY,
  code                 TEXT NOT NULL UNIQUE,                 -- SDI-0001 …
  full_name            TEXT NOT NULL,
  mobile               TEXT NOT NULL,
  email                TEXT,
  date_of_birth        DATE,
  gender               TEXT,
  address              TEXT,
  joining_date         DATE NOT NULL,
  employment_type      TEXT NOT NULL DEFAULT 'Permanent'
                       CHECK (employment_type IN ('Permanent','Contract','Part-time','Probation','Daily wage','Intern')),
  status               TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Notice period','Inactive','Exited')),
  department_id        BIGINT REFERENCES departments(id),
  designation_id       BIGINT REFERENCES designations(id),
  reporting_manager_id BIGINT REFERENCES employees(id),
  project_id           BIGINT REFERENCES projects(id),
  site_id              BIGINT REFERENCES sites(id),
  gross_salary         NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (gross_salary >= 0),
  bank_name            TEXT,
  bank_account_enc     TEXT,          -- AES-256-GCM, never returned in clear
  bank_account_last4   TEXT,
  ifsc                 TEXT,
  pan_enc              TEXT,
  emergency_contact    TEXT,
  photo_file_id        BIGINT REFERENCES files(id),
  gps_consent          BOOLEAN NOT NULL DEFAULT false,
  gps_consent_at       TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT employees_not_self_manager CHECK (reporting_manager_id IS NULL OR reporting_manager_id <> id)
);
CREATE INDEX employees_dept_idx ON employees(department_id);
CREATE INDEX employees_manager_idx ON employees(reporting_manager_id);
CREATE INDEX employees_project_idx ON employees(project_id);
CREATE INDEX employees_status_idx ON employees(status);

ALTER TABLE departments ADD CONSTRAINT departments_head_fk FOREIGN KEY (head_employee_id) REFERENCES employees(id);
ALTER TABLE projects ADD CONSTRAINT projects_manager_fk FOREIGN KEY (manager_employee_id) REFERENCES employees(id);

-- transfer / assignment history
CREATE TABLE employee_transfers (
  id             BIGSERIAL PRIMARY KEY,
  employee_id    BIGINT NOT NULL REFERENCES employees(id),
  effective_date DATE NOT NULL,
  changes        JSONB NOT NULL,          -- {field: [from, to]}
  reason         TEXT,
  created_by     BIGINT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX employee_transfers_emp_idx ON employee_transfers(employee_id);

-- ---------- users & roles (Module 24) ----------
CREATE TABLE users (
  id                   BIGSERIAL PRIMARY KEY,
  employee_id          BIGINT UNIQUE REFERENCES employees(id),
  login                TEXT NOT NULL UNIQUE,
  password_hash        TEXT NOT NULL,                       -- argon2id
  role                 TEXT NOT NULL CHECK (role IN ('super_admin','hr_manager','accountant','site_manager','department_head','employee')),
  is_active            BOOLEAN NOT NULL DEFAULT true,
  must_change_password BOOLEAN NOT NULL DEFAULT true,
  failed_attempts      INT NOT NULL DEFAULT 0,
  locked_until         TIMESTAMPTZ,
  last_login_at        TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE files ADD CONSTRAINT files_uploaded_by_fk FOREIGN KEY (uploaded_by) REFERENCES users(id);

-- ---------- audit log (append-only) ----------
CREATE TABLE audit_logs (
  id          BIGSERIAL PRIMARY KEY,
  at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id     BIGINT REFERENCES users(id),
  role        TEXT,
  action      TEXT NOT NULL,
  entity      TEXT NOT NULL,
  entity_id   TEXT,
  before_data JSONB,
  after_data  JSONB,
  ip_address  TEXT
);
CREATE INDEX audit_logs_entity_idx ON audit_logs(entity, entity_id);
CREATE INDEX audit_logs_at_idx ON audit_logs(at DESC);

CREATE OR REPLACE FUNCTION audit_logs_block_change() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'audit_logs is append-only'; END $$ LANGUAGE plpgsql;
CREATE TRIGGER audit_logs_no_update BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_logs FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_block_change();
