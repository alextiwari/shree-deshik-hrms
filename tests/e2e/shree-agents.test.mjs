// Shree's agents: the master picks the right agent; each agent answers only within the person's rights.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
const API = process.env.API_URL || 'http://localhost:4000/api'; const PW = process.env.DEMO_PASSWORD; const T = {};
const login = async k => { const r = await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${k}@shreedeshik.demo`, password: PW }) }); T[k] = (await r.json()).token; };
async function ask(who, text, lang = 'hi', again = true) {
  const r = await fetch(API + '/assistant/ask', { method: 'POST', headers: { Authorization: `Bearer ${T[who]}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text, lang }) });
  if (r.status === 401 && again) { await new Promise(z => setTimeout(z, 1200)); await login(who); return ask(who, text, lang, false); }
  const b = await r.json(); assert.equal(r.status, 201, JSON.stringify(b)); return b;
}
before(async () => { for (const k of ['admin', 'ravi']) await login(k); });

test('shree agents: right agent per question, rights respected', async () => {
  const cases = [['आज की daily report दिखाओ', 'daily_report', 'Shree Report'], ['HR summary batao', 'hr_summary', 'Shree HR'], ['aaj kaun late aaya', 'late_today', 'Shree HR'],
    ['follow-up list dikhao', 'followup_list', 'Shree Sales'], ['conversion batao', 'conversion', 'Shree Sales'], ['aaj ki collection kitni hui batao', 'collection_report', 'Shree Finance'],
    ['aane wala paisa forecast batao', 'collection_forecast', 'Shree Finance'], ['construction progress batao', 'project_status', 'Shree Project'], ['low stock dikhao', 'low_stock', 'Shree Inventory'],
    ['is mahine ki monthly report dikhao', 'monthly_report', 'Shree Report'], ['app health batao', 'app_health', 'Shree Developer'], ['customer Mehta ka payment batao', 'customer_search', 'Shree Customer']];
  for (const [q, tool, agent] of cases) { const r = await ask('admin', q); assert.equal(r.intent, `tool.${tool}`, q); assert.equal(r.agent, agent, q); assert.ok(r.reply.includes(agent), q); }
  const e = await ask('admin', 'Show the collection forecast', 'en'); assert.match(e.reply, /plan, not money received/);
  for (const q of ['aaj ki collection kitni hui batao', 'app health batao', 'HR summary batao', 'low stock dikhao']) { const r = await ask('ravi', q); assert.match(r.reply, /access में नहीं/, q); }
});
