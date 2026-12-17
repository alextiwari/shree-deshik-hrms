// Issue #41 — bookings dashboard, customer edit (one / bulk by table and Excel), possession checklist per project & property type,
// PDF maker with approval, digital handover, buyer portal isolation.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD; const T = {}; const U = {}; let P, b1, b2, other;
async function api(who, method, path, body) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`; let payload;
  if (body instanceof FormData) payload = body; else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(API + path, { method, headers, body: payload }); const buf = Buffer.from(await r.arrayBuffer()); let json; try { json = JSON.parse(buf.toString()); } catch { json = null; }
  return { status: r.status, body: json, buf };
}
const ok = (r, m) => { assert.ok(r.status >= 200 && r.status < 300, `${m ?? ''} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const ph = n => '93' + String(Date.now()).slice(-6) + String(n).padStart(2, '0');

before(async () => {
  for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', acc: 'accounts@shreedeshik.demo', kavita: 'kavita@shreedeshik.demo', sunita: 'sunita@shreedeshik.demo', site: 'site@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW }), k).token;
  for (const u of ok(await api('admin', 'GET', '/users'))) U[u.email.split('@')[0]] = u.id;
  ok(await api('admin', 'PUT', `/users/${U.kavita}/extra-roles`, { role_keys: ['sales_executive'] })); T.kavita = ok(await api(null, 'POST', '/auth/login', { email: 'kavita@shreedeshik.demo', password: PW })).token;
  ok(await api('admin', 'PUT', `/users/${U.site}/extra-roles`, { role_keys: ['site_manager'] })); T.site = ok(await api(null, 'POST', '/auth/login', { email: 'site@shreedeshik.demo', password: PW })).token;
  const projs = ok(await api('admin', 'GET', '/crm/all-projects')); P = projs[projs.length - 1];
  ok(await api('admin', 'PATCH', `/crm/projects/${P.id}`, { for_sale: true }));
  ok(await api('admin', 'POST', `/crm/projects/${P.id}/units/bulk`, { prefix: 'Q', from: 1, to: 3, floors: 1, config: '2BHK', area_sqft: 700, rate: 2000000, facing: 'East' }));
  const units = ok(await api('admin', 'GET', `/crm/projects/${P.id}/units`)).filter(x => x.label.startsWith('Q') && x.status === 'available');
  b1 = ok(await api('admin', 'POST', '/crm/bookings', { unit_id: units[0].id, buyer_name: 'Possession Buyer', phone: ph(1), booking_amount: 500000, mode: 'RTGS' }));
  b2 = ok(await api('admin', 'POST', '/crm/bookings', { unit_id: units[1].id, buyer_name: 'Second Buyer', phone: ph(2) }));
  other = ok(await api('admin', 'POST', '/crm/bookings', { unit_id: units[2].id, buyer_name: 'Other Buyer', phone: ph(3) }));
  T.buyer = ok(await api(null, 'POST', '/auth/login', { email: b1.phone, password: b1.login.temporary_password })).token;
});

test('dashboard: totals reconcile with bookings and receipts; filters; staff only', async () => {
  const d = ok(await api('admin', 'GET', `/crm/bookings-dashboard?project_id=${P.id}`));
  const mine = d.rows.filter(r => [b1.id, b2.id, other.id].includes(r.id)); assert.equal(mine.length, 3);
  const r1 = mine.find(r => r.id === b1.id); assert.equal(r1.net, 2000000); assert.equal(r1.received, 500000); assert.equal(r1.outstanding, 1500000);
  // collections split: due now + next 30 days + later = outstanding; next instalment named
  for (const r of mine) { assert.ok(Math.abs(r.due_now + r.due_30 + r.later - r.outstanding) < 1, `split ${r.id}`); assert.ok(r.due_30 >= 0 && r.later >= 0); }
  assert.ok(r1.next_amount > 0 && r1.next_stage, 'next instalment'); assert.equal(r1.receipts, 1);
  assert.ok('due_30' in d.totals && 'later' in d.totals);
  assert.equal(d.totals.received, d.rows.reduce((a, r) => a + r.received, 0)); assert.equal(d.totals.outstanding, Math.round((d.totals.sale_value - d.totals.received) * 100) / 100);
  assert.ok(d.by_project.some(p => p.id === P.id)); assert.ok(d.by_salesperson.length >= 1);
  assert.equal((await api('sunita', 'GET', '/crm/bookings-dashboard')).status, 403);
  const led = ok(await api('acc', 'GET', `/crm/bookings/${b1.id}/ledger`)); assert.equal(led.received, 500000); assert.ok(led.schedule.length > 0);
});

