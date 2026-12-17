// Bulk edit of bookings & payments (tick boxes + one Excel with all data) and team commission for associates under associates.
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
before(async () => { for (const k of ['admin', 'kavita']) await login(k); });
const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const ph = () => '7' + String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
async function xl(q = '') { const r = await fetch(`${API}/crm/bulk-edit/export${q}`, { headers: { Authorization: `Bearer ${T.admin}` } }); assert.equal(r.status, 200); const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await r.arrayBuffer())); return wb; }
async function twoBookings(tag) {
  const p = ok(await api('admin', 'POST', '/projects-hub', { name: `${tag} ${Date.now()}`, crm_type: 'row_house' })).project;
  ok(await api('admin', 'POST', `/crm/projects/${p.id}/units/generate`, { kind: 'range', prefix: 'BE', from: 1, to: 2, rate: 5000000, dry_run: false }));
  const us = ok(await api('admin', 'GET', `/crm/projects/${p.id}/units`)); const out = [];
  for (const u of us.slice(0, 2)) { const b = ok(await api('admin', 'POST', '/crm/bookings', { unit_id: u.id, buyer_name: `Bulk Buyer ${u.label}`, phone: ph(), price: 5000000, create_login: false }));
    out.push({ ...b, unit: u.label, project_id: p.id, net: 5000000 }); }
  return out;
}
const col = (ws, name) => (ws.getRow(1).values).indexOf(name);

test('bulk edit: Excel with all data → edit → preview → apply; tick-box deal change; rights', async () => {
  const [b1, b2] = await twoBookings('Bulk Villa');
  const pay = ok(await api('admin', 'POST', `/crm/bookings/${b1.id}/payments`, { payments: [{ amount: 1234, paid_on: today, mode: 'UPI', reference: 'OLD-REF' }], reason: 'test' }))[0];
  const wb = await xl(`?project_id=${b1.project_id}`); const B = wb.getWorksheet('Bookings'), P = wb.getWorksheet('Payments'); assert.ok(B && P && wb.getWorksheet('How to fill'));
  let bRow; B.eachRow((r, n) => { if (n > 1 && Number(r.getCell(1).value) === b1.id) bRow = r; }); assert.ok(bRow, 'booking is in the sheet with its data');
  assert.equal(String(bRow.getCell(col(B, 'Unit')).value), b1.unit);
  bRow.getCell(col(B, 'Loan bank')).value = 'Test Bank Vapi'; bRow.getCell(col(B, 'Registry no')).value = 'REG-77';
  let pRow; P.eachRow((r, n) => { if (n > 1 && Number(r.getCell(1).value) === pay.id) pRow = r; }); assert.ok(pRow, 'receipt is in the sheet');
  pRow.getCell(col(P, 'Reference / UTR')).value = 'NEW-REF'; pRow.getCell(col(P, 'Verified (Yes/No)')).value = 'Yes';
  const add = P.addRow([]); add.getCell(col(P, 'Booking ID')).value = b1.id; add.getCell(col(P, 'Paid on (YYYY-MM-DD)')).value = today; add.getCell(col(P, 'Amount (₹)')).value = 500; add.getCell(col(P, 'Mode')).value = 'Cash';
  const bad = P.addRow([]); bad.getCell(col(P, 'Booking ID')).value = b1.id; bad.getCell(col(P, 'Amount (₹)')).value = 10; bad.getCell(col(P, 'Mode')).value = 'Bitcoin';
  const f = new FormData(); f.append('file', new Blob([await wb.xlsx.writeBuffer()]), 'edit.xlsx');
  const pv = ok(await api('admin', 'POST', '/crm/bulk-edit/preview', f));
  assert.equal(pv.counts.deals.ok, 1, JSON.stringify(pv.deals)); const d = pv.deals[0]; assert.deepEqual(d.changes.map(c => c.field).sort(), ['loan_bank', 'registry_no']);
  assert.equal(pv.counts.payments.ok, 2, JSON.stringify(pv.payments)); assert.equal(pv.counts.payments.bad, 1, 'wrong mode is reported');
  const ap = ok(await api('admin', 'POST', '/crm/bulk-edit/apply', { source: pv.source, confirm: true, reason: 'Excel test' }));
  assert.equal(ap.deals, 1); assert.equal(ap.payments_corrected, 1); assert.equal(ap.payments_verified, pay.verified_at ? 0 : 1, 'receipts entered by Accounts may already be verified'); assert.equal(ap.payments_added, 1, JSON.stringify(ap));
  const info = ok(await api('admin', 'GET', `/crm/bookings/${b1.id}/edit-info`)); assert.equal(info.booking.loan_bank, 'Test Bank Vapi'); assert.equal(info.booking.registry_no, 'REG-77');
  const rc = info.receipts.find(r => r.id === pay.id); assert.equal(rc.reference, 'NEW-REF'); assert.ok(rc.verified_at); assert.ok(info.receipts.some(r => Number(r.amount) === 500 && r.mode === 'Cash'));
  assert.ok(info.history.some(h => /batch E/.test(h.reason ?? '')), 'history line with the batch');
  // the same file again: nothing left to change
  const again = ok(await api('admin', 'POST', '/crm/bulk-edit/preview', { deal_rows: [{ booking_id: b1.id, loan_bank: 'Test Bank Vapi' }] })); assert.equal(again.deals.length, 0);
  // tick boxes: CP for two bookings at once
  const cp = ok(await api('admin', 'POST', '/crm/partners', { name: 'Bulk CP ' + Date.now(), phone: ph(), commission_pct: 2 }));
  const t = ok(await api('admin', 'POST', '/crm/bulk-edit/preview', { deal_rows: [b1, b2].map(b => ({ booking_id: b.id, partner_id: cp.name })) })); assert.equal(t.counts.deals.ok, 2);
  ok(await api('admin', 'POST', '/crm/bulk-edit/apply', { source: t.source, confirm: true }));
  assert.equal(ok(await api('admin', 'GET', `/crm/bookings/${b2.id}/edit-info`)).booking.partner_id, cp.id);
  // rights: a sales person cannot change price or touch payments
  const k = await api('kavita', 'POST', '/crm/bulk-edit/preview', { deal_rows: [{ booking_id: b1.id, price: 1 }], pay_rows: [{ id: pay.id, reference: 'X' }] });
  if (k.status < 300) { assert.ok(k.body.deals.every(r => r.errors.length) && k.body.payments.every(r => r.errors.length), JSON.stringify(k.body)); } else assert.equal(k.status, 403);
  // payments table
  const list = ok(await api('admin', 'GET', `/crm/receipts?q=NEW-REF`)); assert.ok(list.some(r => r.id === pay.id));
});

