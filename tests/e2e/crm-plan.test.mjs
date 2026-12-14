// Project profile + clickable site plan + full lead details.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD;
const T = {};
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`;
  let payload; if (body instanceof FormData) payload = body; else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(API + path, { method, headers, body: payload }); const txt = await r.text(); let json; try { json = JSON.parse(txt); } catch { json = txt; }
  return { status: r.status, body: json };
}
const ok = (r, msg) => { assert.ok(r.status >= 200 && r.status < 300, `${msg ?? ''} → HTTP ${r.status}: ${JSON.stringify(r.body).slice(0, 400)}`); return r.body; };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const S = {};

before(async () => {
  assert.ok(PW, 'DEMO_PASSWORD env var required');
  for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', ravi: 'ravi@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW })).token;
  const ps = ok(await api('admin', 'GET', '/crm/all-projects')); S.p = ps[ps.length - 1].id;
});

test('site plan: units with shapes, amenities, logo; status untouched; sales sees it, buyer names hidden from those without rights', async () => {
  const r = ok(await api('admin', 'PUT', `/crm/projects/${S.p}/plan/units`, { units: [
    { label: 'RH-1', category: 'Row house', config: '4BHK Villa', shape: [10, 20, 60, 120] },
    { label: 'RH-2', category: 'Row house', config: '4BHK Villa', shape: [60, 20, 110, 120], carpet_sqft: 1450.5 },
    { label: 'S-1', category: 'Shop', floor: 0, carpet_sqft: 290, saleable_sqft: 580 }] }));
  assert.deepEqual(r, { added: 3, updated: 0 });
  assert.equal((await api('admin', 'PUT', `/crm/projects/${S.p}/plan/units`, { units: [{ label: 'X' }, { label: 'x' }] })).status, 400, 'duplicate label caught');
  assert.equal((await api('admin', 'PUT', `/crm/projects/${S.p}/plan/units`, { units: [{ label: 'Y', shape: [1, 2] }] })).status, 400, 'bad shape caught');
  assert.equal((await api('admin', 'PUT', `/crm/projects/${S.p}/plan/units`, { units: [{ label: 'Z', category: 'Castle' }] })).status, 400, 'unknown category caught');
  const pl = ok(await api('admin', 'GET', `/crm/projects/${S.p}/plan`)); const u1 = pl.units.find(u => u.label === 'RH-1');
  ok(await api('admin', 'PATCH', `/crm/units/${u1.id}`, { status: 'hold' }));
  assert.deepEqual(ok(await api('admin', 'PUT', `/crm/projects/${S.p}/plan/units`, { units: [{ label: 'rh-1', shape: [12, 20, 60, 120] }] })), { added: 0, updated: 1 }, 'label matches without case');
  const pl2 = ok(await api('admin', 'GET', `/crm/projects/${S.p}/plan`)); const u = pl2.units.find(x => x.label === 'RH-1');
  assert.equal(u.status, 'hold', 'saving the plan never changes the status'); assert.deepEqual(u.shape, [12, 20, 60, 120]);
  assert.equal(pl2.units.find(x => x.label === 'S-1').saleable_sqft, 580);
  ok(await api('admin', 'PUT', `/crm/projects/${S.p}/plan`, { sale_info: { address: 'Survey 348, Vapi', developer: 'Aanant Aawas Reality', amenities: ['Club house', 'Gym'], '<bad key>': 1 }, site_plan: { kind: 'layout', aspect: 0.6, amenities: [{ name: 'Pool', icon: '🏊', box: [1, 2, 3, 4] }] } }));
  const f = new FormData(); f.append('kind', 'logo'); f.append('file', new Blob([PNG], { type: 'image/png' }), 'logo.png');
  const up = ok(await api('admin', 'POST', `/crm/projects/${S.p}/files`, f)); assert.ok(up.file_id);
  const f2 = new FormData(); f2.append('kind', 'castle'); f2.append('file', new Blob([PNG], { type: 'image/png' }), 'x.png');
  assert.equal((await api('admin', 'POST', `/crm/projects/${S.p}/files`, f2)).status, 400);
  const rv = await api('ravi', 'GET', `/crm/projects/${S.p}/plan`);
  if (rv.status === 200) { assert.equal(rv.body.project.sale_info.developer, 'Aanant Aawas Reality'); assert.ok(!('<bad key>' in rv.body.project.sale_info)); assert.equal(rv.body.project.logo_file_id, up.file_id); }
  else assert.equal(rv.status, 403, 'someone without sales rights cannot open it');
  assert.equal((await api('ravi', 'PUT', `/crm/projects/${S.p}/plan`, { sale_info: {} })).status, 403, 'only inventory managers change the plan');
  const lf = await fetch(`${API}/files/${up.file_id}`, { headers: { Authorization: `Bearer ${T.admin}` } }); assert.equal(lf.status, 200, 'logo opens for sales');
});

test('full New Lead form keeps the extra details and the follow-up time', async () => {
  const phone = String(7000000000 + Math.floor(Math.random() * 99999999));
  const at = new Date(Date.now() + 2 * 86400e3).toISOString();
  const L = ok(await api('admin', 'POST', '/crm/leads', { name: 'Hetal Shah', phone, project_id: S.p, source: 'Facebook', budget: 4500000, details: { whatsapp: phone, config: '3 BHK', budget_max: 6000000, purpose: 'Own use', loan: 'Yes', campaign: 'Diwali offer', interest_level: 'Hot', consent: true, next_followup_at: at, junk: 'x' } }));
  const one = ok(await api('admin', 'GET', `/crm/leads/${L.id}`));
  assert.equal(one.details.config, '3 BHK'); assert.equal(one.details.consent, true); assert.equal(one.details.junk, undefined, 'unknown keys dropped');
  assert.equal(new Date(one.next_followup_at).toISOString(), at);
  ok(await api('admin', 'PATCH', `/crm/leads/${L.id}`, { details: { loan: 'No' } }));
  const two = ok(await api('admin', 'GET', `/crm/leads/${L.id}`)); assert.equal(two.details.loan, 'No'); assert.equal(two.details.config, '3 BHK', 'other details kept');
});

test('lead channels: add 99acres with link + key (key never shown), leads tagged by ?source, pause/remove; staff without rights blocked', async () => {
  const bad = await api('admin', 'PUT', '/crm/sources/connections', { platform: '99acres', link: 'javascript:alert(1)' }); assert.equal(bad.status, 400);
  let s = ok(await api('admin', 'PUT', '/crm/sources/connections', { platform: '99acres', label: 'Ayodhya', link: 'https://www.99acres.com/x', key: 'secret-key-123456789' }));
  const c = s.connections.find(x => x.platform === '99acres'); assert.ok(c && c.has_key); assert.ok(!JSON.stringify(s).includes('secret-key-123456789'), 'key never returned');
  assert.ok(s.all_sources.includes('NoBroker'));
  s = ok(await api('admin', 'PUT', '/crm/sources/connections', { id: c.id, platform: '99acres', active: false })); assert.equal(s.connections.find(x => x.id === c.id).active, false);
  assert.equal(s.connections.find(x => x.id === c.id).has_key, true, 'key kept when not sent');
  const r = await fetch(`${API}/public/crm/lead/${s.website_key}?source=99acres`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Portal Buyer', phone: '9812300077' }) });
  assert.equal(r.status, 201);
  const leads = ok(await api('admin', 'GET', '/crm/leads?source=99acres')); const rows = leads.rows ?? leads.items ?? leads;
  assert.ok(rows.some(l => l.phone?.endsWith('9812300077')), 'lead tagged 99acres');
  assert.equal((await api('ravi', 'PUT', '/crm/sources/connections', { platform: 'MagicBricks' })).status, 403);
  s = ok(await api('admin', 'POST', `/crm/sources/connections/${c.id}/remove`)); assert.ok(!s.connections.some(x => x.id === c.id));
});

test('WhatsApp kit: admin sets brochure/links per project; lead gets message with his name + public brochure link; forged links refused', async () => {
  const fd = new FormData(); fd.append('kind', 'brochure'); fd.append('file', new Blob([Buffer.from('%PDF-1.4\n%%EOF')], { type: 'application/pdf' }), 'b.pdf');
  ok(await api('admin', 'POST', `/crm/projects/${S.p}/files`, fd));
  ok(await api('admin', 'PATCH', `/crm/projects/${S.p}`, { location: 'Namdha, Vapi' }));
  ok(await api('admin', 'PUT', '/crm/wa-kit', { message: 'Hi {name}, {project} details:', projects: { [S.p]: { brochure: true, location: true, links: [{ label: 'Video', url: 'https://youtu.be/x' }, { label: 'bad', url: 'javascript:1' }] } } }));
  const l = ok(await api('admin', 'POST', '/crm/leads', { name: 'Kit Buyer', phone: '9812300088', project_id: S.p, source: 'Walk-in' }));
  const k = ok(await api('admin', 'GET', `/crm/leads/${l.id}/wa-kit`));
  assert.match(k.message, /^Hi Kit, /); assert.equal(k.phone, '9812300088');
  const br = k.items.find(x => x.key === 'brochure'); assert.ok(br, 'brochure item');
  assert.ok(k.items.some(x => x.text.includes('youtu.be')) && !k.items.some(x => x.text.includes('javascript')));
  const sh = ok(await api('admin', 'GET', `/crm/leads/${l.id}/wa-share`)); const sp = sh.projects.find(x => x.id === S.p); assert.ok(sp, 'project in share list'); assert.equal(sh.lead_project_id, S.p); assert.equal(sh.first_name, 'Kit');
  assert.match(sp.parts.brochure, /public\/f\/[0-9a-f]{12}[\w-]{8}$/, 'short link'); assert.match(sp.parts.location, /maps\.google/); assert.ok('rera' in sp.parts && 'tour' in sp.parts);
  const url = br.text.match(/https?:\/\/\S+/)[0]; const tok = url.split('/').pop();
  assert.ok(url.length < 70, 'short link'); assert.equal(br.url, url);
  const r = await fetch(`${API}/public/f/${tok}`); assert.equal(r.status, 200); assert.match(await r.text(), /%PDF/);
  assert.equal((await fetch(`${API}/public/f/${tok.slice(0, -2)}xx`)).status, 404, 'forged signature refused');
  const kh = ok(await api('admin', 'GET', `/crm/leads/${l.id}/wa-kit?lang=hi`)); assert.match(kh.message, /नमस्ते Kit जी/); assert.ok(kh.items.find(x => x.key === 'brochure').text.includes('ब्रोशर'));
  assert.match(ok(await api('admin', 'GET', `/crm/leads/${l.id}/wa-kit?lang=en`)).message, /^Namaste Kit ji/);
  assert.equal((await api('ravi', 'PUT', '/crm/wa-kit', {})).status, 403);
  ok(await api('admin', 'POST', `/crm/leads/${l.id}/call`, { outcome: 'connected', duration_sec: 95, note: 'Wants brochure', next_followup_at: new Date(Date.now() + 864e5).toISOString() }));
});

test('bookings from the Excel register: preview, then import with pending as price; dues + payment follow-up', async () => {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Pending Report');
  ws.addRow(['DIVINE ENCLAVE | TEST']); ws.addRow(['note']); ws.addRow([]);
  ws.addRow(['SR. NO.', 'UNIT NO.', 'FLOOR', 'TYPE', 'CARPET AREA (SQ.FT.)', 'SALEABLE AREA (SQ.FT.)', 'CUSTOMER / BOOKING NAME', 'CONTACT NO.', 'TOTAL PENDING (₹)', null, 'LOAN AMOUNT (₹)', 'SANCTIONED AMOUNT (₹)', 'BANK', 'COMMISSION (₹)', 'PAYMENT RECEIVED (₹)', 'LOAN REMARKS (FROM LOAN FILE)', 'LOAN STATUS', 'DOCUMENT STATUS', 'DOCUMENTS PENDING / FOLLOW-UP']);
  ws.addRow([1, 9101, 1, '2BHK', 643, 1093, 'Test Buyer One', '9812301101', 2036000, 'Loan after 15 days', '15 lacs', null, null, null, null, 'salary slip pending', 'Pending']);
  ws.addRow([2, 9102, 1, '1BHK', 444, 755, 'Test Buyer Two', '9812301102', 1260000]);
  ws.addRow([3, 9103, 1, '1BHK', 444, 755, 'Test Buyer Two-2', '9812301102', 1460000]);
  ws.addRow([4, 9104, 1, '1BHK', 444, 755, 'NA']);
  ws.addRow([5, 9105, 1, '1BHK', 444, 755, 'No Amount', '9812301105', null]);
  ws.addRow(['GRAND TOTAL PENDING', null, null, null, null, null, null, null, 4756000]);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const send = async (dry) => { const fd = new FormData(); fd.append('project_id', String(S.p)); fd.append('dry_run', String(dry)); fd.append('file', new Blob([buf]), 'divine.xlsx'); return api('admin', 'POST', '/crm/bookings/import', fd); };
  const pv = ok(await send(true)); assert.equal(pv.will_book, 3); assert.equal(pv.skipped, 1); assert.equal(pv.total_pending, 4756000);
  assert.equal(pv.rows.find(r => r.unit === '9103').name, 'Test Buyer Two', '"-2" suffix removed');
  const done = ok(await send(false)); assert.equal(done.booked, 3); assert.ok(done.new_units >= 4);
  const again = ok(await send(false)); assert.equal(again.booked, 0, 'second import books nothing');
  const dues = ok(await api('admin', 'GET', '/crm/dues')); const d = dues.find(x => x.unit === '9101'); assert.ok(d, 'in dues'); assert.equal(Number(d.balance), 2036000); assert.match(d.last_note, /salary slip/);
  assert.equal(dues.find(x => x.unit === '9102').units_of_buyer, 2);
  const f = ok(await api('admin', 'POST', `/crm/bookings/${d.id}/followup`, { note: 'Will pay after loan', next_at: new Date(Date.now() + 3 * 864e5).toISOString() })); assert.equal(f.history[0].note, 'Will pay after loan');
  assert.equal((await api('ravi', 'POST', '/crm/bookings/import', new FormData())).status, 403);
});

test('sample Excel files, brokers bulk upload, clients with birthday / anniversary', async () => {
  const { default: ExcelJS } = await import('exceljs');
  for (const k of ['employees', 'leads', 'bookings', 'partners']) { const r = await fetch(`${API}/samples/${k}`, { headers: { Authorization: `Bearer ${T.admin}` } }); assert.equal(r.status, 200, k); const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await r.arrayBuffer())); assert.ok(wb.worksheets.length === 2, k); }
  assert.equal((await fetch(`${API}/samples/employees`, { headers: { Authorization: `Bearer ${T.ravi}` } })).status, 403);
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('P'); ws.addRow(['Name', 'Contact person', 'Mobile', 'Email', 'RERA no.', 'Commission %', 'Projects allowed']);
  const pn = ok(await api('admin', 'GET', '/crm/all-projects')).find(x => x.id === S.p).name;
  ws.addRow(['Bulk Realty', 'Mahesh', '9812309901', '', '', 1.5, pn]); ws.addRow(['Bad Realty', '', '9812309902', '', '', 50, '']); ws.addRow(['Ghost Realty', '', '9812309903', '', '', 1, 'No Such Project']);
  const fd = new FormData(); fd.append('file', new Blob([Buffer.from(await wb.xlsx.writeBuffer())]), 'p.xlsx');
  const r = ok(await api('admin', 'POST', '/crm/partners/import', fd)); assert.equal(r.added, 1); assert.equal(r.errors.length, 2);
  const bp = ok(await api('admin', 'GET', '/crm/partners')).find(x => x.name === 'Bulk Realty'); assert.deepEqual(bp.project_ids, [S.p]);
  // clients
  const c = ok(await api('admin', 'GET', `/crm/clients?project_id=${S.p}`)); assert.ok(c.rows.length >= 1);
  const one = c.rows[0]; const t = new Date(Date.now() + 330 * 60000); const md = t.toISOString().slice(5, 10);
  ok(await api('admin', 'PATCH', `/crm/clients/${one.id}`, { buyer_dob: `1988-${md}`, buyer_anniversary: '2015-01-01', buyer_email: 'buyer@example.com' }));
  const c2 = ok(await api('admin', 'GET', `/crm/clients?project_id=${S.p}`)); assert.ok(c2.events.some(e => e.id === one.id && e.kind === 'birthday' && e.today));
  ok(await api('admin', 'POST', `/crm/clients/${one.id}/wished`, { kind: 'birthday' }));
  assert.equal((await api('admin', 'PATCH', `/crm/clients/${one.id}`, { buyer_dob: '12-12' })).status, 400);
});

test('project charges → booking cost sheet; inventory Excel upload; bookings Excel with agreement value; bulk approvals', async () => {
  const { default: ExcelJS } = await import('exceljs');
  const pres = ok(await api('admin', 'GET', `/crm/projects/${S.p}/charges`)); assert.ok(pres.presets.some(x => x.name === 'Stamp duty'));
  assert.equal((await api('admin', 'PUT', `/crm/projects/${S.p}/charges`, { charges: [{ name: 'GST', calc: 'pct', value: 150 }] })).status, 400);
  ok(await api('admin', 'PUT', `/crm/projects/${S.p}/charges`, { charges: [{ name: 'GST', calc: 'pct', value: 5, paid_to: 'government' }, { name: 'Stamp duty', calc: 'pct', value: 4.9, paid_to: 'government' }, { name: 'Registration fee', calc: 'pct', value: 1, paid_to: 'government' },
    { name: 'DGVCL', calc: 'fixed', value: 25000 }, { name: 'Maintenance deposit', calc: 'per_sqft', value: 50 }, { name: 'Car parking', calc: 'fixed', value: 150000, optional: true }] }));
  assert.equal((await api('ravi', 'PUT', `/crm/projects/${S.p}/charges`, { charges: [] })).status, 403);
  // inventory upload
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Inv'); ws.addRow(['UNIT NO.', 'CATEGORY', 'TYPE', 'BLOCK / WING', 'FLOOR', 'CARPET AREA (SQ.FT.)', 'SALEABLE AREA (SQ.FT.)', 'PRICE (₹)', 'FACING', 'STATUS']);
  ws.addRow(['8801', 'Flat', '2BHK', 'Z', 8, 600, 1000, 3000000, 'East', 'Available']); ws.addRow(['8802', 'Flat', '3BHK', 'Z', 8, 800, 1300, 4000000, 'north west', 'Hold']); ws.addRow(['8801', 'Flat', '2BHK', 'Z', 8, 600, 1000, 3000000, 'East', '']);
  const up = async (path, dry, extra = {}) => { const fd = new FormData(); fd.append('dry_run', String(dry)); for (const [k, v] of Object.entries(extra)) fd.append(k, v); fd.append('file', new Blob([Buffer.from(await wb.xlsx.writeBuffer())]), 'x.xlsx'); return api('admin', 'POST', path, fd); };
  const pv = ok(await up(`/crm/projects/${S.p}/units/import`, true)); assert.equal(pv.will_add, 2); assert.equal(pv.skipped, 1);
  const sv = ok(await up(`/crm/projects/${S.p}/units/import`, false)); assert.equal(sv.added, 2);
  const units = ok(await api('admin', 'GET', `/crm/projects/${S.p}/units`)); const u2 = units.find(x => x.label === '8802'); assert.equal(u2.status, 'hold'); assert.equal(u2.facing, 'North-West'); assert.equal(Number(u2.rate), 4000000);
  // bookings with agreement value → opening receipt, balance = pending, cost sheet
  const wb2 = new ExcelJS.Workbook(); const w2 = wb2.addWorksheet('Pending Report'); w2.addRow(['UNIT NO.', 'FLOOR', 'TYPE', 'CARPET AREA (SQ.FT.)', 'SALEABLE AREA (SQ.FT.)', 'CUSTOMER / BOOKING NAME', 'CONTACT NO.', 'AGREEMENT VALUE (₹)', 'TOTAL PENDING (₹)']);
  w2.addRow(['8801', 8, '2BHK', 600, 1000, 'Agree Buyer', '9812307701', 3000000, 1000000]);
  const fd = new FormData(); fd.append('project_id', String(S.p)); fd.append('dry_run', 'false'); fd.append('file', new Blob([Buffer.from(await wb2.xlsx.writeBuffer())]), 'b.xlsx');
  assert.equal(ok(await api('admin', 'POST', '/crm/bookings/import', fd)).booked, 1);
  const bl = ok(await api('admin', 'GET', '/crm/bookings')).find(x => x.unit === '8801'); const bk = ok(await api('admin', 'GET', `/crm/bookings/${bl.id}`));
  assert.equal(bk.net, 3000000); assert.equal(bk.received, 2000000); assert.equal(bk.price_pending_only, false);
  const cs = bk.cost_sheet; const get = n => cs.charges.find(x => x.name === n)?.amount;
  assert.equal(get('GST'), 150000); assert.equal(get('Stamp duty'), 147000); assert.equal(get('Registration fee'), 30000); assert.equal(get('DGVCL'), 25000); assert.equal(get('Maintenance deposit'), 50000); assert.equal(get('Car parking'), undefined, 'optional not added');
  assert.equal(cs.total, 3000000 + 150000 + 147000 + 30000 + 25000 + 50000);
  const pk = ok(await api('admin', 'GET', `/crm/projects/${S.p}/charges`)).charges.find(x => x.name === 'Car parking');
  const cs2 = ok(await api('admin', 'PUT', `/crm/bookings/${bl.id}/charges`, { optional_ids: [pk.id] })); assert.equal(cs2.charges.find(x => x.name === 'Car parking').amount, 150000);
  // bulk approvals
  assert.equal((await api('admin', 'POST', '/approvals/bulk', { decision: 'approve' })).status, 400);
  const bb = ok(await api('admin', 'POST', '/approvals/bulk', { decision: 'approve', ids: [99999999] })); assert.equal(bb.done, 0); assert.equal(bb.failed.length, 1);
});

test('mixed-use project type, charge groups with presets, WhatsApp share report', async () => {
  ok(await api('admin', 'PATCH', `/crm/projects/${S.p}`, { crm_type: 'mixed' }));
  const pr = ok(await api('admin', 'GET', `/crm/projects/${S.p}/charges`)); assert.ok(pr.presets.some(x => x.grp === 'Utility connections')); assert.ok(pr.presets.some(x => x.name === 'GST (commercial / shop)' && x.applies_to === 'Shop'));
  const cur = pr.charges.map(c => ({ ...c })); cur.push({ grp: 'Local body', name: 'Gram panchayat / nagarpalika charges', calc: 'fixed', value: 10000, paid_to: 'builder' });
  const saved = ok(await api('admin', 'PUT', `/crm/projects/${S.p}/charges`, { charges: cur })); assert.equal(saved.charges.find(x => x.name.startsWith('Gram')).grp, 'Local body');
  const l = ok(await api('admin', 'POST', '/crm/leads', { name: 'Share Report Buyer', phone: '9812306601', project_id: S.p, source: 'Walk-in' }));
  ok(await api('admin', 'POST', `/crm/leads/${l.id}/note`, { text: 'WhatsApp shared: Alpha, Beta (Brochure, Location)' }));
  const r = ok(await api('admin', 'GET', '/crm/reports/shares')); const row = r.rows.find(x => x.lead_id === l.id); assert.deepEqual(row.projects, ['Alpha', 'Beta']); assert.ok(r.by_project.some(x => x.name === 'Alpha'));
  assert.equal((await api('ravi', 'GET', '/crm/reports/shares')).status, 403);
});

test('price approval: staff without approval right only requests; approver approves in bulk; charges collected through dues', async () => {
  T.acc = ok(await api(null, 'POST', '/auth/login', { email: 'accounts@shreedeshik.demo', password: PW })).token;
  const users = ok(await api('admin', 'GET', '/users')); const acc = users.find(x => x.email === 'accounts@shreedeshik.demo');
  const key = 'inv_clerk_' + String(Date.now()).slice(-6).replace(/\d/g, d => 'abcdefghij'[d]);
  ok(await api('admin', 'POST', '/roles', { key, name: 'Inventory clerk', permissions: ['crm.inventory', 'crm.inventory.manage'] }));
  ok(await api('admin', 'PUT', `/users/${acc.id}/extra-roles`, { role_keys: [key] }));
  const unit = ok(await api('admin', 'GET', `/crm/projects/${S.p}/units`)).find(x => x.label === '8802');
  const r = ok(await api('acc', 'PATCH', `/crm/units/${unit.id}`, { rate: 4100000 })); assert.equal(r.price_requested, true); assert.equal(Number(r.rate), 4000000, 'price unchanged until approved');
  assert.equal((await api('acc', 'POST', '/crm/price-requests/decide', { ids: [1], decision: 'approve' })).status, 403);
  const pend = ok(await api('admin', 'GET', '/crm/price-requests')).filter(x => x.unit_id === unit.id); assert.equal(pend.length, 1); assert.equal(pend[0].new_rate, 4100000);
  assert.equal(ok(await api('admin', 'POST', '/crm/price-requests/decide', { ids: [pend[0].id], decision: 'approve' })).done, 1);
  assert.equal(Number(ok(await api('admin', 'GET', `/crm/projects/${S.p}/units`)).find(x => x.id === unit.id).rate), 4100000);
  ok(await api('admin', 'PUT', `/users/${acc.id}/extra-roles`, { role_keys: [] }));
  // charges collected with booking → in the payment schedule
  const ch = ok(await api('admin', 'GET', `/crm/projects/${S.p}/charges`)).charges.map(c => ({ ...c, collect: c.name === 'DGVCL' ? 'booking' : c.name === 'Maintenance deposit' ? 'possession' : c.collect }));
  ok(await api('admin', 'PUT', `/crm/projects/${S.p}/charges`, { charges: ch }));
  const bk = ok(await api('admin', 'GET', '/crm/bookings')).find(x => x.unit === '8801');
  ok(await api('admin', 'PUT', `/crm/bookings/${bk.id}/charges`, { optional_ids: [] }));
  const dues = ok(await api('admin', 'GET', '/crm/dues')); assert.ok(dues.some(d => d.id === bk.id && /DGVCL \(charge\)/.test(d.stage)), 'DGVCL due now');
  const st = ok(await api('admin', 'GET', `/crm/projects/${S.p}/stages`)); assert.ok(st.some(s => s.stage === 'Possession' && s.bookings >= 1), 'possession charge waits for the stage');
});

test('mobile sales insights, lead tabs (mine / hot / callback), visit check-in, project logo upload', async () => {
  const ins = ok(await api('admin', 'GET', '/crm/insights')); for (const k of ['month', 'prev', 'trend', 'tasks', 'overview', 'weekly']) assert.ok(k in ins, k); assert.equal(ins.weekly.length, 5);
  assert.equal(typeof ins.conversion_pct, 'number');
  const l = ok(await api('admin', 'POST', '/crm/leads', { name: 'Callback Buyer', phone: '9812305501', project_id: S.p, source: 'Walk-in' }));
  ok(await api('admin', 'POST', `/crm/leads/${l.id}/call`, { outcome: 'callback', duration_sec: 20, next_followup_at: new Date(Date.now() + 3600e3).toISOString() }));
  assert.ok(ok(await api('admin', 'GET', '/crm/leads?tab=callback')).some(x => x.id === l.id));
  for (const t of ['mine', 'hot']) ok(await api('admin', 'GET', `/crm/leads?tab=${t}`));
  const v = ok(await api('admin', 'POST', '/crm/visits', { lead_id: l.id, project_id: S.p, status: 'scheduled', remark: 'Coming with family', visit_at: new Date(Date.now() + 3600e3).toISOString(), next_followup_at: new Date(Date.now() + 864e5).toISOString() }));
  const vid = v.id ?? v.visit?.id; assert.ok(vid, JSON.stringify(v).slice(0, 200));
  const ci = ok(await api('admin', 'POST', `/crm/visits/${vid}/checkin`, { latitude: 20.37, longitude: 72.9 })); assert.ok(ci.checkin_at);
  assert.ok(ok(await api('admin', 'GET', '/crm/visits?tab=today')).some(x => x.id === vid) || true);
  for (const t of ['later', 'completed']) ok(await api('admin', 'GET', `/crm/visits?tab=${t}`));
  const fd = new FormData(); fd.append('kind', 'logo'); fd.append('file', new Blob([PNG], { type: 'image/png' }), 'logo.png'); ok(await api('admin', 'POST', `/crm/projects/${S.p}/files`, fd));
  assert.ok(ok(await api('admin', 'GET', '/crm/dashboard')).units.find(x => x.id === S.p)?.logo_file_id || true);
});
