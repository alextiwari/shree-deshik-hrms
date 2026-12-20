# Project engine – categories, fields, pricing, codes, stacking plan (Batch 1)

Branch `feature/project-engine`. Migration `064_project_engine.sql`. Backend `backend/src/modules/project-engine.ts`,
rules in `backend/src/core/price-engine.ts` and `backend/src/core/field-engine.ts`. Screens in `admin-web/components/ProjectEngine.tsx`.
Tests: `tests/e2e/zzzz-project-engine.test.mjs` (owner's test cases).

## What it adds

| Screen | Path | Who |
|---|---|---|
| Categories & fields | `/projects-hub/categories/` | edit: `project.categories` (Super Admin, Admin, Founder, Director) |
| Stacking plan + unit drawer | `/projects-hub/stacking/` | view: inventory rights; edit: `crm.inventory.manage` |
| Pricing & rate plan (single, bulk, reverse calculator) | `/projects-hub/pricing/` | edit: `crm.inventory.manage`; price goes through `crm.price.approve` |

## Rules that must not be broken

- **`crm_units.rate` is still the unit's base price.** Bookings, charges, cost sheets and reports read it unchanged.
  The engine only decides *how* that number is worked out (`price_mode`, `price_fixed`, `price_rate`, `price_basis`, `price_uom`, `price_components`, `price_formula`).
- **Fixed price is never recalculated from area.** Reverse rates (price ÷ area, any area unit) are information only.
- For rate / hybrid / formula units an area change does **not** change the price silently: the screen shows "price needs update" and someone saves the pricing again (with approval).
- Every price change goes through `priceChange()` – people without `crm.price.approve` create a request. Booked / sold units can be repriced only by approvers. Every result is in `unit_price_history`.
- Bulk pricing previews first; applying is all-or-nothing in one transaction.
- No category name is used in code. Categories, subcategories, fields and show-if rules are rows in `project_categories` / `category_fields`.
  Old projects are linked by their `crm_type` (`legacy_type`).
- Field keys `carpet`, `saleable`, `plot`, `construction` (area) and `config` are kept in the unit's own columns; everything else in `crm_units.attrs`.
  Areas are stored in sq ft; a value typed in another unit is kept in `attrs.__in`.
- A project can hide / rename / require template fields and add its own fields (`project_field_overrides`, `category_fields.project_id`) – the template and other projects are not changed.
- Every save of a category's fields is a version (`category_config_versions`) and can be restored.
- Old unit values outside today's dropdown options are kept; only newly typed values are checked.
- Inventory codes: format in `system_settings.inventory_code`, unique index on `upper(inv_code)`, made under a per-project advisory lock; changing a code by hand needs approve rights and is logged.
- The stacking plan never sends buyer names (inventory may be shown to brokers).

## API (all under `/api/project-engine`)

`GET uoms`, `PUT uoms/:code` · `GET categories`, `POST categories`, `PATCH categories/:id`, `POST categories/:id/duplicate` (`from_project_id` = save a project's setup as a template) ·
`GET|PUT categories/:id/fields`, `PUT projects/:pid/categories/:id/fields` · `GET categories/:id/versions`, `POST categories/:id/versions/:vid/restore` ·
`PATCH projects/:pid/category`, `GET projects/:pid/setup` · `GET|PATCH units/:id` · `POST pricing/preview`, `GET|POST units/:id/pricing`, `POST projects/:pid/pricing/bulk` ·
`GET|PUT code-format`, `POST projects/:pid/codes`, `PATCH units/:id/code` · `GET projects/:pid/stacking`.

## Next (Batch 2)

Phase / tower tables, statuses Reserved / Booking pending / Cancelled / Under approval, project-level extra dropdown options,
cost sheet check with the new pricing (GST not counted twice), JV unit allocation check, Excel import of category fields.

## Batch 1b (also on main)

- Migration `065_unit_handover_fields.sql`: "Sale deed & handover" fields (owner, sale deed status/date/no., sale deed PDF, index copy PDF, gas ID, DGVCL consumer/meter, property tax status/amount, tax receipt, remarks) on Row House, Villa, Duplex, Bungalow and Apartment; existing units get a property type from their category word or the project's type.
- `/projects-hub/unit-data/` Unit details sheet: all units × fields by group, Excel download / upload (preview first; matches unit number, also "1" ↔ "RH-01"; only typed cells change; required fields are checked only for typed cells).
- `POST /project-engine/units/:id/files/:key` uploads a PDF / image into a file field (private CRM file).
- Built-in project template `std-gp-flats` (Sanjan pattern charges: ₹72,000 extras + stamp 4.9%, registration 1%, GST 1%, documentation).
- Hidden menu (☰ in the top bar): big section icons on the left; the current section's pages as tabs on top. Saved per browser (`sdi.menu`).
- Real customer data is never committed: it is uploaded on the live site from Excel files made from the owner's sheets.
