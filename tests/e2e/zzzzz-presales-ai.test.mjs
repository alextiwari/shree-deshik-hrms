// Pre-sales AI: automatic call → answers in the CRM, site visit, brochure only after OK, visit messages, thank-you. The voice service and WhatsApp are a local fake.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
const API = process.env.API_URL || 'http://localhost:4000/api'; const PW = process.env.DEMO_PASSWORD; const T = {};
const login = async k => { const r = await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${k}@shreedeshik.demo`, password: PW }) }); T[k] = (await r.json()).token; };
async function api(who, method, path, body, again = true) {
  const headers = { Authorization: `Bearer ${T[who]}` }; let payload; if (body instanceof FormData) payload = body; else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(API + path, { method, headers, body: payload });
  if (r.status === 401 && again) { await new Promise(z => setTimeout(z, 1200)); await login(who); return api(who, method, path, body, false); }
  return { status: r.status, body: await r.json().catch(() => null) };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
// noon in India on the current Indian day, and 11 pm of the same day
const istDay = (plus = 0) => new Date(Date.now() + 330 * 60000 + plus * 864e5).toISOString().slice(0, 10);
const dmy = d => d.split('-').reverse().join('/');
const calls = []; const wa = []; const answers = {}; let refuse = false; let server; const uniq = String(Date.now()).slice(-6); let n = 0; const phone = () => '97' + uniq + String(10 + n++);
const run = (now) => api('admin', 'POST', '/crm/presales/run', { now }).then(r => ok(r)); const noon = `${istDay(Date.now() > Date.parse(`${istDay()}T12:00:00+05:30`) ? 1 : 0)}T12:00:00+05:30`; // the next noon, so the test also works in the afternoon
const lead = async (name, extra = {}) => ok(await api('admin', 'POST', '/crm/leads', { name, phone: phone(), source: 'Website', ...extra }));
const full = async id => ok(await api('admin', 'GET', `/crm/leads/${id}`));
const msgs = async (tab, id) => ok(await api('admin', 'GET', `/crm/presales/messages?tab=${tab}`)).filter(x => x.lead_id === id);
const answer = (name, o) => { const c = calls.filter(x => x.user_data.customer_name === name).at(-1); assert.ok(c, name + ' was called'); answers[c.id] = o; return c; };
const done = (data) => ({ status: 'completed', conversation_duration: 95, transcript: 'assistant: Namaste', extracted_data: { 'Lead Details': Object.fromEntries(Object.entries(data).map(([k, v]) => [k, { objective: null, subjective: v }])) } });
before(async () => {
  for (const k of ['admin', 'ramesh']) await login(k);
  server = http.createServer((q, s) => { let b = ''; q.on('data', x => b += x); q.on('end', () => { s.setHeader('Content-Type', 'application/json');
    if (q.url === '/voice/call') { if (refuse) { s.statusCode = 401; return s.end('{"message":"Invalid key"}'); } const d = JSON.parse(b); d.id = 'ex-' + uniq + '-' + calls.length; d.auth = q.headers.authorization; calls.push(d); return s.end(JSON.stringify({ message: 'done', status: 'queued', execution_id: d.id })); }
    if (q.url.startsWith('/voice/executions/')) return s.end(JSON.stringify(answers[q.url.split('/').pop()] ?? { status: 'in-progress' }));
    if (q.url.startsWith('/graph/')) { const d = JSON.parse(b); wa.push(d); return s.end(JSON.stringify({ messages: [{ id: 'wamid.' + wa.length }] })); }
    s.statusCode = 404; s.end('{}'); }); });
  await new Promise(r => server.listen(54398, '127.0.0.1', r));
});
after(async () => { await api('admin', 'PUT', '/crm/presales/settings', { calling: false, wa_auto: false }); await api('admin', 'PUT', '/whatsapp-report/settings', { access_token: null, phone_number_id: '' }); server?.close(); });

test('calling is off until the service, the registration and the hours are right', async () => {
  const s = ok(await api('admin', 'GET', '/crm/presales/settings')); assert.equal(s.calling, false); assert.equal(s.key_enc, undefined); assert.ok(s.script.includes('AI असिस्टेंट'));
  assert.equal((await api('ramesh', 'GET', '/crm/presales/settings')).status, 403);
  assert.equal((await api('admin', 'PUT', '/crm/presales/settings', { calling: true })).status, 400, 'no key yet');
  assert.equal((await api('admin', 'PUT', '/crm/presales/settings', { agent_id: 'agent-1', api_key: 'k-secret', calling: true })).status, 400, 'telecom registration not confirmed');
  assert.equal((await api('admin', 'PUT', '/crm/presales/settings', { end: '22:00' })).status, 400, 'no calls at night');
  const l = await lead('Offcase Test'); assert.equal((await api('admin', 'POST', `/crm/leads/${l.id}/ai-call`)).status, 400);
  const on = ok(await api('admin', 'PUT', '/crm/presales/settings', { agent_id: 'agent-1', api_key: 'k-secret', registered: true, calling: true, sources: ['Website'], max_per_day: 500, retry_hours: 48 }));
  assert.equal(on.has_key, true); assert.ok(!JSON.stringify(on).includes('k-secret'));
  await run(noon); assert.ok(!calls.some(c => c.user_data.customer_name === 'Offcase'), 'older leads are not called');
});

test('AI call fills the lead, fixes the visit; brochure waits for OK; reminders and thank-you', async () => {
  const p = ok(await api('admin', 'POST', '/projects-hub', { name: 'Voice Villas ' + uniq, crm_type: 'row_house' })).project;
  const l = await lead('Asha Test', { project_id: p.id }); const day = istDay(3);
  await run(`${istDay()}T23:00:00+05:30`); assert.ok(!calls.some(c => c.user_data.customer_name === 'Asha'), 'no call at 11 pm');
  await run(noon); const c = answer('Asha', done({ outcome: 'interested', requirement: '3 BHK villa', budget: '45 lakh', purpose: 'own use', visit_date: dmy(day), visit_time: '11:30', brochure: 'yes' }));
  assert.equal(c.recipient_phone_number, '+91' + l.phone10); assert.equal(c.auth, 'Bearer k-secret'); assert.equal(c.agent_id, 'agent-1');
  assert.equal((await api('admin', 'POST', `/crm/leads/${l.id}/ai-call`)).status, 400, 'one call at a time');
  await run(noon); await run(noon); assert.equal(calls.filter(x => x.user_data.customer_name === 'Asha').length, 1, 'called once');
  const f = await full(l.id); assert.equal(f.status, 'ready_to_visit'); assert.equal(Number(f.budget), 4500000); assert.equal(f.interest, '3 BHK villa'); assert.equal(f.details.purpose, 'own use');
  const v = ok(await api('admin', 'GET', '/crm/visits?tab=later')).find(x => x.lead_id === l.id); assert.equal(new Date(v.visit_at).toISOString(), new Date(`${day}T11:30:00+05:30`).toISOString());

  let [b] = await msgs('ok', l.id); assert.equal(b.kind, 'brochure'); assert.equal(b.asked_via, 'AI call');
  assert.equal((await api('admin', 'POST', `/crm/presales/messages/${b.id}/ok`)).status, 400, 'project has no brochure');
  const fd = new FormData(); fd.append('kind', 'brochure'); fd.append('file', new Blob([Buffer.from('%PDF-1.4\n%%EOF')], { type: 'application/pdf' }), 'b.pdf');
  ok(await api('admin', 'POST', `/crm/projects/${p.id}/files`, fd), 'brochure upload');
  assert.ok(!(await msgs('send', l.id)).some(x => x.kind === 'brochure'), 'nothing goes out before OK');
  const r = ok(await api('admin', 'POST', `/crm/presales/messages/${b.id}/ok`)); assert.equal(r.status, 'manual', 'WhatsApp not connected → one tap'); const url = r.body.match(/\/api\/public\/f\/[\w-]+/)[0];
  assert.equal((await fetch(API.replace(/\/api$/, '') + url)).status, 200, 'the link opens without login');
  assert.equal((await api('admin', 'POST', `/crm/presales/messages/${b.id}/ok`)).status, 400, 'only once');
  ok(await api('admin', 'POST', `/crm/presales/messages/${b.id}/sent`)); assert.ok((await msgs('done', l.id)).some(x => x.id === b.id && x.status === 'sent'));

  assert.deepEqual((await msgs('send', l.id)).map(x => x.kind), ['visit_fixed']);
  await run(`${istDay(2)}T18:00:00+05:30`); assert.ok((await msgs('send', l.id)).some(x => x.kind === 'visit_day'), 'reminder the day before');
  await run(`${day}T10:00:00+05:30`); assert.ok((await msgs('send', l.id)).some(x => x.kind === 'visit_soon'), 'reminder two hours before');
  // moved visit: the old reminders disappear, a new "visit fixed" is made
  ok(await api('admin', 'PATCH', `/crm/visits/${v.id}`, { status: 'scheduled', visit_at: new Date(Date.now() + 3600e3).toISOString() })); await run();
  assert.deepEqual((await msgs('send', l.id)).map(x => x.kind), ['visit_fixed']);
  ok(await api('admin', 'PATCH', `/crm/visits/${v.id}`, { status: 'done_good', remark: 'Liked it' })); await run(); await run();
  const t = await msgs('send', l.id); assert.deepEqual(t.map(x => x.kind), ['thanks']); assert.match(t[0].body, /Asha जी.*धन्यवाद/);
});

test('with WhatsApp connected messages go out by themselves, brochure still only after OK', async () => {
  ok(await api('admin', 'PUT', '/whatsapp-report/settings', { phone_number_id: '111222', access_token: 'wa-secret-token-1234567890' }), 'connect');
  ok(await api('admin', 'PUT', '/crm/presales/settings', { wa_auto: true, templates: { thanks: 'visit_thanks', visit_fixed: 'visit_fixed' } }));
  const p = ok(await api('admin', 'GET', '/crm/meta')).projects.find(x => x.name === 'Voice Villas ' + uniq); const l = await lead('Bina Test', { project_id: p.id, source: 'Walk-in' });
  const v = ok(await api('admin', 'POST', '/crm/visits', { lead_id: l.id, project_id: p.id, status: 'scheduled', remark: 'fixed', visit_at: new Date(Date.now() + 5 * 3600e3).toISOString(), next_followup_at: new Date(Date.now() + 5 * 3600e3).toISOString() }));
  await run(`${istDay()}T06:00:00+05:30`); assert.equal(wa.filter(x => x.to === '91' + l.phone10).length, 0, 'not at 6 am');
  ok(await api('admin', 'PATCH', `/crm/visits/${v.id}`, { status: 'warm', remark: 'came' })); await run(noon); await run(noon);
  const sent = wa.filter(x => x.to === '91' + l.phone10); assert.deepEqual(sent.map(x => x.template.name), ['visit_thanks'], 'thank-you once, no reminder after the visit'); assert.deepEqual(sent[0].template.components[0].parameters.map(x => x.text), ['Bina', 'Voice Villas ' + uniq]);
  assert.ok((await full(l.id)).history.some(a => /thank you/.test(a.text)), 'written in the lead history');
});

test('not picked up → tried again; no calls after "do not call"; wrong key keeps the call', async () => {
  const a = await lead('Chetan Test'); await run(noon); answer('Chetan', { status: 'no-answer' }); await run(noon);
  const mine = async id => ok(await api('admin', 'GET', '/crm/presales/calls')).filter(x => x.lead_id === id);
  let c = await mine(a.id); assert.equal(c.length, 2); assert.ok(c.some(x => x.status === 'queued' && x.attempt === 2));
  ok(await api('admin', 'POST', `/crm/leads/${a.id}/call`, { outcome: 'callback' })); await run(noon); assert.ok(!(await mine(a.id)).some(x => x.status === 'queued'), 'a person has called: no more AI calls');
  const d = await lead('Dilip Test'); await run(noon); answer('Dilip', done({ outcome: 'not_interested', do_not_call: 'yes', brochure: 'yes' })); await run(noon);
  const f = await full(d.id); assert.equal(f.do_not_call, true); assert.equal(f.status, 'cold', 'AI never closes a lead'); assert.equal((await msgs('ok', d.id)).length, 0);
  assert.equal((await api('admin', 'POST', `/crm/leads/${d.id}/ai-call`)).status, 400);
  refuse = true; const e = await lead('Esha Test'); await run(noon); c = await mine(e.id); assert.equal(c[0].status, 'queued'); assert.match(c[0].error, /Invalid key/); refuse = false;
  assert.match(ok(await api('admin', 'GET', '/crm/presales')).last_error, /Invalid key/); ok(await api('admin', 'POST', `/crm/presales/calls/${c[0].id}/cancel`));
});

test('brochure asked on the website form → waits for OK', async () => {
  const s = ok(await api('admin', 'GET', '/crm/sources')); const ph = phone();
  const r = await fetch(`${API}/public/crm/lead/${s.website_key}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Farida Test', phone: ph, message: 'Please send me the brochure' }) }); assert.ok(r.status < 300, await r.text());
  const q = ok(await api('admin', 'GET', '/crm/presales/messages?tab=ok')).filter(x => x.lead_name === 'Farida Test'); assert.equal(q.length, 1); assert.equal(q[0].asked_via, 'Website');
  ok(await api('admin', 'POST', `/crm/presales/messages/${q[0].id}/no`));
});