test('customer edit: sales person edits contact details, only a manager edits name / mobile / sales person; history kept; money untouched', async () => {
  ok(await api('admin', 'PATCH', `/crm/customers/${b1.id}`, { owner_user_id: U.kavita }));
  let r = await api('kavita', 'PATCH', `/crm/customers/${b1.id}`, { buyer_name: 'New Name' }); assert.equal(r.status, 400); assert.match(r.body.message, /cannot change Name/);
  ok(await api('kavita', 'PATCH', `/crm/customers/${b1.id}`, { buyer_email: 'buyer@example.com', buyer_address: 'Vapi', buyer_dob: '1985-03-04', remarks: 'Prefers calls after 6 pm' }));
  assert.equal((await api('kavita', 'PATCH', `/crm/customers/${b2.id}`, { buyer_email: 'x@example.com' })).status, 404, 'not his booking');
  assert.equal((await api('admin', 'PATCH', `/crm/customers/${b1.id}`, { phone: '12345' })).status, 400);
  assert.equal((await api('admin', 'PATCH', `/crm/customers/${b1.id}`, { buyer_dob: '2999-01-01' })).status, 400);
  ok(await api('admin', 'PATCH', `/crm/customers/${b1.id}`, { buyer_name: 'Possession Buyer Sharma' }));
  const c = ok(await api('admin', 'GET', `/crm/customers/${b1.id}`)); assert.equal(c.buyer_name, 'Possession Buyer Sharma'); assert.equal(c.buyer_dob, '1985-03-04');
  assert.ok(c.history.some(h => h.field === 'buyer_name' && h.old_value === 'Possession Buyer' && h.new_value === 'Possession Buyer Sharma'));
  assert.equal(ok(await api('acc', 'GET', `/crm/bookings/${b1.id}/ledger`)).received, 500000, 'money unchanged');
});

test('bulk update: preview shows changes and errors, nothing saved until confirmed; Excel round trip', async () => {
  const rows = [{ booking_id: b2.id, buyer_email: 'second@example.com', remarks: 'VIP' }, { booking_id: other.id, phone: '99999' }, { booking_id: 999999, remarks: 'x' },
    { booking_id: other.id, remarks: 'dup' }];
  const pv = ok(await api('admin', 'POST', '/crm/customers-bulk/preview', { rows }));
  assert.equal(pv.valid, 1); assert.equal(pv.invalid, 3);
  assert.deepEqual(pv.rows[0].changes.map(c => c.field).sort(), ['buyer_email', 'remarks']);
  assert.match(pv.rows[1].errors[0], /not a valid/); assert.match(pv.rows[2].errors[0], /not found/); assert.match(pv.rows[3].errors[0], /twice/);
  assert.equal(ok(await api('admin', 'GET', `/crm/customers/${b2.id}`)).remarks, null, 'preview saves nothing');
  assert.equal((await api('admin', 'POST', '/crm/customers-bulk/apply', { rows })).status, 400, 'confirm needed');
  const ap = ok(await api('admin', 'POST', '/crm/customers-bulk/apply', { rows, confirm: true })); assert.equal(ap.saved, 1); assert.equal(ap.errors.length, 3); assert.match(ap.batch, /^B/);
  assert.equal(ok(await api('admin', 'GET', `/crm/customers/${b2.id}`)).remarks, 'VIP');
  assert.ok(ok(await api('admin', 'GET', `/crm/customers/${b2.id}`)).history.every(h => h.batch_id === ap.batch));

  // Excel: download the template, change one mobile + an invalid email, upload, preview
  const t = await api('admin', 'GET', `/crm/customers-bulk/template?project_id=${P.id}`); assert.equal(t.status, 200);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(t.buf); const ws = wb.worksheets[0];
  let n2 = 0, n3 = 0; ws.eachRow((row, i) => { if (row.getCell(1).value === b2.id) n2 = i; if (row.getCell(1).value === other.id) n3 = i; });
  assert.ok(n2 && n3); ws.getRow(n2).getCell(5).value = ph(9); ws.getRow(n3).getCell(6).value = 'not-an-email';
  const f = new FormData(); f.append('file', new Blob([await wb.xlsx.writeBuffer()]), 'c.xlsx');
  assert.equal((await api('kavita', 'POST', '/crm/customers-bulk/preview', f)).body.rows.find(r => r.booking_id === b2.id).errors[0], 'Booking not found, or not yours', 'sales person only his own');
  const f2 = new FormData(); f2.append('file', new Blob([await wb.xlsx.writeBuffer()]), 'c.xlsx');
  const xp = ok(await api('admin', 'POST', '/crm/customers-bulk/preview', f2));
  const x2 = xp.rows.find(r => r.booking_id === b2.id); assert.equal(x2.changes[0].field, 'phone');
  assert.match(xp.rows.find(r => r.booking_id === other.id).errors[0], /Email/);
  assert.equal((await api('sunita', 'POST', '/crm/customers-bulk/preview', { rows })).status, 403);
});

