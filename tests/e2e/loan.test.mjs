// Home-loan agent monitoring: agent login, assignment, documents, daily report (cannot be changed), bank, sanction, disbursement → reconcile → ledger, access rules.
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
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const S = {}; const base = Date.now() % 100000; const ph = n => `98${String(base).padStart(5, '0')}${String(n).padStart(3, '0')}`;
const up = async (who) => { const fd = new FormData(); fd.append('file', new Blob([PDF], { type: 'application/pdf' }), 'doc.pdf'); return ok(await api(who, 'POST', '/loan/upload', fd)).file_id; };

before(async () => {
  assert.ok(PW, 'DEMO_PASSWORD env var required');
  for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', ravi: 'ravi@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW })).token;
  const ps = ok(await api('admin', 'GET', '/crm/all-projects')); S.p = ps[0].id;
});

test('loan agents: two external agents, invite login, each sees only own files; staff without loan rights blocked', async () => {
  const a1 = ok(await api('admin', 'POST', '/loan/agents', { name: 'Agent One', phone: ph(1), firm: 'Easy Loans', commission_kind: 'pct', commission_value: 0.5 }));
  const a2 = ok(await api('admin', 'POST', '/loan/agents', { name: 'Agent Two', phone: ph(2), commission_kind: 'fixed', commission_value: 5000 }));
  assert.equal((await api('admin', 'POST', '/loan/agents', { name: 'Dup', phone: ph(1) })).status, 409);
  S.a1 = a1.id; S.a2 = a2.id;
  for (const [k, a] of [['ag1', a1], ['ag2', a2]]) { const inv = ok(await api('admin', 'POST', `/loan/agents/${a.id}/invite`, {})); assert.ok(inv.temporary_password); assert.match(inv.whatsapp_text, /Password/); T[k] = ok(await api(null, 'POST', '/auth/login', { email: inv.login, password: inv.temporary_password })).token; }
  const me = ok(await api('ag1', 'GET', '/auth/me')); assert.deepEqual(me.permissions, ['loan.agent']);
  const f1 = ok(await api('admin', 'POST', '/loan/files', { project_id: S.p, customer_name: 'Loan Buyer One', phone: ph(11), customer_type: 'salaried', co_applicant: 'Wife', co_applicant_type: 'self_employed', loan_required: 2000000, consent: true }));
  const f2 = ok(await api('admin', 'POST', '/loan/files', { project_id: S.p, customer_name: 'Loan Buyer Two', phone: ph(12), customer_type: 'self_employed' }));
  S.f1 = f1.id; S.f2 = f2.id;
  assert.equal(ok(await api('admin', 'POST', '/loan/files/assign', { file_ids: [f1.id], agent_id: a1.id })).assigned, 1);
  ok(await api('admin', 'POST', '/loan/files/assign', { file_ids: [f2.id], agent_id: a2.id }));
  const mine = ok(await api('ag1', 'GET', '/loan/files')); assert.deepEqual(mine.map(x => x.id), [f1.id]);
  assert.equal((await api('ag1', 'GET', `/loan/files/${f2.id}`)).status, 403, 'other agent file');
  assert.equal((await api('ravi', 'GET', '/loan/dashboard')).status, 403); assert.equal((await api('ravi', 'GET', `/loan/files/${f1.id}`)).status, 403);
  for (const p of ['/crm/leads', '/employees', '/loan/agents', '/loan/dashboard']) assert.equal((await api('ag1', 'GET', p)).status, 403, p);
  const d = ok(await api('ag1', 'GET', `/loan/files/${f1.id}`)); assert.ok(d.docs.some(x => x.applicant === 'main' && x.name === 'Form 16')); assert.ok(d.docs.some(x => x.applicant === 'co' && x.name === 'Balance sheet'));
  S.form16 = d.docs.find(x => x.name === 'Form 16').id;
});

