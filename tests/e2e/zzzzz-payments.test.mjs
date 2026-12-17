// Payments in full detail: payer / banks / last-4 only, s.269ST cash limit, cheque register (PDC → deposit → clear / bounce, failed attempts),
// receipt bounce, verification by Accounts, statement of account, client page, money moved from a cancelled booking, UPI link, bank statement match.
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
const stamp = String(Date.now()).slice(-6); const ph = '9' + String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
const ist = n => new Date(Date.now() + 330 * 60000 + n * 864e5).toISOString().slice(0, 10);
before(async () => { for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', acc: 'accounts@shreedeshik.demo', ravi: 'ravi@shreedeshik.demo', kavita: 'kavita@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW })).token; });

test('payments: details, cash limit, cheques, bounce, verify, statement, client page, money transfer, UPI, bank match', async () => {
  const p = ok(await api('admin', 'POST', '/projects-hub', { name: `Pay Villa ${stamp}`, crm_type: 'row_house' })).project;
  ok(await api('admin', 'POST', `/crm/projects/${p.id}/units/bulk`, { prefix: 'P', from: 1, to: 3, floors: 1, config: '3BHK', area_sqft: 1500, rate: 3000000 }));
  const [u1, u2] = ok(await api('admin', 'GET', `/crm/projects/${p.id}/units`));
  const acct = ok(await api('admin', 'POST', '/crm/company-accounts', { label: `HDFC current ${stamp}`, bank: 'HDFC', last4: '4321', upi_id: 'shreedeshik@hdfcbank', is_default: true }));
  assert.equal((await api('admin', 'POST', '/crm/company-accounts', { label: 'x', last4: '123456789' })).status, 400, 'full account number refused');

  const bk = ok(await api('admin', 'POST', '/crm/bookings', { unit_id: u1.id, buyer_name: 'Pay Buyer', phone: ph, price: 3000000, create_login: false,
    payments: [{ paid_on: ist(-3), amount: 200000, mode: 'RTGS', reference: 'UTRA1B2C3D4', payer_type: 'buyer', payer_bank: 'SBI', payer_branch: 'Vapi', payer_acc_last4: '7788', to_account_id: acct.id, for_stage: 'Booking amount' }] }));
  let b = ok(await api('admin', 'GET', `/crm/bookings/${bk.id}`)); assert.equal(b.received, 200000);
  const r0 = b.receipts[0]; assert.equal(r0.payer_bank, 'SBI'); assert.equal(r0.payer_acc_last4, '7788'); assert.equal(r0.to_account_id, acct.id); assert.ok(r0.verified_at, 'Accounts / admin entry is verified at once');
  assert.equal((await api('admin', 'POST', `/crm/bookings/${bk.id}/receipts`, { paid_on: ist(0), amount: 10, mode: 'NEFT', payer_acc_last4: '00112233' })).status, 400, 'only last 4 digits');
  // s.269ST
  ok(await api('acc', 'POST', `/crm/bookings/${bk.id}/receipts`, { paid_on: ist(0), amount: 150000, mode: 'Cash' }));
  const cash = await api('acc', 'POST', `/crm/bookings/${bk.id}/receipts`, { paid_on: ist(0), amount: 60000, mode: 'Cash' }); assert.equal(cash.status, 400); assert.match(cash.body.message, /269ST/);
  ok(await api('acc', 'POST', `/crm/bookings/${bk.id}/receipts`, { paid_on: ist(-1), amount: 40000, mode: 'Cash' }), 'another day is fine');

  // cheque register
  const pdc = ok(await api('acc', 'POST', `/crm/bookings/${bk.id}/cheques`, { amount: 300000, instrument_no: '000777', instrument_date: ist(10), payer_bank: 'BOB' })); assert.equal(pdc.status, 'pdc');
  assert.equal((await api('acc', 'POST', `/crm/cheques/${pdc.id}/deposit`, {})).status, 400, 'not before the cheque date');
  const chq = ok(await api('acc', 'POST', `/crm/bookings/${bk.id}/cheques`, { amount: 100000, instrument_no: '000555', instrument_date: ist(-1), payer_bank: 'ICICI', to_account_id: acct.id })); assert.equal(chq.status, 'in_hand');
  ok(await api('acc', 'POST', `/crm/cheques/${chq.id}/deposit`, { deposited_on: ist(0) }));
  assert.equal(ok(await api('admin', 'GET', `/crm/bookings/${bk.id}`)).received, 390000, 'deposited cheque is not money yet');
  const rc = ok(await api('acc', 'POST', `/crm/cheques/${chq.id}/clear`, {})); assert.equal(rc.mode, 'Cheque'); assert.equal(rc.payer_bank, 'ICICI');
  assert.equal(ok(await api('admin', 'GET', `/crm/bookings/${bk.id}`)).received, 490000);
  const bad = ok(await api('acc', 'POST', `/crm/bookings/${bk.id}/cheques`, { amount: 50000, instrument_no: '000999', instrument_date: ist(-1) }));
  ok(await api('acc', 'POST', `/crm/cheques/${bad.id}/bounce`, { reason: 'Insufficient funds', charge: 590 }));
  assert.equal(ok(await api('admin', 'GET', `/crm/bookings/${bk.id}`)).received, 490000, 'bounced never counted');
  assert.ok(ok(await api('admin', 'GET', `/crm/bookings/${bk.id}/edit-info`)).schedule.some(s => /bounce charge/.test(s.stage) && s.amount === 590));
  assert.equal((await api('acc', 'POST', `/crm/bookings/${bk.id}/cheques`, { kind: 'upi', amount: 5000 })).status, 400, 'failed attempt needs a reason');
  const fail = ok(await api('acc', 'POST', `/crm/bookings/${bk.id}/cheques`, { kind: 'upi', amount: 5000, reason: 'UPI failed at bank' })); assert.equal(fail.status, 'failed');
  // an already-counted receipt bounces
  ok(await api('acc', 'POST', `/crm/receipts/${rc.id}/bounce`, { reason: 'Returned by bank' }));
  assert.equal(ok(await api('admin', 'GET', `/crm/bookings/${bk.id}`)).received, 390000);
  const reg = ok(await api('acc', 'GET', `/crm/cheques?booking_id=${bk.id}`)); assert.deepEqual(reg.map(x => x.status).sort(), ['bounced', 'bounced', 'cleared', 'failed', 'pdc']);
  assert.equal((await api('ravi', 'POST', `/crm/cheques/${pdc.id}/deposit`, {})).status, 403, 'only Accounts deposits');

  // receipt by a sales person waits for Accounts
  const rb = ok(await api('kavita', 'POST', '/crm/bookings', { unit_id: u2.id, buyer_name: 'Pay Buyer', phone: ph, price: 3000000, create_login: false, booking_amount: 111111, mode: 'NEFT', reference: 'UTRZZ998877' }));
  const pend = ok(await api('acc', 'GET', '/crm/receipts/unverified')).find(x => x.booking_id === rb.id); assert.ok(pend, 'sales person receipt waits');

  // bank statement: matches the UTR → verifies it
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Stmt'); ws.addRow(['HDFC Bank statement']); ws.addRow(['Txn Date', 'Narration', 'Chq/Ref No', 'Withdrawal', 'Deposit', 'Balance']);
  ws.addRow([ist(0).split('-').reverse().join('/'), 'NEFT CR-UTRZZ998877-PAY BUYER', '', '', 111111, 999999]); ws.addRow([ist(0).split('-').reverse().join('/'), 'IMPS unknown', '', '', 4321, 1]);
  const f = new FormData(); f.append('file', new Blob([Buffer.from(await wb.xlsx.writeBuffer())]), 'stmt.xlsx');
  const dry = ok(await api('acc', 'POST', '/crm/receipts/bank-match', f)); assert.equal(dry.credits, 2); assert.equal(dry.matched, 1); assert.equal(dry.rows[0].id, pend.id);
  const f2 = new FormData(); f2.append('file', new Blob([Buffer.from(await wb.xlsx.writeBuffer())]), 'stmt.xlsx'); f2.append('apply', 'true');
  ok(await api('acc', 'POST', '/crm/receipts/bank-match', f2)); assert.ok(!ok(await api('acc', 'GET', '/crm/receipts/unverified')).some(x => x.id === pend.id));

  // statement of account + client page (two bookings, same mobile)
  const soa = ok(await api('admin', 'GET', `/crm/bookings/${bk.id}/soa`)); assert.equal(soa.totals.received, 390000); assert.ok(soa.rows.some(r => r.kind === 'receipt')); assert.ok(soa.cheques.some(q => q.status === 'pdc'));
  const cl = ok(await api('acc', 'GET', `/crm/client-360?phone=${ph}`)); assert.equal(cl.bookings.length, 2); assert.equal(cl.totals.received, 390000 + 111111);
  // cancel the second booking, move its money to the first
  ok(await api('admin', 'POST', `/crm/bookings/${rb.id}/cancel`, { reason: 'Client took the other unit' }));
  assert.equal((await api('acc', 'POST', `/crm/bookings/${rb.id}/transfer-money`, { to_booking_id: bk.id, amount: 200000, reason: 'Adjust' })).status, 400, 'more than held');
  ok(await api('acc', 'POST', `/crm/bookings/${rb.id}/transfer-money`, { to_booking_id: bk.id, amount: 111111, reason: 'Same client – use for A unit' }));
  assert.equal(ok(await api('admin', 'GET', `/crm/bookings/${bk.id}`)).received, 501111);
  assert.equal(ok(await api('acc', 'GET', `/crm/client-360?phone=${ph}`)).totals.held_in_cancelled, 0);
  // UPI link
  const upi = ok(await api('admin', 'GET', `/crm/bookings/${bk.id}/upi?amount=25000`)); assert.match(upi.upi_url, /^upi:\/\/pay\?pa=shreedeshik%40hdfcbank/); assert.match(upi.upi_url, /am=25000\.00/);
  // history lines
  const h = ok(await api('admin', 'GET', `/crm/bookings/${bk.id}/edit-info`)).history.map(x => x.kind); for (const k of ['cheque', 'cheque_bounce', 'receipt_bounce', 'money_in']) assert.ok(h.includes(k), k);
});
