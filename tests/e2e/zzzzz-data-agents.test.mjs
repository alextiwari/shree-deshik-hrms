// Department agents: find empty details, ask one by one, write the answer into the record; Shree chat; who is asked.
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

test('department agents: scan, ask, answer, skip, rights and settings', async () => {
  const p = ok(await api('admin', 'POST', '/projects-hub', { name: 'Agent Villas ' + Date.now(), crm_type: 'row_house' })).project;
  ok(await api('admin', 'POST', `/crm/projects/${p.id}/units/generate`, { kind: 'range', prefix: 'AG-', from: 1, to: 2, category: 'Row house', rate: 4000000, dry_run: false }));
  const r = ok(await api('admin', 'POST', '/agents/scan')); assert.ok(r.added > 0);
  assert.equal(ok(await api('admin', 'POST', '/agents/scan')).added, 0, 'the same question is not asked twice');
  const s = ok(await api('admin', 'GET', '/agents/summary')); assert.equal(s.agents.length, 6); assert.ok(s.open > 0); assert.equal(s.can_manage, true);
  assert.ok(!s.agents.some(a => /aadhaar|pan\b|bank/i.test(JSON.stringify(a))));

  const mine = async () => ok(await api('admin', 'GET', '/agents/questions?agent=projects')).filter(q => q.who.startsWith(p.name));
  const loc = (await mine()).find(q => /location/i.test(q.label)); assert.ok(loc, 'asks for the project location');
  assert.equal((await api('admin', 'POST', `/agents/questions/${loc.id}/answer`, { value: '1234 5678 9012' })).status, 400, 'Aadhaar-like numbers are refused');
  assert.equal(ok(await api('admin', 'POST', `/agents/questions/${loc.id}/answer`, { value: 'Namdha, Vapi' })).saved, true);
  assert.equal(ok(await api('admin', 'GET', `/projects-hub/${p.id}`)).project.location, 'Namdha, Vapi', 'the record is filled');
  assert.equal((await api('admin', 'POST', `/agents/questions/${loc.id}/answer`, { value: 'Other' })).status, 400, 'answered only once');

  // filled by someone else in the meantime → never overwritten
  const rera = (await mine()).find(q => /RERA/.test(q.label)); ok(await api('admin', 'PATCH', `/projects-hub/${p.id}`, { rera_no: 'PR/GJ/REAL/1' }));
  assert.equal(ok(await api('admin', 'POST', `/agents/questions/${rera.id}/answer`, { value: 'PR/GJ/WRONG/2' })).saved, false);
  assert.equal(ok(await api('admin', 'GET', `/projects-hub/${p.id}`)).project.rera_no, 'PR/GJ/REAL/1');

  const facing = (await mine()).filter(q => /facing/i.test(q.label)); assert.equal(facing.length, 2);
  assert.equal((await api('admin', 'POST', `/agents/questions/${facing[0].id}/answer`, { value: 'Upwards' })).status, 400);
  ok(await api('admin', 'POST', `/agents/questions/${facing[0].id}/answer`, { value: 'north east' }));
  ok(await api('admin', 'POST', `/agents/questions/${facing[1].id}/skip`));
  assert.ok(!(await mine()).some(q => q.id === facing[1].id), 'a skipped question is not asked now');
  const units = ok(await api('admin', 'GET', `/crm/inventory/units?all=1&size=50&project_id=${p.id}`)).rows; assert.ok(units.some(x => x.facing === 'North-East'));

  // only the chosen roles are asked
  assert.equal(ok(await api('ramesh', 'GET', '/agents/next')).question, null); assert.equal((await api('ramesh', 'GET', '/agents/questions?agent=hr')).status, 403);
  assert.equal((await api('ramesh', 'POST', `/agents/questions/${facing[1].id}/answer`, { value: 'East' })).status, 403); assert.equal((await api('ramesh', 'GET', '/agents/settings')).status, 403);
  const role = ok(await api('ramesh', 'GET', '/auth/me')).role;
  const set = ok(await api('admin', 'PUT', '/agents/settings', { roles: { projects: ['admin', role] } })); assert.ok(set.roles.projects.includes('super_admin'), 'Super Admin always stays');
  assert.ok(ok(await api('ramesh', 'GET', '/agents/next')).question, 'the new role is asked now'); assert.equal((await api('ramesh', 'GET', '/agents/questions?agent=hr')).status, 403, 'only that agent');
  assert.equal((await api('admin', 'PUT', '/agents/settings', { roles: { projects: ['nobody'] } })).status, 400);
  ok(await api('admin', 'PUT', '/agents/settings', { roles: { projects: ['super_admin', 'admin'] } }));
});

test('department agents in Shree chat: ask, answer, skip', async () => {
  const say = async text => ok(await api('admin', 'POST', '/assistant/ask', { text, lang: 'en' }));
  const a = await say('agent ke sawal'); assert.equal(a.intent, 'agent.ask', JSON.stringify(a)); assert.match(a.reply, /left\)/);
  const q = ok(await api('admin', 'GET', '/agents/next')).question; const good = { phone: '9812345678', date: '15/08/1990', number: '1200', email: 'a@b.in', select: q.options?.[0], text: 'Vapi' }[q.kind];
  const b = await say('jawab ' + good); assert.match(b.reply, /^Saved: /, b.reply);
  const after = ok(await api('admin', 'GET', '/agents/next')).question; assert.notEqual(after.id, q.id);
  const c = await say('skip question'); assert.match(c.reply, /7 days/);
  assert.notEqual((await say('today date kya hai')).intent, 'agent.ask', 'other questions still work');
  assert.notEqual((await say('loan agent report dikhao')).intent, 'agent.ask');
});
