// Premium UI back end + Plan Studio: global search (scoped), inventory overview, plan versions & drafts (no status change), 3D model upload checks.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD; const T = {};
async function api(who, method, path, body, form) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`; if (body !== undefined && !form) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + path, { method, headers, body: form ?? (body === undefined ? undefined : JSON.stringify(body)) }); const txt = await r.text(); let json; try { json = JSON.parse(txt); } catch { json = txt; }
  return { status: r.status, body: json };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };
const login = async who => { T[who] = ok(await api(null, 'POST', '/auth/login', { email: `${who}@shreedeshik.demo`, password: PW })).token; };
function glb(meshes = 1) {
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0', generator: 'sdi-test' }, meshes: Array.from({ length: meshes }, () => ({ primitives: [] })) })); const pad = (4 - json.length % 4) % 4;
  const j = Buffer.concat([json, Buffer.alloc(pad, 0x20)]); const len = 12 + 8 + j.length; const b = Buffer.alloc(len);
  b.write('glTF', 0); b.writeUInt32LE(2, 4); b.writeUInt32LE(len, 8); b.writeUInt32LE(j.length, 12); b.writeUInt32LE(0x4E4F534A, 16); j.copy(b, 20); return b;
}
const form = (buf, name) => { const f = new FormData(); f.append('file', new Blob([buf]), name); return f; };
let P;
before(async () => { for (const k of ['admin', 'deepak', 'ravi']) await login(k); P = ok(await api('admin', 'GET', '/crm/all-projects'))[0]; ok(await api('admin', 'PATCH', `/crm/projects/${P.id}`, { for_sale: true })); });

test('global search finds projects / units for the right people only', async () => {
  const r = ok(await api('admin', 'GET', `/search?q=${encodeURIComponent(P.name.slice(0, 5))}`)); assert.ok(r.groups.some(g => g.key === 'projects'));
  const d = ok(await api('deepak', 'GET', `/search?q=${encodeURIComponent(P.name.slice(0, 5))}`)); assert.ok(!d.groups.some(g => ['units', 'bookings', 'leads'].includes(g.key)), 'driver sees no sales data');
  assert.deepEqual(ok(await api('admin', 'GET', '/search?q=a')).groups, [], 'needs 2 letters');
});

test('inventory overview adds up', async () => {
  const o = ok(await api('admin', 'GET', '/crm/inventory/overview')); const t = o.totals;
  assert.equal(t.total, t.available + t.hold + t.booked + t.sold + t.blocked); assert.equal(o.projects.reduce((a, p) => a + p.total, 0), t.total);
  assert.equal((await api('deepak', 'GET', '/crm/inventory/overview')).status, 403);
});

test('plan versions & drafts never change unit status; 3D model upload is validated', async () => {
  let units = ok(await api('admin', 'GET', `/crm/projects/${P.id}/units`));
  if (units.length < 2) { ok(await api('admin', 'POST', `/crm/projects/${P.id}/units/bulk`, { from: 91, to: 92, floors: 1, config: 'Plot', area_sqft: 1200, rate: 2000000 })); units = ok(await api('admin', 'GET', `/crm/projects/${P.id}/units`)); }
  const before = Object.fromEntries(units.map(u => [u.id, u.status]));
  const v0 = ok(await api('admin', 'GET', `/crm/projects/${P.id}/plan/versions`)).length;
  const shaped = units.slice(0, 2).map((u, i) => ({ label: u.label, shape: [10 + i * 60, 10, 60 + i * 60, 80] }));
  ok(await api('admin', 'PUT', `/crm/projects/${P.id}/plan/units`, { units: shaped }));
  ok(await api('admin', 'PUT', `/crm/projects/${P.id}/plan`, { site_plan: { kind: 'layout', aspect: 0.6, amenities: [{ name: 'Garden', x: 10, y: 10 }] } }));
  const d = ok(await api('admin', 'POST', `/crm/projects/${P.id}/plan/draft`, { units: shaped.map(u => ({ ...u, shape: u.shape.map(n => n + 5) })), site_plan: { kind: 'layout', amenities: [] }, note: 'try' }));
  const vs = ok(await api('admin', 'GET', `/crm/projects/${P.id}/plan/versions`)); assert.equal(vs.length, v0 + 2); assert.equal(vs[0].status, 'draft'); assert.equal(vs[1].status, 'published');
  const dv = ok(await api('admin', 'GET', `/crm/plan-versions/${d.id}`)); assert.equal(dv.units.length, 2);
  const live = ok(await api('admin', 'GET', `/crm/projects/${P.id}/plan`)); assert.equal(live.project.site_plan.amenities.length, 1, 'draft does not change the live plan');
  const after = ok(await api('admin', 'GET', `/crm/projects/${P.id}/units`)); for (const u of after) if (before[u.id]) assert.equal(u.status, before[u.id], `status of ${u.label} unchanged`);
  assert.equal((await api('ravi', 'POST', `/crm/projects/${P.id}/plan/draft`, { units: [] })).status, 403);

  assert.equal((await api('admin', 'POST', `/crm/projects/${P.id}/model`, undefined, form(Buffer.from('v 0 0 0\nf 1 1 1\n'), 'house.obj'))).status, 400, 'OBJ explained, not stored');
  const bad = glb(); bad.writeUInt32LE(bad.length + 50, 8);
  assert.equal((await api('admin', 'POST', `/crm/projects/${P.id}/model`, undefined, form(bad, 'cut.glb'))).status, 400, 'incomplete GLB');
  assert.equal((await api('admin', 'POST', `/crm/projects/${P.id}/model`, undefined, form(glb(0), 'empty.glb'))).status, 400, 'no meshes');
  const m = ok(await api('admin', 'POST', `/crm/projects/${P.id}/model`, undefined, form(glb(3), 'villa.glb'))); assert.equal(m.meta.meshes, 3); assert.equal(m.meta.format, 'GLB');
  const pl = ok(await api('admin', 'GET', `/crm/projects/${P.id}/plan`)); assert.equal(pl.project.model_file_id, m.file_id);
  assert.equal((await fetch(`${API}/files/${m.file_id}`, { headers: { Authorization: `Bearer ${T.admin}` } })).status, 200, 'staff with inventory rights can view the model');
  assert.equal((await fetch(`${API}/files/${m.file_id}`, { headers: { Authorization: `Bearer ${T.deepak}` } })).status, 403, 'others cannot');
  assert.equal((await api('ravi', 'POST', `/crm/projects/${P.id}/model`, undefined, form(glb(), 'x.glb'))).status, 403);
  ok(await api('admin', 'POST', `/crm/projects/${P.id}/model/remove`));
});
