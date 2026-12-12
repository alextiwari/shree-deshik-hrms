// Booking form – two templates (original = company's own 12-page form filled in place; premium = redesign keeping all wording).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PDFDocument } from 'pdf-lib';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD; const T = {};
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`; if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); const buf = Buffer.from(await r.arrayBuffer()); let json; try { json = JSON.parse(buf.toString()); } catch { json = null; }
  return { status: r.status, body: json, buf };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const login = async who => { T[who] = ok(await api(null, 'POST', '/auth/login', { email: `${who}@shreedeshik.demo`, password: PW })).token; };
const pages = async buf => (await PDFDocument.load(buf)).getPageCount();
let BK;
before(async () => {
  for (const k of ['admin', 'ravi', 'deepak', 'accounts']) await login(k);
  const P = ok(await api('admin', 'GET', '/crm/all-projects'))[0]; ok(await api('admin', 'PATCH', `/crm/projects/${P.id}`, { for_sale: true }));
  let unit = ok(await api('admin', 'GET', `/crm/projects/${P.id}/units`)).find(u => u.status === 'available');
  if (!unit) { ok(await api('admin', 'POST', `/crm/projects/${P.id}/units/bulk`, { from: 81, to: 82, floors: 1, config: '3BHK', area_sqft: 1450, rate: 5200000, facing: 'East' }));
    unit = ok(await api('admin', 'GET', `/crm/projects/${P.id}/units`)).find(u => u.status === 'available'); }
  BK = ok(await api('admin', 'POST', '/crm/bookings', { unit_id: unit.id, buyer_name: 'राजेश पटेल (Test Buyer)', phone: '98' + String(Date.now()).slice(-8), price: 5200000, discount: 100000, booking_amount: 200000, mode: 'Cheque', reference: '000123', form_template: 'premium' }));
});

test('both templates render as full PDFs; generating changes no booking or money record', async () => {
  const before = ok(await api('admin', 'GET', `/crm/bookings/${BK.id}`));
  ok(await api('admin', 'PUT', `/crm/bookings/${BK.id}/form-details`, { city: 'Vapi', pin: '396191', occupation: 'Business', location: 'Vapi', co: { name: 'सीमा पटेल', phone: '9876500000' } }));
  assert.equal((await api('admin', 'PUT', `/crm/bookings/${BK.id}/form-details`, { occupation: '1234 5678 9012' })).status, 400, 'Aadhaar-like numbers refused');
  assert.equal((await api('admin', 'PUT', `/crm/bookings/${BK.id}/form-details`, { pin: '12' })).status, 400);
  for (const t of ['original', 'premium']) {
    const r = await api('admin', 'GET', `/crm/bookings/${BK.id}/booking-form.pdf?template=${t}`); assert.equal(r.status, 200, t);
    assert.equal(r.buf.subarray(0, 5).toString(), '%PDF-'); assert.equal(await pages(r.buf), 12, `${t} has 12 pages`);
    if (process.env.FORM_OUT) fs.writeFileSync(`${process.env.FORM_OUT}/form-${t}.pdf`, r.buf);
  }
  assert.equal((await api('admin', 'GET', `/crm/bookings/${BK.id}/booking-form.pdf?template=fancy`)).status, 400);
  const after = ok(await api('admin', 'GET', `/crm/bookings/${BK.id}`));
  for (const k of ['status', 'price', 'discount']) assert.deepEqual(after.booking?.[k] ?? after[k], before.booking?.[k] ?? before[k], k);
  assert.deepEqual((after.receipts ?? []).length, (before.receipts ?? []).length, 'no receipt added');
});

test('template chosen at booking is remembered; saving stores a versioned staff-only document', async () => {
  const l = ok(await api('admin', 'GET', `/crm/bookings/${BK.id}/booking-forms`)); assert.equal(l.template, 'premium', 'chosen while booking');
  const s1 = ok(await api('admin', 'POST', `/crm/bookings/${BK.id}/booking-form`, { template: 'original' })); assert.equal(s1.version, 1);
  const s2 = ok(await api('admin', 'POST', `/crm/bookings/${BK.id}/booking-form`, {})); assert.equal(s2.version, 2); assert.equal(s2.template, 'original', 'last saved template is now the booking’s');
  const l2 = ok(await api('admin', 'GET', `/crm/bookings/${BK.id}/booking-forms`)); assert.equal(l2.forms.length, 2); assert.equal(l2.saved_template, 'original');
});

test('rights: outsiders blocked; settings are Super Admin / settings.manage only', async () => {
  assert.equal((await api('deepak', 'GET', `/crm/bookings/${BK.id}/booking-form.pdf`)).status, 403);
  assert.equal((await api('deepak', 'POST', `/crm/bookings/${BK.id}/booking-form`, {})).status, 403);
  assert.equal((await api('accounts', 'PUT', '/settings/booking-form', { default_template: 'premium' })).status, 403);
  const s = ok(await api('admin', 'PUT', '/settings/booking-form', { default_template: 'premium', place: 'Vapi' })); assert.equal(s.default_template, 'premium');
  ok(await api('admin', 'PUT', '/settings/booking-form', { default_template: 'original' }));
  assert.equal((await api('admin', 'PUT', '/settings/booking-form', { default_template: 'x' })).status, 400);
});
