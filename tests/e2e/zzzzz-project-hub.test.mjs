// Project Command Center: create a project, profile sections (synced to sale_info), units with Jantri agreement value,
// documents library, project payment plans, JV partners / deals / unit-wise ownership (two JV projects stay independent), Excel ownership.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD; const T = {}; let A, B;
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`; let payload;
  if (body instanceof FormData) payload = body; else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(API + path, { method, headers, body: payload }); let json; try { json = await r.json(); } catch { json = null; }
  return { status: r.status, body: json };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const stamp = String(Date.now()).slice(-6);

before(async () => {
  for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', acc: 'accounts@shreedeshik.demo', sunita: 'sunita@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW })).token;
});

test('create projects, profile sections, amenities and RERA flow into sale_info', async () => {
  A = ok(await api('admin', 'POST', '/projects-hub', { name: `Hub Villa ${stamp}`, crm_type: 'row_house', location: 'Namdha, Vapi', subtype: 'Row house', is_jv: true })).project;
  assert.match(A.code, /^PRJ-\d{5}$/); assert.equal(A.is_jv, true);
  assert.equal((await api('admin', 'POST', '/projects-hub', { name: `hub villa ${stamp}` })).status, 400, 'duplicate name');
  B = ok(await api('admin', 'POST', '/projects-hub', { name: `Hub Tower ${stamp}`, crm_type: 'mixed', is_jv: true })).project;
  const p = ok(await api('admin', 'PATCH', `/projects-hub/${A.id}`, { rera_no: 'GJ/VAL/2025/1', profile: { about: { intro: 'Premium row houses' }, developer: { name: 'Shree Deshik Infra' }, location: { address: 'Vapi-Daman ring road' },
    jantri: { rate: 2200, basis: 'construction' }, custom_sections: [{ title: 'Water', fields: [{ label: 'Source', type: 'text', value: 'Borewell' }] }] }, amenities: ['Club house', { name: 'Temple', status: 'done' }] }));
  assert.equal(p.profile.jantri.rate, 2200); assert.equal(p.sale_info.address, 'Vapi-Daman ring road'); assert.equal(p.sale_info.rera, 'GJ/VAL/2025/1'); assert.equal(p.sale_info.amenities.length, 2);
  assert.equal((await api('admin', 'PATCH', `/projects-hub/${A.id}`, { profile: { hacker: {} } })).status, 400, 'unknown section');
  assert.ok(ok(await api('admin', 'GET', '/projects-hub')).some(x => x.id === A.id && x.intro === 'Premium row houses'));
  assert.equal((await api('sunita', 'GET', '/projects-hub')).status, 403);
});

test('units: bulk update construction area, Jantri agreement value = area × rate (unit override wins)', async () => {
  ok(await api('admin', 'POST', `/crm/projects/${A.id}/units/bulk`, { prefix: 'R', from: 1, to: 4, floors: 1, config: '3BHK', area_sqft: 1500, rate: 3000000 }));
  let U = ok(await api('admin', 'GET', `/projects-hub/${A.id}/units`)); assert.equal(U.length, 4);
  ok(await api('admin', 'POST', `/projects-hub/${A.id}/units/update`, { unit_ids: U.map(x => x.id), set: { construction_sqft: 1170 } }));
  ok(await api('admin', 'POST', `/projects-hub/${A.id}/units/update`, { unit_ids: [U[3].id], set: { jantri_rate: 2500 } }));
  U = ok(await api('admin', 'GET', `/projects-hub/${A.id}/units`));
  assert.equal(U[0].agreement.basis, 'construction'); assert.equal(U[0].agreement.value, 2574000, '1170 × 2200');
  assert.equal(U.find(x => x.jantri_rate === 2500).agreement.value, 2925000, 'unit rate overrides');
  const one = ok(await api('admin', 'GET', `/projects-hub/${A.id}`)); assert.equal(one.kpis.total, 4); assert.equal(one.kpis.agreement_value, 2574000 * 3 + 2925000);
});

test('documents library: link, publish, use as brochure only for an uploaded PDF', async () => {
  const d = ok(await api('admin', 'POST', `/projects-hub/${A.id}/docs`, (() => { const f = new FormData(); f.append('category', 'Walkthrough / video'); f.append('url', 'https://youtu.be/abc'); f.append('title', 'Drone'); return f; })()));
  assert.equal(d.url, 'https://youtu.be/abc');
  assert.equal((await api('admin', 'POST', `/projects-hub/docs/${d.id}/use`, { slot: 'brochure' })).status, 400);
  const pdf = new FormData(); pdf.append('category', 'Brochure'); pdf.append('use_as', 'brochure'); pdf.append('file', new Blob([Buffer.from('%PDF-1.4\n%test\n')], { type: 'application/pdf' }), 'b.pdf');
  const b = ok(await api('admin', 'POST', `/projects-hub/${A.id}/docs`, pdf)); assert.ok(b.file_id);
  assert.equal(ok(await api('admin', 'GET', `/projects-hub/${A.id}`)).project.brochure_file_id, b.file_id, 'brochure slot filled → WhatsApp kit uses it');
  ok(await api('admin', 'PATCH', `/projects-hub/docs/${d.id}`, { published: false }));
  ok(await api('admin', 'POST', `/projects-hub/docs/${d.id}/remove`));
  assert.equal(ok(await api('admin', 'GET', `/projects-hub/${A.id}`)).docs.length, 1);
});

test('project payment plan is offered only for its project', async () => {
  ok(await api('admin', 'POST', '/crm/plans', { name: 'Villa 20:80', project_id: A.id, stages: [{ name: 'Booking', pct: 20, when: 'booking' }, { name: 'Possession', pct: 80, when: 'stage' }] }));
  assert.equal((await api('admin', 'POST', '/crm/plans', { name: 'villa 20:80', project_id: A.id, stages: [{ name: 'B', pct: 100, when: 'booking' }] })).status, 400, 'same name twice');
  assert.ok(ok(await api('admin', 'GET', `/crm/plans?project_id=${A.id}`)).some(x => x.name === 'Villa 20:80'));
  assert.ok(!ok(await api('admin', 'GET', `/crm/plans?project_id=${B.id}`)).some(x => x.name === 'Villa 20:80'));
});

test('JV: partners and deal per project, unit-wise ownership, share vs actual, history; projects stay independent', async () => {
  const lo = ok(await api('admin', 'POST', `/projects-hub/${A.id}/partners`, { name: 'Patel Land Owner', kind: 'land_owner', phone: '9800000001' }));
  const bu = ok(await api('admin', 'POST', `/projects-hub/${A.id}/partners`, { name: 'Shree Deshik Infra', kind: 'builder' }));
  const other = ok(await api('admin', 'POST', `/projects-hub/${B.id}/partners`, { name: 'Tower Owner', kind: 'land_owner' }));
  assert.equal((await api('admin', 'POST', `/projects-hub/${A.id}/deals`, { name: 'Bad', status: 'active', shares: [{ partner_id: lo.id, pct: 30 }] })).status, 400, 'active deal must total 100');
  assert.equal((await api('admin', 'POST', `/projects-hub/${A.id}/deals`, { name: 'Wrong project', shares: [{ partner_id: other.id, pct: 40 }] })).status, 400, 'partner of another project');
  const deal = ok(await api('admin', 'POST', `/projects-hub/${A.id}/deals`, { name: 'Main JV', basis: 'units', status: 'active', shares: [{ partner_id: lo.id, pct: 40 }, { partner_id: bu.id, pct: 60 }] }));
  const U = ok(await api('admin', 'GET', `/projects-hub/${A.id}/units`));
  ok(await api('admin', 'POST', `/projects-hub/${A.id}/ownership`, { unit_ids: [U[0].id], kind: 'land_owner', partner_id: lo.id, deal_id: deal.id, reason: 'As per agreement' }));
  ok(await api('admin', 'POST', `/projects-hub/${A.id}/ownership`, { unit_ids: [U[1].id, U[2].id], kind: 'builder', partner_id: bu.id }));
  assert.equal((await api('admin', 'POST', `/projects-hub/${A.id}/ownership`, { unit_ids: [U[3].id], kind: 'land_owner', partner_id: other.id })).status, 400, 'other project partner');
  const j = ok(await api('admin', 'GET', `/projects-hub/${A.id}/jv`));
  const al = j.allocation.find(a => a.deal_id === deal.id); assert.equal(al.shares.find(s => s.partner_id === lo.id).actual_pct, 25); assert.equal(al.shares.find(s => s.partner_id === bu.id).actual_pct, 50);
  assert.equal(j.unallocated, 1); assert.equal(j.history.length, 3);
  const units = ok(await api('admin', 'GET', `/projects-hub/${A.id}/units`)); assert.equal(units.find(x => x.id === U[0].id).owner_name, 'Patel Land Owner'); assert.equal(units.find(x => x.id === U[0].id).status, 'available', 'sales status untouched');
  assert.equal(ok(await api('admin', 'GET', `/projects-hub/${B.id}/jv`)).deals.length, 0, 'project B independent');
  assert.equal((await api('acc', 'GET', `/projects-hub/${A.id}/jv`)).status, 403, 'JV is confidential');
  ok(await api('admin', 'POST', `/projects-hub/deals/${deal.id}/duplicate`));
  assert.ok(ok(await api('admin', 'POST', `/projects-hub/partners/${lo.id}/remove`)).deactivated, 'partner with units is kept, only deactivated');
});

test('inventory Excel: ownership column assigns units to partners (unknown names are reported)', async () => {
  ok(await api('admin', 'POST', `/projects-hub/${B.id}/partners`, { name: 'Ramesh Bhai', kind: 'land_owner' }));
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Inventory');
  ws.addRow(['UNIT NO.', 'CATEGORY', 'TYPE', 'FLOOR', 'SALEABLE AREA (SQ.FT.)', 'JANTRI RATE (₹/SQ.FT.)', 'PRICE (₹)', 'OWNERSHIP / ALLOCATED TO']);
  ws.addRow(['G-01', 'Shop', '', 0, 300, 2500, 2000000, 'Ramesh Bhai']); ws.addRow(['101', 'Flat', '2BHK', 1, 1100, '', 3000000, 'Builder']); ws.addRow(['102', 'Flat', '2BHK', 1, 1100, '', 3000000, 'Somebody Else']);
  const f = new FormData(); f.append('file', new Blob([await wb.xlsx.writeBuffer()]), 'inv.xlsx'); f.append('dry_run', 'false');
  const r = ok(await api('admin', 'POST', `/crm/projects/${B.id}/units/import`, f)); assert.equal(r.added, 3);
  assert.match(r.rows.find(x => x.unit === '102').note, /not a partner/);
  const U = ok(await api('admin', 'GET', `/projects-hub/${B.id}/units`));
  assert.equal(U.find(x => x.label === 'G-01').owner_name, 'Ramesh Bhai'); assert.equal(U.find(x => x.label === 'G-01').rate, 2000000, 'price not taken from the Jantri column');
  assert.equal(U.find(x => x.label === 'G-01').jantri_rate, 2500); assert.equal(U.find(x => x.label === '101').owner_kind, 'builder'); assert.equal(U.find(x => x.label === '102').owner_kind, null);
});

test('JV report: holder totals, deal shares, Excel download, only for JV rights', async () => {
  const r = ok(await api('admin', 'GET', `/projects-hub/${A.id}/jv-report`));
  assert.equal(r.holders.reduce((a, g) => a + g.units, 0), r.total); assert.ok(r.deals.length >= 1 && r.deals[0].shares.every(x => x.partner));
  assert.ok(r.units.every(x => x.holder)); assert.ok(r.holders.some(g => g.agreement_value > 0));
  const x = await fetch(`${API}/projects-hub/${A.id}/jv-report?format=xlsx`, { headers: { Authorization: `Bearer ${T.admin}` } });
  assert.equal(x.status, 200); assert.match(x.headers.get('content-type'), /spreadsheetml/);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await x.arrayBuffer())); assert.deepEqual(wb.worksheets.map(w => w.name), ['Summary', 'Deals', 'Units', 'Partners', 'Ownership changes']);
  assert.equal((await api('acc', 'GET', `/projects-hub/${A.id}/jv-report`)).status, 403);
});
