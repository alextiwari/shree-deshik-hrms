-- 032 — Employee insurance self-service: TPA / cashless helpline on the policy, hospital guide (editable by HR),
-- insurance correction requests through the existing employee requests desk.
ALTER TABLE insurance_policies
  ADD COLUMN IF NOT EXISTS tpa_name text,
  ADD COLUMN IF NOT EXISTS tpa_phone text;

ALTER TABLE complaints DROP CONSTRAINT IF EXISTS complaints_category_check;
ALTER TABLE complaints ADD CONSTRAINT complaints_category_check
  CHECK (category IN ('salary','attendance','safety','behaviour','facility','app','suggestion','insurance','other'));

INSERT INTO system_settings(key, value) VALUES ('insurance_guide', '{
  "hr_name": null, "hr_phone": null,
  "steps_hi": ["अस्पताल जाने से पहले insurance company / TPA की list में अस्पताल (network hospital) देखें।",
               "अस्पताल के insurance desk पर अपना e-card (इस app में) और Aadhaar दिखाएँ और cashless बोलें।",
               "Planned इलाज हो तो 2–3 दिन पहले, emergency हो तो 24 घंटे के अंदर TPA / helpline पर बताएँ।",
               "Discharge के समय सारे bill, report और discharge summary की copy लें।",
               "Cashless न मिले तो bill खुद भरें और 30 दिन के अंदर सारे कागज़ HR को दें – reimbursement claim होगा।",
               "कोई दिक्कत हो तो HR को call करें।"],
  "steps_en": ["Before going, check that the hospital is in the insurer / TPA network list.",
               "At the hospital insurance desk show your e-card (in this app) and Aadhaar and ask for cashless treatment.",
               "Inform the TPA / helpline 2–3 days before a planned treatment, or within 24 hours of an emergency admission.",
               "At discharge, collect copies of all bills, reports and the discharge summary.",
               "If cashless is refused, pay the bill and give all papers to HR within 30 days for a reimbursement claim.",
               "Any problem: call HR."]
}'::jsonb) ON CONFLICT (key) DO NOTHING;
