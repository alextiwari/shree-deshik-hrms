// Booking extras: token → booking, joint owners, document checklist, interest, add-on, TDS register + Form 16B, GST part, daily report text.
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
const stamp = String(Date.now()).slice(-6); const ph = '9' + String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
const ist = n => new Date(Date.now() + 330 * 60000 + n * 864e5).toISOString().slice(0, 10);
const pdf = () => { const f = new FormData(); f.append('file', new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }), 'doc.pdf'); return f; };
before(async () => { for (const k of ['admin', 'accounts', 'ravi']) await login(k); });

test('booking extras: token, owners, documents, interest, add-on, TDS & Form 16B, GST, daily report', async () => {
  const p = ok(await api('admin', 'POST', '/projects-hub', { name: `Extra Villa ${stamp}`, crm_type: 'row_house' })).project;
  ok(await api('admin', 'POST', `/crm/projects/${p.id}/units/bulk`, { prefix: 'E', from: 1, to: 2, floors: 1, config: '4BHK', area_sqft: 2400, rate: 6000000 }));
  const [u1] = ok(await api('admin', 'GET', `/crm/projects/${p.id}/units`));
  // token before booking
  assert.equal((await api('admin', 'POST', '/crm/tokens', { name: 'Token Buyer', phone: ph, amount: 250000, mode: 'Cash', paid_on: ist(-2) })).status, 400, 'cash limit');
  const t = ok(await api('admin', 'POST', '/crm/tokens', { name: 'Token Buyer', phone: ph, project_id: p.id, unit_id: u1.id, amount: 51000, mode: 'UPI', reference: 'UPITOKEN1', paid_on: ist(-2) })); assert.match(t.token_no, /^SDI-T-/);
  const bk = ok(await api('admin', 'POST', '/crm/bookings', { unit_id: u1.id, buyer_name: 'Token Buyer', phone: ph, price: 6000000, create_login: false }));
  const cv = ok(await api('admin', 'POST', `/crm/tokens/${t.id}/convert`, { booking_id: bk.id })); assert.ok(cv.receipt_no);
  assert.equal((await api('admin', 'POST', `/crm/tokens/${t.id}/convert`, { booking_id: bk.id })).status, 400, 'only once');
  let b = ok(await api('admin', 'GET', `/crm/bookings/${bk.id}`)); assert.equal(b.received, 51000);
  // joint owners
  ok(await api('admin', 'POST', `/crm/bookings/${bk.id}/owners`, { name: 'Co Owner', relation: 'Wife', share_pct: 50 }));
  assert.equal((await api('admin', 'POST', `/crm/bookings/${bk.id}/owners`, { name: 'Too much', share_pct: 50 })).status, 400, 'main buyer keeps a share');
  assert.equal(ok(await api('admin', 'GET', `/crm/bookings/${bk.id}/owners`)).length, 1);
  // documents
  let d = ok(await api('admin', 'PUT', `/crm/bookings/${bk.id}/docs/buyer_pan`, { status: 'verified' })); assert.equal(d.items.find(x => x.key === 'buyer_pan').status, 'verified');
  d = ok(await api('admin', 'POST', `/crm/bookings/${bk.id}/docs/agreement/file`, pdf())); assert.equal(d.items.find(x => x.key === 'agreement').status, 'received'); assert.equal(d.done, 2);
  assert.equal((await api('admin', 'PUT', `/crm/bookings/${bk.id}/docs/unknown`, { status: 'verified' })).status, 400);
  // interest (shown only; nothing is late in a new booking) and add-on
  const it = ok(await api('admin', 'GET', `/crm/bookings/${bk.id}/interest`)); assert.ok(it.rate.pct_pa >= 0 && Array.isArray(it.rows));
  ok(await api('admin', 'POST', `/crm/bookings/${bk.id}/addons`, { name: 'Covered parking', amount: 150000 }));
  const soa = ok(await api('admin', 'GET', `/crm/bookings/${bk.id}/soa`)); assert.ok(JSON.stringify(soa).includes('Add-on: Covered parking'), 'add-on is in the statement');
  assert.equal((await api('ravi', 'POST', `/crm/bookings/${bk.id}/addons`, { name: 'x', amount: 1 })).status, 403);
  // TDS: ₹60 lakh booking is in the register; TDS receipt + Form 16B
  ok(await api('accounts', 'POST', `/crm/bookings/${bk.id}/receipts`, { paid_on: ist(-1), amount: 594000, mode: 'RTGS', reference: 'UTRTDS1' }));
  const tr = ok(await api('accounts', 'POST', `/crm/bookings/${bk.id}/receipts`, { paid_on: ist(-1), amount: 6000, mode: 'TDS', reference: '26QB-ACK1' }));
  let reg = ok(await api('accounts', 'GET', '/crm/tds')).find(x => x.id === bk.id); assert.ok(reg); assert.equal(reg.missing_16b, 1); assert.equal(reg.tds, 6000);
  ok(await api('accounts', 'POST', `/crm/receipts/${tr.id}/form16b`, pdf()));
  reg = ok(await api('accounts', 'GET', '/crm/tds')).find(x => x.id === bk.id); assert.equal(reg.missing_16b, 0);
  // GST part and daily report
  const g = ok(await api('admin', 'GET', `/crm/bookings/${bk.id}/gst-split`)); assert.ok(g.received >= 651000 && g.gst_in_received >= 0);
  const rep = ok(await api('admin', 'GET', '/reports/daily-text')); assert.ok(rep.text.length > 20); assert.match(rep.whatsapp, /^https:\/\/wa\.me\//);
  assert.equal((await api('ravi', 'GET', '/reports/daily-text')).status, 403);
});
