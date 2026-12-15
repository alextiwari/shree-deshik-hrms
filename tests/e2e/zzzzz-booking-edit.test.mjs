// Per-client payment plan + agreement value + payments at booking; full booking edit (details, price, plan, receipts, unit) with history.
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
const stamp = String(Date.now()).slice(-6); const ph = () => '9' + String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
before(async () => { for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', acc: 'accounts@shreedeshik.demo', ravi: 'ravi@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW })).token; });

test('booking with own plan, agreement value and old payments; then edit everything', async () => {
  const p = ok(await api('admin', 'POST', '/projects-hub', { name: `Edit Villa ${stamp}`, crm_type: 'row_house' })).project;
  ok(await api('admin', 'POST', `/crm/projects/${p.id}/units/bulk`, { prefix: 'E', from: 1, to: 3, floors: 1, config: '3BHK', area_sqft: 1500, rate: 3000000 }));
  const units = ok(await api('admin', 'GET', `/crm/projects/${p.id}/units`)); const [u1, u2] = units;
  // wrong total refused
  assert.equal((await api('admin', 'POST', '/crm/bookings', { unit_id: u1.id, buyer_name: 'Own Plan', phone: ph(), price: 3000000, discount: 100000, create_login: false,
    custom_stages: [{ stage: 'Booking', pct: 10, when: 'booking' }, { stage: 'Rest', amount: 1000, when: 'stage' }] })).status, 400, 'total must equal deal value');
  const bk = ok(await api('admin', 'POST', '/crm/bookings', { unit_id: u1.id, buyer_name: 'Own Plan', phone: ph(), price: 3000000, discount: 100000, agreement_value: 2574000, booked_on: '2026-11-01', create_login: false, custom_plan_name: 'Ramesh 25:75',
    custom_stages: [{ stage: 'Token', amount: 100000, when: 'booking' }, { stage: 'Agreement', pct: 15, when: 'days', days: 20 }, { stage: 'Loan', amount: 2365000, when: 'date', due_date: '2027-03-31' }],
    payments: [{ paid_on: '2026-11-01', amount: 100000, mode: 'Cheque', reference: '000111' }, { paid_on: '2026-11-15', amount: 250000, mode: 'RTGS' }] }));
  const b = ok(await api('admin', 'GET', `/crm/bookings/${bk.id}`));
  assert.equal(Number(b.agreement_value), 2574000); assert.equal(b.plan, 'Ramesh 25:75'); assert.equal(b.custom_plan, true); assert.equal(b.received, 350000); assert.equal(b.receipts.length, 2);
  let info = ok(await api('admin', 'GET', `/crm/bookings/${bk.id}/edit-info`));
  const sch = info.schedule.filter(s => !s.is_charge); assert.deepEqual(sch.map(s => s.amount), [100000, 435000, 2365000]);
  assert.equal(sch[1].due_date, '2026-11-21'); assert.equal(sch[2].due_date, '2027-03-31');
  // reason needed
  assert.equal((await api('admin', 'PUT', `/crm/bookings/${bk.id}/details`, { buyer_name: 'X' })).status, 400);
  // price change → instalments keep their share
  ok(await api('admin', 'PUT', `/crm/bookings/${bk.id}/details`, { price: 3100000, buyer_name: 'Ramesh Patel', reason: 'Corner unit premium' }));
  info = ok(await api('admin', 'GET', `/crm/bookings/${bk.id}/edit-info`)); const s2 = info.schedule.filter(s => !s.is_charge);
  assert.equal(r2(s2.reduce((a, s) => a + s.amount, 0)), 3000000); assert.equal(info.booking.buyer_name, 'Ramesh Patel');
  // booking date moves day-based dues
  ok(await api('admin', 'PUT', `/crm/bookings/${bk.id}/details`, { booked_on: '2026-11-05', reason: 'Date typed wrong' }));
  info = ok(await api('admin', 'GET', `/crm/bookings/${bk.id}/edit-info`)); assert.equal(info.schedule.find(s => s.stage === 'Agreement').due_date, '2026-11-25'); assert.equal(info.schedule.find(s => s.stage === 'Loan').due_date, '2027-03-31');
  // new own plan later
  const pl = ok(await api('admin', 'PUT', `/crm/bookings/${bk.id}/plan`, { plan_name: '50:50', reason: 'Client asked', stages: [{ stage: 'Half now', pct: 50, when: 'booking' }, { stage: 'Half at possession', pct: 50, when: 'stage' }] }));
  assert.equal(pl.filter(s => !s.is_charge).length, 2); assert.equal(pl[0].paid, 350000, 'receipts matched to new plan');
  // receipts: add several, correct one, remove one (Accounts)
  const added = ok(await api('acc', 'POST', `/crm/bookings/${bk.id}/payments`, { payments: [{ paid_on: '2026-12-01', amount: 50000, mode: 'UPI' }, { paid_on: '2026-12-02', amount: 10000, mode: 'Cash' }] }));
  assert.equal(added.length, 2);
  assert.equal((await api('acc', 'POST', `/crm/bookings/${bk.id}/payments`, { payments: [{ paid_on: '2099-01-01', amount: 5, mode: 'UPI' }] })).status, 400, 'future date');
  ok(await api('acc', 'PUT', `/crm/receipts/${added[0].id}`, { amount: 55000, reference: 'UPI123', reason: 'Bank statement shows 55,000' }));
  ok(await api('acc', 'POST', `/crm/receipts/${added[1].id}/remove`, { reason: 'Entered twice' }));
  assert.equal(ok(await api('admin', 'GET', `/crm/bookings/${bk.id}`)).received, 405000);
  // unit change 2BHK → other unit
  assert.equal((await api('ravi', 'POST', `/crm/bookings/${bk.id}/transfer`, { unit_id: u2.id, reason: 'x' })).status, 403);
  const tr = ok(await api('admin', 'POST', `/crm/bookings/${bk.id}/transfer`, { unit_id: u2.id, price: 3200000, reason: 'Wants bigger unit' })); assert.equal(tr.to, u2.label);
  const after = ok(await api('admin', 'GET', `/crm/projects/${p.id}/units`)); assert.equal(after.find(x => x.id === u1.id).status, 'available'); assert.equal(after.find(x => x.id === u2.id).status, 'booked');
  info = ok(await api('admin', 'GET', `/crm/bookings/${bk.id}/edit-info`)); assert.equal(r2(info.schedule.filter(s => !s.is_charge).reduce((a, s) => a + s.amount, 0)), 3100000);
  assert.deepEqual(info.history.map(h => h.kind).slice(0, 7), ['transfer', 'receipt_remove', 'receipt_edit', 'receipts_added', 'plan', 'details', 'details']);
  assert.ok(info.history.every(h => h.by_name));
});
const r2 = n => Math.round(n * 100) / 100;
