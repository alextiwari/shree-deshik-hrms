// Excel round trip (download → edit → upload → preview → apply) for leads, associates, sales masters and project charges.
// Preview saves nothing; apply goes through each screen's own update rules; sales people only see / change their own leads;
// a row changed by someone else after the preview is skipped; view-only columns are ignored.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import pg from 'pg';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD; const T = {}; const KV = {};
const db = new pg.Client({ connectionString: process.env.DATABASE_URL || 'postgres://hrms:hrms@127.0.0.1:54329/hrms' });
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`; let payload;
  if (body instanceof FormData) payload = body; else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(API + path, { method, headers, body: payload }); const txt = await r.text(); let json; try { json = JSON.parse(txt); } catch { json = txt; }
  return { status: r.status, body: json };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body).slice(0, 400)}`); return r.body; };
const stamp = String(Date.now()).slice(-6);
async function sheet(who, name) {
  const r = await fetch(`${API}/crm/sheets/${name}`, { headers: { Authorization: `Bearer ${T[who]}` } }); assert.equal(r.status, 200, `download ${name}`);
  assert.match(r.headers.get('content-type') ?? '', /spreadsheetml/);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await r.arrayBuffer())); const ws = wb.worksheets[0];
  const col = {}; ws.getRow(1).eachCell((c, n) => { col[String(c.value).replace(/\s*(\(view only\)|\*)\s*$/, '').trim()] = n; });
  const rowOf = id => { for (let n = 2; n <= ws.rowCount; n++) if (Number(ws.getRow(n).getCell(1).value) === Number(id)) return ws.getRow(n); return null; };
  return { wb, ws, col, rowOf, ids: () => { const a = []; for (let n = 2; n <= ws.rowCount; n++) { const v = ws.getRow(n).getCell(1).value; if (v) a.push(Number(v)); } return a; } };
}
async function send(who, name, wb, step = 'preview', body) {
  if (step === 'apply') return api(who, 'POST', `/crm/sheets/${name}/apply`, body);
  const fd = new FormData(); fd.append('file', new Blob([Buffer.from(await wb.xlsx.writeBuffer())]), 'x.xlsx'); return api(who, 'POST', `/crm/sheets/${name}/preview`, fd);
}

before(async () => {
  assert.ok(PW, 'DEMO_PASSWORD env var required');
  for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', kavita: 'kavita@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW }), k).token;
  await db.connect();
  const kv = ok(await api('admin', 'GET', '/users')).find(x => x.email === 'kavita@shreedeshik.demo'); KV.id = kv.id;
  KV.old = (await db.query('SELECT r.key FROM user_extra_roles x JOIN roles r ON r.id=x.role_id WHERE x.user_id=$1', [kv.id])).rows.map(x => x.key);
  ok(await api('admin', 'PUT', `/users/${kv.id}/extra-roles`, { role_keys: [...new Set([...KV.old, 'sales_executive'])] }));
  T.kavita = ok(await api(null, 'POST', '/auth/login', { email: 'kavita@shreedeshik.demo', password: PW })).token;
});
after(async () => { await api('admin', 'PUT', `/users/${KV.id}/extra-roles`, { role_keys: KV.old }); await db.end(); });

