// Issue #39 — marketing campaigns: admin-managed lead sources, campaigns + hoardings, QR/link attribution into the ONE lead list,
// repeat enquiries keep their source history, marketing bills approved by Accounts, field checks, renewal reminders, report.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD; const T = {}; const U = {};
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`; let payload;
  if (body instanceof FormData) payload = body; else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(API + path, { method, headers, body: payload }); const txt = await r.text(); let json; try { json = JSON.parse(txt); } catch { json = txt; }
  return { status: r.status, body: json };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const plus = n => new Date(Date.parse(today) + n * 86400000).toISOString().slice(0, 10);
const phone = () => '7' + String(Date.now()).slice(-9);
let camp, hoarding, key;

before(async () => {
  for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', hr: 'hr@shreedeshik.demo', acc: 'accounts@shreedeshik.demo', ravi: 'ravi@shreedeshik.demo', kavita: 'kavita@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW }), k).token;
  for (const u of ok(await api('admin', 'GET', '/users'))) U[u.email.split('@')[0]] = u.id;
  ok(await api('admin', 'PUT', `/users/${U.kavita}/extra-roles`, { role_keys: ['marketing'] }));
  T.kavita = ok(await api(null, 'POST', '/auth/login', { email: 'kavita@shreedeshik.demo', password: PW })).token;
});

test('lead sources: only Admin adds; duplicates, built-in renames and needed sources are protected', async () => {
  const s = ok(await api('admin', 'POST', '/crm/lead-sources', { name: 'Hoarding – Vapi highway', kind: 'physical' }));
  assert.equal((await api('admin', 'POST', '/crm/lead-sources', { name: 'hoarding – vapi highway' })).status, 409);
  assert.equal((await api('hr', 'POST', '/crm/lead-sources', { name: 'X source' })).status, 403);
  assert.equal((await api('kavita', 'POST', '/crm/lead-sources', { name: 'X source' })).status, 403, 'marketing cannot add sources (Admin only)');
  const list = ok(await api('kavita', 'GET', '/crm/lead-sources')); const web = list.find(x => x.name === 'Website');
  assert.equal((await api('admin', 'PATCH', `/crm/lead-sources/${web.id}`, { is_active: false })).status, 400);
  assert.equal((await api('admin', 'PATCH', `/crm/lead-sources/${web.id}`, { name: 'Site' })).status, 400, 'built-in rename refused');
  assert.ok(ok(await api('admin', 'GET', '/crm/meta')).sources.includes('Hoarding – Vapi highway'), 'new source offered in the lead form');
  const l = ok(await api('admin', 'POST', '/crm/leads', { name: 'Source Test', phone: phone(), source: 'hoarding – vapi highway' }));
  assert.equal(ok(await api('admin', 'GET', `/crm/leads/${l.lead?.id ?? l.id}`)).source, 'Hoarding – Vapi highway', 'stored with the right spelling');
  assert.equal((await api('admin', 'POST', '/crm/leads', { name: 'Bad', phone: phone(), source: 'Pigeon post' })).status, 400);
  ok(await api('admin', 'PATCH', `/crm/lead-sources/${s.id}`, { name: 'Hoarding – NH48 Vapi' }));
  assert.equal(ok(await api('admin', 'GET', `/crm/leads/${l.lead?.id ?? l.id}`)).source, 'Hoarding – NH48 Vapi', 'rename carries the leads along');
});

test('campaign + hoarding; QR / link enquiries land in the same lead list with source history', async () => {
  assert.equal((await api('ravi', 'GET', '/crm/campaigns')).status, 403);
  camp = ok(await api('kavita', 'POST', '/crm/campaigns', { name: 'Diwali hoardings', source: 'Hoarding – NH48 Vapi', ctype: 'physical', start_date: today, budget: 50000, status: 'running' }));
  assert.match(camp.code, /^C[0-9A-F]{6}$/); assert.ok(camp.tracking.form_path.includes(`c=${camp.code}`));
  key = camp.tracking.form_path.split('/form/')[1].split('?')[0];
  hoarding = ok(await api('kavita', 'POST', `/crm/campaigns/${camp.id}/placements`, { kind: 'hoarding', title: 'NH48 near Vapi toll', address: 'NH48, Vapi', vendor: 'Shree Ads', cost: 18000, installed_on: today, expires_on: plus(3) }));
  assert.equal((await api('kavita', 'POST', `/crm/campaigns/${camp.id}/placements`, { title: 'Bad', installed_on: today, expires_on: plus(-5) })).status, 400);

  const ph = phone();
  const r1 = await fetch(`${API}/public/crm/lead/${key}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'QR Visitor', phone: ph, c: hoarding.code }) });
  assert.ok(r1.status < 300, String(r1.status));
  const r2 = await fetch(`${API}/public/crm/lead/${key}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'QR Visitor', phone: ph, source: 'Facebook' }) });
  assert.ok(r2.status < 300, String(r2.status));
  const leads = ok(await api('admin', 'GET', `/crm/leads?campaign_id=${camp.id}`)); assert.equal(leads.length, 1, 'repeat enquiry does not make a second lead');
  const d = ok(await api('admin', 'GET', `/crm/leads/${leads[0].id}`));
  assert.equal(d.source, 'Hoarding – NH48 Vapi'); assert.equal(d.campaign.code, camp.code); assert.equal(d.placement_id, hoarding.id);
  assert.equal(d.touches.length, 2); assert.ok(d.touches.some(t => t.source === 'Facebook' && !t.first), 'second touch kept'); assert.ok(d.touches.some(t => t.first && t.placement === 'NH48 near Vapi toll'));
  const form = await fetch(`${API}/public/crm/form/${key}?c=${hoarding.code}`); assert.equal(form.status, 200); assert.ok((await form.text()).includes(`value="${hoarding.code}"`));
});

test('bills: marketing adds, Accounts approves (not the person who added); field check; renewal reminder; report', async () => {
  const f = new FormData(); f.append('amount', '18000'); f.append('spent_on', today); f.append('vendor', 'Shree Ads'); f.append('placement_id', String(hoarding.id)); f.append('file', new Blob([PNG], { type: 'image/png' }), 'bill.png');
  const s = ok(await api('kavita', 'POST', `/crm/campaigns/${camp.id}/spends`, f));
  assert.equal((await api('kavita', 'POST', `/crm/campaign-spends/${s.id}/review`, { decision: 'approve' })).status, 403);
  assert.ok(ok(await api('acc', 'GET', '/crm/campaign-spends?status=pending')).some(x => x.id === s.id));
  assert.equal((await api('acc', 'POST', `/crm/campaign-spends/${s.id}/review`, { decision: 'reject' })).status, 400, 'reason needed');
  ok(await api('acc', 'POST', `/crm/campaign-spends/${s.id}/review`, { decision: 'approve' }));
  assert.equal((await api('acc', 'POST', `/crm/campaign-spends/${s.id}/review`, { decision: 'approve' })).status, 409);

  const c = new FormData(); c.append('lat', '20.3893'); c.append('lng', '72.9106'); c.append('condition', 'damaged'); c.append('note', 'Corner torn'); c.append('file', new Blob([PNG], { type: 'image/png' }), 'check.png');
  ok(await api('kavita', 'POST', `/crm/placements/${hoarding.id}/checks`, c));
  const one = ok(await api('kavita', 'GET', `/crm/campaigns/${camp.id}`));
  const h = one.placements.find(x => x.id === hoarding.id); assert.equal(h.lat, 20.3893); assert.equal(h.last_check.condition, 'damaged'); assert.ok(h.photo_file_id, 'first check photo becomes the placement photo');
  assert.equal(one.spent, 18000); assert.equal(one.leads, 1); assert.equal(h.days_left, 3);

  assert.ok(ok(await api('admin', 'POST', '/jobs/campaign-renewals/run', { date: today })).reminded >= 1);
  assert.equal(ok(await api('admin', 'POST', '/jobs/campaign-renewals/run', { date: today })).reminded, 0, 'not twice');
  assert.ok(ok(await api('kavita', 'GET', '/me/notifications')).some(n => /Renew soon/.test(n.title)));
  assert.ok(ok(await api('admin', 'POST', '/jobs/campaign-renewals/run', { date: plus(2) })).reminded >= 1, 'one more the day before');

  const rep = ok(await api('kavita', 'GET', '/crm/campaign-report'));
  const rc = rep.by_campaign.find(x => x.id === camp.id); assert.equal(rc.leads, 1); assert.equal(rc.spent, 18000); assert.equal(rc.cost_per_lead, 18000);
  assert.ok(rep.by_source.some(x => x.source === 'Hoarding – NH48 Vapi')); assert.ok(rep.expiring.some(x => x.id === hoarding.id));
});
