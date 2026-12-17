// "Today – my work": every login gets its own list, built only from its own rights.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
const API = process.env.API_URL || 'http://localhost:4000/api'; const PW = process.env.DEMO_PASSWORD; const T = {};
const login = async k => { const r = await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${k}@shreedeshik.demo`, password: PW }) }); const j = await r.json(); T[k] = j.token; };
// other test files may end sessions while this one runs, so log in again once on 401
const get = async (who, path, again = true) => { const r = await fetch(API + path, { headers: { Authorization: `Bearer ${T[who]}` } }); if (r.status === 401 && again) { await new Promise(z => setTimeout(z, 1200)); await login(who); return get(who, path, false); } return { status: r.status, body: await r.json().catch(() => null) }; };
before(async () => { for (const k of ['admin', 'accounts', 'kavita', 'sunita']) await login(k); });
test('today: each person sees only the parts of their rights', async () => {
  const keys = async w => { const r = await get(w, '/me/today'); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.ok(Array.isArray(r.body.sections)); return r.body.sections.map(s => s.key); };
  const a = await keys('admin'); for (const k of ['followups', 'dues', 'verify']) assert.ok(a.includes(k), `admin has ${k}`);
  const acc = await keys('accounts'); assert.ok(acc.includes('verify')); assert.ok(!acc.includes('followups'), 'accounts has no sales calls');
  const kv = await keys('kavita'); assert.ok(!kv.includes('verify'), 'sales person does not verify receipts');
  const su = await keys('sunita'); assert.ok(!su.includes('followups') && !su.includes('verify') && !su.includes('dues'), 'no CRM parts without CRM rights');
});
