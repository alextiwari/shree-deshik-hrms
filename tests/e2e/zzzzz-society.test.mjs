// Society formation per project: checklist, members = booked / sold units, rights.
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
before(async () => { for (const k of ['admin', 'kavita', 'ramesh']) await login(k); });


test('society formation: steps, details, members of booked units only, rights', async () => {
  const p = ok(await api('admin', 'POST', '/projects-hub', { name: 'Society Villas ' + Date.now(), crm_type: 'row_house' })).project;
  ok(await api('admin', 'POST', `/crm/projects/${p.id}/units/generate`, { kind: 'range', prefix: 'V-', from: 1, to: 3, category: 'Row house', rate: 4500000, dry_run: false }));
  const units = ok(await api('admin', 'GET', `/crm/inventory/units?all=1&size=50&project_id=${p.id}`)).rows; assert.equal(units.length, 3);
  const phone = '97' + String(Date.now()).slice(-8);
  ok(await api('admin', 'POST', '/crm/bookings', { unit_id: units[0].id, buyer_name: 'Society Buyer', phone, booking_amount: 100000, mode: 'RTGS' }));

  const s0 = ok(await api('admin', 'GET', `/projects/${p.id}/society`));
  assert.equal(s0.society.status, 'planning'); assert.equal(s0.summary.steps_done, 0); assert.ok(s0.steps.length >= 10);
  assert.equal(s0.members.length, 1, 'only the booked unit is a member'); assert.equal(s0.members[0].owner, 'Society Buyer');

  const s1 = ok(await api('admin', 'PUT', `/projects/${p.id}/society`, { name: 'Society Villas CHS Ltd.', chief_promoter: 'Society Buyer', status: 'applied', steps: { meeting: { done: true, date: '2026-12-20' } } }));
  assert.equal(s1.summary.steps_done, 1); assert.equal(s1.society.name, 'Society Villas CHS Ltd.'); assert.equal(s1.steps.find(x => x.key === 'meeting').date, '2026-12-20');
  const s2 = ok(await api('admin', 'PUT', `/projects/${p.id}/society`, { reg_no: 'GJ/VLS/123', reg_date: '2026-12-26' }));
  assert.equal(s2.society.name, 'Society Villas CHS Ltd.', 'other fields kept'); assert.equal(s2.society.reg_date, '2026-12-26'); assert.equal(s2.summary.steps_done, 1, 'steps kept');
  assert.equal((await api('admin', 'PUT', `/projects/${p.id}/society`, { steps: { nonsense: { done: true } } })).status, 400);
  assert.equal((await api('admin', 'PUT', `/projects/${p.id}/society`, { status: 'whatever' })).status, 400);

  const m = ok(await api('admin', 'PUT', `/projects/${p.id}/society/members/${units[0].id}`, { form: true, share_paid: true, remark: 'Cheque pending' }));
  assert.equal(m.form, true); assert.equal(m.deposit_paid, false);
  for (const k of ['deposit_paid', 'bylaws_signed', 'kyc']) ok(await api('admin', 'PUT', `/projects/${p.id}/society/members/${units[0].id}`, { [k]: true }));
  const s3 = ok(await api('admin', 'GET', `/projects/${p.id}/society`)); assert.equal(s3.summary.complete, 1); assert.equal(s3.members[0].remark, 'Cheque pending');
  assert.equal((await api('admin', 'PUT', `/projects/${p.id}/society/members/${units[1].id}`, { form: true })).status, 400, 'free unit is not a member');

  assert.equal((await api('ramesh', 'GET', `/projects/${p.id}/society`)).status, 403, 'site labour cannot see it');
  assert.equal((await api('ramesh', 'PUT', `/projects/${p.id}/society`, { status: 'registered' })).status, 403);
});