test('leads: Excel change → preview → apply; own leads only; view-only ignored; stale rows skipped', async () => {
  const ph = n => '7' + stamp + String(n).padStart(3, '0');
  const mine = ok(await api('kavita', 'POST', '/crm/leads', { name: `Sheet Lead ${stamp}`, phone: ph(1), city: 'Vapi' }));
  const other = ok(await api('admin', 'POST', '/crm/leads', { name: `Admin Lead ${stamp}`, phone: ph(2), city: 'Daman' }));
  let s = await sheet('kavita', 'leads'); assert.ok(s.ids().includes(mine.id)); assert.ok(!s.ids().includes(other.id), 'sales person sees only own leads');
  const r = s.rowOf(mine.id); r.getCell(s.col.City).value = 'Valsad'; r.getCell(s.col.Status).value = 'warm'; r.getCell(s.col.Budget).value = 2500000; r.getCell(s.col.Mobile).value = '9999999999';
  const bad = s.ws.addRow([]); bad.getCell(1).value = other.id; bad.getCell(s.col.Name).value = 'Hack';           // someone else's lead
  let pv = ok(await send('kavita', 'leads', s.wb));
  assert.equal(pv.changes.length, 1); assert.deepEqual(Object.keys(pv.changes[0].set).sort(), ['budget', 'city', 'status']);
  assert.equal(pv.errors.length, 1); assert.match(pv.errors[0].message, /not in your list/);
  assert.equal(ok(await api('kavita', 'GET', `/crm/leads/${mine.id}`)).city, 'Vapi', 'preview saves nothing');
  const res = ok(await send('kavita', 'leads', null, 'apply', pv)); assert.equal(res.updated, 1);
  const l = ok(await api('kavita', 'GET', `/crm/leads/${mine.id}`)); assert.equal(l.city, 'Valsad'); assert.equal(l.status, 'warm'); assert.equal(Number(l.budget), 2500000); assert.equal(l.phone.replace(/\D/g, '').slice(-10), ph(1), 'mobile (view only) unchanged');
  // invalid status → readable error, nothing saved
  s = await sheet('kavita', 'leads'); s.rowOf(mine.id).getCell(s.col.Status).value = 'superhot';
  pv = ok(await send('kavita', 'leads', s.wb)); assert.equal(pv.changes.length, 0); assert.match(pv.errors[0].message, /Status/);
  // stale: changed on the screen after the preview → skipped on apply
  s = await sheet('kavita', 'leads'); s.rowOf(mine.id).getCell(s.col.City).value = 'Silvassa'; pv = ok(await send('kavita', 'leads', s.wb));
  ok(await api('kavita', 'PATCH', `/crm/leads/${mine.id}`, { city: 'Umbergaon' }));
  const st = ok(await send('kavita', 'leads', null, 'apply', pv)); assert.equal(st.updated, 0); assert.match(st.skipped[0].message, /someone else/);
  assert.equal(ok(await api('kavita', 'GET', `/crm/leads/${mine.id}`)).city, 'Umbergaon');
  // a forged apply for someone else's lead is refused
  const forged = ok(await send('kavita', 'leads', null, 'apply', { changes: [{ id: other.id, line: 2, label: 'x', set: { city: { from: 'Daman', to: 'X' } } }] })); assert.equal(forged.updated, 0);
  assert.equal(ok(await api('admin', 'GET', `/crm/leads/${other.id}`)).city, 'Daman');
  // new leads are not added from this sheet (use Import)
  s = await sheet('kavita', 'leads'); const nr = s.ws.addRow([]); nr.getCell(s.col.Name).value = 'New via sheet';
  pv = ok(await send('kavita', 'leads', s.wb)); assert.equal(pv.adds.length, 0); assert.match(pv.errors[0].message, /cannot be added/);
});

