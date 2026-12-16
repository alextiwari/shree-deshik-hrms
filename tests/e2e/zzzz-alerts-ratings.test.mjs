// Old ideas batch A — #6 new-device login alert, #8 ending-soon list + vehicle papers, #30 monthly rating.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD; const T = {};
async function api(who, method, path, body, extra = {}) {
  const headers = { ...extra }; if (who) headers.Authorization = `Bearer ${T[who]}`; if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); const buf = Buffer.from(await r.arrayBuffer()); let json; try { json = JSON.parse(buf.toString()); } catch { json = null; }
  return { status: r.status, body: json, buf };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const login = async (email, extra) => { const b = ok(await api(null, 'POST', '/auth/login', { email, password: PW }, extra)); assert.ok(b.token, `login ${email}: ${JSON.stringify(b)}`); return b.token; };
const month = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 7);
before(async () => { for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', hr: 'hr@shreedeshik.demo', ravi: 'ravi@shreedeshik.demo', site: 'site@shreedeshik.demo' })) T[k] = await login(email); T.deepak = await login('deepak@shreedeshik.demo'); });

test('#6 a login from a new phone sends one alert to the account owner', async () => {
  const count = async () => ok(await api('ravi', 'GET', '/me/notifications')).filter(n => n.title === '🔐 New device login').length;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const settle = async want => { for (let i = 0; i < 30 && (await count()) < want; i++) await sleep(200); await sleep(600); }; // login bookkeeping runs in the background
  const before = await count(); const dev = `test-phone-${Date.now()}`;
  await login('ravi@shreedeshik.demo', { 'x-device-id': dev, 'x-device-name': 'Test Phone' }); await settle(before + 1);
  assert.equal(await count(), before + 1, `alert for a new phone (${JSON.stringify(ok(await api('ravi', 'GET', '/me/notifications')).slice(0, 3).map(n => n.title))})`);
  await login('ravi@shreedeshik.demo', { 'x-device-id': dev, 'x-device-name': 'Test Phone' }); await settle(before + 2);
  assert.equal(await count(), before + 1, 'same phone again → no second alert');
  await login('ravi@shreedeshik.demo'); await settle(before + 2);
  assert.equal(await count(), before + 1, 'usual device → no alert');
});

test('#8 ending-soon list follows permissions; vehicle papers show up and alerts run', async () => {
  const rp = ok(await api('deepak', 'GET', '/auth/me')).permissions; assert.equal((await api('deepak', 'GET', '/expiring')).status, 403, `deepak perms: ${rp}`);
  const v = ok(await api('admin', 'GET', '/vehicles/papers'));
  if (v.length) {
    const soon = new Date(Date.now() + 330 * 60000 + 7 * 86400000).toISOString().slice(0, 10);
    ok(await api('admin', 'PUT', `/vehicles/${v[0].id}/papers`, { puc_until: soon }));
    const l = ok(await api('admin', 'GET', '/expiring?days=30'));
    const row = l.find(r => r.kind === 'vehicle' && r.id === v[0].id && r.title === 'Vehicle PUC'); assert.ok(row); assert.equal(Number(row.days_left), 7);
    assert.equal((await api('deepak', 'PUT', `/vehicles/${v[0].id}/papers`, { puc_until: soon })).status, 403, 'a driver does not edit vehicle papers');
    ok(await api('admin', 'PUT', `/vehicles/${v[0].id}/papers`, { puc_until: null }));
  }
  // HR sees employee papers; company documents / vehicles / asset warranties only with the matching rights (HR Manager has them) –
  // checked against HR's own rights so the test does not depend on what happens to be ending in the demo data on the run date
  const hp = ok(await api('hr', 'GET', '/auth/me')).permissions; const has = p => hp.includes('*') || hp.includes(p);
  const allowed = [...(has('hr.lifecycle') ? ['employee_document', 'insurance'] : []), ...(has('org.manage') || has('construction.view') ? ['project_document'] : []), ...(has('assets.manage') || has('org.manage') ? ['vehicle', 'asset_warranty'] : [])];
  const hrList = ok(await api('hr', 'GET', '/expiring')); assert.ok(hrList.every(r => allowed.includes(r.kind)), `HR sees only what HR's rights allow: ${[...new Set(hrList.map(r => r.kind))]}`);
  const r = ok(await api('admin', 'POST', '/jobs/expiry-daily/run')); assert.ok('hr' in r && 'org' in r);
});

test('#30 monthly rating: own team only, never yourself, note for low stars, employee sees it', async () => {
  const ravi = ok(await api('ravi', 'GET', '/auth/me')); const raviEmp = ravi.employee?.id;
  const team = ok(await api('hr', 'GET', `/ratings?month=${month}`));
  const row = team.rows.find(x => x.id === raviEmp) ?? team.rows[0]; assert.ok(row, 'HR sees employees');
  assert.equal((await api('hr', 'PUT', '/ratings', { employee_id: row.id, month, rating: 2 })).status, 400, 'note needed for 2 stars');
  assert.equal((await api('hr', 'PUT', '/ratings', { employee_id: row.id, month: '2999-01', rating: 4 })).status, 400, 'no future month');
  ok(await api('hr', 'PUT', '/ratings', { employee_id: row.id, month, rating: 4, note: 'Good work on site' }));
  ok(await api('hr', 'PUT', '/ratings', { employee_id: row.id, month, rating: 5 }), 'can change');
  if (row.id === raviEmp) { const mine = ok(await api('ravi', 'GET', '/me/ratings')); assert.equal(mine.find(m => m.month === month)?.rating, 5); }
  const me = ok(await api('hr', 'GET', '/auth/me')); const hrEmp = me.employee?.id;
  if (hrEmp) assert.equal((await api('hr', 'PUT', '/ratings', { employee_id: hrEmp, month, rating: 5 })).status, 403, 'not yourself');
  // Ravi has no team → cannot rate HR
  if (hrEmp) assert.equal((await api('ravi', 'PUT', '/ratings', { employee_id: hrEmp, month, rating: 5 })).status, 403);
  const rep = ok(await api('hr', 'GET', `/ratings/report?from=${month}&to=${month}`)); assert.ok(rep.rows.some(x => x.id === row.id && x.average === 5));
  const x = await api('hr', 'GET', `/ratings/report?from=${month}&to=${month}&format=xlsx`); assert.equal(x.status, 200); assert.equal(x.buf.subarray(0, 2).toString(), 'PK');
});
