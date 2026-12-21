# Cloud AI Execution Instructions — SDIHRMS

Owner approval: Work only in the Git branch `sdihrms/complete-real-estate-workflows`. Do not push to `main`, merge, deploy, run production migrations, or modify production data.

Repository: https://github.com/alextiwari/shree-deshik-hrms
Working branch: `sdihrms/complete-real-estate-workflows`

## Read first
1. `HANDOVER.md` — mandatory project rules and owner decisions.
2. `documentation/PROJECT_ENGINE.md` — project categories, fields, pricing and inventory rules.
3. `documentation/SDIHRMS_PRODUCT_BLUEPRINT.md` — target end-to-end product workflow.
4. `documentation/SDIHRMS_INITIAL_GAP_AUDIT.md` — current known coverage and risks.

## Execution rules
- Start by checking out the working branch and inspecting the current branch status.
- Do not overwrite or reset existing user work.
- Do not change existing migration files. Add a new numbered migration only when necessary.
- Do not send Aadhaar, PAN, bank account details, .env values, passwords, tokens or other secrets to any AI service or logs.
- Do not replace working modules or introduce duplicate tables/APIs without proving a gap.
- Follow existing NestJS, Next.js, PostgreSQL and Flutter patterns.
- Every backend endpoint must enforce server-side permissions.
- Add unit/E2E tests for every behaviour change.
- Keep existing pricing semantics: crm_units.rate remains the base price; fixed prices are not recalculated from area.
- Keep Shree assistant rule-based and free; do not add paid AI API calls.
- Preserve English/Hindi/Gujarati translation conventions.
- No production deployment. No release or merge to main.

## First implementation assignment
Complete a focused investigation of receipt verification and downstream financial calculations:
1. Trace accounts auto-sync source comparison, source IDs, voucher reversal and idempotency.
2. Trace every query that totals crm_receipts for customer balances, payment schedules, booking summaries and reports.
3. Add tests proving an unverified receipt is not posted to Accounts and is not counted as verified money received.
4. Implement the smallest safe fix, including reversal of a previously auto-posted voucher if the sync design requires it.
5. Run unit tests, build and E2E tests.
6. Report changed files, migration number (if any), tests and results, known limitations, and exact commit SHA.
7. Stop and request owner review before merge or deployment.

## Then proceed in small vertical slices
After P0 is reviewed, implement project setup wizard and inventory lifecycle by composing existing Project Engine APIs. Next implement lead-to-visit-to-quotation-to-booking workflows, then collections/loan/legal, construction/procurement, post-sales, and Employee Experience Layer. Keep each slice independently testable and reviewable.

## Definition of done
A feature is not complete merely because a page renders. It must work end-to-end with validation, server-side authorization, audit trail, correct state transitions, responsive UI, translations, tests and no regression to existing workflows.
