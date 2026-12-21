# P0 – Verified-only receipt treatment (audit + fix)

Branch: `sdihrms/complete-real-estate-workflows`. No migration. No production, main, live DB or deployment touched.

## Rule
A receipt counts as **money received** only after Accounts verifies it (`crm_receipts.verified_at IS NOT NULL`).
Unverified receipts stay visible everywhere (lists, statement rows, "being checked" badge) but are not posted
to the books and not added to any "received / collected / paid" total.

Who verifies: anyone with `crm.receipts` (Accounts / admin) – their own entries are verified at once (unchanged);
sales-person entries wait in **Payments → Verify receipts** or are verified by the bank-statement match.

## Audit findings
1. **Accounts auto-sync** (`AccCore.sync`, source `crm_receipts`) posted every receipt, verified or not.
   Sync compares each source row to its posted voucher by `source + source_id` and total; posted vouchers are never edited.
2. ~40 queries summed `crm_receipts` with no verification filter: booking detail / list, statement of account,
   client 360, customer ledger, buyer and partner portals, partner commission on `collection` basis, payment
   schedule allocation (`scheduleOf`), possession due (`bookingDue`), refund and money-transfer limits, TDS register,
   GST split, receivables, ERP dashboard and alerts, project hub, inventory, loan view, incentives, sales reports,
   daily figures and Shree assistant answers.
3. Two insert paths bypassed `insertReceipt` and never set `verified_at`, even for Accounts users:
   booking Excel import (opening receipt) and loan disbursement reconcile.

## Fix (smallest safe change, existing architecture)
- `accounts.ts`: receipts source selects verified receipts only. A voucher that an older build posted for an
  unverified receipt is reversed by the existing "source removed" path (reversal voucher; the original is marked reversed).
  When the receipt is verified the next sync posts it once (idempotent).
- All money totals above add `verified_at IS NOT NULL`. Helpers `verifiedSum / pendingSum` in `crm-lib.ts`
  for totals computed in code.
- Booking detail, bookings list, client 360, customer list, statement of account and collection reports also return
  `pending_verification` (money waiting for Accounts). Statement rows for unverified receipts have `credit: 0`,
  `pending_amount`, `verified: false`. Collection list has a Verified column; its total is verified money.
- Excel opening receipts and loan-disbursement receipts are verified when the user has `crm.receipts`
  (same rule as `insertReceipt`).
- Not changed on purpose: the s.269ST cash check still counts every cash entry (legal limit, safer); receipt lists show all rows.

## Tests
- New `tests/e2e/zzzzzz-p0-verified-receipts.test.mjs`: unverified receipt → no voucher, receivable unchanged, received 0
  in booking/list/statement/client page; verify → posted once, sync idempotent, totals counted; legacy auto-posted
  voucher of an unverified receipt → reversed; refund of unverified money refused. Fails on the old code, passes now.
- `tests/e2e/crm.test.mjs`: expectation updated – a sales person's booking amount now waits for verification.
- Full e2e 182/182, unit tests, backend + admin-web build: pass (local Postgres 16).

## Known limitations / for owner review
- **Live effect after deploy:** receipts entered by sales staff that are still unverified will stop counting as received
  and any vouchers already auto-posted for them will be reversed by the next sync, until Accounts verifies them.
  Ask Accounts to clear Payments → Verify receipts before / right after deploy.
- Existing Excel-imported opening receipts and loan receipts made before this fix may be unverified on live
  (migration 056 only verified receipts that existed then). They will show as "being checked" until verified
  (bulk: Bookings → Bulk edit → receipts filter "Not verified" → Mark verified). No data migration was added on purpose.
- Branch `feature/project-engine` (not merged) has new reports (`bookings_register`, `outstanding`) that also need this
  rule if that work is brought over.
