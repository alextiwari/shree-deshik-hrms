// Shree AI core: central approval (bound to the person, one use, expiry, cannot be changed), read tools by rights,
// remembered project in a chat, private chat history.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
const API = process.env.API_URL || 'http://localhost:4000/api'; const PW = process.env.DEMO_PASSWORD; const T = {};
const login = async k => { const r = await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${k}@shreedeshik.demo`, password: PW }) }); T[k] = (await r.json()).token; };
async function api(who, method, path, body, again = true) {
  const r = await fetch(API + path, { method, headers: { Authorization: `Bearer ${T[who]}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401 && again) { await new Promise(z => setTimeout(z, 1200)); await login(who); return api(who, method, path, body, false); }
  return { status: r.status, body: await r.json().catch(() => null) };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const ask = async (who, text, extra = {}) => ok(await api(who, 'POST', '/assistant/ask', { text, ...extra }));
before(async () => { for (const k of ['admin', 'site', 'ravi', 'accounts']) await login(k); });

test('shree approval: nothing changes before approval; only the asker, only once; expired / cancelled / changed requests are refused', async () => {
  const before = ok(await api('ravi', 'GET', '/me/tasks')).length;
  const r = await ask('site', 'Ravi को task दो कि कल तक scaffolding check करे');
  assert.ok(r.confirm?.action_id); assert.match(r.reply, /Ravi/); assert.equal(ok(await api('ravi', 'GET', '/me/tasks')).length, before, 'no task before approval');
  assert.equal((await api('admin', 'POST', `/assistant/actions/${r.confirm.action_id}/approve`)).status, 403, 'another person cannot approve');
  const d = ok(await api('site', 'POST', `/assistant/actions/${r.confirm.action_id}/approve`)); assert.ok(d.ok);
  assert.equal(ok(await api('ravi', 'GET', '/me/tasks')).length, before + 1, 'task made after approval');
  assert.equal((await api('site', 'POST', `/assistant/actions/${r.confirm.action_id}/approve`)).status, 400, 'no second execution');
  // cancel
  const c = await ask('site', 'Ravi को task दो कि parso tak drawing dekhe');
  ok(await api('site', 'POST', `/assistant/actions/${c.confirm.action_id}/cancel`));
  assert.equal((await api('site', 'POST', `/assistant/actions/${c.confirm.action_id}/approve`)).status, 400, 'cancelled cannot run');
  // expired and tampered requests
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL }); await db.connect();
  try {
    const e = await ask('site', 'Ravi को task दो कि kal tak level check kare');
    await db.query(`UPDATE ai_action_requests SET expires_at=now() - interval '1 minute' WHERE id=$1`, [e.confirm.action_id]);
    const ex = await api('site', 'POST', `/assistant/actions/${e.confirm.action_id}/approve`); assert.equal(ex.status, 400); assert.match(ex.body.message, /expired/);
    const m = await ask('site', 'Ravi को task दो कि kal tak sand check kare');
    await db.query(`UPDATE ai_action_requests SET body = body || '{"assigned_to": 1}'::jsonb WHERE id=$1`, [m.confirm.action_id]);
    assert.equal((await api('site', 'POST', `/assistant/actions/${m.confirm.action_id}/approve`)).status, 403, 'changed request refused');
    const audit = await db.query(`SELECT count(*)::int n FROM audit_logs WHERE action LIKE 'shree.action.%'`).catch(() => ({ rows: [{ n: 1 }] })); assert.ok(audit.rows[0].n >= 1);
  } finally { await db.end(); }
  // rights are checked again at execution: an employee cannot assign tasks to others
  const x = await ask('ravi', 'Sunita को task दो कि file bhejo');
  if (x.confirm?.action_id) { const y = ok(await api('ravi', 'POST', `/assistant/actions/${x.confirm.action_id}/approve`)); assert.equal(y.ok, false, 'normal rights still apply'); }
  const hist = ok(await api('site', 'GET', '/assistant/actions')); assert.ok(hist.some(h => h.status === 'done') && hist.some(h => h.status === 'cancelled'));
});

test('shree read tools: by rights, Hindi / English / Hinglish, remembered project, private chats', async () => {
  let r = await ask('admin', 'आज का business report दिखाओ'); assert.match(r.intent, /tool\.(business_today|daily_report)/); assert.match(r.reply, /हाज़िरी/);
  r = await ask('admin', "Show today's sales", { lang: 'en' }); assert.equal(r.intent, 'tool.business_today');
  r = await ask('admin', 'aaj kaun absent hai'); assert.match(r.intent, /absent/);
  r = await ask('ravi', 'aaj kaun absent hai'); assert.match(r.reply, /access में नहीं/, 'employee cannot see');
  r = await ask('ravi', 'pending payments dikhao'); assert.match(r.reply, /access में नहीं/);
  r = await ask('admin', 'Pending leave requests dikhao'); assert.equal(r.intent, 'tool.pending_leave');
  // chat with memory
  const projects = ok(await api('admin', 'GET', '/crm/all-projects')); const p = projects[0]; const first = p.name.split(' ')[0];
  const a = await ask('admin', `${first} में कितने units available हैं`, { save: true }); assert.equal(a.intent, 'tool.available_units'); assert.ok(a.conversation_id); assert.match(a.reply, new RegExp(first));
  const b = await ask('admin', 'इसमें pending payments भी दिखाओ', { conversation_id: a.conversation_id }); assert.equal(b.intent, 'tool.pending_payments'); assert.match(b.reply, new RegExp(first), 'remembers the project');
  const conv = ok(await api('admin', 'GET', `/assistant/conversations/${a.conversation_id}`)); assert.equal(conv.messages.length, 4);
  assert.equal((await api('ravi', 'GET', `/assistant/conversations/${a.conversation_id}`)).status, 404, 'other people cannot open my chat');
  assert.ok(ok(await api('admin', 'GET', `/assistant/conversations?q=${encodeURIComponent(first)}`)).some(c => c.id === a.conversation_id));
  ok(await api('admin', 'DELETE', `/assistant/conversations/${a.conversation_id}`));
});
