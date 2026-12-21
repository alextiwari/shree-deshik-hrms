// Project engine (Batch 1): categories, field builder, pricing modes + reverse rates, area units, inventory codes, stacking plan.
// Follows the owner's test cases: fixed-price villa ₹85 L, 1,170 × ₹2,200, industrial plot 5,000 × ₹1,651, custom category template, mixed-use.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD;
const T = {};
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`;
  let payload; if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(API + path, { method, headers, body: payload }); const txt = await r.text(); let json; try { json = JSON.parse(txt); } catch { json = txt; }
  return { status: r.status, body: json };
}
const ok = (r, msg) => { assert.ok(r.status >= 200 && r.status < 300, `${msg ?? ''} → HTTP ${r.status}: ${JSON.stringify(r.body).slice(0, 500)}`); return r.body; };
const sfx = String(Date.now()).slice(-5);
const cats = {}; let P = {};

async function project(name) {
  const r = ok(await api('admin', 'POST', '/projects-hub', { name: `${name} ${sfx}`, crm_type: 'mixed', for_sale: true }), 'create project');
  return r.id ?? r.project?.id;
}
async function units(pid) { return ok(await api('admin', 'GET', `/crm/inventory/units?project_id=${pid}&all=1&size=2000`)).rows; }

before(async () => {
  assert.ok(PW, 'DEMO_PASSWORD env var required');
  for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', ravi: 'ravi@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW })).token;
  for (const c of ok(await api('admin', 'GET', '/project-engine/categories'))) { cats[c.code] = c; for (const s of c.children ?? []) cats[s.code] = s; }
});

test('default categories exist, are editable, codes are unique, ordinary staff cannot change them', async () => {
  for (const k of ['RES', 'COM', 'IND', 'MIX', 'APT', 'VIL', 'RH', 'SHP', 'IPL']) assert.ok(cats[k], `category ${k}`);
  assert.equal(cats.RH.parent_id, cats.RES.id);
  assert.equal((await api('ravi', 'POST', '/project-engine/categories', { name: 'X', code: 'XX' })).status, 403, 'employee cannot add categories');
  assert.equal((await api('admin', 'POST', '/project-engine/categories', { name: 'Dup', code: 'APT' })).status, 400, 'duplicate code refused');
  ok(await api('admin', 'PATCH', `/project-engine/categories/${cats.MIX.id}`, { description: 'Flats + shops in one project' }));
  assert.equal((await api('admin', 'PATCH', `/project-engine/categories/${cats.RES.id}`, { parent_id: cats.APT.id })).status, 400, 'no loops');
  const uoms = ok(await api('admin', 'GET', '/project-engine/uoms')); assert.ok(uoms.find(u => u.code === 'guntha' && u.to_sqft === 1089));
});

test('TEST 6 – custom category "Premium Duplex Villa" with show-if fields, saved as template, used in two projects independently', async () => {
  const code = `PDV${sfx.slice(-3)}`;
  const fields = [
    { key: 'structure', label: 'Floors', type: 'dropdown', options: ['G+1', 'G+2', 'G+3'], required: true },
    { key: 'plot', label: 'Land area', type: 'area', unit: 'sqft', required: true },
    { key: 'construction', label: 'Construction area', type: 'area', unit: 'sqft', required: true },
    { key: 'third_floor', label: 'Third floor area', type: 'area', show_if: { field: 'structure', op: 'eq', value: 'G+3' }, required: true },
    { key: 'garden_area', label: 'Garden area', type: 'area' },
    { key: 'parking', label: 'Parking', type: 'number', min_value: 0, max_value: 4 },
    { key: 'terrace', label: 'Terrace', type: 'boolean' },
  ];
  assert.equal((await api('admin', 'POST', '/project-engine/categories', { name: 'Bad', code: `BD${sfx.slice(-3)}`, parent_id: cats.RES.id, fields: [{ key: 'a', label: 'A', type: 'dropdown' }] })).status, 400, 'dropdown needs options');
  assert.equal((await api('admin', 'POST', '/project-engine/categories', { name: 'Bad', code: `BE${sfx.slice(-3)}`, parent_id: cats.RES.id, fields: [{ key: 'rate', label: 'Rate', type: 'number' }] })).status, 400, 'reserved key refused');
  const { id } = ok(await api('admin', 'POST', '/project-engine/categories', { name: 'Premium Duplex Villa', code, parent_id: cats.RES.id, unit_word: 'Villa', default_price_mode: 'fixed', fields }));
  cats.PDV = { id, code };
  const pa = await project('Template A'), pb = await project('Template B'); P.pa = pa; P.pb = pb;
  // project B hides "parking" and adds its own "pool" field – project A and the template stay the same
  const fb = ok(await api('admin', 'GET', `/project-engine/categories/${id}/fields?project_id=${pb}`)).fields;
  ok(await api('admin', 'PUT', `/project-engine/projects/${pb}/categories/${id}/fields`, { overrides: [{ field_id: fb.find(f => f.key === 'parking').id, hidden: true }], extra: [{ key: 'pool', label: 'Private pool', type: 'boolean' }] }));
  const fa = ok(await api('admin', 'GET', `/project-engine/categories/${id}/fields?project_id=${pa}`)).fields;
  const fb2 = ok(await api('admin', 'GET', `/project-engine/categories/${id}/fields?project_id=${pb}`)).fields;
  assert.ok(!fa.find(f => f.key === 'parking').hidden && !fa.find(f => f.key === 'pool'), 'project A unchanged');
  assert.ok(fb2.find(f => f.key === 'parking').hidden && fb2.find(f => f.key === 'pool'), 'project B has its own setup');
  const tpl = ok(await api('admin', 'GET', `/project-engine/categories/${id}/fields`)).fields; assert.equal(tpl.length, fields.length, 'template unchanged');

  // a unit: show-if makes "third floor" required only for G+3
  ok(await api('admin', 'POST', `/crm/projects/${pa}/units/generate`, { kind: 'range', from: 1, to: 2, prefix: 'V-', pad: 3, dry_run: false }));
  const [u1] = await units(pa);
  const bad = await api('admin', 'PATCH', `/project-engine/units/${u1.id}`, { category_id: id, values: { structure: 'G+3', plot: 1200, construction: 1850 } });
  assert.equal(bad.status, 400); assert.match(JSON.stringify(bad.body), /Third floor area is required/);
  assert.equal((await api('admin', 'PATCH', `/project-engine/units/${u1.id}`, { category_id: id, values: { structure: 'G+2', plot: 1200, construction: 1850, parking: 9 } })).status, 400, 'max checked');
  ok(await api('admin', 'PATCH', `/project-engine/units/${u1.id}`, { category_id: id, values: { structure: 'G+2', plot: 1200, construction: 1850, garden_area: 2, garden_area__uom: 'guntha', terrace: true } }));
  const d = ok(await api('admin', 'GET', `/project-engine/units/${u1.id}`));
  assert.equal(d.unit.area_sqft, 1200); assert.equal(d.unit.construction_sqft, 1850); assert.equal(d.values.garden_area, 2178, '2 guntha = 2,178 sq ft');
  assert.deepEqual(d.unit.attrs.__in.garden_area, { v: 2, u: 'guntha' }, 'typed value and unit kept');
  // versions + restore
  ok(await api('admin', 'PUT', `/project-engine/categories/${id}/fields`, { fields: fields.slice(0, 3) }));
  const vs = ok(await api('admin', 'GET', `/project-engine/categories/${id}/versions`)); assert.ok(vs.length >= 2);
  ok(await api('admin', 'POST', `/project-engine/categories/${id}/versions/${vs[vs.length - 1].id}/restore`));
  assert.equal(ok(await api('admin', 'GET', `/project-engine/categories/${id}/fields`)).fields.length, fields.length, 'restored');
  // save project B's setup as a new reusable template
  const copy = ok(await api('admin', 'POST', `/project-engine/categories/${id}/duplicate`, { code: `PDX${sfx.slice(-3)}`, name: 'Duplex villa (from B)', from_project_id: pb }));
  const cf = ok(await api('admin', 'GET', `/project-engine/categories/${copy.id}/fields`)).fields;
  assert.ok(cf.find(f => f.key === 'pool') && !cf.find(f => f.key === 'parking'), 'template made from project B');
});

test('TEST 3 – fixed price villa ₹85 L: price never follows area, reverse rates are information only', async () => {
  const pid = P.pa; const [u1] = await units(pid);
  const r = ok(await api('admin', 'POST', `/project-engine/units/${u1.id}/pricing`, { setup: { mode: 'fixed', fixed_price: 8500000 }, reverse_basis: 'plot' }));
  assert.equal(r.new_price, 8500000); assert.equal(r.status, 'applied');
  let p = ok(await api('admin', 'GET', `/project-engine/units/${u1.id}/pricing`));
  assert.equal(p.price, 8500000); assert.equal(p.needs_update, false);
  const land = p.reverse.find(x => x.basis === 'plot').rates.find(x => x.uom === 'sqft').rate, cons = p.reverse.find(x => x.basis === 'construction').rates.find(x => x.uom === 'sqft').rate;
  assert.equal(land, 7083.33); assert.equal(cons, 4594.59);
  // area changes – the fixed price stays ₹85 L
  ok(await api('admin', 'PATCH', `/project-engine/units/${u1.id}`, { values: { construction: 2000 } }));
  p = ok(await api('admin', 'GET', `/project-engine/units/${u1.id}/pricing`)); assert.equal(p.price, 8500000); assert.equal(p.needs_update, false);
  assert.equal(p.reverse.find(x => x.basis === 'construction').rates.find(x => x.uom === 'sqft').rate, 4250);
  // charges are still added separately on top of the base price
  const cs = ok(await api('admin', 'POST', `/crm/projects/${pid}/charges/preview`, { unit_id: u1.id, charges: [{ name: 'GST', calc: 'pct', value: 5, paid_to: 'government' }] }));
  assert.equal(Math.round(JSON.stringify(cs).match(/"amount":(\d+(\.\d+)?)/)[1]), 425000, 'GST 5% of ₹85 L');
  assert.ok(p.history.length >= 1);
});

test('TEST 4 – rate based apartment: 1,170 sq ft × ₹2,200 = ₹25,74,000; area change flags the price, does not change it silently', async () => {
  const pid = await project('Rate tower'); P.rate = pid;
  ok(await api('admin', 'POST', `/crm/projects/${pid}/units/generate`, { kind: 'tower', wings: 'A', floor_from: 1, floor_to: 13, per_floor: 4, types: [{ from: 1, to: 2, config: '2 BHK' }, { from: 3, to: 4, config: '3 BHK' }], dry_run: false }));
  const list = await units(pid); assert.equal(list.length, 52);
  const u = list.find(x => x.label === 'A501');
  ok(await api('admin', 'PATCH', `/project-engine/units/${u.id}`, { category_id: cats.APT.id, values: { config: '3 BHK', carpet: 980, saleable: 1170 } }));
  const r = ok(await api('admin', 'POST', `/project-engine/units/${u.id}/pricing`, { setup: { mode: 'rate', rate: 2200, basis: 'saleable', uom: 'sqft' } }));
  assert.equal(r.new_price, 2574000);
  const pv = ok(await api('admin', 'POST', '/project-engine/pricing/preview', { setup: { mode: 'rate', rate: 23680.6, basis: 'saleable', uom: 'sqm' }, areas: { saleable: 1170 } }));
  assert.ok(Math.abs(pv.price - 2574000) < 50, `per sq m gives the same: ${pv.price}`);
  const ch = ok(await api('admin', 'PATCH', `/project-engine/units/${u.id}`, { values: { saleable: 1200 } }));
  assert.equal(ch.price_needs_update, true);
  const p = ok(await api('admin', 'GET', `/project-engine/units/${u.id}/pricing`)); assert.equal(p.price, 2574000); assert.equal(p.computed, 2640000); assert.equal(p.needs_update, true);
  // bulk: preview first, then apply ₹2,300 on 2 BHK of floors 5–6
  const ids = list.filter(x => x.config === '2 BHK' && [6, 7].includes(x.floor)).map(x => x.id);
  for (const id of ids) ok(await api('admin', 'PATCH', `/project-engine/units/${id}`, { category_id: cats.APT.id, values: { config: '2 BHK', carpet: 640, saleable: 980 } }));
  const dry = ok(await api('admin', 'POST', `/project-engine/projects/${pid}/pricing/bulk`, { unit_ids: ids, setup: { mode: 'rate', rate: 2300, basis: 'saleable' } }));
  assert.equal(dry.dry_run, true); assert.equal(dry.rows.length, 4); assert.equal(dry.total_after, 4 * 980 * 2300);
  assert.equal((await units(pid)).find(x => x.id === ids[0]).rate, null, 'preview changed nothing');
  const done = ok(await api('admin', 'POST', `/project-engine/projects/${pid}/pricing/bulk`, { unit_ids: ids, setup: { mode: 'rate', rate: 2300, basis: 'saleable' }, dry_run: false }));
  assert.equal(done.rows.length, 4); assert.equal((await units(pid)).find(x => x.id === ids[0]).rate, 2254000);
  // a unit without the area is refused, nothing changes
  const noArea = list.find(x => x.label === 'A1301');
  const bad = await api('admin', 'POST', `/project-engine/projects/${pid}/pricing/bulk`, { unit_ids: [ids[0], noArea.id], setup: { mode: 'rate', rate: 9999, basis: 'saleable' }, dry_run: false });
  assert.equal(bad.status, 400); assert.equal((await units(pid)).find(x => x.id === ids[0]).rate, 2254000, 'all or nothing');
});

test('TEST 5 – industrial plot 5,000 sq ft × ₹1,651 + hybrid and formula modes', async () => {
  const pid = await project('Ananta plots'); ok(await api('admin', 'POST', `/crm/projects/${pid}/units/generate`, { kind: 'range', from: 1, to: 3, prefix: 'PL-', dry_run: false }));
  const [a, b, c] = await units(pid);
  ok(await api('admin', 'PATCH', `/project-engine/units/${a.id}`, { category_id: cats.IPL.id, values: { plot: 5000, frontage: 50, depth: 100, road_width: 12 } }));
  assert.equal(ok(await api('admin', 'POST', `/project-engine/units/${a.id}/pricing`, { setup: { mode: 'rate', rate: 1651, basis: 'plot' } })).new_price, 8255000);
  const p = ok(await api('admin', 'GET', `/project-engine/units/${a.id}/pricing`));
  const plot = p.reverse.find(x => x.basis === 'plot'); assert.equal(plot.rates.find(x => x.uom === 'sqft').rate, 1651);
  assert.ok(Math.abs(plot.rates.find(x => x.uom === 'sqm').rate - 17771.2) < 1); assert.ok(plot.rates.find(x => x.uom === 'acre'));
  // hybrid: ₹75 L + ₹5 L extra construction + ₹2 L premium location = ₹82 L
  ok(await api('admin', 'PATCH', `/project-engine/units/${b.id}`, { category_id: cats.IPL.id, values: { plot: 4000 } }));
  assert.equal(ok(await api('admin', 'POST', `/project-engine/units/${b.id}/pricing`, { setup: { mode: 'hybrid', fixed_price: 7500000, components: [{ name: 'Additional construction', kind: 'fixed', value: 500000 }, { name: 'Premium location', kind: 'fixed', value: 200000 }] } })).new_price, 8200000);
  // formula: area × rate + corner premium
  ok(await api('admin', 'PATCH', `/project-engine/units/${c.id}`, { category_id: cats.IPL.id, values: { plot: 2000, corner: true } }));
  assert.equal(ok(await api('admin', 'POST', `/project-engine/units/${c.id}/pricing`, { setup: { mode: 'formula', formula: 'area * rate + corner * 100000', rate: 1500, basis: 'plot' } })).new_price, 3100000);
  assert.equal((await api('admin', 'POST', `/project-engine/units/${c.id}/pricing`, { setup: { mode: 'formula', formula: 'area * rate; drop table' , rate: 1, basis: 'plot' } })).status, 400, 'unsafe formula refused');
  assert.equal((await api('admin', 'POST', `/project-engine/units/${c.id}/pricing`, { setup: { mode: 'fixed', fixed_price: 0 } })).status, 400);
});

test('price change by someone without approve right becomes a request; taking the right away blocks pricing', async () => {
  const pid = P.rate; const u = (await units(pid)).find(x => x.label === 'A101');
  ok(await api('admin', 'PATCH', `/project-engine/units/${u.id}`, { category_id: cats.APT.id, values: { config: '2 BHK', carpet: 640, saleable: 980 } }));
  ok(await api('admin', 'POST', `/project-engine/units/${u.id}/pricing`, { setup: { mode: 'fixed', fixed_price: 2000000 } }));
  // ravi gets inventory manage without price approve
  const users = ok(await api('admin', 'GET', '/users')); const ravi = users.find(x => x.email.startsWith('ravi@'));
  ok(await api('admin', 'PUT', `/users/${ravi.id}/extra-roles`, { role_keys: ['sales_executive'] }));
  ok(await api('admin', 'POST', `/users/${ravi.id}/permissions`, { permission: 'crm.inventory.manage', mode: 'grant', reason: 'test' }));
  T.ravi = ok(await api(null, 'POST', '/auth/login', { email: ravi.email, password: PW })).token;
  const r = ok(await api('ravi', 'POST', `/project-engine/units/${u.id}/pricing`, { setup: { mode: 'fixed', fixed_price: 2100000 }, reason: 'test' }));
  assert.equal(r.status, 'waiting_approval');
  assert.equal((await units(pid)).find(x => x.id === u.id).rate, 2000000, 'price unchanged until approved');
  // booked unit: an executive cannot reprice it at all
  ok(await api('admin', 'PATCH', `/crm/units/${u.id}`, { status: 'blocked' }));
  ok(await api('admin', 'POST', `/users/${ravi.id}/permissions`, { permission: 'crm.inventory.manage', mode: 'inherit' }));
  ok(await api('admin', 'PUT', `/users/${ravi.id}/extra-roles`, { role_keys: [] }));
  T.ravi = ok(await api(null, 'POST', '/auth/login', { email: ravi.email, password: PW })).token;
  assert.equal((await api('ravi', 'POST', `/project-engine/units/${u.id}/pricing`, { setup: { mode: 'fixed', fixed_price: 1 } })).status, 403, 'rights removed');
});

test('old unit data outside today\'s dropdown options never blocks saving other details', async () => {
  const pid = await project('Old data'); ok(await api('admin', 'POST', `/crm/projects/${pid}/units/generate`, { kind: 'tower', wings: 'A', floor_from: 1, floor_to: 1, per_floor: 1, types: [{ from: 1, to: 1, config: '1BHK Smart' }], dry_run: false }));
  const [u] = await units(pid);
  ok(await api('admin', 'PATCH', `/project-engine/units/${u.id}`, { category_id: cats.APT.id, values: { carpet: 527, saleable: 797 } }), 'old "1BHK Smart" kept');
  assert.equal((await api('admin', 'PATCH', `/project-engine/units/${u.id}`, { values: { config: 'Nonsense' } })).status, 400, 'a newly typed value is still checked');
});

test('inventory codes: SDI-<project>-<block>-F<floor>-<unit>, plots SDI-<project>-<cat>-<nnn>, unique, manual change checked', async () => {
  ok(await api('admin', 'PUT', '/project-engine/code-format', { prefix: 'SDI', separator: '-', format: '{prefix}{sep}{project}{sep}{block}{sep}F{floor}{sep}{unit}', plot_format: '{prefix}{sep}{project}{sep}{cat}{sep}{unit}', pad_floor: 2, pad_unit: 2, pad_plot: 3, project_codes: { [P.rate]: `RT${sfx.slice(-2)}` } }));
  const dry = ok(await api('admin', 'POST', `/project-engine/projects/${P.rate}/codes`, {}));
  assert.equal(dry.dry_run, true); assert.equal(dry.count, 52);
  const done = ok(await api('admin', 'POST', `/project-engine/projects/${P.rate}/codes`, { dry_run: false }));
  const a501 = done.rows.find(x => x.label === 'A501'); assert.equal(a501.code, `SDI-RT${sfx.slice(-2)}-A-F05-01`);
  const a1304 = done.rows.find(x => x.label === 'A1304'); assert.equal(a1304.code, `SDI-RT${sfx.slice(-2)}-A-F13-04`);
  assert.equal(new Set(done.rows.map(x => x.code)).size, 52, 'all unique');
  assert.equal(ok(await api('admin', 'POST', `/project-engine/projects/${P.rate}/codes`, { dry_run: false })).count, 0, 'second run makes nothing new');
  const plots = ok(await api('admin', 'POST', `/project-engine/projects/${P.pa}/codes`, { dry_run: false })).rows;
  assert.match(plots[0].code, new RegExp(`^SDI-TA${'.*'}-(PDV|V).*-001$|^SDI-.*-001$`));
  // manual change: duplicate refused
  assert.equal((await api('admin', 'PATCH', `/project-engine/units/${a501.id}/code`, { code: a1304.code })).status, 400);
  ok(await api('admin', 'PATCH', `/project-engine/units/${a501.id}/code`, { code: `SDI-CUSTOM-${sfx}`, reason: 'test' }));
});

test('TEST 1 / 7 – stacking plan groups by block and floor with status counts; no buyer names', async () => {
  const s = ok(await api('admin', 'GET', `/project-engine/projects/${P.rate}/stacking`));
  assert.equal(s.total, 52); assert.equal(s.grid.length, 1); assert.equal(s.grid[0].floors.length, 13); assert.equal(s.grid[0].floors[0].floor, 13, 'top floor first');
  assert.equal(s.counts.available + s.counts.blocked, 52); assert.equal(s.counts.blocked, 1); assert.ok(!JSON.stringify(s).includes('buyer'));
  const loose = ok(await api('admin', 'GET', `/project-engine/projects/${P.pa}/stacking`)); assert.equal(loose.loose.length, 2, 'villas without floors are listed separately');
  assert.equal((await api(null, 'GET', `/project-engine/projects/${P.rate}/stacking`)).status, 401);
});

test('unit details sheet: sale deed & handover fields, Excel upload with preview, PDF upload, Sanjan charges template', async () => {
  const ExcelJS = (await import('exceljs')).default;
  const pid = await project('Handover'); ok(await api('admin', 'POST', `/crm/projects/${pid}/units/generate`, { kind: 'range', from: 1, to: 3, prefix: 'RH-', pad: 2, dry_run: false }));
  const list = await units(pid);
  for (const u of list) ok(await api('admin', 'PATCH', `/project-engine/units/${u.id}`, { category_id: cats.RH.id, values: { config: '3 BHK', structure: 'G+1', plot: 1200, construction: 1850 } }));
  const d = ok(await api('admin', 'GET', `/project-engine/projects/${pid}/unit-data`));
  for (const k of ['owner_name', 'sale_deed_status', 'sale_deed_pdf', 'dgvcl_consumer_no', 'property_tax_amount']) assert.ok(d.fields.find(f => f.key === k), k);
  const xl = await fetch(`${API}/project-engine/projects/${pid}/unit-data/excel`, { headers: { Authorization: `Bearer ${T.admin}` } }); assert.equal(xl.status, 200);
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('S');
  ws.addRow(['Unit No', 'Owner name (as per sale deed)', 'Sale deed', 'Sale deed date', 'DGVCL consumer no.', 'Property tax amount (₹)', 'Property tax']);
  ws.addRow(['1', 'TEST OWNER ONE', 'done', '15/03/2026', '41920000001', 3200, 'Paid']);
  ws.addRow(['RH-02', 'TEST OWNER TWO', 'Pending', '', '', '', 'Maybe']);
  ws.addRow(['99', 'NOBODY', 'Done']);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const send = async dry => { const f = new FormData(); f.append('file', new Blob([buf]), 'h.xlsx'); f.append('dry_run', String(dry)); const r = await fetch(`${API}/project-engine/projects/${pid}/unit-data/import`, { method: 'POST', headers: { Authorization: `Bearer ${T.admin}` }, body: f }); return { status: r.status, body: await r.json() }; };
  const pv = ok(await send(true));
  assert.equal(pv.update, 1); assert.equal(pv.skipped, 2, 'bad dropdown value and unknown unit are skipped');
  assert.match(JSON.stringify(pv.rows), /Maybe/); assert.match(JSON.stringify(pv.rows), /no unit with this number/);
  assert.equal(ok(await api('admin', 'GET', `/project-engine/projects/${pid}/unit-data`)).rows[0].values.owner_name, undefined, 'preview saved nothing');
  ok(await send(false));
  const v = ok(await api('admin', 'GET', `/project-engine/projects/${pid}/unit-data`)).rows.find(r => r.label === 'RH-01').values;
  assert.equal(v.owner_name, 'TEST OWNER ONE'); assert.equal(v.sale_deed_status, 'Done'); assert.equal(v.sale_deed_date, '2026-03-15'); assert.equal(v.property_tax_amount, 3200); assert.equal(v.plot, 1200, 'areas untouched');
  // PDF into the sale deed field
  const pdf = new Blob([Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF')], { type: 'application/pdf' });
  const f = new FormData(); f.append('file', pdf, 'deed.pdf');
  const up = await fetch(`${API}/project-engine/units/${list[0].id}/files/sale_deed_pdf`, { method: 'POST', headers: { Authorization: `Bearer ${T.admin}` }, body: f }); assert.equal(up.status, 201);
  assert.ok(ok(await api('admin', 'GET', `/project-engine/units/${list[0].id}`)).values.sale_deed_pdf);
  const f2 = new FormData(); f2.append('file', pdf, 'x.pdf');
  assert.equal((await fetch(`${API}/project-engine/units/${list[0].id}/files/owner_name`, { method: 'POST', headers: { Authorization: `Bearer ${T.admin}` }, body: f2 })).status, 400, 'not a file field');
  const tpl = ok(await api('admin', 'GET', '/project-templates')).find(t => t.key === 'std-gp-flats'); assert.ok(tpl, 'Sanjan pattern template'); assert.equal(tpl.data.charges.length, 9);
});

test('section reports: every report opens and downloads as Excel; rights are checked', async () => {
  const keys = ['leads_list', 'followups_due', 'visits_list', 'lost_leads', 'inventory_all', 'holds', 'price_list', 'bookings_register', 'cancellations', 'outstanding', 'loan_status', 'handover_status', 'projects_list', 'project_charges',
    'project_summary', 'unsold', 'collection', 'collection_summary', 'upcoming_dues', 'executive', 'associates', 'lead_source', 'unassigned_leads'];
  for (const k of keys) {
    const r = ok(await api('admin', 'GET', `/crm/sales-reports/${k}?from=2020-01-01&to=2030-12-31`), k); assert.ok(Array.isArray(r.rows), k);
    const x = await fetch(`${API}/crm/sales-reports/${k}/excel?from=2020-01-01&to=2030-12-31`, { headers: { Authorization: `Bearer ${T.admin}` } });
    assert.equal(x.status, 200, `${k} excel`); assert.match(x.headers.get('content-type') ?? '', /spreadsheetml/);
  }
  const inv = ok(await api('admin', 'GET', `/crm/sales-reports/inventory_all?project_id=${P.rate}`)); assert.equal(inv.rows.length, 52); assert.ok(inv.rows[0].code);
  assert.equal((await api('ravi', 'GET', '/crm/sales-reports/outstanding')).status, 403, 'an employee without payment rights gets no payment report');
  assert.equal((await api(null, 'GET', '/crm/sales-reports/outstanding/excel')).status, 401);
});