test('possession checklist per project, handover rules, PDF maker with approval, buyer portal', async () => {
  assert.equal((await api('kavita', 'POST', `/crm/projects/${P.id}/possession-items/defaults`)).status, 403);
  const it = ok(await api('admin', 'POST', `/crm/projects/${P.id}/possession-items/defaults`)).items; assert.equal(it.length, 22);
  assert.equal((await api('admin', 'POST', `/crm/projects/${P.id}/possession-items/defaults`)).status, 409);
  const deed = it.find(i => i.title === 'Sale deed'); const plan = it.find(i => i.title === 'Approved plan'); const keyRec = it.find(i => i.title === 'Key handover record');
  ok(await api('admin', 'PUT', `/crm/possession-items/${deed.id}`, { requirement: 'required' }));
  ok(await api('admin', 'PUT', `/crm/possession-items/${plan.id}`, { requirement: 'na' }));
  ok(await api('admin', 'PUT', `/crm/possession-items/${keyRec.id}`, { buyer_visible: false }));
  ok(await api('admin', 'POST', `/crm/projects/${P.id}/possession-items`, { category: 'legal', title: 'Plot demarcation map', property_type: 'Plot', requirement: 'required' }));
  let ps = ok(await api('site', 'GET', `/crm/bookings/${b1.id}/possession`));
  assert.equal(ps.items.length, 21, 'not applicable and plot-only items are left out'); assert.equal(ps.summary.required, 1);
  assert.equal((await api('site', 'PUT', `/crm/bookings/${b1.id}/possession/${deed.id}`, { status: 'na' })).status, 400, 'required item cannot be N/A');
  assert.equal((await api('kavita', 'PUT', `/crm/bookings/${b1.id}/handover`, { status: 'ready' })).status, 403, 'sales executive has no possession rights');

  ok(await api('site', 'PUT', `/crm/bookings/${b1.id}/handover`, { status: 'in_progress', planned_on: today, keys: [{ label: 'Main door', count: 2 }], meters: [{ kind: 'Electricity', number: 'EM-1', reading: '12' }] }));
  const sn = ok(await api('site', 'POST', `/crm/bookings/${b1.id}/snags`, { title: 'Bathroom tap leaking', location: 'Master bath' }));
  let r = await api('site', 'PUT', `/crm/bookings/${b1.id}/handover`, { status: 'handed_over' }); assert.equal(r.status, 409); assert.match(r.body.message, /required/);
  ok(await api('site', 'PUT', `/crm/bookings/${b1.id}/possession/${deed.id}`, { status: 'done', note: 'Registered' }));
  r = await api('site', 'PUT', `/crm/bookings/${b1.id}/handover`, { status: 'handed_over' }); assert.equal(r.status, 409); assert.match(r.body.message, /snag/);
  ok(await api('site', 'PATCH', `/crm/snags/${sn.id}`, { status: 'fixed', fixed_note: 'Washer changed' }));
  assert.ok(ok(await api('admin', 'POST', '/jobs/possession-daily/run')).notified >= 0);
  ok(await api('site', 'PUT', `/crm/bookings/${b1.id}/handover`, { status: 'ready' }));

  // buyer side: own booking only, buyer-visible items, report a problem, confirm handover
  const mine = ok(await api('buyer', 'GET', `/customer/bookings/${b1.id}/possession`));
  assert.ok(!mine.items.some(i => i.title === 'Key handover record'), 'hidden item not shown to buyer'); assert.equal(mine.handover.status, 'ready');
  assert.equal((await api('buyer', 'GET', `/customer/bookings/${other.id}/possession`)).status, 403, "another buyer's booking");
  assert.equal((await api('buyer', 'GET', `/crm/bookings/${b1.id}/possession`)).status, 403);
  ok(await api('buyer', 'POST', `/customer/bookings/${b1.id}/snags`, { title: 'Window latch loose' }));
  const ack = ok(await api('buyer', 'POST', `/customer/bookings/${b1.id}/handover-ack`)); assert.ok(ack.customer_ack_at);

  // PDF maker
  const led = ok(await api('acc', 'POST', `/crm/bookings/${b1.id}/generate`, { kind: 'ledger_statement' })); assert.equal(led.status, 'issued'); assert.match(led.doc_no, /^SDI\/LS\/\d{4}\/\d{5}$/);
  assert.equal((await api('acc', 'POST', `/crm/bookings/${b1.id}/generate`, { kind: 'no_dues' })).status, 409, 'money still outstanding');
  ok(await api('acc', 'POST', `/crm/bookings/${b1.id}/receipts`, { paid_on: today, amount: 1500000, mode: 'RTGS' }));
  const nd = ok(await api('acc', 'POST', `/crm/bookings/${b1.id}/generate`, { kind: 'no_dues' })); assert.equal(nd.status, 'pending'); assert.equal(nd.needs_approval, true);
  assert.equal((await api('acc', 'POST', `/crm/bookings/${b1.id}/generate`, { kind: 'no_dues' })).status, 409, 'already waiting');
  assert.equal((await api('acc', 'POST', `/crm/generated-docs/${nd.id}/decide`, { decision: 'approve' })).status, 403, 'Accounts cannot approve legal documents');
  assert.ok(ok(await api('admin', 'GET', '/crm/generated-docs')).some(g => g.id === nd.id));
  const iss = ok(await api('admin', 'POST', `/crm/generated-docs/${nd.id}/decide`, { decision: 'approve' })); assert.equal(iss.status, 'issued'); assert.ok(iss.file_id);
  const own = ok(await api('admin', 'POST', `/crm/bookings/${b1.id}/generate`, { kind: 'outstanding_statement' }));
  assert.equal((await api('admin', 'POST', `/crm/generated-docs/${own.id}/decide`, { decision: 'approve' })).status, 403, 'requester cannot approve own');
  const hr = ok(await api('site', 'POST', `/crm/bookings/${b1.id}/generate`, { kind: 'handover_record' })); assert.equal(hr.status, 'issued');

  const pdf = await api('buyer', 'GET', `/files/${iss.file_id}`); assert.equal(pdf.status, 200); assert.equal(pdf.buf.subarray(0, 5).toString(), '%PDF-');
  const cm = ok(await api('buyer', 'GET', '/customer/me')).bookings.find(b => b.id === b1.id); assert.ok(cm.documents.some(d => /No dues certificate/.test(d.title)));
  ps = ok(await api('admin', 'GET', `/crm/bookings/${b1.id}/possession`)); assert.ok(ps.documents.find(d => d.file_id === iss.file_id).views >= 1, 'view history kept');
  assert.equal(ps.handover.customer_ack_at != null, true); assert.equal(ps.snags.filter(s => s.raised_by_customer).length, 1);

  ok(await api('site', 'PATCH', `/crm/snags/${ps.snags.find(s => s.raised_by_customer).id}`, { status: 'closed' }));
  // money still due → no possession; a manager can hand over with a written reason
  const due = await api('site', 'PUT', `/crm/bookings/${b1.id}/handover`, { status: 'handed_over' });
  if (due.status === 409) { assert.match(due.body.message, /due/); ok(await api('admin', 'PUT', `/crm/bookings/${b1.id}/handover`, { status: 'handed_over', dues_override_reason: 'Balance via bank loan next week' })); }
  else ok(due);
  const rep = ok(await api('admin', 'GET', `/crm/possession-report?project_id=${P.id}`)); assert.equal(rep.rows.find(x => x.id === b1.id).handover, 'handed_over');
  assert.equal(rep.rows.find(x => x.id === b2.id).required_pending, 1);
});
