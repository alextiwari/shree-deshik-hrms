// App updates go only to the divisions that changed; everybody else keeps working on the app they have.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const API = process.env.API_URL || 'http://localhost:4000/api'; const PW = process.env.DEMO_PASSWORD; const T = {};
const FILE = (process.env.STORAGE_DIR || '/tmp/sdi-storage') + '/public/app-version.json'; let old;
async function api(who, method, path, body, build) {
  const headers = {}; if (T[who]) headers.Authorization = `Bearer ${T[who]}`; if (body !== undefined) headers['Content-Type'] = 'application/json'; if (build) headers['X-App-Build'] = String(build);
  const r = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); const t = await r.text(); let json; try { json = JSON.parse(t); } catch { json = t; } return { status: r.status, body: json };
}
const ok = r => { assert.ok(r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };
const phone = async (who, build) => { const v = ok(await api(who, 'GET', '/public/app-version', undefined, build)); return !v.available || v.build <= build ? 'nothing' : build < v.min_build ? 'must' : 'may'; };
const server = build => { fs.mkdirSync(FILE.replace(/\/[^/]+$/, ''), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify({ build, version: '1.2.x' })); };
before(async () => { old = fs.existsSync(FILE) ? fs.readFileSync(FILE) : null;
  for (const k of ['admin', 'ravi', 'accounts', 'site']) T[k] = ok(await api(null, 'POST', '/auth/login', { email: `${k}@shreedeshik.demo`, password: PW })).token;
  ok(await api('admin', 'POST', '/updates/app-policy', { force_latest: false, min_build: 0 })); ok(await api('admin', 'POST', '/updates/send', { divisions: [] })); });
after(async () => { ok(await api('admin', 'POST', '/updates/app-policy', { force_latest: false, min_build: 0 })); ok(await api('admin', 'POST', '/updates/send', { divisions: [] })); if (old) fs.writeFileSync(FILE, old); else fs.rmSync(FILE, { force: true }); });

test('PTKS builds: admins must update, all others are left alone', async () => {
  server(137); assert.equal(await phone('admin', 135), 'must'); assert.equal(await phone('admin', 137), 'nothing');
  for (const k of ['ravi', 'accounts', 'site']) assert.equal(await phone(k, 130), 'nothing', k);
  server(136); assert.equal(await phone('admin', 136), 'nothing', 'a build that is not on the server yet is never asked for');
  assert.equal(await phone('nobody', 130), 'nothing', 'not logged in');
});

test('sent by hand to one division: only its people, and it stays when a newer app comes', async () => {
  server(900); assert.equal(await phone('admin', 899), 'may', 'an update nobody must take is only offered to admins');
  assert.equal((await api('ravi', 'POST', '/updates/send', { divisions: ['accounts'] })).status, 403); assert.equal((await api('admin', 'POST', '/updates/send', { divisions: ['x'] })).status, 400); assert.equal((await api('admin', 'POST', '/updates/send', {})).status, 400);
  ok(await api('admin', 'POST', '/updates/send', { divisions: ['accounts'] }));
  assert.equal(await phone('accounts', 899), 'must'); assert.equal(await phone('admin', 899), 'must', 'admins can use every division'); assert.equal(await phone('ravi', 899), 'nothing'); assert.equal(await phone('site', 899), 'nothing');
  server(901); assert.equal(await phone('accounts', 899), 'must'); assert.equal(await phone('accounts', 900), 'nothing');
  const d = Object.fromEntries(ok(await api('admin', 'GET', '/updates/status')).divisions.map(x => [x.key, x])); assert.equal(d.accounts.build, 900); assert.equal(d.everyone.build, null); assert.ok(d.everyone.phones >= 1);
  ok(await api('admin', 'POST', '/updates/send', { divisions: [] })); assert.equal(await phone('accounts', 899), 'nothing');
});

test('everyone: attendance users must update too', async () => {
  server(901); ok(await api('admin', 'POST', '/updates/send', { divisions: ['everyone'] })); for (const k of ['ravi', 'accounts', 'site', 'admin']) assert.equal(await phone(k, 900), 'must', k);
  ok(await api('admin', 'POST', '/updates/send', { divisions: [] })); assert.equal(await phone('ravi', 900), 'nothing');
});
