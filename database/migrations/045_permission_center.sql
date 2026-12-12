-- 045 — Permission Center: field-level rights (as ordinary permissions), start date for temporary access, templates,
-- and approval for high-risk rights given by anyone other than the Super Admin.

-- field-level rights go to every role that has the "parent" right today, so nothing changes until the Super Admin switches one off
UPDATE roles SET permissions = permissions || ARRAY['crm.field.contact'] WHERE cardinality(permissions) > 0 AND NOT ('*' = ANY(permissions)) AND NOT ('crm.field.contact' = ANY(permissions)) AND permissions && ARRAY['crm.leads.own','crm.leads.all','crm.telecall','crm.bookings','crm.receipts'];
UPDATE roles SET permissions = permissions || ARRAY['crm.field.price'] WHERE cardinality(permissions) > 0 AND NOT ('*' = ANY(permissions)) AND NOT ('crm.field.price' = ANY(permissions)) AND permissions && ARRAY['crm.bookings'];
UPDATE roles SET permissions = permissions || ARRAY['crm.field.payments'] WHERE cardinality(permissions) > 0 AND NOT ('*' = ANY(permissions)) AND NOT ('crm.field.payments' = ANY(permissions)) AND permissions && ARRAY['crm.bookings','crm.receipts'];
UPDATE roles SET permissions = permissions || ARRAY['crm.field.commission'] WHERE cardinality(permissions) > 0 AND NOT ('*' = ANY(permissions)) AND NOT ('crm.field.commission' = ANY(permissions)) AND permissions && ARRAY['crm.bookings','crm.leads.all'];
UPDATE roles SET permissions = permissions || ARRAY['crm.field.loan'] WHERE cardinality(permissions) > 0 AND NOT ('*' = ANY(permissions)) AND NOT ('crm.field.loan' = ANY(permissions)) AND permissions && ARRAY['crm.bookings','crm.receipts'];
UPDATE roles SET permissions = permissions || ARRAY['crm.export'] WHERE cardinality(permissions) > 0 AND NOT ('*' = ANY(permissions)) AND NOT ('crm.export' = ANY(permissions)) AND permissions && ARRAY['crm.leads.all','crm.receipts'];

-- temporary access: from a date as well as until a date
ALTER TABLE user_permissions ADD COLUMN IF NOT EXISTS starts_at timestamptz;
ALTER TABLE user_permissions ADD COLUMN IF NOT EXISTS note text;

CREATE TABLE IF NOT EXISTS permission_templates (
  id serial PRIMARY KEY, name text NOT NULL UNIQUE, description text, permissions text[] NOT NULL DEFAULT '{}',
  created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);

-- a high-risk right given by someone other than the Super Admin waits here for the Super Admin
CREATE TABLE IF NOT EXISTS permission_change_requests (
  id serial PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('user_permission','role_permissions')), target_id integer NOT NULL,
  payload jsonb NOT NULL, reason text, status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  requested_by integer REFERENCES users(id), requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by integer REFERENCES users(id), decided_at timestamptz, decision_note text
);
CREATE INDEX IF NOT EXISTS permission_change_requests_status ON permission_change_requests(status);
