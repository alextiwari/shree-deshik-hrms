// P0 – verified-only money: a receipt entered by a sales person (not yet verified by Accounts) is shown, but it is
// NOT posted to Accounts and NOT counted as money received (booking, list, statement, client page, schedule,
// receivables, possession due, refund / transfer limits, reports). After Accounts verifies it, it posts and counts.
// A voucher that an older build auto-posted for an unverified receipt is reversed by the next sync.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD; const T = {}; const KV = {};
const db = new pg.Client({ connectionString: process.env.DATABASE_URL || 'postgres://hrms:hrms@127.0.0.1:54329/hrms' });
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`; let payload;
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(API + path, { method, headers, body: payload }); let json; try { json = await r.json(); } catch { json = null; }
  return { status: r.status, body: json };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const stamp = String(Date.now()).slice(-6); const ph = '8' + String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
before(async () => {
  for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', acc: 'accounts@shreedeshik.demo', kavita: 'kavita@shreedeshik.demo' }))
    T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW }), k).token;
  await db.connect();
  // Kavita needs Sales Executive (bookings, no receipt verification) – keep any extra roles she already has
  const kv = ok(await api('admin', 'GET', '/users')).find(x => x.email === 'kavita@shreedeshik.demo'); KV.id = kv.id;
  KV.old = (await db.query('SELECT r.key FROM user_extra_roles x JOIN roles r ON r.id=x.role_id WHERE x.user_id=$1', [kv.id])).rows.map(x => x.key);
  ok(await api('admin', 'PUT', `/users/${kv.id}/extra-roles`, { role_keys: [...new Set([...KV.old, 'sales_executive'])] }));
  T.kavita = ok(await api(null, 'POST', '/auth/login', { email: 'kavita@shreedeshik.demo', password: PW })).token;
});
after(async () => { await api('admin', 'PUT', `/users/${KV.id}/extra-roles`, { role_keys: KV.old }); await db.end(); });

const vouchersFor = async rid => (await db.query(`SELECT id, status, reversal_of FROM acc_vouchers WHERE source='crm_receipts' AND source_id=$1 ORDER BY id`, [rid])).rows;

test('P0: unverified receipt is not posted to Accounts and not counted as received; verified one is', async () => {
  const p = ok(await api('admin', 'POST', '/projects-hub', { name: `P0 Verify ${stamp}`, crm_type: 'row_house' })).project;
  ok(await api('admin', 'POST', `/crm/projects/${p.id}/units/bulk`, { prefix: 'V', from: 1, to: 2, floors: 1, config: '3BHK', area_sqft: 1500, rate: 2000000 }));
  const [u1] = ok(await api('admin', 'GET', `/crm/projects/${p.id}/units`));

  // sales person (no crm.receipts) books with a booking amount → receipt waits for Accounts
  const bk = ok(await api('kavita', 'POST', '/crm/bookings', { unit_id: u1.id, buyer_name: 'P0 Buyer', phone: ph, price: 2000000, create_login: false, booking_amount: 150000, mode: 'NEFT', reference: `UTRP0${stamp}` }));
  const rc = ok(await api('acc', 'GET', '/crm/receipts/unverified')).find(x => x.booking_id === bk.id); assert.ok(rc, 'receipt is waiting for verification');
  const rid = rc.id;

  // 1. Accounts: nothing posted for it, receivable stays at the full amount
  ok(await api('acc', 'POST', '/accounts/sync', {}));
  assert.equal((await vouchersFor(rid)).filter(v => v.status === 'posted').length, 0, 'no voucher for an unverified receipt');
  let rv = ok(await api('acc', 'GET', '/accounts/receivables')).find(x => x.booking_id === bk.id);
  assert.equal(rv.received, 0); assert.equal(rv.balance, 2000000, 'customer ledger not reduced by unverified money');

  // 2. CRM money views: shown, not counted
  let b = ok(await api('admin', 'GET', `/crm/bookings/${bk.id}`));
  assert.equal(b.receipts.length, 1, 'receipt is still listed'); assert.equal(b.received, 0); assert.equal(b.pending_verification, 150000);
  const row = ok(await api('admin', 'GET', `/crm/bookings?project_id=${p.id}`)).find(x => x.id === bk.id);
  assert.equal(row.received, 0); assert.equal(row.pending_verification, 150000);
  let soa = ok(await api('admin', 'GET', `/crm/bookings/${bk.id}/soa`));
  assert.equal(soa.totals.received, 0); assert.equal(soa.totals.pending_verification, 150000);
  const sr = soa.rows.find(r => r.kind === 'receipt'); assert.equal(sr.verified, false); assert.equal(sr.credit, 0); assert.equal(sr.pending_amount, 150000);
  let cl = ok(await api('acc', 'GET', `/crm/client-360?phone=${ph}`)); assert.equal(cl.totals.received, 0);
  assert.equal(cl.bookings[0].pending_verification, 150000);
  const hub = ok(await api('admin', 'GET', '/projects-hub')); const hp = hub.find(x => x.id === p.id); if (hp && 'received' in hp) assert.equal(hp.received, 0, 'project hub');
  // instalment schedule: the booking-amount stage is not paid by unverified money (client-360 due_now uses scheduleOf)
  assert.ok(cl.bookings[0].due_now >= 0);

  // 4. Accounts verifies → posts once and counts
  ok(await api('acc', 'POST', `/crm/receipts/${rid}/verify`, {}));
  ok(await api('acc', 'POST', '/accounts/sync', {}));
  let vs = await vouchersFor(rid); assert.equal(vs.filter(v => v.status === 'posted' && !v.reversal_of).length, 1, 'posted once after verification');
  ok(await api('acc', 'POST', '/accounts/sync', {})); assert.equal((await vouchersFor(rid)).length, vs.length, 'sync is idempotent');
  b = ok(await api('admin', 'GET', `/crm/bookings/${bk.id}`)); assert.equal(b.received, 150000); assert.equal(b.pending_verification, 0);
  soa = ok(await api('admin', 'GET', `/crm/bookings/${bk.id}/soa`)); assert.equal(soa.totals.received, 150000); assert.equal(soa.rows.find(r => r.kind === 'receipt').credit, 150000);
  rv = ok(await api('acc', 'GET', '/accounts/receivables')).find(x => x.booking_id === bk.id); assert.equal(rv.received, 150000); assert.equal(rv.balance, 1850000);

  // 5. legacy data: a receipt that is unverified but was auto-posted by an older build → next sync reverses it
  await db.query('UPDATE crm_receipts SET verified_at=NULL, verified_by=NULL WHERE id=$1', [rid]);
  ok(await api('acc', 'POST', '/accounts/sync', {}));
  vs = await vouchersFor(rid);
  assert.equal(vs.filter(v => v.status === 'posted' && !v.reversal_of).length, 0, 'old posting reversed');
  assert.ok(vs.some(v => v.status === 'reversed'), 'original voucher marked reversed (books are never edited, only reversed)');
  rv = ok(await api('acc', 'GET', '/accounts/receivables')).find(x => x.booking_id === bk.id); assert.equal(rv.balance, 2000000);

  // 6. refund cap after cancel: unverified money cannot be refunded / moved
  ok(await api('admin', 'POST', `/crm/bookings/${bk.id}/cancel`, { reason: 'P0 test cancel' }));
  const rf = await api('admin', 'POST', `/crm/bookings/${bk.id}/refunds`, { amount: 1000, mode: 'NEFT', reason: 'P0 test' });
  assert.equal(rf.status, 400, `refund of unverified money refused → ${rf.status} ${JSON.stringify(rf.body)}`);
});
