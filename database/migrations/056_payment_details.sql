-- v1.2.x "D": full payment details, cheque register (PDC / deposited / cleared / bounced / failed), company bank accounts
-- with UPI, receipt verification, money moved from a cancelled booking, booking milestones.
ALTER TABLE crm_receipts DROP CONSTRAINT IF EXISTS crm_receipts_mode_check;
ALTER TABLE crm_receipts ADD CONSTRAINT crm_receipts_mode_check CHECK (mode IN ('RTGS','NEFT','IMPS','UPI','Cheque','Cash','Home loan','DD','Card','TDS','Transfer'));

CREATE TABLE IF NOT EXISTS crm_company_accounts (
  id serial PRIMARY KEY,
  label text NOT NULL,                       -- e.g. "HDFC current – Ayodhya Villa"
  bank text,
  last4 text CHECK (last4 IS NULL OR last4 ~ '^[0-9]{4}$'),   -- only the last 4 digits are kept, never the full number
  ifsc text,
  upi_id text CHECK (upi_id IS NULL OR upi_id ~ '^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9.-]{2,64}$'),
  project_id integer REFERENCES projects(id) ON DELETE SET NULL,
  is_default boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE crm_receipts ADD COLUMN IF NOT EXISTS payer_type text CHECK (payer_type IS NULL OR payer_type IN ('buyer','co_applicant','bank_loan','relative','company','other'));
ALTER TABLE crm_receipts ADD COLUMN IF NOT EXISTS payer_name text;
ALTER TABLE crm_receipts ADD COLUMN IF NOT EXISTS payer_bank text;
ALTER TABLE crm_receipts ADD COLUMN IF NOT EXISTS payer_branch text;
ALTER TABLE crm_receipts ADD COLUMN IF NOT EXISTS payer_acc_last4 text CHECK (payer_acc_last4 IS NULL OR payer_acc_last4 ~ '^[0-9]{4}$');
ALTER TABLE crm_receipts ADD COLUMN IF NOT EXISTS instrument_no text;
ALTER TABLE crm_receipts ADD COLUMN IF NOT EXISTS instrument_date date;
ALTER TABLE crm_receipts ADD COLUMN IF NOT EXISTS to_account_id integer REFERENCES crm_company_accounts(id) ON DELETE SET NULL;
ALTER TABLE crm_receipts ADD COLUMN IF NOT EXISTS for_stage text;
ALTER TABLE crm_receipts ADD COLUMN IF NOT EXISTS file_ids integer[];
ALTER TABLE crm_receipts ADD COLUMN IF NOT EXISTS verified_by integer REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE crm_receipts ADD COLUMN IF NOT EXISTS verified_at timestamptz;
-- receipts entered before this change count as checked
UPDATE crm_receipts SET verified_at = created_at WHERE verified_at IS NULL;

CREATE TABLE IF NOT EXISTS crm_cheques (
  id serial PRIMARY KEY,
  booking_id integer NOT NULL REFERENCES crm_bookings(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'cheque' CHECK (kind IN ('cheque','dd','online','upi','card','cash','other')),
  status text NOT NULL CHECK (status IN ('pdc','in_hand','deposited','cleared','bounced','failed','returned','cancelled')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  instrument_no text, instrument_date date,
  payer_type text, payer_name text, payer_bank text, payer_branch text,
  payer_acc_last4 text CHECK (payer_acc_last4 IS NULL OR payer_acc_last4 ~ '^[0-9]{4}$'),
  to_account_id integer REFERENCES crm_company_accounts(id) ON DELETE SET NULL,
  received_on date, deposited_on date, cleared_on date, bounced_on date,
  reason text, bounce_charge numeric(12,2) NOT NULL DEFAULT 0,
  receipt_id integer REFERENCES crm_receipts(id) ON DELETE SET NULL,
  for_stage text, file_ids integer[], note text,
  history jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_cheques_status ON crm_cheques (status, instrument_date);
CREATE INDEX IF NOT EXISTS crm_cheques_booking ON crm_cheques (booking_id);

ALTER TABLE crm_refunds DROP CONSTRAINT IF EXISTS crm_refunds_mode_check;
ALTER TABLE crm_refunds ADD CONSTRAINT crm_refunds_mode_check CHECK (mode IN ('RTGS','NEFT','IMPS','UPI','Cheque','Cash','DD','Transfer'));
ALTER TABLE crm_refunds ADD COLUMN IF NOT EXISTS transfer_booking_id integer REFERENCES crm_bookings(id) ON DELETE SET NULL;

ALTER TABLE crm_bookings ADD COLUMN IF NOT EXISTS agreement_date date;
ALTER TABLE crm_bookings ADD COLUMN IF NOT EXISTS registry_date date;
ALTER TABLE crm_bookings ADD COLUMN IF NOT EXISTS registry_no text;
