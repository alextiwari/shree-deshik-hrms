// Shree + Gemini: settings (key never returned), date answer without AI, and the AI path against a local fake Gemini.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD;
const T = {}; let fake; const seen = [];
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`; if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); const txt = await r.text(); let json; try { json = JSON.parse(txt); } catch { json = txt; }
  return { status: r.status, body: json };
}
const ok = (r, msg) => { assert.ok(r.status >= 200 && r.status < 300, `${msg ?? ''} → HTTP ${r.status}: ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };
const ask = async (who, text, lang = 'hi') => ok(await api(who, 'POST', '/assistant/ask', { text, lang }));

before(async () => {
  assert.ok(PW, 'DEMO_PASSWORD env var required');
  for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', ravi: 'ravi@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW })).token;
  // fake Gemini: decides by the words in the (masked) question
  fake = http.createServer((req, res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => {
    const j = JSON.parse(b || '{}'); const q = j.contents?.[0]?.parts?.[0]?.text ?? ''; seen.push({ q, key: req.headers['x-goog-api-key'], url: req.url });
    const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    const out = /ping/.test(q) ? { ok: true } : /zzkaam/.test(q) ? { kind: 'person_tasks', person: 'Ravi' } : /zzhaziri/.test(q) ? { kind: 'attendance', date: today, what: 'count' } : /zzmere/.test(q) ? { kind: 'command', text: 'my tasks' } : { kind: 'answer', text: 'नमस्ते, यह Gemini का जवाब है।' };
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }] }));
  }); }); await new Promise(r => fake.listen(54399, '127.0.0.1', r));
});
after(async () => { await api('admin', 'PUT', '/assistant/ai-settings', { enabled: false }); fake?.close(); });

test('date question is answered without AI', async () => {
  const r = await ask('ravi', 'aaj kaun sa date hai'); assert.equal(r.intent, 'date'); assert.match(r.reply, /आज .* है/);
});

test('Gemini settings: only Settings managers, key is stored but never shown, cannot switch on without a key', async () => {
  assert.equal((await api('ravi', 'GET', '/assistant/ai-settings')).status, 403);
  ok(await api('admin', 'PUT', '/assistant/ai-settings', { key: '', enabled: false }));
  assert.equal((await api('admin', 'PUT', '/assistant/ai-settings', { enabled: true })).status, 400, 'no key → cannot enable');
  assert.equal((await api('admin', 'PUT', '/assistant/ai-settings', { key: 'bad key!' })).status, 400);
  const s = ok(await api('admin', 'PUT', '/assistant/ai-settings', { key: 'AIzaTEST_key_1234567890abcdef', enabled: true, daily_limit: 500 }));
  assert.equal(s.has_key, true); assert.equal(s.enabled, true); assert.ok(!JSON.stringify(s).includes('AIzaTEST'), 'key never returned');
  const t = ok(await api('admin', 'POST', '/assistant/ai-test')); assert.equal(t.ok, true); assert.equal(seen.at(-1).key, 'AIzaTEST_key_1234567890abcdef');
});

test('with Gemini on: unclear question → answer, other person\'s tasks with rights, date attendance, rewritten command; personal numbers masked', async () => {
  const a = await ask('admin', 'kuch aisa jo niyam me nahi hai, mera PAN ABCDE1234F aur number 9876543210'); assert.equal(a.intent, 'ai.answer'); assert.match(a.reply, /Gemini/);
  const q = seen.at(-1).q; assert.ok(!q.includes('ABCDE1234F') && !q.includes('9876543210'), 'PAN and phone masked before leaving the server'); assert.match(q, /\[PAN\]/);
  const k = await ask('admin', 'zzkaam ravi ko kya kya'); assert.equal(k.intent, 'ai.person_tasks');
  const h = await ask('admin', 'zzhaziri aaj ki'); assert.equal(h.intent, 'ai.attendance'); assert.match(h.reply, /आए/);
  const m = await ask('admin', 'zzmere kaam batao'); assert.equal(m.intent, 'ai.me.tasks');
  const rv = await ask('ravi', 'zzhaziri aaj ki'); assert.match(rv.reply, /access/, 'Ravi cannot see company attendance through Gemini either');
  const s = ok(await api('admin', 'GET', '/assistant/ai-settings')); assert.ok(s.used_today >= 4);
});
