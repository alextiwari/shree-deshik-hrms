-- 031 — Complete employee health insurance premium tracking and insurer contacts.
ALTER TABLE insurance_policies
  ADD COLUMN IF NOT EXISTS premium_due_date date,
  ADD COLUMN IF NOT EXISTS premium_paid_at date,
  ADD COLUMN IF NOT EXISTS premium_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS insurer_contact_name text,
  ADD COLUMN IF NOT EXISTS insurer_contact_phone text,
  ADD COLUMN IF NOT EXISTS insurer_email text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'insurance_policies_premium_status_check'
      AND conrelid = 'insurance_policies'::regclass
  ) THEN
    ALTER TABLE insurance_policies
      ADD CONSTRAINT insurance_policies_premium_status_check
      CHECK (premium_status IN ('pending','paid','not_applicable'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS insurance_policies_premium_due_idx
  ON insurance_policies(premium_due_date)
  WHERE premium_status = 'pending';
