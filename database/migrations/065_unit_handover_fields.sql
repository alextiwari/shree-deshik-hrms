-- 065 "Sale deed & handover" fields for houses and flats (owner, sale deed, index copy, gas, DGVCL, property tax).
-- They are ordinary template fields: each project can hide or rename them; values are filled per unit or from Excel.
WITH f(key, label, type, opts, sort) AS (VALUES
 ('owner_name', 'Owner name (as per sale deed)', 'text', '[]', 101),
 ('sale_deed_status', 'Sale deed', 'dropdown', '["Done","Pending","N/A"]', 102),
 ('sale_deed_date', 'Sale deed date', 'date', '[]', 103),
 ('sale_deed_no', 'Sale deed / document no.', 'text', '[]', 104),
 ('sale_deed_pdf', 'Sale deed PDF', 'file', '[]', 105),
 ('index_copy_pdf', 'Index copy PDF', 'file', '[]', 106),
 ('gas_customer_id', 'Gas connection customer ID', 'text', '[]', 107),
 ('dgvcl_consumer_no', 'DGVCL consumer no.', 'text', '[]', 108),
 ('dgvcl_meter_no', 'DGVCL meter no.', 'text', '[]', 109),
 ('property_tax_status', 'Property tax', 'dropdown', '["Paid","Pending","N/A"]', 110),
 ('property_tax_amount', 'Property tax amount (₹)', 'currency', '[]', 111),
 ('tax_receipt', 'Tax receipt', 'file', '[]', 112),
 ('handover_remarks', 'Remarks', 'textarea', '[]', 113))
INSERT INTO category_fields(category_id, key, label, type, options, grp, sort)
SELECT c.id, f.key, f.label, f.type, f.opts::jsonb, 'Sale deed & handover', f.sort
  FROM f CROSS JOIN project_categories c WHERE upper(c.code) IN ('RH','VIL','DUP','BUN','APT')
ON CONFLICT DO NOTHING;
UPDATE project_categories SET version = version + 1, updated_at = now() WHERE upper(code) IN ('RH','VIL','DUP','BUN','APT');

-- give existing units a property type (only where none is set): from the unit's own category word, else from the project's type
UPDATE crm_units x SET category_id = c.id
  FROM project_categories c
 WHERE x.category_id IS NULL AND c.project_id IS NULL AND upper(c.code) = CASE lower(coalesce(x.category, ''))
   WHEN 'flat' THEN 'APT' WHEN 'shop' THEN 'SHP' WHEN 'office' THEN 'OFF' WHEN 'showroom' THEN 'SHW' WHEN 'row house' THEN 'RH' WHEN 'villa' THEN 'VIL'
   WHEN 'plot' THEN 'RPL' WHEN 'industrial plot' THEN 'IPL' WHEN 'shed' THEN 'SHD' ELSE NULL END;
UPDATE crm_units x SET category_id = p.subcategory_id
  FROM projects p WHERE x.project_id = p.id AND x.category_id IS NULL AND p.subcategory_id IS NOT NULL;