test('team commission: sub-broker under a CP, differential %, payout limit, request from the partner app', async () => {
  const stamp = Date.now(); const big = ok(await api('admin', 'POST', '/crm/partners', { name: `Team Lead ${stamp}`, phone: ph(), commission_pct: 3, commission_basis: 'booking' }));
  const sub = ok(await api('admin', 'POST', '/crm/partners', { name: `Sub Broker ${stamp}`, phone: ph(), commission_pct: 2, sponsor_id: big.id }));
  const [bk] = await twoBookings('Team Villa');
  ok(await api('admin', 'PUT', `/crm/bookings/${bk.id}/details`, { partner_id: sub.id, reason: 'team test' }));
  ok(await api('admin', 'PUT', '/crm/settings/team-commission', { mode: 'off' }));
  assert.equal(ok(await api('admin', 'GET', `/crm/partners/${big.id}/team`)).rows.length, 0, 'off = nothing');
  ok(await api('admin', 'PUT', '/crm/settings/team-commission', { mode: 'differential' }));
  const tm = ok(await api('admin', 'GET', `/crm/partners/${big.id}/team`)); const row = tm.rows.find(r => r.booking_id === bk.id);
  assert.ok(row, JSON.stringify(tm)); assert.equal(row.pct, 1); assert.equal(row.level, 1); assert.equal(row.earned, Math.round(bk.net * 1) / 100); assert.ok(tm.direct.some(x => x.id === sub.id));
  assert.equal((await api('admin', 'POST', `/crm/partners/${big.id}/team-payouts`, { booking_id: bk.id, amount: row.earned + 100, paid_on: today })).status, 400);
  ok(await api('admin', 'POST', `/crm/partners/${big.id}/team-payouts`, { booking_id: bk.id, amount: 100, paid_on: today }));
  assert.equal(ok(await api('admin', 'GET', `/crm/partners/${big.id}/statement`)).team.paid, 100);
  assert.equal((await api('admin', 'POST', `/crm/partners/${sub.id}/team-payouts`, { booking_id: bk.id, amount: 1, paid_on: today })).status, 400, 'not his team');
  ok(await api('admin', 'PUT', '/crm/settings/team-commission', { mode: 'levels', levels: [0.5] }));
  assert.equal(ok(await api('admin', 'GET', `/crm/partners/${big.id}/team`)).rows.find(r => r.booking_id === bk.id).pct, 0.5);
  assert.equal((await api('kavita', 'PUT', '/crm/settings/team-commission', { mode: 'off' })).status, 403);
  // the CP asks to add a sub-broker from his app → inactive until approved
  const lg = ok(await api('admin', 'POST', `/crm/partners/${big.id}/login`, {}));
  const l = ok(await api(null, 'POST', '/auth/login', { email: lg.login, password: lg.temporary_password })); T.cpt = l.token;
  const rq = ok(await api('cpt', 'POST', '/partner/team', { name: `Asked ${stamp}`, phone: ph() })); assert.equal(rq.is_active, false);
  const my = ok(await api('cpt', 'GET', '/partner/team')); assert.ok(my.direct.some(x => x.id === rq.id && !x.is_active)); assert.ok(my.bookings.every(b => !('phone' in b)));
  const me = ok(await api('cpt', 'GET', '/partner/me')); assert.equal(me.team.paid, 100);
  ok(await api('admin', 'PUT', '/crm/settings/team-commission', { mode: 'off' }));
});
