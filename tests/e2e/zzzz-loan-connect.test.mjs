// Issue #42 — partner referral → booking → loan file → agent → banks → approved changes → verified sanction → reconciled disbursement → commission;
// customer and partner see only their own loan information.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD; const T = {}; const U = {}; const S = {};
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`; let payload;
  if (body instanceof FormData) payload = body; else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(API + path, { method, headers, body: payload }); const buf = Buffer.from(await r.arrayBuffer()); let json; try { json = JSON.parse(buf.toString()); } catch { json = null; }
  return { status: r.status, body: json, buf };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const base = String(Date.now()).slice(-5); const ph = n => `97${base}${String(n).padStart(3, '0')}`;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

before(async () => {
  for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', hr: 'hr@shreedeshik.demo', acc: 'accounts@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW }), k).token;
  for (const u of ok(await api('admin', 'GET', '/users'))) U[u.email.split('@')[0]] = u.id;
  ok(await api('admin', 'PUT', `/users/${U.hr}/extra-roles`, { role_keys: ['loan_manager'] })); T.hr = ok(await api(null, 'POST', '/auth/login', { email: 'hr@shreedeshik.demo', password: PW })).token;
  const projs = ok(await api('admin', 'GET', '/crm/all-projects')); const P = projs[0]; S.p = P.id;
  ok(await api('admin', 'PATCH', `/crm/projects/${P.id}`, { for_sale: true }));
  ok(await api('admin', 'POST', `/crm/projects/${P.id}/units/bulk`, { prefix: 'L', from: 1, to: 2, floors: 1, config: '2BHK', area_sqft: 700, rate: 3000000, facing: 'East' }));
  const units = ok(await api('admin', 'GET', `/crm/projects/${P.id}/units`)).filter(x => x.label.startsWith('L') && x.status === 'available');
  const partner = ok(await api('admin', 'POST', '/crm/partners', { name: 'Loan Realty ' + base, phone: ph(50), commission_pct: 1, commission_basis: 'booking' })); S.partner = partner.id;
  const pl = ok(await api('admin', 'POST', `/crm/partners/${partner.id}/login`, {})); T.cp = ok(await api(null, 'POST', '/auth/login', { email: ph(50), password: pl.temporary_password })).token;
  const bk = ok(await api('admin', 'POST', '/crm/bookings', { unit_id: units[0].id, buyer_name: 'Loan Buyer', phone: ph(1), partner_id: partner.id, booking_amount: 300000, mode: 'RTGS' })); S.bk = bk;
  T.buyer = ok(await api(null, 'POST', '/auth/login', { email: ph(1), password: bk.login.temporary_password })).token;
  const other = ok(await api('admin', 'POST', '/crm/bookings', { unit_id: units[1].id, buyer_name: 'Other Loan Buyer', phone: ph(2) })); S.other = other;
  const ag = ok(await api('admin', 'POST', '/loan/agents', { name: 'Connect Agent', phone: ph(60) })); S.agent = ag.id;
  const inv = ok(await api('admin', 'POST', `/loan/agents/${ag.id}/invite`, {})); T.ag = ok(await api(null, 'POST', '/auth/login', { email: ph(60), password: inv.temporary_password })).token;
});

test('loan file from a referred booking carries the partner; agent asks, another manager approves material changes', async () => {
  const f = ok(await api('admin', 'POST', '/loan/files', { project_id: S.p, booking_id: S.bk.id, unit_id: S.bk.unit_id, customer_name: 'Loan Buyer', phone: ph(1), loan_required: 2400000, agent_id: S.agent, consent: true }));
  assert.equal(f.partner_id, null, 'returned row is before the update');
  const lf = ok(await api('admin', 'GET', `/loan/files/${f.id}`)); assert.equal(lf.partner_id, S.partner); assert.match(lf.partner, /Loan Realty/); S.f = f.id;
  const f2 = ok(await api('admin', 'POST', '/loan/files', { project_id: S.p, booking_id: S.other.id, unit_id: S.other.unit_id, customer_name: 'Other Loan Buyer', phone: ph(2) })); S.f2 = f2.id;
  assert.ok(ok(await api('admin', 'GET', `/loan/files?partner_id=${S.partner}`)).some(x => x.id === f.id));

  const app = ok(await api('ag', 'POST', `/loan/files/${f.id}/apps`, { bank: 'SBI', applied_amount: 2400000 })); S.app = app.id;
  const app2 = ok(await api('ag', 'POST', `/loan/files/${f.id}/apps`, { bank: 'HDFC', applied_amount: 2400000 })); S.app2 = app2.id;
  assert.equal((await api('ag', 'PATCH', `/loan/apps/${app.id}`, { status: 'sanctioned', sanctioned_amount: 2200000 })).status, 403, 'agent cannot enter a sanction directly');
  const cr = ok(await api('ag', 'POST', `/loan/files/${f.id}/change-requests`, { kind: 'application', app_id: app.id, changes: { status: 'sanctioned', sanctioned_amount: 2200000, rate: 8.4 }, reason: 'Sanction letter received' }));
  assert.equal((await api('ag', 'POST', `/loan/files/${f.id}/change-requests`, { kind: 'application', app_id: app.id, changes: { rate: 8.5 }, reason: 'again' })).status, 409, 'same item already waiting');
  assert.equal((await api('ag', 'POST', `/loan/files/${f.id}/change-requests`, { kind: 'application', app_id: app.id, changes: { bank: 'X' }, reason: 'no' })).status, 400);
  assert.equal((await api('ag', 'POST', `/loan/files/${f2.id}/change-requests`, { kind: 'mapping', changes: { loan_required: 1 }, reason: 'x' })).status, 403, 'not his file');
  assert.equal((await api('ag', 'POST', `/loan/change-requests/${cr.id}/decide`, { decision: 'approve' })).status, 403);
  let a = ok(await api('admin', 'GET', `/loan/files/${f.id}`)).apps.find(x => x.id === app.id); assert.equal(a.status, 'applied', 'nothing changes before approval');
  assert.equal((await api('admin', 'POST', `/loan/change-requests/${cr.id}/decide`, { decision: 'reject' })).status, 400, 'reason needed');
  ok(await api('admin', 'POST', `/loan/change-requests/${cr.id}/decide`, { decision: 'approve', note: 'Letter checked' }));
  a = ok(await api('admin', 'GET', `/loan/files/${f.id}`)).apps; const sbi = a.find(x => x.id === app.id), hdfc = a.find(x => x.id === app2.id);
  assert.equal(sbi.status, 'sanctioned'); assert.equal(sbi.sanctioned_amount, 2200000); assert.ok(sbi.sanction_verified_at, 'approved by a manager = verified');
  assert.equal(hdfc.status, 'applied'); assert.equal(hdfc.sanctioned_amount, null, 'other bank untouched');
  assert.ok(ok(await api('ag', 'GET', '/loan/change-requests?status=approved')).some(x => x.id === cr.id));

  // a manager enters a sanction himself → another manager verifies
  ok(await api('admin', 'PATCH', `/loan/apps/${app2.id}`, { status: 'sanctioned', sanctioned_amount: 2000000 }));
  assert.equal((await api('admin', 'POST', `/loan/apps/${app2.id}/verify-sanction`)).status, 403, 'not by the same person');
  ok(await api('hr', 'POST', `/loan/apps/${app2.id}/verify-sanction`));
  // mapping change by the loan team, approved by another manager
  const mc = ok(await api('admin', 'POST', `/loan/files/${f.id}/change-requests`, { kind: 'mapping', changes: { loan_required: 2500000 }, reason: 'Customer asked for more' }));
  assert.equal((await api('admin', 'POST', `/loan/change-requests/${mc.id}/decide`, { decision: 'approve' })).status, 403, 'own request');
  ok(await api('hr', 'POST', `/loan/change-requests/${mc.id}/decide`, { decision: 'approve' }));
  assert.equal(ok(await api('admin', 'GET', `/loan/files/${f.id}`)).loan_required, 2500000);
});

test('customer sees and uploads only his own loan documents; partner sees limited progress', async () => {
  const mine = ok(await api('buyer', 'GET', '/customer/loans')); assert.equal(mine.files.length, 1); const lf = mine.files[0];
  assert.equal(lf.id, S.f); assert.ok(!lf.docs.some(d => d.applicant === 'project'), 'project papers are not the customer\'s job');
  assert.ok(lf.banks.find(b => b.bank === 'SBI').sanctioned_amount === 2200000);
  const doc = lf.docs.find(d => d.status === 'not_received');
  const fd = new FormData(); fd.append('file', new Blob([PDF], { type: 'application/pdf' }), 'salary.pdf');
  const up = ok(await api('buyer', 'POST', `/customer/loans/docs/${doc.id}/upload`, fd)); assert.equal(up.status, 'uploaded'); assert.equal(up.version, 1);
  const other = ok(await api('admin', 'GET', `/loan/files/${S.f2}`)).docs.find(d => d.applicant === 'main');
  const fd2 = new FormData(); fd2.append('file', new Blob([PDF], { type: 'application/pdf' }), 'x.pdf');
  assert.equal((await api('buyer', 'POST', `/customer/loans/docs/${other.id}/upload`, fd2)).status, 403, "not another customer's file");
  const vfile = ok(await api('admin', 'GET', `/loan/files/${S.f}`)).docs.find(d => d.id === doc.id).current_file;
  assert.equal((await api('buyer', 'GET', `/files/${vfile}`)).status, 200, 'own upload can be opened');
  ok(await api('admin', 'PATCH', `/loan/docs/${doc.id}`, { status: 'reupload', note: 'Page 2 missing' }));
  assert.ok(ok(await api('buyer', 'GET', '/me/notifications')).some(n => /needed again/.test(n.title)));
  assert.equal(ok(await api('buyer', 'GET', '/customer/loans')).files[0].docs.find(d => d.id === doc.id).note, 'Page 2 missing');
  ok(await api('buyer', 'PATCH', `/customer/loans/${S.f}`, { email: 'loanbuyer@example.com' }));
  ok(await api('buyer', 'POST', `/loan/files/${S.f}/change-requests`, { kind: 'customer', changes: { co_applicant: 'Sita Devi', co_applicant_type: 'salaried' }, reason: 'Wife joins the loan' }));
  assert.equal((await api('buyer', 'POST', `/loan/files/${S.f}/change-requests`, { kind: 'mapping', changes: { loan_required: 1 }, reason: 'x' })).status, 403);
  for (const p of ['/loan/files', `/loan/files/${S.f}`, '/loan/pipeline-report']) assert.equal((await api('buyer', 'GET', p)).status, 403, p);

  const pl = ok(await api('cp', 'GET', '/partner/loans')); const pf = pl.files.find(x => x.id === S.f); assert.ok(pf); assert.equal(pf.sanctioned, true);
  assert.ok(!('docs' in pf) && !('phone' in pf), 'partner gets no documents or mobile'); assert.ok(!pl.files.some(x => x.id === S.f2), 'only his referrals');
  assert.equal((await api('cp', 'GET', `/loan/files/${S.f}`)).status, 403);
});

test('Accounts reconciles the disbursement; reports reconcile with the records', async () => {
  const d = ok(await api('admin', 'POST', `/loan/apps/${S.app}/disbursements`, { disbursed_amount: 2200000, disbursed_on: today, utr: 'UTR' + base }));
  const r = ok(await api('acc', 'POST', `/loan/disbursements/${d.id}/reconcile`)); assert.ok(r.receipt_id);
  const rep = ok(await api('admin', 'GET', '/loan/pipeline-report'));
  const sbi = rep.banks.find(b => b.bank === 'SBI'); assert.ok(sbi.disbursed >= 2200000);
  assert.ok(rep.disbursements.some(x => x.id === d.id && x.reconciled && x.reconciled_by === 'accounts@shreedeshik.demo'));
  const p = rep.partners.find(x => x.id === S.partner); assert.equal(p.bookings, 1); assert.equal(p.loan_files, 1); assert.equal(p.commission_earned, 30000);
  assert.ok(rep.pipeline.length > 0 && rep.agents.length > 0);
  const x = await api('acc', 'GET', '/loan/pipeline-report?format=xlsx'); assert.equal(x.status, 200);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.buf); assert.deepEqual(wb.worksheets.map(w => w.name), ['Bank-wise', 'Pipeline', 'Pending documents', 'Open queries', 'Overdue follow-ups', 'Agent workload', 'Disbursements', 'Partner commission']);
  assert.equal((await api('ag', 'GET', '/loan/pipeline-report')).status, 403);
});
