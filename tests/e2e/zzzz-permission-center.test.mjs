// Permission Center — no escalation, Super Admin protection, high-risk approval, temporary access, field-level rights, templates, history.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD; const T = {};
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`; if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); let json; const txt = await r.text(); try { json = JSON.parse(txt); } catch { json = txt; }
  return { status: r.status, body: json };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };
const login = async (who, email = `${who}@shreedeshik.demo`, pw = PW) => { T[who] = ok(await api(null, 'POST', '/auth/login', { email, password: pw }), `login ${who}`).token; };
const stamp = String(Date.now()).slice(-6); const sk = stamp.replace(/\d/g, d => 'abcdefghij'[d]); let ravi, raviEmp, superId;
before(async () => {
  for (const k of ['admin', 'ravi']) await login(k);
  const me = ok(await api('ravi', 'GET', '/auth/me')); ravi = me.user_id ?? me.id; raviEmp = me.employee?.id;
  superId = ok(await api('admin', 'GET', '/auth/me')).user_id;
  // a limited manager: may manage users but has only a few rights himself
  ok(await api('admin', 'POST', '/roles', { key: `pc_mgr_${sk}`, name: `PC manager ${stamp}`, permissions: ['roles.manage', 'audit.read', 'crm.leads.own', 'crm.field.contact'] }));
  const u = ok(await api('admin', 'POST', '/users', { email: `pc${stamp}@shreedeshik.demo`, role_key: `pc_mgr_${sk}` }));
  await login('mgr', `pc${stamp}@shreedeshik.demo`, u.temporary_password);
  const np = `Pc-Test-${stamp}x!`; ok(await api('mgr', 'POST', '/auth/change-password', { current_password: u.temporary_password, new_password: np })); await login('mgr', `pc${stamp}@shreedeshik.demo`, np);
});
const perm = (who, uid, body) => api(who, 'POST', `/permission-center/users/${uid}/permission`, body);

test('no escalation: only rights you have; never your own; never the Super Admin', async () => {
  assert.equal((await perm('mgr', ravi, { permission: 'payroll.approve', mode: 'grant' })).status, 403, 'right he does not have');
  assert.equal((await api('mgr', 'POST', `/users/${ravi}/permissions`, { permission: 'payroll.approve', mode: 'grant' })).status, 403, 'old endpoint guarded too');
  assert.equal(ok(await perm('mgr', ravi, { permission: 'crm.leads.own', mode: 'grant', reason: 'covering sales desk' })).status, 'applied');
  const pv = ok(await api('mgr', 'GET', `/permission-center/users/${ravi}/preview`)); assert.equal(pv.rights.find(r => r.permission === 'crm.leads.own').source, 'granted to this person');
  const mgrId = ok(await api('mgr', 'GET', '/auth/me')).user_id;
  assert.equal((await perm('mgr', mgrId, { permission: 'crm.leads.own', mode: 'revoke' })).status, 403, 'not own rights');
  assert.equal((await api('mgr', 'PUT', `/users/${mgrId}/extra-roles`, { role_keys: ['accountant'] })).status, 403, 'not own roles');
  assert.equal((await api('mgr', 'PUT', `/users/${ravi}/extra-roles`, { role_keys: ['accountant'] })).status, 403, 'role with more rights than he has');
  assert.equal((await perm('mgr', superId, { permission: 'crm.leads.own', mode: 'revoke' })).status, 403, 'Super Admin cannot be reduced');
  assert.equal((await perm('admin', superId, { permission: 'crm.leads.own', mode: 'revoke' })).status, 403, 'not even by a Super Admin');
  assert.equal((await api('mgr', 'POST', '/roles', { key: `pc_x_${sk}`, name: 'X', permissions: ['salary.edit'] })).status, 403, 'role creation within authority');
  const roles = ok(await api('admin', 'GET', '/permission-center/meta')).roles; const mine = roles.find(r => r.key === `pc_mgr_${sk}`);
  assert.equal((await api('mgr', 'PUT', `/permission-center/roles/${mine.id}`, { permissions: [...mine.permissions, 'crm.export'] })).status, 403, 'not his own role');
  assert.equal((await api('admin', 'PUT', `/permission-center/roles/${roles.find(r => r.key === 'admin').id}`, { permissions: [] })).status, 400, 'admin role has fixed rights');
  ok(await perm('admin', ravi, { permission: 'crm.leads.own', mode: 'inherit' }));
});

test('high-risk right from a non-Super Admin waits for the Super Admin', async () => {
  const r = ok(await perm('mgr', ravi, { permission: 'audit.read', mode: 'grant', reason: 'audit help' })); assert.equal(r.status, 'requested');
  assert.ok(!ok(await api('admin', 'GET', `/permission-center/users/${ravi}/preview`)).effective.includes('audit.read'), 'not given yet');
  const q = ok(await api('admin', 'GET', '/permission-center/requests')).find(x => x.target_id === ravi && x.payload.permission === 'audit.read');
  assert.equal((await api('mgr', 'POST', `/permission-center/requests/${q.id}/decide`, { decision: 'approved' })).status, 403, 'only the Super Admin decides');
  ok(await api('admin', 'POST', `/permission-center/requests/${q.id}/decide`, { decision: 'approved' }));
  assert.ok(ok(await api('admin', 'GET', `/permission-center/users/${ravi}/preview`)).effective.includes('audit.read'));
  ok(await perm('admin', ravi, { permission: 'audit.read', mode: 'inherit' }));
});

test('temporary access: starts later, ends on time', async () => {
  const later = new Date(Date.now() + 3 * 86400000).toISOString();
  ok(await perm('admin', ravi, { permission: 'reports.read', mode: 'grant', starts_at: later, expires_at: new Date(Date.now() + 5 * 86400000).toISOString() }));
  assert.ok(!ok(await api('ravi', 'GET', '/auth/me')).permissions.includes('reports.read'), 'not before the start date');
  const pv = ok(await api('admin', 'GET', `/permission-center/users/${ravi}/preview`)); assert.equal(pv.overrides.find(o => o.permission === 'reports.read').scheduled, true);
  assert.equal((await perm('admin', ravi, { permission: 'reports.read', mode: 'grant', expires_at: '2020-01-01T00:00:00Z' })).status, 400);
  ok(await perm('admin', ravi, { permission: 'reports.read', mode: 'grant' }));
  assert.ok(ok(await api('ravi', 'GET', '/auth/me')).permissions.includes('reports.read'));
  ok(await perm('admin', ravi, { permission: 'reports.read', mode: 'inherit' }));
});

test('field-level: contact masked, price/discount blocked, payments hidden – by the server', async () => {
  ok(await api('admin', 'PUT', `/users/${ravi}/extra-roles`, { role_keys: ['sales_executive'] })); await login('ravi');
  try {
    const before = ok(await api('ravi', 'GET', '/crm/leads')); const withPhone = before.find(l => l.phone && /^\d{10}$/.test(l.phone));
    for (const p of ['crm.field.contact', 'crm.field.price', 'crm.field.payments']) ok(await perm('admin', ravi, { permission: p, mode: 'revoke' }));
    await login('ravi');
    const leads = ok(await api('ravi', 'GET', '/crm/leads')); assert.ok(leads.every(l => !l.phone || /•/.test(l.phone)), 'phones masked');
    if (withPhone) { const one = ok(await api('ravi', 'GET', `/crm/leads/${withPhone.id}`)); assert.match(one.phone, /•/); }
    const P = ok(await api('admin', 'GET', '/crm/all-projects'))[0]; let unit = ok(await api('admin', 'GET', `/crm/projects/${P.id}/units`)).find(u => u.status === 'available' && Number(u.rate) > 0);
    if (unit) {
      assert.equal((await api('ravi', 'POST', '/crm/bookings', { unit_id: unit.id, buyer_name: 'PC test', phone: '97' + stamp + '11', discount: 5000 })).status, 403, 'no discount without the price right');
      assert.equal((await api('ravi', 'POST', '/crm/bookings', { unit_id: unit.id, buyer_name: 'PC test', phone: '97' + stamp + '11', price: Number(unit.rate) + 1 })).status, 403, 'no own price');
    }
    const bks = ok(await api('ravi', 'GET', '/crm/bookings')); assert.ok(bks.every(b => b.received === null), 'amounts hidden');
    if (bks[0]) { const b = ok(await api('ravi', 'GET', `/crm/bookings/${bks[0].id}`)); assert.equal(b.receipts, null); assert.equal((await api('ravi', 'GET', `/crm/bookings/${bks[0].id}/ledger`)).status, 403); }
  } finally {
    for (const p of ['crm.field.contact', 'crm.field.price', 'crm.field.payments']) ok(await perm('admin', ravi, { permission: p, mode: 'inherit' }));
    ok(await api('admin', 'PUT', `/users/${ravi}/extra-roles`, { role_keys: [] })); await login('ravi');
  }
});

test('templates, bulk, reset to default, history', async () => {
  assert.equal((await api('mgr', 'POST', '/permission-center/templates', { name: `T${stamp}`, permissions: ['salary.edit'] })).status, 403, 'template within authority');
  const t = ok(await api('admin', 'POST', '/permission-center/templates', { name: `Desk ${stamp}`, permissions: ['crm.inventory', 'reports.read'] }));
  const r = ok(await api('admin', 'POST', `/permission-center/templates/${t.id}/apply`, { to: 'users', user_ids: [ravi] })); assert.equal(r.applied, 2);
  const b = ok(await api('admin', 'POST', '/permission-center/bulk', { user_ids: [ravi], permissions: ['crm.inventory', 'reports.read'], mode: 'inherit' })); assert.equal(b.applied, 2);
  ok(await api('admin', 'POST', `/permission-center/templates/${t.id}/delete`));
  const roles = ok(await api('admin', 'GET', '/permission-center/meta')).roles; const se = roles.find(x => x.key === 'telecaller');
  assert.equal((await api('admin', 'POST', `/permission-center/roles/${se.id}/reset`, {})).status, 400, 'needs confirmation');
  ok(await api('admin', 'POST', `/permission-center/roles/${se.id}/reset`, { confirm: true }));
  const h = ok(await api('admin', 'GET', '/permission-center/history')); assert.ok(h.some(x => x.action === 'permission.grant')); assert.ok(h.some(x => x.action === 'role.reset'));
  assert.equal((await api('ravi', 'GET', '/permission-center/meta')).status, 403);
});
