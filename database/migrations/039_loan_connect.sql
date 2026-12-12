-- 039 — Loan + channel partner (#42): referral link on the loan file, approval of material changes, sanction verification,
-- customer uploads. Existing tables are extended; nothing is rebuilt.
ALTER TABLE loan_files ADD COLUMN IF NOT EXISTS partner_id integer REFERENCES crm_partners(id);
UPDATE loan_files lf SET partner_id=b.partner_id FROM crm_bookings b WHERE b.id=lf.booking_id AND lf.partner_id IS NULL AND b.partner_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS loan_files_partner_idx ON loan_files(partner_id);

ALTER TABLE loan_apps ADD COLUMN IF NOT EXISTS sanction_recorded_by integer REFERENCES users(id);
ALTER TABLE loan_apps ADD COLUMN IF NOT EXISTS sanction_verified_by integer REFERENCES users(id);
ALTER TABLE loan_apps ADD COLUMN IF NOT EXISTS sanction_verified_at timestamptz;
-- sanctions recorded before this change were entered by the loan team: treat them as verified
UPDATE loan_apps SET sanction_verified_at=updated_at WHERE status='sanctioned' AND sanction_verified_at IS NULL;
ALTER TABLE loan_disbursements ADD COLUMN IF NOT EXISTS reconciled_by integer REFERENCES users(id);
ALTER TABLE loan_disbursements ADD COLUMN IF NOT EXISTS reconciled_at timestamptz;

-- material changes by an agent / customer / loan team member wait for a Loan Manager (or Accounts for money received)
CREATE TABLE IF NOT EXISTS loan_change_requests (
  id serial PRIMARY KEY, file_id integer NOT NULL REFERENCES loan_files(id) ON DELETE CASCADE, app_id integer REFERENCES loan_apps(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('mapping','application','customer')), changes jsonb NOT NULL, old_values jsonb NOT NULL, reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  requested_by integer REFERENCES users(id), requested_at timestamptz NOT NULL DEFAULT now(), decided_by integer REFERENCES users(id), decided_at timestamptz, decision_note text
);
CREATE INDEX IF NOT EXISTS loan_change_requests_file_idx ON loan_change_requests(file_id);
ALTER TABLE loan_doc_versions ADD COLUMN IF NOT EXISTS by_customer boolean NOT NULL DEFAULT false;
