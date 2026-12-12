-- 036 — HR policies (#38): draft → submitted → approved → active, immutable versions, applicability, languages, restricted content.
ALTER TABLE company_policies ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'general';
ALTER TABLE company_policies ADD COLUMN IF NOT EXISTS body_hi text;
ALTER TABLE company_policies ADD COLUMN IF NOT EXISTS body_gu text;
ALTER TABLE company_policies ADD COLUMN IF NOT EXISTS audience text NOT NULL DEFAULT 'all' CHECK (audience IN ('all','department','site'));
ALTER TABLE company_policies ADD COLUMN IF NOT EXISTS department_ids integer[] NOT NULL DEFAULT '{}';
ALTER TABLE company_policies ADD COLUMN IF NOT EXISTS site_ids integer[] NOT NULL DEFAULT '{}';
ALTER TABLE company_policies ADD COLUMN IF NOT EXISTS restricted_perm text;
ALTER TABLE company_policies ADD COLUMN IF NOT EXISTS effective_date date;
ALTER TABLE company_policies ADD COLUMN IF NOT EXISTS review_date date;
ALTER TABLE company_policies ADD COLUMN IF NOT EXISTS archived_at timestamptz;

CREATE TABLE IF NOT EXISTS policy_versions (
  id serial PRIMARY KEY,
  policy_id integer NOT NULL REFERENCES company_policies(id) ON DELETE CASCADE,
  version integer NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','approved','rejected','active','superseded')),
  title text NOT NULL, body text NOT NULL DEFAULT '', body_hi text, body_gu text,
  category text NOT NULL DEFAULT 'general', kind text NOT NULL DEFAULT 'rule',
  audience text NOT NULL DEFAULT 'all', department_ids integer[] NOT NULL DEFAULT '{}', site_ids integer[] NOT NULL DEFAULT '{}', restricted_perm text,
  require_ack boolean NOT NULL DEFAULT true, file_id uuid REFERENCES files(id),
  effective_date date, review_date date, change_note text,
  created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  submitted_by integer REFERENCES users(id), submitted_at timestamptz,
  decided_by integer REFERENCES users(id), decided_at timestamptz, reject_reason text,
  activated_at timestamptz,
  UNIQUE (policy_id, version)
);

-- existing policies become approved, active version 1 (their current text)
INSERT INTO policy_versions(policy_id, version, status, title, body, kind, require_ack, file_id, created_by, created_at, decided_at, activated_at)
SELECT p.id, p.version, 'active', p.title, p.body, p.kind, p.require_ack, p.file_id, p.created_by, p.created_at, p.updated_at, p.updated_at
FROM company_policies p WHERE NOT EXISTS (SELECT 1 FROM policy_versions v WHERE v.policy_id=p.id);
UPDATE company_policies SET category='attendance' WHERE title='Attendance rules' AND category='general';
UPDATE company_policies SET category='safety' WHERE title='Site safety rules' AND category='general';

-- the 16 company policies as empty drafts: HR writes the text, it is checked by a lawyer / CA, then approved
WITH t(title, category, kind, restricted) AS (VALUES
  ('Employee Code of Conduct','conduct','rule',NULL), ('Attendance and Office Timing','attendance','rule',NULL),
  ('Leave: CL, SL, EL/PL, Comp-Off and LWP','leave','rule',NULL), ('Weekly Off and Festival Holidays','leave','rule',NULL),
  ('Work From Home and Overtime','attendance','rule',NULL), ('Salary, Payroll and Incentives','salary','rule',NULL),
  ('Probation and Confirmation','hr','rule',NULL), ('Discipline and Warning','conduct','rule',NULL),
  ('POSH and Anti-Harassment','posh','rule',NULL), ('Employee Grievance','hr','rule',NULL),
  ('Site Safety and PPE','safety','safety',NULL), ('Company Assets and Vehicle Usage','assets','rule',NULL),
  ('Confidentiality and Data Protection','conduct','rule',NULL), ('Travel, Expense and Reimbursement','expenses','rule',NULL),
  ('Recruitment, Joining and Exit','hr','rule',NULL), ('Employee Health Insurance','insurance','rule',NULL)
), ins AS (
  INSERT INTO company_policies(title, body, kind, category, require_ack, is_active, version)
  SELECT t.title, '', t.kind, t.category, true, false, 0 FROM t WHERE NOT EXISTS (SELECT 1 FROM company_policies p WHERE lower(p.title)=lower(t.title))
  RETURNING id, title, kind, category
)
INSERT INTO policy_versions(policy_id, version, status, title, body, kind, category) SELECT id, 1, 'draft', title, '', kind, category FROM ins;
