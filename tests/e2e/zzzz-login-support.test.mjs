// Issue #34 — login page help number: public read of this one value only, Admin-only change, empty hides the line.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD; const T = {};
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`; if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); const txt = await r.text(); let json; try { json = JSON.parse(txt); } catch { json = txt; }
  return { status: r.status, body: json };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
before(async () => { for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', hr: 'hr@shreedeshik.demo', ravi: 'ravi@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW })).token; });

test('login help number: public, admin-only, cleared = hidden', async () => {
  const p0 = ok(await api(null, 'GET', '/public/login-support'), 'readable without login');
  assert.deepEqual(Object.keys(p0).sort(), ['phone', 'tel'], 'only this value is public');
  assert.equal((await api('hr', 'PUT', '/settings/login-support', { phone: '9800000002' })).status, 403, 'HR cannot change it');
  assert.equal((await api('ravi', 'PUT', '/settings/login-support', { phone: '9800000002' })).status, 403, 'employee cannot change it');
  assert.equal((await api(null, 'PUT', '/settings/login-support', { phone: '9800000002' })).status, 401);
  assert.equal((await api('admin', 'PUT', '/settings/login-support', { phone: '12345' })).status, 400, 'too short');
  assert.equal((await api('admin', 'PUT', '/settings/login-support', { phone: 'call me' })).status, 400, 'letters refused');
  const s = ok(await api('admin', 'PUT', '/settings/login-support', { phone: ' +91 98000  00002 ' }));
  assert.equal(s.phone, '+91 98000 00002'); assert.equal(s.tel, '+919800000002');
  assert.deepEqual(ok(await api(null, 'GET', '/public/login-support')), { phone: '+91 98000 00002', tel: '+919800000002' }, 'same value for website and app');
  const c = ok(await api('admin', 'PUT', '/settings/login-support', { phone: '' }));
  assert.equal(c.phone, null); assert.equal(ok(await api(null, 'GET', '/public/login-support')).phone, null, 'empty hides the line');
});
