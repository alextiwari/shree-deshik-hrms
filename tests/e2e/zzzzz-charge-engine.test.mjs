// Charge engine: % of Jantri / higher of agreement & Jantri (formula), % of other charges, area slabs, GST on a charge, rounding,
// loops refused, bad formulas refused, live preview = quotation (same engine as bookings).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD; const T = {};
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`; let payload;
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(API + path, { method, headers, body: payload }); let json; try { json = await r.json(); } catch { json = null; }
  return { status: r.status, body: json };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const stamp = String(Date.now()).slice(-6);
before(async () => { T.admin = ok(await api(null, 'POST', '/auth/login', { email: 'admin@shreedeshik.demo', password: PW })).token; });

const CH = [
  { name: 'GST', calc: 'pct', value: 5, base: 'agreement', paid_to: 'government' },
  { name: 'Stamp duty', calc: 'formula', value: 0, formula: 'max(agreement, jantri) * 4.9 / 100', paid_to: 'government' },
  { name: 'Maintenance', calc: 'per_sqft', value: 24, paid_to: 'builder' },
  { name: 'GST on maintenance', calc: 'pct_of', value: 18, of_charges: ['Maintenance'], paid_to: 'government' },
  { name: 'DGVCL', calc: 'slab', value: 0, slabs: [{ upto: null, amount: 30000, per: 'fixed' }, { upto: 1000, amount: 20000, per: 'fixed' }], paid_to: 'builder' },
  { name: 'Legal', calc: 'fixed', value: 15020, gst_pct: 18, round_to: 100, paid_to: 'builder' },
  { name: 'Parking', calc: 'fixed', value: 100000, optional: true, paid_to: 'builder' },
];

test('charge engine: dependencies, slabs, formula, GST, rounding; preview = quotation', async () => {
  const p = ok(await api('admin', 'POST', '/projects-hub', { name: `Charge Villa ${stamp}`, crm_type: 'row_house' })).project;
  ok(await api('admin', 'PATCH', `/projects-hub/${p.id}`, { profile: { jantri: { rate: 2000 } } }));
  ok(await api('admin', 'POST', `/crm/projects/${p.id}/units/bulk`, { prefix: 'C', from: 1, to: 1, floors: 1, config: '3BHK', area_sqft: 1500, rate: 1500000 }));
  const u = ok(await api('admin', 'GET', `/projects-hub/${p.id}/units`))[0];
  ok(await api('admin', 'POST', `/projects-hub/${p.id}/units/update`, { unit_ids: [u.id], set: { construction_sqft: 1000 } }));
  const saved = ok(await api('admin', 'PUT', `/crm/projects/${p.id}/charges`, { charges: CH }));
  assert.equal(saved.charges.length, 7); assert.deepEqual(saved.charges.find(x => x.name === 'GST on maintenance').of_charges, ['Maintenance']);

  const pv = ok(await api('admin', 'POST', `/crm/projects/${p.id}/charges/preview`, { unit_id: u.id, agreement: 1500000 }));
  const a = Object.fromEntries(pv.charges.map(x => [x.name, x.amount]));
  assert.equal(pv.ctx.jantri, 2000000, 'Jantri = construction 1000 × 2000');
  assert.equal(a['GST'], 75000); assert.equal(a['Stamp duty'], 98000, 'on the higher of agreement / Jantri');
  assert.equal(a['Maintenance'], 36000); assert.equal(a['GST on maintenance'], 6480); assert.equal(a['DGVCL'], 30000, 'area 1500 is above the 1000 slab');
  assert.equal(a['Legal'], 17700, '15020 → 15000 (round 100) + 18% GST'); assert.equal(a['Parking'], undefined, 'optional not chosen');
  assert.equal(pv.total, 1500000 + 75000 + 98000 + 36000 + 6480 + 30000 + 17700);
  const withOpt = ok(await api('admin', 'POST', `/crm/projects/${p.id}/charges/preview`, { unit_id: u.id, agreement: 1500000, with_optional: true }));
  assert.equal(withOpt.charges.find(x => x.name === 'Parking').amount, 100000);

  // unsaved rows preview + typed area/rate
  const typed = ok(await api('admin', 'POST', `/crm/projects/${p.id}/charges/preview`, { area: 800, rate: 2000, charges: CH }));
  assert.equal(typed.charges.find(x => x.name === 'DGVCL').amount, 20000); assert.equal(typed.ctx.agreement, 1600000);

  // quotation uses the same engine (agreement = price − discount = 1,500,000)
  const q = ok(await api('admin', 'POST', '/crm/quotations', { unit_id: u.id, customer_name: 'Engine Buyer', phone: '9876500000' }));
  const qc = Object.fromEntries((typeof q.charges === 'string' ? JSON.parse(q.charges) : q.charges).map(x => [x.name, x.amount]));
  assert.equal(qc['Stamp duty'], 98000); assert.equal(qc['GST on maintenance'], 6480); assert.equal(q.total, pv.total);

  // refused: loops, bad formula, unknown word, pct_of with nothing chosen
  assert.equal((await api('admin', 'PUT', `/crm/projects/${p.id}/charges`, { charges: [{ name: 'A', calc: 'formula', formula: '[B] + 1' }, { name: 'B', calc: 'formula', formula: '[A] * 2' }] })).status, 400, 'loop');
  assert.equal((await api('admin', 'PUT', `/crm/projects/${p.id}/charges`, { charges: [{ name: 'X', calc: 'formula', formula: 'agreement ; 1' }] })).status, 400, 'bad char');
  assert.equal((await api('admin', 'PUT', `/crm/projects/${p.id}/charges`, { charges: [{ name: 'X', calc: 'formula', formula: 'process.exit(1)' }] })).status, 400, 'no code');
  assert.equal((await api('admin', 'PUT', `/crm/projects/${p.id}/charges`, { charges: [{ name: 'X', calc: 'pct_of', value: 5, of_charges: [] }] })).status, 400, 'pct_of empty');
  assert.equal(ok(await api('admin', 'GET', `/crm/projects/${p.id}/charges`)).charges.length, 7, 'refused saves change nothing');
});
