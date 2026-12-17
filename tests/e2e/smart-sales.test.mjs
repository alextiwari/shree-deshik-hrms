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
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
before(async () => { for (const k of ['admin', 'kavita']) await login(k); });

test('smart sales: pipeline, bulk change, visit photo', async () => {
  const ph = () => '8' + String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
  const a = ok(await api('admin', 'POST', '/crm/leads', { name: 'Pipe One', phone: ph(), source: 'Walk-in' }));
  const b = ok(await api('admin', 'POST', '/crm/leads', { name: 'Pipe Two', phone: ph(), source: 'Walk-in' }));
  const pl = ok(await api('admin', 'GET', '/crm/pipeline?q=Pipe')); assert.ok(pl.statuses.includes('negotiation')); assert.ok(pl.rows.some(r => r.id === a.id));
  const r = ok(await api('admin', 'POST', '/crm/leads/bulk', { ids: [a.id, b.id], status: 'warm', next_followup_at: new Date(Date.now() + 864e5).toISOString() })); assert.equal(r.changed, 2);
  const l = ok(await api('admin', 'GET', `/crm/leads/${a.id}`)); assert.equal(l.status, 'warm');
  assert.equal((await api('admin', 'POST', '/crm/leads/bulk', { ids: [a.id], status: 'lost' })).status, 400, 'lost needs a reason');
  assert.equal((await api('kavita', 'POST', '/crm/leads/bulk', { ids: [a.id], status: 'cold' })).status, 403, 'only managers');
  // visit + check-in photo
  const pj = ok(await api('admin', 'GET', '/crm/meta')).projects[0]; const when = new Date(Date.now() + 3600e3).toISOString();
  const v = ok(await api('admin', 'POST', '/crm/visits', { lead_id: a.id, project_id: pj.id, status: 'scheduled', remark: 'Coming tomorrow', visit_at: when, next_followup_at: when }));
  const vid = v.id ?? v.visit?.id; assert.ok(vid, JSON.stringify(v));
  const f = new FormData(); f.append('file', new Blob([PNG], { type: 'image/png' }), 'site.png');
  const p = ok(await api('admin', 'POST', `/crm/visits/${vid}/photo`, f)); assert.ok(p.file_id);
  // client 3D link: status only, no login, can be turned off
  const s3 = ok(await api('admin', 'POST', `/crm/projects/${pj.id}/share3d`, {})); assert.match(s3.token, /^[0-9a-f]{24}$/);
  const pub = await fetch(`${API}/public/3d/${s3.token}`); const pj3 = await pub.json(); assert.equal(pub.status, 200); assert.ok(Array.isArray(pj3.units));
  assert.ok(!JSON.stringify(pj3).includes('buyer_name') && !JSON.stringify(pj3).includes('"rate"'), 'no names or prices');
  assert.equal((await api('kavita', 'POST', `/crm/projects/${pj.id}/share3d`, { off: true })).status, 403);
  ok(await api('admin', 'POST', `/crm/projects/${pj.id}/share3d`, { off: true })); assert.equal((await fetch(`${API}/public/3d/${s3.token}`)).status, 404);
});
