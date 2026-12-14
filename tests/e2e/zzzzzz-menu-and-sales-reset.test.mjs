// Menu show / hide (self and, for Super Admin / Admin, others) and the Super Admin "reset sales data" tool.
// Runs last on purpose: the reset removes all sales test data.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD; const T = {}; const U = {};
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`; let payload;
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(API + path, { method, headers, body: payload }); let json; try { json = await r.json(); } catch { json = null; }
  return { status: r.status, body: json };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };

before(async () => {
  for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', acc: 'accounts@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW })).token;
  for (const u of ok(await api('admin', 'GET', '/users'))) U[u.email.split('@')[0]] = u.id;
});

test('menu: hide items for myself; Super Admin hides items for another person; others cannot', async () => {
  ok(await api('admin', 'PUT', '/me/menu', { hidden: ['/crm/', '/gps/', '/gps/'] }));
  const me = ok(await api('admin', 'GET', '/auth/me')); assert.deepEqual(me.menu_hidden.sort(), ['/crm/', '/gps/']);
  assert.equal((await api('admin', 'PUT', '/me/menu', { hidden: 'x' })).status, 400);
  ok(await api('admin', 'PUT', `/users/${U.accounts}/menu`, { hidden: ['/tasks/'] }));
  assert.deepEqual(ok(await api('acc', 'GET', '/me/menu')).hidden, ['/tasks/']);
  assert.equal((await api('acc', 'PUT', `/users/${U.admin}/menu`, { hidden: [] })).status, 403);
  ok(await api('admin', 'PUT', '/me/menu', { hidden: [] }));
});

test('project location: pin from the map / phone GPS; Google Maps link in the WhatsApp kit', async () => {
  const P = ok(await api('admin', 'GET', '/crm/all-projects')).find(p => p.for_sale) ?? ok(await api('admin', 'GET', '/crm/all-projects'))[0];
  assert.equal((await api('admin', 'PATCH', `/crm/projects/${P.id}`, { latitude: 20.39 })).status, 400, 'both needed');
  assert.equal((await api('admin', 'PATCH', `/crm/projects/${P.id}`, { latitude: 120, longitude: 72.9 })).status, 400, 'range checked');
  const r = ok(await api('admin', 'PATCH', `/crm/projects/${P.id}`, { latitude: 20.389312, longitude: 72.910645, location: 'Namdha, Vapi' }));
  assert.equal(r.latitude, 20.389312); assert.equal(r.longitude, 72.910645);
  assert.ok(ok(await api('admin', 'GET', '/crm/all-projects')).some(p => p.id === P.id && p.latitude === 20.389312));
  ok(await api('admin', 'PATCH', `/crm/projects/${P.id}`, { for_sale: true }));
  const l = ok(await api('admin', 'POST', '/crm/leads', { name: 'Pin Test', phone: '97' + String(Date.now()).slice(-8), project_id: P.id, source: 'Walk-in' }));
  const k = ok(await api('admin', 'GET', `/crm/leads/${l.id}/wa-kit`)); const loc = k.items.find(x => x.key === 'location');
  assert.ok(loc && loc.text.includes('maps.google.com/?q=20.389312,72.910645'), 'exact pin in the location message');
});

test('sales reset: only Super Admin, needs the typed confirmation, removes sales data, keeps HR', async () => {
  assert.equal((await api('acc', 'GET', '/admin/sales-reset')).status, 403);
  const pre = ok(await api('admin', 'GET', '/admin/sales-reset')); assert.ok(pre.parts.find(p => p.key === 'bookings').rows > 0, 'there is sales data to remove');
  assert.equal((await api('admin', 'POST', '/admin/sales-reset', { parts: ['bookings'], confirm: 'yes' })).status, 400);
  const emps = ok(await api('admin', 'GET', '/employees')).length;
  const r = ok(await api('admin', 'POST', '/admin/sales-reset', { parts: ['leads', 'bookings', 'inventory', 'partners', 'loans'], confirm: 'delete sales data' }));
  assert.ok(r.rows > 0);
  const d = ok(await api('admin', 'GET', '/crm/bookings-dashboard')); assert.equal(d.rows.length, 0);
  assert.equal(ok(await api('admin', 'GET', '/crm/leads?tab=')).length, 0);
  assert.equal(ok(await api('admin', 'GET', '/employees')).length, emps, 'employees untouched');
  ok(await api('admin', 'POST', '/accounts/sync'), 'books follow (entries of removed bookings are reversed)');
  assert.ok(ok(await api('admin', 'GET', '/admin/sales-reset')).parts.every(p => p.rows === 0));
});
