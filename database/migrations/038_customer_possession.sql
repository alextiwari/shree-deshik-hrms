-- 038 — Customer & booking management (#41): fuller customer profile, bulk-edit audit, possession checklist per project / property
-- type, generated documents with approval, digital handover (keys, meters, snags, customer acknowledgement), document view history.
ALTER TABLE crm_bookings ADD COLUMN IF NOT EXISTS buyer_address text;
ALTER TABLE crm_bookings ADD COLUMN IF NOT EXISTS remarks text;

CREATE TABLE IF NOT EXISTS crm_customer_changes (
  id serial PRIMARY KEY, booking_id integer NOT NULL REFERENCES crm_bookings(id) ON DELETE CASCADE, batch_id text,
  field text NOT NULL, old_value text, new_value text, by_user integer REFERENCES users(id), at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_customer_changes_booking_idx ON crm_customer_changes(booking_id);

-- possession checklist template: per project, optionally per property type (crm_units.category: Flat, Plot, Shop …)
CREATE TABLE IF NOT EXISTS crm_possession_items (
  id serial PRIMARY KEY, project_id integer NOT NULL REFERENCES projects(id) ON DELETE CASCADE, property_type text,
  category text NOT NULL CHECK (category IN ('legal','accounts','handover')), title text NOT NULL,
  requirement text NOT NULL DEFAULT 'optional' CHECK (requirement IN ('required','optional','na')),
  buyer_visible boolean NOT NULL DEFAULT true, seq integer NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_possession_items_project_idx ON crm_possession_items(project_id);
CREATE TABLE IF NOT EXISTS crm_possession_status (
  booking_id integer NOT NULL REFERENCES crm_bookings(id) ON DELETE CASCADE, item_id integer NOT NULL REFERENCES crm_possession_items(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','na')), document_id integer REFERENCES crm_documents(id) ON DELETE SET NULL,
  note text, updated_by integer REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (booking_id, item_id)
);

-- PDFs made from stored data; legal / final financial ones need approval before they are issued
CREATE TABLE IF NOT EXISTS crm_generated_docs (
  id serial PRIMARY KEY, booking_id integer NOT NULL REFERENCES crm_bookings(id) ON DELETE CASCADE, kind text NOT NULL, doc_no text UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','issued','rejected')), needs_approval boolean NOT NULL DEFAULT false,
  requested_by integer REFERENCES users(id), requested_at timestamptz NOT NULL DEFAULT now(), decided_by integer REFERENCES users(id), decided_at timestamptz, reject_reason text,
  issued_on date, file_id uuid REFERENCES files(id), document_id integer REFERENCES crm_documents(id) ON DELETE SET NULL, snapshot jsonb
);
CREATE INDEX IF NOT EXISTS crm_generated_docs_booking_idx ON crm_generated_docs(booking_id);

CREATE TABLE IF NOT EXISTS crm_handover (
  booking_id integer PRIMARY KEY REFERENCES crm_bookings(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started','in_progress','ready','handed_over')),
  keys jsonb NOT NULL DEFAULT '[]', meters jsonb NOT NULL DEFAULT '[]', planned_on date, handed_over_on date, note text,
  customer_ack_at timestamptz, customer_ack_by integer REFERENCES users(id), updated_by integer REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_snags (
  id serial PRIMARY KEY, booking_id integer NOT NULL REFERENCES crm_bookings(id) ON DELETE CASCADE, title text NOT NULL, location text,
  photo_file_id uuid REFERENCES files(id), status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','fixed','closed')), raised_by_customer boolean NOT NULL DEFAULT false,
  created_by integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), fixed_note text, fixed_by integer REFERENCES users(id), fixed_at timestamptz
);
CREATE INDEX IF NOT EXISTS crm_snags_booking_idx ON crm_snags(booking_id);
CREATE TABLE IF NOT EXISTS crm_doc_views (
  id serial PRIMARY KEY, document_id integer REFERENCES crm_documents(id) ON DELETE CASCADE, file_id uuid, user_id integer REFERENCES users(id), at timestamptz NOT NULL DEFAULT now()
);

-- possession / handover work for site staff, legal-document approval for management
UPDATE roles SET permissions = array_append(permissions, 'crm.possession') WHERE key IN ('sales_manager','site_manager','site_engineer') AND cardinality(permissions) > 0 AND NOT ('crm.possession' = ANY(permissions));
UPDATE roles SET permissions = array_append(permissions, 'crm.docs.approve') WHERE key IN ('founder','director') AND cardinality(permissions) > 0 AND NOT ('crm.docs.approve' = ANY(permissions));
