// Sales CRM + many roles per person: end-to-end API tests (run with the other e2e tests).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD;
const T = {};
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`;
  let payload; if (body instanceof FormData) payload = body; else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(API + path, { method, headers, body: payload }); const txt = await r.text(); let json; try { json = JSON.parse(txt); } catch { json = txt; }
  return { status: r.status, body: json };
}
const ok = (r, msg) => { assert.ok(r.status >= 200 && r.status < 300, `${msg ?? ''} → HTTP ${r.status}: ${JSON.stringify(r.body).slice(0, 400)}`); return r.body; };
const base = String(7000000000 + Math.floor(Math.random() * 899999999)).slice(0, 7);
const ph = n => base + String(n).padStart(3, '0');
const U = {};

before(async () => {
  assert.ok(PW, 'DEMO_PASSWORD env var required');
  for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', acc: 'accounts@shreedeshik.demo', ravi: 'ravi@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW }), 'login ' + k).token;
  for (const u of ok(await api('admin', 'GET', '/users'))) U[u.email.split('@')[0]] = u.id;
});

test('one person, many roles: Sales Executive + Telecaller added to an employee; rights add up; removing them takes CRM away', async () => {
  assert.equal((await api('ravi', 'GET', '/crm/leads')).status, 403, 'plain employee has no CRM');
  assert.equal((await api('ravi', 'PUT', `/users/${U.ravi}/extra-roles`, { role_keys: ['sales_executive'] })).status, 403, 'employee cannot give roles');
  assert.equal((await api('admin', 'PUT', `/users/${U.ravi}/extra-roles`, { role_keys: ['super_admin'] })).status, 403);
  assert.equal((await api('admin', 'PUT', `/users/${U.ravi}/extra-roles`, { role_keys: ['no_such_role'] })).status, 400);
  const r = ok(await api('admin', 'PUT', `/users/${U.ravi}/extra-roles`, { role_keys: ['sales_executive', 'telecaller'] }));
  assert.deepEqual(r.extra_roles.sort(), ['sales_executive', 'telecaller']);
  const me = ok(await api('ravi', 'GET', '/auth/me'));
  assert.equal(me.role, 'employee'); assert.deepEqual(me.extra_roles, ['sales_executive', 'telecaller']);
  for (const p of ['crm.leads.own', 'crm.telecall', 'crm.inventory', 'crm.bookings']) assert.ok(me.permissions.includes(p), p);
  assert.ok(!me.permissions.includes('crm.receipts'));
  const users = ok(await api('admin', 'GET', '/users')); assert.equal(users.find(u => u.id === U.ravi).extra_roles.length, 2);
  assert.equal((await api('ravi', 'GET', '/payroll/runs')).status, 403, 'sales roles do not open payroll');
  ok(await api('ravi', 'GET', '/crm/meta'));
});

test('Sales CRM: inventory, leads with duplicate check & privacy, follow-up, telecalling, site visit form, hold → booking → receipt, dashboard', async () => {
  const projs = ok(await api('admin', 'GET', '/crm/all-projects')); assert.ok(projs.length, 'demo has projects'); const P = projs[0];
  assert.equal((await api('ravi', 'PATCH', `/crm/projects/${P.id}`, { for_sale: true })).status, 403, 'sales executive cannot change projects');
  ok(await api('admin', 'PATCH', `/crm/projects/${P.id}`, { for_sale: true, crm_type: 'apartment', location: 'Daman', progress_pct: 46 }));
  const bulk = ok(await api('admin', 'POST', `/crm/projects/${P.id}/units/bulk`, { from: 1, to: 4, floors: 2, config: '2BHK', area_sqft: 750, rate: 2500000, facing: 'East' }));
  assert.equal(bulk.added + bulk.skipped, 8);
  const units = ok(await api('ravi', 'GET', `/crm/projects/${P.id}/units`)); assert.ok(units.some(u => u.label === '101') && units.some(u => u.label === '204'));
  assert.ok(ok(await api('ravi', 'GET', '/crm/projects')).some(p => p.id === P.id && p.total >= 8));

  // leads
  const L1 = ok(await api('admin', 'POST', '/crm/leads', { name: 'Neeraj Test', phone: '+91 ' + ph(1), project_id: P.id, source: 'Facebook', budget: 3000000, owner_user_id: U.ravi }));
  assert.equal(L1.owner_user_id, U.ravi); assert.equal(L1.status, 'new');
  const dup = await api('admin', 'POST', '/crm/leads', { name: 'Again', phone: ph(1), source: 'Website' }); assert.equal(dup.status, 409); assert.match(dup.body.message, /already lead/);
  assert.equal((await api('admin', 'POST', '/crm/leads', { name: 'Short', phone: '12345', source: 'Website' })).status, 400);
  const L2 = ok(await api('admin', 'POST', '/crm/leads', { name: 'Other Person', phone: ph(2), source: 'Reference', owner_user_id: U.accounts }));
  assert.equal((await api('ravi', 'GET', `/crm/leads/${L2.id}`)).status, 403, 'cannot open someone else\'s lead');
  const mine = ok(await api('ravi', 'GET', '/crm/leads')); assert.ok(mine.some(l => l.id === L1.id)); assert.ok(!mine.some(l => l.id === L2.id), 'own leads only');
  assert.equal((await api('ravi', 'PATCH', `/crm/leads/${L1.id}`, { owner_user_id: U.accounts })).status, 403, 'only managers re-assign');
  ok(await api('ravi', 'GET', `/crm/check-phone?phone=${ph(1)}`)).exists === true || assert.fail('check-phone');

  // follow-up and telecalling
  assert.equal((await api('ravi', 'POST', `/crm/leads/${L1.id}/followup`, { status: 'warm', remark: 'x' })).status, 400, 'next date needed');
  ok(await api('ravi', 'POST', `/crm/leads/${L1.id}/followup`, { status: 'warm', remark: 'Wants corner flat', next_followup_at: new Date(Date.now() - 3600e3).toISOString() }));
  const q = ok(await api('ravi', 'GET', '/crm/telecall/queue')); assert.ok(q.some(l => l.id === L1.id), 'due lead is in the calling queue');
  const visitAt = new Date(Date.now() + 2 * 864e5).toISOString();
  const c = ok(await api('ravi', 'POST', `/crm/leads/${L1.id}/call`, { outcome: 'interested', duration_sec: 140, visit_at: visitAt }));
  assert.equal(c.status, 'ready_to_visit'); assert.ok(c.visit?.id);
  assert.ok(!ok(await api('ravi', 'GET', '/crm/telecall/queue')).some(l => l.id === L1.id), 'called lead leaves the queue');
  assert.equal(ok(await api('ravi', 'GET', '/crm/telecall/stats')).interested, 1);
  ok(await api('ravi', 'PATCH', `/crm/visits/${c.visit.id}`, { status: 'done_good', remark: 'Liked 101' }));
  const det = ok(await api('ravi', 'GET', `/crm/leads/${L1.id}`)); assert.equal(det.status, 'visit_done'); assert.ok(det.history.length >= 4); assert.ok(det.score > 60);

  // "Add New Site Visit" form: errors listed by field; then a new walk-in customer
  const bad = await api('ravi', 'POST', '/crm/visits', { project_id: P.id, status: 'done_good', remark: 'ok' }); assert.equal(bad.status, 400);
  assert.ok(bad.body.errors.some(e => /name/.test(e)) && bad.body.errors.some(e => /phone/.test(e)) && bad.body.errors.some(e => /next_followup_at/.test(e)));
  assert.equal((await api('ravi', 'POST', '/crm/visits', { name: 'X', phone: ph(1), source: 'Walk-in', project_id: P.id, status: 'warm', remark: 'r', next_followup_at: visitAt })).status, 409, 'known mobile must be chosen from Select lead');
  const v = ok(await api('ravi', 'POST', '/crm/visits', { name: 'Walk In Buyer', phone: ph(3), source: 'Walk-in', project_id: P.id, budget: 2800000, interest: '2BHK', status: 'warm', remark: 'Will bring family', next_followup_at: visitAt }));
  const L3 = ok(await api('ravi', 'GET', `/crm/leads/${v.lead_id}`)); assert.equal(L3.owner_user_id, U.ravi); assert.equal(L3.status, 'warm');
  assert.ok(ok(await api('ravi', 'GET', '/crm/visits?tab=upcoming')).some(x => x.id === c.visit.id) === false);

  // hold → booking → receipts
  const u101 = units.find(u => u.label === '101'), u102 = units.find(u => u.label === '102');
  ok(await api('ravi', 'PATCH', `/crm/units/${u101.id}`, { status: 'hold', hold_hours: 24 }));
  assert.equal((await api('ravi', 'PATCH', `/crm/units/${u102.id}`, { status: 'blocked' })).status, 403, 'only managers block');
  assert.equal((await api('ravi', 'PATCH', `/crm/units/${u102.id}`, { rate: 1 })).status, 403, 'only managers change price');
  const bk = ok(await api('ravi', 'POST', '/crm/bookings', { unit_id: u101.id, lead_id: L1.id, buyer_name: 'Neeraj Test', phone: ph(1), discount: 50000, booking_amount: 200000, mode: 'RTGS', loan_bank: 'SBI', loan_amount: 1500000 }));
  assert.equal(Number(bk.price), 2500000);
  assert.equal((await api('ravi', 'POST', '/crm/bookings', { unit_id: u101.id, buyer_name: 'Y', phone: ph(4) })).status, 409, 'unit cannot be booked twice');
  assert.equal(ok(await api('ravi', 'GET', `/crm/leads/${L1.id}`)).status, 'booked');
  assert.equal((await api('ravi', 'POST', `/crm/bookings/${bk.id}/receipts`, { paid_on: '2026-12-01', amount: 100000, mode: 'UPI' })).status, 403, 'sales cannot record payments');
  const rc = ok(await api('acc', 'POST', `/crm/bookings/${bk.id}/receipts`, { paid_on: '2026-12-01', amount: 100000, mode: 'UPI', reference: 'UTR123' })); assert.match(rc.receipt_no, /^SDI-R-\d{5}$/);
  const b = ok(await api('acc', 'GET', `/crm/bookings/${bk.id}`)); assert.equal(b.received, 300000); assert.equal(b.net, 2450000); assert.equal(b.receipts.length, 2);
  assert.ok(ok(await api('ravi', 'GET', '/crm/bookings')).some(x => x.id === bk.id));
  const after = ok(await api('ravi', 'GET', `/crm/projects/${P.id}/units`)); assert.equal(after.find(u => u.id === u101.id).status, 'booked');
  ok(await api('admin', 'POST', `/crm/bookings/${bk.id}/cancel`, { reason: 'Test cancel' }));
  assert.equal(ok(await api('ravi', 'GET', `/crm/projects/${P.id}/units`)).find(u => u.id === u101.id).status, 'available', 'cancel frees the unit');

  const dash = ok(await api('ravi', 'GET', '/crm/dashboard')); assert.ok(dash.leads.total >= 2); assert.ok(Array.isArray(dash.sources));
  const mdash = ok(await api('admin', 'GET', '/crm/dashboard')); assert.ok(mdash.team.some(t => t.id === U.ravi), 'manager sees the team');
});

test('leads arrive by themselves: website form (JSON + HTML page), WhatsApp & Facebook webhook, Excel/CSV import; duplicates never added twice', async () => {
  const s = ok(await api('admin', 'GET', '/crm/sources')); assert.ok(s.website_key && s.verify_token);
  assert.equal((await api('ravi', 'GET', '/crm/sources')).status, 403);
  const page = await fetch(`${API}/public/crm/form/${s.website_key}?src=Instagram`); assert.equal(page.status, 200); assert.match(await page.text(), /Send enquiry/);
  assert.equal((await fetch(`${API}/public/crm/form/wrong-key`)).status, 404);
  ok(await api(null, 'POST', `/public/crm/lead/${s.website_key}`, { name: 'Web Enquiry', phone: ph(10), message: '3BHK near Vapi', source: 'Website' }));
  ok(await api(null, 'POST', `/public/crm/lead/${s.website_key}`, { name: 'Web Enquiry again', phone: ph(10) }));
  assert.equal((await api(null, 'POST', '/public/crm/lead/nope', { name: 'X', phone: ph(11) })).status, 404);
  const form = await fetch(`${API}/public/crm/lead/${s.website_key}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ name: 'Form Post', phone: ph(12), thanks: '1', source: 'Instagram' }) });
  assert.equal(form.status, 200); assert.match(await form.text(), /Thank you/);
  const all = ok(await api('admin', 'GET', `/crm/leads?q=${base}`));
  assert.equal(all.filter(l => l.phone === ph(10)).length, 1, 'same mobile only once'); assert.equal(all.find(l => l.phone === ph(12)).source, 'Instagram');
  const web = ok(await api('admin', 'GET', `/crm/leads/${all.find(l => l.phone === ph(10)).id}`)); assert.ok(web.history.some(h => /again/.test(h.text)));

  assert.equal((await fetch(`${API}/public/crm/meta-webhook?hub.mode=subscribe&hub.verify_token=bad&hub.challenge=42`)).status, 403);
  const v = await fetch(`${API}/public/crm/meta-webhook?hub.mode=subscribe&hub.verify_token=${s.verify_token}&hub.challenge=4242`); assert.equal(await v.text(), '4242');
  const wa = { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { contacts: [{ wa_id: '91' + ph(20), profile: { name: 'WA Customer' } }], messages: [{ id: 'wamid.TEST' + base, from: '91' + ph(20), type: 'text', text: { body: 'Plot price in Sanjan?' } }] } }] }] };
  assert.equal((await fetch(`${API}/public/crm/meta-webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(wa) })).status, 200);
  await fetch(`${API}/public/crm/meta-webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(wa) });
  await new Promise(r => setTimeout(r, 400));
  const w = ok(await api('admin', 'GET', `/crm/leads?q=${ph(20)}`)); assert.equal(w.length, 1); assert.equal(w[0].source, 'WhatsApp'); assert.equal(w[0].name, 'WA Customer');
  // with an app secret set, unsigned webhook posts are refused
  ok(await api('admin', 'PUT', '/crm/sources', { app_secret: 'test-secret-123' })); assert.equal(ok(await api('admin', 'GET', '/crm/sources')).has_app_secret, true);
  assert.equal((await fetch(`${API}/public/crm/meta-webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(wa) })).status, 401);
  ok(await api('admin', 'PUT', '/crm/sources', { app_secret: null }));

  const csv = `Name,Mobile,Email,Project,Budget,Remark\nCsv One,${ph(30)},one@x.com,,45 Lacs,Wants villa\nCsv Dup,${ph(10)},,,,\nNo Phone,,,,,\n`;
  const f = new FormData(); f.append('source', '99acres'); f.append('file', new Blob([csv], { type: 'text/csv' }), 'leads.csv');
  const im = ok(await api('admin', 'POST', '/crm/leads/import', f)); assert.equal(im.added, 1); assert.equal(im.duplicates, 1); assert.equal(im.errors.length, 1);
  assert.equal(ok(await api('admin', 'GET', `/crm/leads?q=${ph(30)}`))[0].source, '99acres');
  assert.equal((await api('ravi', 'POST', '/crm/leads/import', f)).status, 403);
});

test('WhatsApp on a number: mark yes / no, WhatsApp call logged, list shows it; pipeline stage filter', async () => {
  const L = ok(await api('admin', 'POST', '/crm/leads', { name: 'WA Check', phone: ph(40), source: 'Website' }));
  let row = ok(await api('admin', 'GET', `/crm/leads?q=${ph(40)}`))[0]; assert.equal(row.wa_status, null, 'unknown at first');
  assert.equal((await api('admin', 'POST', `/crm/leads/${L.id}/wa-status`, {})).status, 400);
  ok(await api('admin', 'POST', `/crm/leads/${L.id}/wa-status`, { status: 'no' }));
  row = ok(await api('admin', 'GET', `/crm/leads?q=${ph(40)}`))[0]; assert.equal(row.wa_status, 'no');
  assert.ok(ok(await api('admin', 'GET', '/crm/leads?wa=no')).some(x => x.id === L.id));
  ok(await api('admin', 'POST', `/crm/leads/${L.id}/wa-status`, { status: 'yes', call: 'answered' }));
  const d = ok(await api('admin', 'GET', `/crm/leads/${L.id}`)); assert.equal(d.details.wa_status, 'yes');
  assert.ok(d.history.some(h => /WhatsApp call – talked/.test(h.text)));
  assert.ok(ok(await api('admin', 'GET', '/crm/leads?wa=yes')).some(x => x.id === L.id));
  // leads that came from WhatsApp count as "has WhatsApp"
  const W = ok(await api('admin', 'GET', `/crm/leads?q=${ph(20)}`))[0]; if (W) assert.equal(W.wa_status, 'yes');
  // stage filter: a fresh lead is not "qualified"; booked stage only has booked leads
  assert.ok(!ok(await api('admin', 'GET', '/crm/leads?stage=qualified')).some(x => x.id === L.id));
  assert.ok(ok(await api('admin', 'GET', '/crm/leads?stage=booked')).every(x => x.status === 'booked'));
});

test('removing extra roles takes CRM away again', async () => {
  ok(await api('admin', 'PUT', `/users/${U.ravi}/extra-roles`, { role_keys: [] }));
  assert.equal((await api('ravi', 'GET', '/crm/leads')).status, 403);
  assert.deepEqual(ok(await api('ravi', 'GET', '/auth/me')).extra_roles, []);
});
