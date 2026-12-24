// Vastu Compass: off by default for everyone except Super Admin / Admin; the Admin switches it on and off person by person.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD; const T = {};
async function api(who, method, path, body) {
  const headers = {}; if (T[who]) headers.Authorization = `Bearer ${T[who]}`; if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); const txt = await r.text(); let json; try { json = JSON.parse(txt); } catch { json = txt; }
  return { status: r.status, body: json };
}
const ok = r => { assert.ok(r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };
const has = async who => ok(await api(who, 'GET', '/auth/me')).permissions.includes('vastu.compass');
let uid;
before(async () => {
  for (const k of ['admin', 'ravi']) T[k] = ok(await api(null, 'POST', '/auth/login', { email: `${k}@shreedeshik.demo`, password: PW })).token;
  uid = ok(await api('ravi', 'GET', '/auth/me')).user_id;
});

test('off by default, on after the Admin gives it, off again after removal', async () => {
  assert.equal(await has('ravi'), false);
  const row = async () => ok(await api('admin', 'GET', '/vastu/access')).find(x => x.user_id === uid);
  assert.equal((await row()).allowed, false);
  assert.equal(ok(await api('admin', 'POST', `/vastu/access/${uid}`, { allowed: true })).allowed, true);
  assert.equal(await has('ravi'), true, 'works in the same login, no new login needed');
  assert.ok(ok(await api('ravi', 'GET', '/me/notifications')).some(n => n.title === 'Vastu Compass'), 'the person is told');
  assert.equal(ok(await api('admin', 'POST', `/vastu/access/${uid}`, { allowed: false })).allowed, false);
  assert.equal(await has('ravi'), false);
  const p = ok(await api('admin', 'GET', `/users/${uid}/permissions`)); assert.equal(p.overrides.some(o => o.permission === 'vastu.compass'), false, 'no leftover personal right');
});

test('only people who manage rights may give it; the Super Admin cannot be switched off', async () => {
  assert.equal((await api('ravi', 'GET', '/vastu/access')).status, 403);
  assert.equal((await api('ravi', 'POST', `/vastu/access/${uid}`, { allowed: true })).status, 403);
  const sa = ok(await api('admin', 'GET', '/vastu/access')).find(x => x.locked); assert.ok(sa?.allowed);
  assert.equal((await api('admin', 'POST', `/vastu/access/${sa.user_id}`, { allowed: false })).status, 403);
  assert.equal((await api('admin', 'POST', `/vastu/access/${uid}`, {})).status, 400);
});

test('Founder and Director do not get it automatically; Admin does', async () => {
  const roles = Object.fromEntries(ok(await api('admin', 'GET', '/roles')).map(r => [r.key, r.permissions]));
  assert.ok(roles.admin.includes('vastu.compass'));
  for (const k of ['founder', 'director', 'hr_manager', 'employee']) assert.equal(roles[k].includes('vastu.compass'), false, k);
});
