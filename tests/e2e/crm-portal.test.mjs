// Sales CRM part 2: payment plan & demands, buyer documents / updates / requests, channel-partner and customer logins.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD;
const T = {};
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`;
  let payload; if (body instanceof FormData) payload = body; else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(API + path, { method, headers, body: payload }); const txt = await r.text(); let json; try { json = JSON.parse(txt); } catch { json = txt; }
  return { status: r.status, body: json };
}
const ok = (r, msg) => { assert.ok(r.status >= 200 && r.status < 300, `${msg ?? ''} → HTTP ${r.status}: ${JSON.stringify(r.body).slice(0, 400)}`); return r.body; };
const base = String(8000000000 + Math.floor(Math.random() * 899999999)).slice(0, 7);
const ph = n => base + String(n).padStart(3, '0');
const S = {};

before(async () => {
  assert.ok(PW, 'DEMO_PASSWORD env var required');
  for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', acc: 'accounts@shreedeshik.demo', ravi: 'ravi@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW }), 'login ' + k).token;
  const P = ok(await api('admin', 'GET', '/crm/all-projects'))[1] ?? ok(await api('admin', 'GET', '/crm/all-projects'))[0];
  S.project = P.id;
  ok(await api('admin', 'PATCH', `/crm/projects/${P.id}`, { for_sale: true, crm_type: 'row_house' }));
  ok(await api('admin', 'POST', `/crm/projects/${P.id}/units/bulk`, { prefix: 'V-', from: 1, to: 3, config: '3BHK Villa', area_sqft: 1200, rate: 4000000 }));
  S.units = ok(await api('admin', 'GET', `/crm/projects/${P.id}/units`)).filter(u => u.label.startsWith('V-'));
  S.plans = ok(await api('admin', 'GET', '/crm/plans'));
});

test('channel partner gets a mobile login, submits leads, sees inventory and only his own data', async () => {
  const p = ok(await api('admin', 'POST', '/crm/partners', { name: 'Test Realty ' + base, contact_person: 'Manish', phone: ph(50), commission_pct: 2, commission_basis: 'booking' })); S.partner = p.id;
  const lg = ok(await api('admin', 'POST', `/crm/partners/${p.id}/login`, {})); assert.equal(lg.login, ph(50)); assert.ok(lg.temporary_password); assert.match(lg.whatsapp_text, /Password/);
  assert.equal(ok(await api('admin', 'POST', `/crm/partners/${p.id}/login`, {})).temporary_password, null, 'second call does not change the password');
  const emps = ok(await api('admin', 'GET', '/employees')); const ravi = emps.find(e => e.first_name === 'Ravi');
  if (ravi?.phone) { const p2 = ok(await api('admin', 'POST', '/crm/partners', { name: 'Clash', phone: ravi.phone })); assert.equal((await api('admin', 'POST', `/crm/partners/${p2.id}/login`, {})).status, 409, 'employee mobile cannot become a partner login'); }
  const login = ok(await api(null, 'POST', '/auth/login', { email: ph(50), password: lg.temporary_password }), 'partner logs in with mobile'); T.cp = login.token;
  const me = ok(await api('cp', 'GET', '/auth/me')); assert.equal(me.role, 'channel_partner'); assert.deepEqual(me.permissions, ['partner.portal']);
  for (const path of ['/crm/leads', '/employees', '/crm/bookings', '/customer/me']) assert.equal((await api('cp', 'GET', path)).status, 403, path);
  const inv = ok(await api('cp', 'GET', '/partner/inventory')); assert.ok(inv.projects.some(x => x.id === S.project)); assert.ok(inv.units.every(u => ['available', 'hold', 'sold'].includes(u.status)));
  const L = ok(await api('cp', 'POST', '/partner/leads', { name: 'Partner Buyer', phone: ph(51), project_id: S.project, budget: 4000000 })); S.lead = L.id;
  const dup = await api('cp', 'POST', '/partner/leads', { name: 'Again', phone: ph(51) }); assert.equal(dup.status, 409); assert.doesNotMatch(dup.body.message, /Ravi|Amit|assigned/i, 'does not reveal the sales person');
  const mine = ok(await api('cp', 'GET', '/partner/leads')); assert.equal(mine.length, 1); assert.equal(mine[0].status, 'new');
  const full = ok(await api('admin', 'GET', `/crm/leads/${L.id}`)); assert.equal(full.source, 'Channel partner'); assert.equal(full.partner, 'Test Realty ' + base);
  // project permission: only selected projects' inventory
  const other = ok(await api('admin', 'GET', '/crm/all-projects')).find(x => x.id !== S.project && x.for_sale);
  ok(await api('admin', 'PATCH', `/crm/partners/${p.id}/projects`, { project_ids: [S.project] }));
  const inv2 = ok(await api('cp', 'GET', '/partner/inventory')); assert.ok(inv2.projects.every(x => x.id === S.project)); assert.ok(inv2.units.every(x => x.project_id === S.project));
  if (other) assert.ok(!inv2.projects.some(x => x.id === other.id));
  ok(await api('admin', 'PATCH', `/crm/partners/${p.id}/projects`, { project_ids: null }));
  assert.equal((await api('cp', 'PATCH', `/crm/partners/${p.id}/projects`, { project_ids: null })).status, 403);
});

test('booking → payment schedule from the plan, buyer login, stage done raises demand, buyer app shows everything, partner commission', async () => {
  const plan = S.plans.find(p => p.name === 'Construction linked'); const u = S.units[0];
  const bk = ok(await api('admin', 'POST', '/crm/bookings', { unit_id: u.id, lead_id: S.lead, buyer_name: 'Partner Buyer', phone: ph(51), partner_id: S.partner, plan_id: plan.id, booking_amount: 400000, mode: 'RTGS' }));
  S.booking = bk.id; assert.ok(bk.login?.temporary_password, 'buyer login made automatically'); assert.match(bk.login.whatsapp_text, new RegExp(ph(51)));
  let ps = ok(await api('admin', 'GET', `/crm/bookings/${bk.id}/post-sales`));
  assert.equal(ps.schedule.length, 7); assert.equal(ps.schedule.reduce((a, s) => a + s.amount, 0), 4000000);
  assert.equal(ps.schedule[0].state, 'paid'); assert.equal(ps.schedule[1].trigger, 'days'); assert.ok(ps.schedule[1].due_date); assert.equal(ps.schedule[2].due_date, null); assert.equal(ps.due_now, 0); assert.ok(ps.login);

  assert.equal((await api('ravi', 'POST', `/crm/projects/${S.project}/stage-done`, { stage: 'Foundation / plinth' })).status, 403);
  const st = ok(await api('admin', 'GET', `/crm/projects/${S.project}/stages`)); assert.ok(st.some(x => x.stage === 'Foundation / plinth' && x.bookings >= 1));
  const sd = ok(await api('admin', 'POST', `/crm/projects/${S.project}/stage-done`, { stage: 'Foundation / plinth', due_in_days: 0, progress_pct: 30 })); assert.ok(sd.demands >= 1);
  assert.equal((await api('admin', 'POST', `/crm/projects/${S.project}/stage-done`, { stage: 'Foundation / plinth' })).status, 409, 'only once');
  ps = ok(await api('admin', 'GET', `/crm/bookings/${bk.id}/post-sales`)); assert.equal(ps.schedule[2].state, 'due'); assert.equal(ps.due_now, 600000);
  assert.ok(ok(await api('acc', 'GET', '/crm/dues')).some(d => d.id === bk.id && d.stage === 'Foundation / plinth'));

  // buyer
  const login = ok(await api(null, 'POST', '/auth/login', { email: ph(51), password: bk.login.temporary_password }), 'buyer logs in with mobile'); T.buyer = login.token;
  for (const path of ['/crm/leads', '/partner/me', '/employees']) assert.equal((await api('buyer', 'GET', path)).status, 403, path);
  let me = ok(await api('buyer', 'GET', '/customer/me')); assert.equal(me.bookings.length, 1); const b = me.bookings[0];
  assert.equal(b.received, 400000); assert.equal(b.due_now, 600000); assert.equal(b.next.stage, 'Agreement'); assert.ok(b.updates.some(x => /Foundation/.test(x.text)), 'stage update visible');
  const notes = ok(await api('buyer', 'GET', '/me/notifications')); assert.ok(notes.some(n => /payment due/i.test(n.title)), 'buyer notified of the demand');
  ok(await api('acc', 'POST', `/crm/bookings/${bk.id}/receipts`, { paid_on: '2026-12-02', amount: 600000, mode: 'UPI' }));
  me = ok(await api('buyer', 'GET', '/customer/me')); assert.equal(me.bookings[0].due_now, 0); assert.equal(me.bookings[0].receipts.length, 2);

  // documents & construction photo: buyer can open, partner cannot
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  const f = new FormData(); f.append('title', 'Allotment letter'); f.append('file', new Blob([pdf], { type: 'application/pdf' }), 'allotment.pdf');
  const doc = ok(await api('admin', 'POST', `/crm/bookings/${bk.id}/documents`, f));
  me = ok(await api('buyer', 'GET', '/customer/me')); assert.equal(me.bookings[0].documents[0].title, 'Allotment letter');
  assert.equal((await fetch(`${API}/files/${doc.file_id}?access_token=${T.buyer}`)).status, 200, 'buyer downloads own document');
  assert.equal((await fetch(`${API}/files/${doc.file_id}?access_token=${T.cp}`)).status, 403, 'partner cannot');
  const up = new FormData(); up.append('text', 'Slab casting started on block A'); ok(await api('admin', 'POST', `/crm/projects/${S.project}/updates`, up));
  assert.ok(ok(await api('buyer', 'GET', '/customer/me')).bookings[0].updates.some(x => /Slab casting/.test(x.text)));

  // help desk
  assert.equal((await api('buyer', 'POST', '/customer/requests', { booking_id: 999999, subject: 'x', message: 'y' })).status, 403);
  const rq = ok(await api('buyer', 'POST', '/customer/requests', { booking_id: bk.id, subject: 'Loan papers', message: 'Need NOC for SBI' }));
  assert.ok(ok(await api('admin', 'GET', '/crm/requests')).some(x => x.id === rq.id));
  ok(await api('admin', 'POST', `/crm/requests/${rq.id}/reply`, { reply: 'NOC uploaded in documents' }));
  assert.equal(ok(await api('buyer', 'GET', '/customer/me')).bookings[0].requests[0].status, 'replied');

  // partner: lead shows booked, commission earned, payout
  assert.equal(ok(await api('cp', 'GET', '/partner/leads'))[0].status, 'booked');
  const pb = ok(await api('cp', 'GET', '/partner/bookings')); assert.equal(pb.bookings[0].commission, 80000);
  ok(await api('acc', 'POST', `/crm/partners/${S.partner}/payouts`, { booking_id: bk.id, amount: 40000, paid_on: '2026-12-02', reference: 'NEFT-1' }));
  const pm = ok(await api('cp', 'GET', '/partner/me')); assert.equal(pm.earned, 80000); assert.equal(pm.paid, 40000); assert.equal(pm.due, 40000); assert.equal(pm.leads.booked, 1);
  assert.equal(ok(await api('admin', 'GET', `/crm/partners/${S.partner}/statement`)).bookings[0].paid, 40000);

  // a payment plan must total 100 %
  assert.equal((await api('admin', 'POST', '/crm/plans', { name: 'Bad', stages: [{ name: 'A', pct: 50, when: 'booking' }] })).status, 400);
  ok(await api('admin', 'POST', '/crm/plans', { name: 'Test plan ' + base, stages: [{ name: 'Booking', pct: 25, when: 'booking' }, { name: 'Rest', pct: 75, when: 'days', days: 10 }] }));
  ok(await api('admin', 'POST', '/crm/jobs/daily'));
});
