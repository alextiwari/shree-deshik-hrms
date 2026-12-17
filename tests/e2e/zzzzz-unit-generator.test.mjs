// Smart sales: pipeline board, bulk changes (managers only), photo at site-visit check-in.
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
before(async () => { for (const k of ['admin', 'kavita']) await login(k); });

test('unit generator: preview, create, no duplicates, template download', async () => {
  const pj = ok(await api('admin', 'POST', '/projects-hub', { name: 'Gen Tower ' + Date.now(), crm_type: 'apartment' }));
  const pid = pj.id ?? pj.project?.id; assert.ok(pid, JSON.stringify(pj));
  const form = { kind: 'tower', wings: 'A, B', floor_from: 0, floor_to: 3, per_floor: 4, types: [{ from: 1, to: 2, config: '2BHK', area: 1050, rate: 3500000, facing: 'East' }, { from: 3, to: 4, config: '3BHK', area: 1450 }] };
  const pv = ok(await api('admin', 'POST', `/crm/projects/${pid}/units/generate`, form)); assert.equal(pv.dry_run, true); assert.equal(pv.new, 32); assert.ok(ok(await api('admin', 'POST', `/crm/projects/${pid}/units/generate`, { ...form, floor_from: 1 })).sample.some(s => s.label === 'A101' && s.config === '2BHK'));
  assert.ok(pv.sample.some(s => s.label === 'AG01'), 'ground floor labels');
  assert.equal((await api('kavita', 'POST', `/crm/projects/${pid}/units/generate`, { ...form, dry_run: false })).status, 403, 'needs inventory rights');
  const mk = ok(await api('admin', 'POST', `/crm/projects/${pid}/units/generate`, { ...form, dry_run: false })); assert.equal(mk.added, 32);
  const again = ok(await api('admin', 'POST', `/crm/projects/${pid}/units/generate`, form)); assert.equal(again.new, 0); assert.equal(again.existing_count, 32);
  const range = ok(await api('admin', 'POST', `/crm/projects/${pid}/units/generate`, { kind: 'range', prefix: 'S-', from: 1, to: 5, pad: 2, category: 'Shop', dry_run: false })); assert.equal(range.added, 5);
  assert.equal((await api('admin', 'POST', `/crm/projects/${pid}/units/generate`, { kind: 'tower', wings: 'A', floor_from: 1, floor_to: 100, per_floor: 4 })).status, 400);
  for (const q of ['', '?with_units=1']) {
    const r = await fetch(`${API}/crm/projects/${pid}/units/template${q}`, { headers: { Authorization: `Bearer ${T.admin}` } });
    assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /spreadsheetml/); const b = Buffer.from(await r.arrayBuffer()); assert.equal(b.subarray(0, 2).toString(), 'PK');
    if (q) assert.ok(b.length > 6000);
  }
});

test('project master: unit types & floor plans section is saved with the project', async () => {
  const p = ok(await api('admin', 'POST', '/projects-hub', { name: 'Types ' + Date.now(), crm_type: 'row_house' })).project;
  ok(await api('admin', 'PATCH', `/projects-hub/${p.id}`, { profile: { unit_types: { types: [{ name: 'Type A', config: '3 BHK', land_area: 1200, construction_area: 1650, count: 20 }] } }, rera_no: 'PR/GJ/TEST/1', location: 'Namdha, Vapi' }));
  const d = ok(await api('admin', 'GET', `/projects-hub/${p.id}`)); assert.equal(d.project.profile.unit_types.types[0].construction_area, 1650); assert.equal(d.project.location, 'Namdha, Vapi');
  assert.equal((await api('admin', 'PATCH', `/projects-hub/${p.id}`, { profile: { nonsense: {} } })).status, 400);
});

