// Sales masters, charge library → project charges, public "available units" link, month dashboard, payment statement share.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD; const T = {};
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`; if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); const txt = await r.text(); let json; try { json = JSON.parse(txt); } catch { json = txt; }
  return { status: r.status, body: json, headers: r.headers };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };
const login = async who => { T[who] = ok(await api(null, 'POST', '/auth/login', { email: `${who}@shreedeshik.demo`, password: PW })).token; };
let P, BK;
before(async () => {
  for (const k of ['admin', 'deepak']) await login(k);
  P = ok(await api('admin', 'GET', '/crm/all-projects'))[0]; ok(await api('admin', 'PATCH', `/crm/projects/${P.id}`, { for_sale: true }));
  let units = ok(await api('admin', 'GET', `/crm/projects/${P.id}/units`));
  if (units.filter(u => u.status === 'available').length < 2) { ok(await api('admin', 'POST', `/crm/projects/${P.id}/units/bulk`, { from: 91, to: 93, floors: 1, config: '2BHK', area_sqft: 1100, rate: 4100000, facing: 'North' })); units = ok(await api('admin', 'GET', `/crm/projects/${P.id}/units`)); }
  const unit = units.find(u => u.status === 'available');
  BK = ok(await api('admin', 'POST', '/crm/bookings', { unit_id: unit.id, buyer_name: 'Statement Test Buyer', phone: '97' + String(Date.now()).slice(-8), price: 4100000, booking_amount: 150000, mode: 'Cheque', reference: '000777' }));
});

test('masters: add, duplicate refused, switch off hides it, forms get the list', async () => {
  const name = 'Penthouse ' + Date.now().toString(36);
  const m = ok(await api('admin', 'POST', '/crm/masters', { kind: 'interest', name }));
  assert.equal((await api('admin', 'POST', '/crm/masters', { kind: 'interest', name: name.toUpperCase() })).status, 400, 'same name twice');
  assert.ok(ok(await api('admin', 'GET', '/crm/meta')).masters.interest.includes(name), 'lead / visit forms see it');
  ok(await api('admin', 'PUT', `/crm/masters/${m.id}`, { is_active: false }));
  assert.ok(!ok(await api('admin', 'GET', '/crm/masters')).interest.some(x => x.name === name), 'switched off');
  assert.ok(ok(await api('admin', 'GET', '/crm/masters?all=1')).interest.some(x => x.name === name && !x.is_active));
  assert.ok(ok(await api('admin', 'GET', '/crm/masters')).bank.length > 0, 'seeded banks');
  assert.equal((await api('deepak', 'GET', '/crm/masters')).status, 403);
  assert.equal((await api('deepak', 'POST', '/crm/masters', { kind: 'bank', name: 'X Bank' })).status, 403);
});

test('charge library copies into projects once; zero-amount charges are skipped', async () => {
  const name = 'DG test ' + Date.now().toString(36);
  const t = ok(await api('admin', 'POST', '/crm/charge-templates', { name, calc: 'fixed', value: 35000, paid_to: 'builder' }));
  const zero = ok(await api('admin', 'GET', '/crm/charge-templates')).find(x => Number(x.value) === 0);
  const r = ok(await api('admin', 'POST', '/crm/charge-templates/apply', { template_ids: [t.id, ...(zero ? [zero.id] : [])], project_ids: [P.id] }));
  assert.equal(r.added, 1); if (zero) assert.equal(r.skipped, 1);
  const again = ok(await api('admin', 'POST', '/crm/charge-templates/apply', { template_ids: [t.id], project_ids: [P.id] })); assert.equal(again.added, 0);
  const ch = ok(await api('admin', 'GET', `/crm/projects/${P.id}/charges`)).charges.find(c => c.name === name); assert.equal(Number(ch.value), 35000);
  assert.equal((await api('admin', 'POST', '/crm/charge-templates', { name: 'Bad', calc: 'pct', value: 150 })).status, 400);
  assert.equal((await api('deepak', 'POST', '/crm/charge-templates/apply', { template_ids: [t.id], project_ids: [P.id] })).status, 403);
});

test('available-units link shows only free units, no buyers, and can be switched off', async () => {
  const s = ok(await api('admin', 'POST', `/crm/projects/${P.id}/inventory-share`, { days: 2, show_price: false, note: 'Test offer' }));
  assert.ok(s.available >= 1 && /^\/inventory-share\/\?t=/.test(s.path));
  const pub = ok(await api(null, 'GET', `/public/inventory/${s.token}`));
  assert.equal(pub.project.name, P.name); assert.equal(pub.note, 'Test offer');
  assert.ok(pub.units.length === s.available && pub.units.every(u => u.rate === null), 'no prices when switched off');
  const txt = JSON.stringify(pub); assert.ok(!txt.includes('Statement Test Buyer') && !txt.includes('buyer') && !txt.includes(BK.phone ?? 'zz'), 'no buyer data');
  const priced = ok(await api('admin', 'POST', `/crm/projects/${P.id}/inventory-share`, { show_price: true }));
  assert.ok(ok(await api(null, 'GET', `/public/inventory/${priced.token}`)).units.some(u => u.rate > 0));
  const list = ok(await api('admin', 'GET', `/crm/projects/${P.id}/inventory-shares`)); assert.ok(list.find(x => x.token === s.token).opened >= 1);
  ok(await api('admin', 'POST', `/crm/inventory-shares/${s.token}/revoke`));
  assert.equal((await api(null, 'GET', `/public/inventory/${s.token}`)).status, 404);
  assert.equal((await api(null, 'GET', '/public/inventory/not-a-real-token-at-all-xx')).status, 404);
  assert.equal((await api('deepak', 'POST', `/crm/projects/${P.id}/inventory-share`, {})).status, 403);
});

test('month dashboard and payment statement', async () => {
  const d = ok(await api('admin', 'GET', '/crm/dashboard/month'));
  assert.ok(d.revenue.value >= 4100000 - 1 && d.received.value >= 150000, JSON.stringify(d)); assert.ok(d.counts.bookings >= 1);
  assert.equal((await api('deepak', 'GET', '/crm/dashboard/month')).status, 403);
  const s = ok(await api('admin', 'POST', `/crm/bookings/${BK.id}/statement-share`));
  assert.equal(s.summary.received, 150000); assert.ok(s.summary.balance > 0 && /Balance/.test(s.text));
  const pdf = await fetch(API + s.path.replace(/^\/api/, '')); assert.equal(pdf.status, 200); assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal((await api('deepak', 'POST', `/crm/bookings/${BK.id}/statement-share`)).status, 403);
});

test('sales hub: associate tree (no loops), new masters, dashboard totals and the report catalogue', async () => {
  const a = ok(await api('admin', 'POST', '/crm/partners', { name: 'Tree Top ' + Date.now().toString(36), designation: 'Manager' }));
  const b = ok(await api('admin', 'POST', '/crm/partners', { name: 'Tree Child ' + Date.now().toString(36), sponsor_id: a.id, nominee_name: 'Nominee X' }));
  assert.equal(b.sponsor_id, a.id);
  assert.equal((await api('admin', 'PATCH', `/crm/partners/${a.id}`, { sponsor_id: b.id })).status, 400, 'loop refused');
  const tree = ok(await api('admin', 'GET', '/crm/partners/tree')); assert.equal(tree.find(x => x.id === b.id).sponsor_id, a.id);
  assert.equal((await api('deepak', 'GET', '/crm/partners/tree')).status, 403);
  ok(await api('admin', 'POST', '/crm/masters', { kind: 'sublocality', name: 'GIDC ' + Date.now().toString(36) }));
  assert.ok(ok(await api('admin', 'GET', '/crm/masters')).cp_designation.length >= 1);
  const d = ok(await api('admin', 'GET', '/crm/dashboard/month')); assert.ok(d.totals.associates >= 2 && d.totals.bookings >= 1, JSON.stringify(d.totals));
  for (const k of ['project_summary', 'unsold', 'unassigned_leads', 'lead_source', 'executive', 'collection', 'collection_summary', 'upcoming_dues', 'associates']) {
    const r = ok(await api('admin', 'GET', `/crm/sales-reports/${k}`), k); assert.ok(Array.isArray(r.rows), k); }
  assert.ok(ok(await api('admin', 'GET', '/crm/sales-reports/collection')).rows.some(r => r.amount === 150000));
  assert.equal((await api('admin', 'GET', '/crm/sales-reports/nope')).status, 404);
  assert.equal((await api('deepak', 'GET', '/crm/sales-reports/collection')).status, 403);
});
