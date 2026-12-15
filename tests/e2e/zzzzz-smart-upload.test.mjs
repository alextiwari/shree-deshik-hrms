// Smart inventory upload: every sheet → unit table found, project matched by name, type guessed; import one chosen sheet; units list add (plan photo).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD; const T = {};
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`; let payload;
  if (body instanceof FormData) payload = body; else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(API + path, { method, headers, body: payload }); let json; try { json = await r.json(); } catch { json = null; }
  return { status: r.status, body: json };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const stamp = String(Date.now()).slice(-6);
before(async () => { for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', sunita: 'sunita@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW })).token; });

test('detect project + type per sheet, import a chosen sheet, add units from a list', async () => {
  const known = ok(await api('admin', 'POST', '/projects-hub', { name: `Saffron Greens ${stamp}`, crm_type: 'row_house' })).project;
  const wb = new ExcelJS.Workbook();
  const a = wb.addWorksheet(`Saffron Greens ${stamp}`); a.addRow(['Villa no', 'Type', 'Construction area', 'Jantri rate']); for (let i = 1; i <= 4; i++) a.addRow([`V-${i}`, 'Row house 3BHK', 1170, 2200]);
  const b = wb.addWorksheet('Sheet2'); b.addRow([`Lotus Tower ${stamp}`]); b.addRow([]); b.addRow(['Unit no', 'Category', 'Type', 'Carpet', 'Saleable', 'Floor']);
  b.addRow(['S-1', 'Shop', 'Shop', 200, 260, 0]); b.addRow(['101', 'Flat', '2BHK', 650, 900, 1]); b.addRow(['102', 'Flat', '3BHK', 900, 1250, 1]);
  const c = wb.addWorksheet('Notes'); c.addRow(['Just notes']);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const form = () => { const f = new FormData(); f.append('file', new Blob([buf]), 'inv.xlsx'); return f; };
  const d = ok(await api('admin', 'POST', '/crm/inventory/detect', form())).sheets;
  assert.equal(d.length, 3);
  assert.equal(d[0].project?.id, known.id, 'matched by sheet name'); assert.equal(d[0].suggested_type, 'row_house'); assert.equal(d[0].rows, 4);
  assert.equal(d[1].project, null); assert.equal(d[1].suggested_type, 'mixed'); assert.equal(d[1].suggested_name, `Lotus Tower ${stamp}`); assert.deepEqual(d[1].categories, { Shop: 1, Flat: 2 });
  assert.equal(d[2].usable, false);
  // import only Sheet2 into a new project
  const np = ok(await api('admin', 'POST', '/projects-hub', { name: d[1].suggested_name, crm_type: d[1].suggested_type })).project;
  const f = form(); f.append('dry_run', 'false'); f.append('sheet', 'Sheet2');
  const r = ok(await api('admin', 'POST', `/crm/projects/${np.id}/units/import`, f)); assert.equal(r.added, 3);
  const f2 = form(); f2.append('sheet', 'Nope'); assert.equal((await api('admin', 'POST', `/crm/projects/${np.id}/units/import`, f2)).status, 400);
  // units from plan photo list
  const add = ok(await api('admin', 'POST', `/projects-hub/${np.id}/units/add`, { source: 'ocr', units: [{ label: '201', config: '2 BHK', carpet_sqft: 650, floor: 2 }, { label: '101', carpet_sqft: 1 }] }));
  assert.equal(add.added, 1); assert.deepEqual(add.skipped, ['101']);
  assert.equal((await api('admin', 'POST', `/projects-hub/${np.id}/units/add`, { units: [{ label: 'X', carpet_sqft: -5 }] })).status, 400);
  assert.equal((await api('sunita', 'POST', `/projects-hub/${np.id}/units/add`, { units: [{ label: 'Y' }] })).status, 403);
});