test('documents: agent uploads (versions kept), cannot approve; loan team approves / asks re-upload; agent cannot open other files', async () => {
  const fid = await up('ag1'); ok(await api('ag1', 'POST', `/loan/docs/${S.form16}/file`, { file_id: fid }));
  const fid2 = await up('ag1'); const v2 = ok(await api('ag1', 'POST', `/loan/docs/${S.form16}/file`, { file_id: fid2 })); assert.equal(v2.version, 2); assert.equal(v2.status, 'uploaded');
  assert.equal((await api('ag1', 'PATCH', `/loan/docs/${S.form16}`, { status: 'approved' })).status, 403);
  const other = await up('ag2'); assert.equal((await api('ag1', 'POST', `/loan/docs/${S.form16}/file`, { file_id: other })).status, 400, "cannot attach someone else's upload");
  assert.equal((await fetch(`${API}/files/${other}`, { headers: { Authorization: `Bearer ${T.ag1}` } })).status, 403, "cannot open other agent's file");
  assert.equal((await fetch(`${API}/files/${fid2}`, { headers: { Authorization: `Bearer ${T.ag1}` } })).status, 200);
  assert.equal((await api('admin', 'PATCH', `/loan/docs/${S.form16}`, { status: 'reupload' })).status, 400, 'reason needed');
  ok(await api('admin', 'PATCH', `/loan/docs/${S.form16}`, { status: 'approved' }));
  const d = ok(await api('admin', 'GET', `/loan/files/${S.f1}`)); assert.equal(d.docs.find(x => x.id === S.form16).versions.length, 2);
});

test('daily report: required fields, evidence, next follow-up, cannot be changed; missing list + Excel export', async () => {
  assert.equal((await api('ag1', 'POST', `/loan/files/${S.f1}/reports`, { activity: 'no_activity' })).status, 400);
  assert.equal((await api('ag1', 'POST', `/loan/files/${S.f1}/reports`, { activity: 'customer_visit', work: 'x' })).status, 400);
  const ev = await up('ag1'); const nf = new Date(Date.now() + 2 * 864e5 + 330 * 60000).toISOString().slice(0, 10);
  const r = ok(await api('ag1', 'POST', `/loan/files/${S.f1}/reports`, { activity: 'customer_visit', customer_visit: 'Met at home', work: 'Collected Form 16 and PAN', docs_collected: 'Form 16, PAN', docs_pending: 'Salary slips', next_action: 'Collect salary slips', next_followup: nf, evidence: [ev], latitude: 20.37, longitude: 72.9 }));
  const f = ok(await api('admin', 'GET', `/loan/files/${S.f1}`)); assert.equal(f.stage, 'customer_visit'); assert.equal(f.next_action, 'Collect salary slips'); assert.equal(f.reported_today, true);
  const rep = ok(await api('admin', 'GET', '/loan/reports')); assert.ok(rep.rows.some(x => x.id === r.id)); assert.ok(rep.missing_today.some(x => x.id === S.f2), 'agent two has not reported');
  const x = await fetch(`${API}/loan/reports/export`, { headers: { Authorization: `Bearer ${T.admin}` } }); assert.equal(x.status, 200); assert.match(x.headers.get('content-type'), /spreadsheet/);
  assert.equal((await fetch(`${API}/loan/reports/export`, { headers: { Authorization: `Bearer ${T.ag1}` } })).status, 403);
  const corr = ok(await api('ag1', 'POST', `/loan/files/${S.f1}/reports`, { activity: 'office_work', work: 'Correction: PAN not collected', correction_of: r.id })); assert.equal(corr.correction_of, r.id);
});

test('bank → query → sanction (team only) → disbursement → reconcile adds receipt; fully disbursed only after reconciliation; commission', async () => {
  const app = ok(await api('ag1', 'POST', `/loan/files/${S.f1}/apps`, { bank: 'HDFC', branch: 'Vapi', app_no: 'HL123', applied_amount: 2000000 }));
  const q = ok(await api('ag1', 'POST', `/loan/apps/${app.id}/queries`, { query: 'Need 6 months bank statement' }));
  assert.equal(ok(await api('admin', 'GET', `/loan/files/${S.f1}`)).stage, 'bank_query');
  ok(await api('ag1', 'PATCH', `/loan/queries/${q.id}`, { resolution: 'Submitted' }));
  assert.equal((await api('ag1', 'PATCH', `/loan/apps/${app.id}`, { status: 'sanctioned', sanctioned_amount: 1800000 })).status, 403);
  assert.equal((await api('ag1', 'POST', `/loan/files/${S.f1}/stage`, { stage: 'sanctioned' })).status, 403);
  ok(await api('admin', 'PATCH', `/loan/apps/${app.id}`, { status: 'sanctioned', sanctioned_amount: 1800000, rate: 8.5, tenure_months: 240, emi: 15600, legal_status: 'cleared', technical_status: 'cleared' }));
  assert.equal(ok(await api('admin', 'GET', `/loan/files/${S.f1}`)).stage, 'sanctioned');
  assert.equal((await api('admin', 'POST', `/loan/apps/${app.id}/disbursements`, { disbursed_amount: 2000000, disbursed_on: '2026-12-05' })).status, 400, 'more than sanction');
  const d1 = ok(await api('admin', 'POST', `/loan/apps/${app.id}/disbursements`, { requested_amount: 1000000, approved_amount: 1000000, disbursed_amount: 1000000, disbursed_on: '2026-12-05', utr: 'UTR1' }));
  assert.equal((await api('admin', 'POST', `/loan/files/${S.f1}/stage`, { stage: 'fully_disbursed' })).status, 400, 'not reconciled yet');
  assert.equal(ok(await api('admin', 'POST', `/loan/disbursements/${d1.id}/reconcile`)).full, false);
  const d2 = ok(await api('admin', 'POST', `/loan/apps/${app.id}/disbursements`, { disbursed_amount: 800000, disbursed_on: '2026-12-06', utr: 'UTR2' }));
  assert.equal(ok(await api('admin', 'POST', `/loan/disbursements/${d2.id}/reconcile`)).full, true);
  assert.equal(ok(await api('admin', 'GET', `/loan/files/${S.f1}`)).stage, 'fully_disbursed');
  const ag = ok(await api('admin', 'GET', '/loan/agents')).find(a => a.id === S.a1); assert.equal(ag.commission_earned, 9000); assert.equal(ag.commission_due, 9000);
  ok(await api('admin', 'POST', `/loan/agents/${S.a1}/payouts`, { amount: 4000, paid_on: '2026-12-07' }));
  assert.equal(ok(await api('admin', 'GET', '/loan/agents')).find(a => a.id === S.a1).commission_due, 5000);
  const dash = ok(await api('admin', 'GET', '/loan/dashboard')); assert.ok(dash.kpi.disbursed >= 1800000); assert.ok(dash.banks.some(b => b.bank === 'HDFC'));
  const me = ok(await api('ag1', 'GET', '/loan/me')); assert.equal(me.kpi.disbursed, 1);
});

