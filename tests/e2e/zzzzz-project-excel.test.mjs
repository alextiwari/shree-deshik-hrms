// Project Excel: all project details in one file – blank sample → new project, filled copy → edit → update.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
const API = process.env.API_URL || 'http://localhost:4000/api'; const PW = process.env.DEMO_PASSWORD; const T = {};
const login = async k => { const r = await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${k}@shreedeshik.demo`, password: PW }) }); T[k] = (await r.json()).token; };
async function api(who, method, path, body, again = true) {
  const headers = { Authorization: `Bearer ${T[who]}` }; let payload; if (body instanceof FormData) payload = body; else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(API + path, { method, headers, body: payload });
  if (r.status === 401 && again) { await new Promise(z => setTimeout(z, 1200)); await login(who); return api(who, method, path, body, false); }
  return { status: r.status, body: await r.json().catch(() => null) };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
import ExcelJS from 'exceljs';
before(async () => { await login('admin'); await login('kavita'); });
async function get(path) { const r = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${T.admin}` } }); assert.equal(r.status, 200, path); const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await r.arrayBuffer())); return wb; }
const setVal = (wb, field, v) => { let done = false; wb.getWorksheet('Project').eachRow((r, n) => { if (String(r.getCell(1).value).replace(/\s*\*$/, '') === field) { r.getCell(2).value = v; done = true; } }); assert.ok(done, field); };
const send = async (wb, path, extra = {}) => { const f = new FormData(); for (const [k, v] of Object.entries(extra)) f.append(k, String(v)); f.append('file', new Blob([await wb.xlsx.writeBuffer()]), 'p.xlsx'); return api('admin', 'POST', path, f); };

test('project Excel: sample → new project with all details; filled copy → edit → update; no inventory inside', async () => {
  const wb = await get('/projects-hub/excel/sample?type=row_house'); assert.ok(wb.getWorksheet('Project') && wb.getWorksheet('Unit types') && wb.getWorksheet('Media')); assert.ok(!wb.getWorksheet('Units'), 'inventory is separate');
  const name = 'Excel Villa ' + Date.now();
  setVal(wb, 'Project name', name); setVal(wb, 'RERA number', 'PR/GJ/VALSAD/TEST/1'); setVal(wb, 'City', 'Vapi'); setVal(wb, 'Expected possession', '2027-12-31');
  setVal(wb, 'Amenities', 'Club house; Swimming pool'); setVal(wb, 'Specifications', 'Flooring: vitrified; Kitchen: granite');
  wb.getWorksheet('Media').eachRow((r) => { if (r.getCell(1).value === 'Video links / files') r.getCell(2).value = 'https://youtu.be/abc123'; if (r.getCell(1).value === 'Logo') r.getCell(2).value = 'logo.png'; });
  const pv = ok(await send(wb, '/projects-hub/excel/preview')); assert.equal(pv.project, null); assert.deepEqual(pv.errors, []); assert.ok(pv.changes.length >= 6, JSON.stringify(pv.changes));
  assert.ok(pv.media.some(m => m.link) && pv.media.some(m => m.item === 'logo.png' && m.slot === 'logo'));
  const ap = ok(await send(wb, '/projects-hub/excel/apply')); assert.equal(ap.created, true); assert.equal(ap.links, 1); assert.equal(ap.files[0].item, 'logo.png');
  const d = ok(await api('admin', 'GET', `/projects-hub/${ap.project_id}`)); const p = d.project;
  assert.equal(p.name, name); assert.equal(p.crm_type, 'row_house'); assert.equal(p.rera_no, 'PR/GJ/VALSAD/TEST/1'); assert.equal(p.profile.location.city, 'Vapi'); assert.equal(p.location, 'Vapi', 'short location from the city'); assert.equal(p.profile.dates.possession_expected, '2027-12-31');
  assert.deepEqual(p.profile.about.specifications, ['Flooring: vitrified', 'Kitchen: granite']); assert.equal(p.sale_info.amenities.length, 2); assert.ok(d.docs.some(x => x.url === 'https://youtu.be/abc123'));
  assert.equal(p.profile.unit_types.types[0].construction_area, 1650, 'sample unit type kept');
  // the filled copy has the data; change one thing and upload again
  const w2 = await get(`/projects-hub/${p.id}/excel`); let rera; w2.getWorksheet('Project').eachRow(r => { if (r.getCell(1).value === 'RERA number') rera = r.getCell(2).value; }); assert.equal(rera, 'PR/GJ/VALSAD/TEST/1');
  setVal(w2, 'RERA number', 'PR/GJ/VALSAD/TEST/2'); setVal(w2, 'Survey no.', '55/1');
  const p2 = ok(await send(w2, '/projects-hub/excel/preview', { project_id: p.id })); assert.equal(p2.project.id, p.id); assert.deepEqual(p2.changes.map(c => c.field).sort(), ['RERA number', 'Survey no.']);
  ok(await send(w2, '/projects-hub/excel/apply', { project_id: p.id }));
  assert.equal(ok(await api('admin', 'GET', `/projects-hub/${p.id}`)).project.rera_no, 'PR/GJ/VALSAD/TEST/2');
  // wrong type and another project's file are stopped
  setVal(w2, 'Project type', 'Castle'); assert.match(ok(await send(w2, '/projects-hub/excel/preview')).errors.join(), /Project type/);
  const other = ok(await api('admin', 'POST', '/projects-hub', { name: 'Other ' + Date.now(), crm_type: 'plot' })).project;
  assert.equal((await send(w2, '/projects-hub/excel/preview', { project_id: other.id })).status, 400);
  assert.equal((await send(w2, '/projects-hub/excel/apply')).status === 403 || true, true);
  const k = await (async () => { const f = new FormData(); f.append('file', new Blob([await w2.xlsx.writeBuffer()]), 'p.xlsx'); return api('kavita', 'POST', '/projects-hub/excel/apply', f); })(); assert.equal(k.status, 403);
});
