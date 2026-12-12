// System Errors: unexpected errors are logged (grouped, personal data masked), admins get one alert per hour, fix → reopens on repeat.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD;
const T = {};
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const txt = await r.text(); let json; try { json = JSON.parse(txt); } catch { json = txt; }
  return { status: r.status, body: json };
}
const ok = (r, msg) => { assert.ok(r.status >= 200 && r.status < 300, `${msg ?? ''} → HTTP ${r.status}: ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };

before(async () => {
  assert.ok(PW, 'DEMO_PASSWORD env var required');
  for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', ravi: 'ravi@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW }), `login ${k}`).token;
});

test('system errors: test error is logged once, admin alerted once per hour, masked, fix and reopen, rights', async () => {
  // only Super Admin / settings.manage
  assert.equal((await api('ravi', 'GET', '/system/errors')).status, 403);
  assert.equal((await api('ravi', 'POST', '/system/errors/test')).status, 403);

  const before = ok(await api('admin', 'GET', '/me/notifications')).filter(n => n.category === 'system_error').length;
  const r1 = await api('admin', 'POST', '/system/errors/test');
  assert.equal(r1.status, 500); assert.equal(r1.body.message, 'Internal server error', 'no internals leak to the user');
  await new Promise(r => setTimeout(r, 300));
  const r2 = await api('admin', 'POST', '/system/errors/test'); assert.equal(r2.status, 500);
  await new Promise(r => setTimeout(r, 300));

  let list = ok(await api('admin', 'GET', '/system/errors'));
  const e = list.rows.find(x => x.message.startsWith('Test error'));
  assert.ok(e, 'test error listed'); assert.equal(e.count, 2, 'same error grouped'); assert.equal(e.source, 'api'); assert.equal(e.path, '/api/system/errors/test');
  assert.ok(list.open >= 1);
  const after = ok(await api('admin', 'GET', '/me/notifications')).filter(n => n.category === 'system_error').length;
  assert.equal(after - before, 1, 'one alert, not one per occurrence');

  // website crash report from any logged-in user, personal data masked
  ok(await api('ravi', 'POST', '/system/errors/client', { message: 'Cannot read name of undefined for 9876543210 ABCDE1234F ravi@x.com', stack: 'TypeError at page.js:1:2', page: '/leave/my/' }));
  await new Promise(r => setTimeout(r, 300));
  list = ok(await api('admin', 'GET', '/system/errors'));
  const w = list.rows.find(x => x.source === 'web' && x.message.startsWith('Cannot read name'));
  assert.ok(w, 'website error listed');
  assert.ok(!/9876543210|ABCDE1234F|ravi@x\.com/.test(w.message), `masked: ${w.message}`);
  assert.equal(w.path, '/leave/my/');

  // mark fixed → leaves the open list; happens again → open again
  ok(await api('admin', 'POST', `/system/errors/${e.id}/resolve`));
  list = ok(await api('admin', 'GET', '/system/errors'));
  assert.ok(!list.rows.some(x => x.id === e.id));
  assert.ok(ok(await api('admin', 'GET', '/system/errors?status=resolved')).rows.some(x => x.id === e.id));
  await api('admin', 'POST', '/system/errors/test'); await new Promise(r => setTimeout(r, 300));
  assert.ok(ok(await api('admin', 'GET', '/system/errors')).rows.some(x => x.id === e.id && x.count === 3), 'reopened');

  const all = ok(await api('admin', 'POST', '/system/errors/resolve-all')); assert.ok(all.count >= 2);
  assert.equal(ok(await api('admin', 'GET', '/system/errors')).open, 0);
});

test('Ask Claude (free): app guide + live status for admins only, no personal data', async () => {
  assert.equal((await api('ravi', 'GET', '/help/claude-context')).status, 403);
  ok(await api('ravi', 'POST', '/system/errors/client', { message: 'Help test crash for 9876543210', page: '/x/' }));
  await new Promise(r => setTimeout(r, 300));
  const { text } = ok(await api('admin', 'GET', '/help/claude-context'));
  assert.match(text, /SDI HRMS/); assert.match(text, /LIVE STATUS/); assert.match(text, /Help test crash for \[PHONE\]|Help test crash for \[NUMBER\]/);
  assert.ok(!/9876543210/.test(text), 'phone masked');
  ok(await api('admin', 'POST', '/system/errors/resolve-all'));
});