test('admin sets the agent password + login link; agent logs in with mobile and changes it himself; loan files from Excel', async () => {
  const a = ok(await api('admin', 'POST', '/loan/agents', { name: 'Agent Three', phone: ph(3) }));
  assert.equal((await api('admin', 'POST', `/loan/agents/${a.id}/invite`, { password: 'short1' })).status, 400);
  const inv = ok(await api('admin', 'POST', `/loan/agents/${a.id}/invite`, { password: 'Vapi-Loan-2026' })); assert.match(inv.link, new RegExp(`/login/\\?u=${ph(3)}$`)); assert.match(inv.whatsapp_text, /Vapi-Loan-2026/);
  const lg = ok(await api(null, 'POST', '/auth/login', { email: ph(3), password: 'Vapi-Loan-2026' })); assert.equal(lg.must_change_password, false); T.ag3 = lg.token;
  ok(await api('ag3', 'POST', '/auth/change-password', { current_password: 'Vapi-Loan-2026', new_password: 'Mera-Naya-2027' }));
  ok(await api(null, 'POST', '/auth/login', { email: ph(3), password: 'Mera-Naya-2027' }));
  const { default: ExcelJS } = await import('exceljs'); const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('L');
  ws.addRow(['UNIT NO.', 'CUSTOMER NAME', 'MOBILE', 'CUSTOMER TYPE', 'CO-APPLICANT', 'CO-APPLICANT TYPE', 'LOAN REQUIRED (₹)', 'AGENT MOBILE']);
  ws.addRow(['', 'Excel Loan One', ph(31), 'Self-employed', 'Brother', 'Salaried', '1500000', ph(3)]); ws.addRow(['', 'No Mobile', '', 'Salaried']); ws.addRow(['', 'Bad Agent', ph(32), 'Salaried', '', '', '', '9999999999']);
  const send = async dry => { const fd = new FormData(); fd.append('project_id', String(S.p)); fd.append('dry_run', String(dry)); fd.append('file', new Blob([Buffer.from(await wb.xlsx.writeBuffer())]), 'l.xlsx'); return api('admin', 'POST', '/loan/files/import', fd); };
  const pv = ok(await send(true)); assert.equal(pv.will_add, 1); assert.equal(pv.skipped, 2);
  assert.equal(ok(await send(false)).created, 1);
  const mine = ok(await api('ag3', 'GET', '/loan/files')); assert.equal(mine.length, 1); assert.equal(mine[0].customer_type, 'self_employed');
  const s = await fetch(`${API}/samples/loans`, { headers: { Authorization: `Bearer ${T.admin}` } }); assert.equal(s.status, 200);
});

test('revoke agent: login stops working', async () => {
  ok(await api('admin', 'POST', `/loan/agents/${S.a2}/revoke`));
  const r = await api('ag2', 'GET', '/loan/files'); assert.ok([401, 403].includes(r.status), String(r.status));
});