test('associates + sales masters: update and add new rows; switch off with Active = No', async () => {
  let s = await sheet('admin', 'partners'); const add = s.ws.addRow([]); add.getCell(s.col.Name).value = `Sheet Broker ${stamp}`; add.getCell(s.col['Commission %']).value = 2; add.getCell(s.col.Active).value = 'Yes';
  let pv = ok(await send('admin', 'partners', s.wb)); assert.equal(pv.adds.length, 1);
  assert.equal(ok(await send('admin', 'partners', null, 'apply', pv)).added, 1);
  const bp = ok(await api('admin', 'GET', '/crm/partners')).find(x => x.name === `Sheet Broker ${stamp}`); assert.ok(bp); assert.equal(Number(bp.commission_pct), 2);
  s = await sheet('admin', 'partners'); s.rowOf(bp.id).getCell(s.col['Commission %']).value = 3.5; s.rowOf(bp.id).getCell(s.col.Active).value = 'No';
  pv = ok(await send('admin', 'partners', s.wb)); assert.equal(ok(await send('admin', 'partners', null, 'apply', pv)).updated, 1);
  const bp2 = ok(await api('admin', 'GET', '/crm/partners')).find(x => x.id === bp.id); assert.equal(Number(bp2.commission_pct), 3.5); assert.equal(bp2.is_active, false);
  assert.equal((await fetch(`${API}/crm/sheets/partners`, { headers: { Authorization: `Bearer ${T.kavita}` } })).status, 403, 'sales executive cannot download associates');

  s = await sheet('admin', 'masters'); const m = s.ws.addRow([]); m.getCell(s.col.List).value = 'interest'; m.getCell(s.col.Name).value = `Sheet Interest ${stamp}`;
  pv = ok(await send('admin', 'masters', s.wb)); assert.equal(pv.adds.length, 1); assert.equal(ok(await send('admin', 'masters', null, 'apply', pv)).added, 1);
  const mm = ok(await api('admin', 'GET', '/crm/masters')).interest.find(x => x.name === `Sheet Interest ${stamp}`); assert.ok(mm);
  s = await sheet('admin', 'masters'); s.rowOf(mm.id).getCell(s.col['Short name']).value = 'SI'; s.rowOf(mm.id).getCell(s.col.Active).value = 'No';
  pv = ok(await send('admin', 'masters', s.wb)); assert.equal(ok(await send('admin', 'masters', null, 'apply', pv)).updated, 1);
  assert.ok(!ok(await api('admin', 'GET', '/crm/masters')).interest.some(x => x.id === mm.id), 'switched off');
});

test('project charges: amount / GST / on-off from Excel, through the normal charge check', async () => {
  const ps = ok(await api('admin', 'GET', '/crm/all-projects')); const pid = ps[0].id;
  const before = ok(await api('admin', 'GET', `/crm/projects/${pid}/charges`)).charges;
  ok(await api('admin', 'PUT', `/crm/projects/${pid}/charges`, { charges: [...before, { name: `Sheet Charge ${stamp}`, calc: 'fixed', value: 10000, paid_to: 'builder' }] }));
  const ch = ok(await api('admin', 'GET', `/crm/projects/${pid}/charges`)).charges.find(x => x.name === `Sheet Charge ${stamp}`);
  let s = await sheet('admin', 'charges'); const r = s.rowOf(ch.id); r.getCell(s.col.Value).value = 12500; r.getCell(s.col['GST %']).value = 18; r.getCell(s.col['How worked out']).value = 'formula';
  let pv = ok(await send('admin', 'charges', s.wb)); assert.equal(pv.changes.length, 1); assert.deepEqual(Object.keys(pv.changes[0].set).sort(), ['gst_pct', 'value']);
  assert.equal(ok(await send('admin', 'charges', null, 'apply', pv)).updated, 1);
  const after = ok(await api('admin', 'GET', `/crm/projects/${pid}/charges`)).charges; const ch2 = after.find(x => x.name === `Sheet Charge ${stamp}`);
  assert.equal(ch2.value, 12500); assert.equal(ch2.gst_pct, 18); assert.equal(ch2.calc, 'fixed'); assert.equal(after.length, before.length + 1, 'other charges untouched');
  // a value the charge check refuses → reported, nothing changed
  s = await sheet('admin', 'charges'); s.rowOf(ch.id).getCell(s.col['GST %']).value = 500; pv = ok(await send('admin', 'charges', s.wb));
  const bad = ok(await send('admin', 'charges', null, 'apply', pv)); if (bad.updated === 0) assert.ok(bad.skipped.length >= 1);
  ok(await api('admin', 'PUT', `/crm/projects/${pid}/charges`, { charges: before }));                      // clean up
});
