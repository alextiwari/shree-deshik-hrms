-- 011: seeded company rules were saved with a literal "\n" instead of a line break
UPDATE company_policies SET body = replace(body, '\n', chr(10)) WHERE body LIKE '%\n%';
