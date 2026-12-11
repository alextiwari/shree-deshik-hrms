// ERP layer: double-entry accounts with auto-posting, construction (stages, work orders, RA bills, DPR, issues, budget), vendor portal,
// sales targets, refunds, partner commission on collection, project archive, executive dashboard.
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
const S = {}; const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const ph = n => `97${String(Date.now()).slice(-6)}${String(n).padStart(2, '0')}`;

before(async () => {
  assert.ok(PW, 'DEMO_PASSWORD env var required');
  for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', ravi: 'ravi@shreedeshik.demo', acc: 'accounts@shreedeshik.demo' })) T[k] = ok(await api(null, 'POST', '/auth/login', { email, password: PW })).token;
  const ps = ok(await api('admin', 'GET', '/crm/all-projects')); S.p = ps[0].id;
  const sites = ok(await api('admin', 'GET', '/m/sites')); S.site = (Array.isArray(sites) ? sites : sites.rows ?? sites.items).find(s => s.project_id) ?? (Array.isArray(sites) ? sites : sites.rows ?? sites.items)[0];
});

test('accounts: chart of accounts, manual vouchers must balance, posted entries cannot change, reversal, ledger, trial balance', async () => {
  const accs = ok(await api('admin', 'GET', '/accounts/accounts')); const id = k => accs.find(a => a.sys_key === k).id;
  assert.ok(accs.length >= 25);
  assert.equal((await api('admin', 'POST', '/accounts/vouchers', { vtype: 'journal', vdate: today, narration: 'bad', lines: [{ account_id: id('cash'), debit: 100 }, { account_id: id('capital'), credit: 90 }] })).status, 400, 'unbalanced voucher refused');
  assert.equal((await api('admin', 'POST', '/accounts/vouchers', { vtype: 'contra', vdate: today, narration: 'bad contra', lines: [{ account_id: id('cash'), debit: 100 }, { account_id: id('capital'), credit: 100 }] })).status, 400, 'contra only cash/bank');
  const v = ok(await api('admin', 'POST', '/accounts/vouchers', { vtype: 'journal', vdate: today, narration: 'Capital brought in', lines: [{ account_id: id('bank'), debit: 5000000 }, { account_id: id('capital'), credit: 5000000 }] }));
  assert.match(v.vno, /^JV\/\d{4}-\d{2}\/\d{4}$/); assert.equal(v.lines.length, 2);
  const c = ok(await api('admin', 'POST', '/accounts/vouchers', { vtype: 'contra', vdate: today, narration: 'Cash withdrawn', lines: [{ account_id: id('cash'), debit: 25000 }, { account_id: id('bank'), credit: 25000 }] }));
  const e = ok(await api('admin', 'POST', '/accounts/vouchers', { vtype: 'expense', vdate: today, narration: 'Office rent', project_id: S.p, lines: [{ account_id: id('admin_exp'), debit: 12000 }, { account_id: id('cash'), credit: 12000 }] }));
  const led = ok(await api('admin', 'GET', `/accounts/ledger?account_id=${id('cash')}&from=${today}&to=${today}`)); assert.equal(led.closing - led.opening, 13000);
  const r = ok(await api('admin', 'POST', `/accounts/vouchers/${e.id}/reverse`, { reason: 'Entered twice' })); assert.match(r.narration, /Reversal/);
  assert.equal((await api('admin', 'POST', `/accounts/vouchers/${e.id}/reverse`, { reason: 'again' })).status, 400, 'cannot reverse twice');
  assert.equal(ok(await api('admin', 'GET', `/accounts/ledger?account_id=${id('cash')}&from=${today}&to=${today}`)).closing - led.opening, 25000);
  const tb = ok(await api('admin', 'GET', '/accounts/trial-balance')); assert.equal(tb.balanced, true, 'trial balance must balance');
  assert.equal((await api('ravi', 'GET', '/accounts/trial-balance')).status, 403, 'sales staff cannot see accounts');
  ok(await api('acc', 'GET', '/accounts/vouchers'), 'accountant can see books');
  const bs = ok(await api('admin', 'GET', '/accounts/balance-sheet')); assert.equal(Math.abs(bs.difference) < 0.01, true, `balance sheet tallies (${bs.difference})`);
  S.c = c;
});

test('auto-posting: booking → sales, receipt → bank, cancel → reversal, refund; supplier bill with GST & TDS; payables, GST report', async () => {
  const projects = ok(await api('admin', 'GET', '/crm/projects')); let unit, proj;
  for (const p of projects) { const us = ok(await api('admin', 'GET', `/crm/projects/${p.id}/units`)); unit = (us.units ?? us).find(x => x.status === 'available' && Number(x.price ?? x.rate ?? 0) > 0); if (unit) { proj = p; break; } }
  assert.ok(unit, 'an available unit with a price');
  const bk = ok(await api('admin', 'POST', '/crm/bookings', { unit_id: unit.id, buyer_name: 'Accounts Test Buyer', phone: ph(1), booking_amount: 100000, mode: 'RTGS', reference: 'UTR123' }));
  ok(await api('admin', 'POST', '/accounts/sync'));
  const vs = ok(await api('admin', 'GET', '/accounts/vouchers?q=Accounts%20Test%20Buyer'));
  assert.ok(vs.some(v => v.vtype === 'sales' && v.source === 'crm_bookings'), 'booking posted as sale'); assert.ok(vs.some(v => v.vtype === 'receipt'), 'receipt posted');
  const auto = vs.find(v => v.source === 'crm_bookings'); assert.equal((await api('admin', 'POST', `/accounts/vouchers/${auto.id}/reverse`, { reason: 'x' })).status, 400, 'auto entries are corrected in their own module');
  // refund only after cancel, not more than received
  assert.equal((await api('admin', 'POST', `/crm/bookings/${bk.id}/refunds`, { amount: 1000, mode: 'NEFT', reference: 'R1', reason: 'x' })).status, 400, 'refund needs a cancelled booking');
  ok(await api('admin', 'POST', `/crm/bookings/${bk.id}/cancel`, { reason: 'Buyer changed mind' }));
  assert.equal((await api('admin', 'POST', `/crm/bookings/${bk.id}/refunds`, { amount: 150000, mode: 'NEFT', reference: 'R1', reason: 'Full refund' })).status, 400, 'cannot refund more than received');
  ok(await api('admin', 'POST', `/crm/bookings/${bk.id}/refunds`, { amount: 100000, mode: 'NEFT', reference: 'R1', reason: 'Full refund' }));
  ok(await api('admin', 'POST', '/accounts/sync'));
  const rec = ok(await api('admin', 'GET', '/accounts/receivables')).find(x => x.booking_id === bk.id); assert.equal(rec.balance, 0, 'cancelled + refunded booking leaves nothing due');
  assert.ok(ok(await api('admin', 'GET', '/accounts/vouchers?q=Accounts%20Test%20Buyer')).some(v => v.status === 'reversed'), 'sale reversed on cancel');
  // supplier bill: GST input + TDS
  const sup = ok(await api('admin', 'POST', '/suppliers', { name: 'Shree Cement Traders', phone: ph(2), gstin: '24ABCDE1234F1Z5', pan: 'ABCDE1234F', bank_details: 'HDFC 1234' }));
  assert.equal((await api('admin', 'POST', '/supplier-bills', { supplier_id: sup.id, bill_no: 'SC-1', bill_date: today, amount: 100, gst_amount: 18, tds_amount: 500 })).status, 400, 'TDS above bill refused');
  ok(await api('admin', 'POST', '/supplier-bills', { supplier_id: sup.id, bill_no: 'SC-1', bill_date: today, amount: 100000, gst_amount: 18000, tds_amount: 1000, project_id: S.p }));
  ok(await api('admin', 'POST', '/supplier-payments', { supplier_id: sup.id, amount: 50000, mode: 'NEFT', reference: 'P1', paid_on: today }));
  const pay = ok(await api('admin', 'GET', '/accounts/payables')).find(x => x.party_type === 'supplier' && x.party_id === sup.id);
  assert.equal(pay.payable, 67000, 'bill 118000 − TDS 1000 − paid 50000'); assert.equal(pay.tds, 1000);
  assert.ok(ok(await api('admin', 'GET', '/accounts/gst')).input >= 18000);
  const pl = ok(await api('admin', 'GET', `/accounts/pl?project_id=${S.p}`)); assert.ok(pl.expense.some(x => /Purchases/.test(x.name)));
  assert.equal(ok(await api('admin', 'GET', '/accounts/trial-balance')).balanced, true);
  S.sup = sup;
});

test('construction: stages roll up project progress, work order → RA bill (retention, TDS) → approve → pay; budget vs actual; DPR; issues', async () => {
  ok(await api('admin', 'POST', `/con/projects/${S.p}/stages/seed`));
  const st = ok(await api('admin', 'GET', `/con/projects/${S.p}/stages`)); assert.ok(st.length >= 5);
  const s1 = ok(await api('admin', 'PATCH', `/con/stages/${st[0].id}`, { progress_pct: 100 })); assert.equal(s1.status, 'done'); assert.ok(s1.project_progress > 0);
  const k = ok(await api('admin', 'POST', '/contractors', { name: 'Patel Builders', phone: ph(3), trade: 'RCC', site_id: S.site?.id, pan: 'ABCDE1234G' }));
  const wo = ok(await api('admin', 'POST', '/con/work-orders', { project_id: S.p, stage_id: st[1].id, contractor_id: k.id, title: 'Plinth RCC', amount: 500000, gst_pct: 18, retention_pct: 5, tds_pct: 1, advance: 50000 }));
  assert.equal((await api('admin', 'POST', `/con/work-orders/${wo.id}/bills`, { bill_no: 'RA-1', work_value: 100000 })).status, 400, 'no bill before approval');
  ok(await api('admin', 'POST', `/con/work-orders/${wo.id}/status`, { status: 'approved' }));
  assert.equal((await api('admin', 'POST', `/con/work-orders/${wo.id}/bills`, { bill_no: 'RA-1', work_value: 600000 })).status, 400, 'bill above work order refused');
  const rb = ok(await api('admin', 'POST', `/con/work-orders/${wo.id}/bills`, { bill_no: 'RA-1', work_value: 200000, advance_recovery: 20000 }));
  assert.equal(Number(rb.gst_amount), 36000); assert.equal(Number(rb.retention_amount), 10000); assert.equal(Number(rb.tds_amount), 2000); assert.equal(Number(rb.net_payable), 204000);
  assert.equal((await api('admin', 'POST', `/con/ra-bills/${rb.id}/decide`, { action: 'reject' })).status, 400, 'reject needs a reason');
  ok(await api('admin', 'POST', `/con/ra-bills/${rb.id}/decide`, { action: 'approve' }));
  assert.equal((await api('admin', 'POST', '/contractor-payments', { contractor_id: k.id, amount: 300000, ra_bill_id: rb.id })).status, 400, 'cannot pay more than the bill');
  ok(await api('admin', 'POST', '/contractor-payments', { contractor_id: k.id, amount: 204000, ra_bill_id: rb.id, mode: 'NEFT', reference: 'C1' }));
  assert.equal(ok(await api('admin', 'GET', `/con/ra-bills?work_order_id=${wo.id}`))[0].status, 'paid');
  ok(await api('admin', 'POST', '/accounts/sync')); const py = ok(await api('admin', 'GET', '/accounts/payables')).find(x => x.party_type === 'contractor' && x.party_id === k.id);
  assert.equal(py.retention, 10000, 'retention held'); assert.equal(py.tds, 2000);
  assert.equal(py.payable, 20000, 'net 204000 paid; the 20000 advance recovery stays against the advance (advance itself was paid outside this test)');
  // budget vs actual
  ok(await api('admin', 'PUT', `/con/projects/${S.p}/budget`, { lines: [{ category: 'contract', head: 'RCC works', amount: 1000000 }, { category: 'material', head: 'Cement & steel', amount: 500000 }] }));
  assert.equal((await api('admin', 'PUT', `/con/projects/${S.p}/budget`, { lines: [{ category: 'material', head: 'A', amount: 1 }, { category: 'labour', head: 'a', amount: 1 }] })).status, 400, 'duplicate head refused');
  const bud = ok(await api('admin', 'GET', `/con/projects/${S.p}/budget`)); const ct = bud.categories.find(x => x.category === 'contract');
  assert.equal(ct.actual, 200000); assert.equal(ct.used_pct, 20); assert.ok(bud.categories.find(x => x.category === 'material').actual >= 100000);
  // DPR + issue
  const d = ok(await api('admin', 'POST', '/con/dpr', { project_id: S.p, stage_id: st[1].id, work_done: 'Plinth beam shuttering', labour_count: 22, progress_pct: 40, issues: 'Steel short by 2 ton' }));
  assert.equal((await api('admin', 'POST', '/con/dpr', { project_id: S.p, work_done: 'x', report_date: '2099-01-01' })).status, 400, 'future DPR refused');
  assert.equal(ok(await api('admin', 'GET', `/con/projects/${S.p}/stages`)).find(x => x.id === st[1].id).progress_pct, 40);
  const iss = ok(await api('admin', 'GET', `/con/issues?project_id=${S.p}&open=1`)); assert.ok(iss.some(i => /Steel short/.test(i.title)), 'DPR issue raised'); void d;
  const ins = ok(await api('admin', 'POST', '/con/issues', { project_id: S.p, kind: 'defect', title: 'Crack in plinth beam', severity: 'high', due_date: today }));
  assert.equal((await api('admin', 'PATCH', `/con/issues/${ins.id}`, { status: 'resolved' })).status, 400, 'resolution required');
  assert.equal(ok(await api('admin', 'PATCH', `/con/issues/${ins.id}`, { status: 'resolved', resolution: 'Epoxy grouting done' })).status, 'resolved');
  assert.equal((await api('admin', 'POST', '/con/issues', { project_id: S.p, kind: 'inspection', title: 'Slab check' })).status, 400, 'inspection needs a result');
  assert.equal((await api('ravi', 'GET', '/con/overview')).status, 403, 'sales cannot see construction');
  const ov = ok(await api('admin', 'GET', '/con/overview')); assert.ok(ov.find(p => p.id === S.p).active_wos >= 1);
  S.k = k; S.wo = wo;
});

test('vendor portal: contractor login sees only own work orders, raises RA bill; supplier sees own bills; no staff data', async () => {
  const lg = ok(await api('admin', 'POST', `/vendors/contractor/${S.k.id}/login`, { password: 'Kaam-Patel-2026' })); assert.ok(lg.login);
  T.ven = ok(await api(null, 'POST', '/auth/login', { email: lg.login, password: 'Kaam-Patel-2026' })).token;
  const me = ok(await api('ven', 'GET', '/vendor/me')); assert.ok(me.work_orders.some(w => w.id === S.wo.id)); assert.ok(me.ra_bills.length >= 1);
  const rb = ok(await api('ven', 'POST', `/vendor/work-orders/${S.wo.id}/bills`, { bill_no: 'RA-2', work_value: 50000 })); assert.equal(rb.status, 'submitted');
  for (const path of ['/employees', '/accounts/vouchers', '/crm/leads', '/con/overview']) assert.equal((await api('ven', 'GET', path)).status, 403, `vendor blocked from ${path}`);
  const sl = ok(await api('admin', 'POST', `/vendors/supplier/${S.sup.id}/login`, { password: 'Cement-Sup-2026' }));
  T.sup = ok(await api(null, 'POST', '/auth/login', { email: sl.login, password: 'Cement-Sup-2026' })).token;
  const sm = ok(await api('sup', 'GET', '/vendor/me')); assert.equal(sm.bills.length, 1); assert.equal(sm.bills[0].due, 117000); assert.equal(sm.outstanding, 67000, 'bill 118000 − TDS 1000 − payment 50000');
  assert.equal((await api('sup', 'POST', `/vendor/work-orders/${S.wo.id}/bills`, { bill_no: 'X', work_value: 1 })).status, 403, 'supplier cannot bill a contractor work order');
});

test('sales targets & incentive, active-lead limit setting, partner commission follows collection, project archive / restore, executive dashboard', async () => {
  const me = ok(await api('ravi', 'GET', '/auth/me'));
  const month = today.slice(0, 7);
  assert.equal((await api('ravi', 'PUT', '/sales/targets', { month, rows: [] })).status, 403, 'sales executive cannot set targets');
  const t = ok(await api('admin', 'PUT', '/sales/targets', { month, rows: [{ user_id: me.user_id, leads: 20, visits: 8, bookings: 1, value: 1, incentive_pct: 1 }, { leads: 100, bookings: 5, value: 50000000 }] }));
  assert.equal(t.rows.length, 2); assert.ok('achieved' in t.rows[0] && 'incentive' in t.rows[0] && 'target_met' in t.rows[0]);
  const mine = await api('ravi', 'GET', `/sales/targets?month=${month}`); if (mine.status === 200) assert.ok(mine.body.rows.every(r => r.user_id === me.user_id), 'others see only their own target'); else assert.equal(mine.status, 403);
  ok(await api('admin', 'PUT', '/crm/sources', { active_lead_limit: 500 }));
  const src = ok(await api('admin', 'GET', '/crm/sources')); assert.equal(src.active_lead_limit, 500);
  const cp = ok(await api('admin', 'POST', '/crm/partners', { name: 'Collection Basis Realty', phone: ph(5), commission_pct: 2 })); assert.equal(cp.commission_basis, 'collection');
  // archive / restore
  const np = ok(await api('admin', 'POST', '/m/projects', { name: `Archive Test ${Date.now()}`, code: `AT${String(Date.now()).slice(-5)}`, rera_no: 'PR/GJ/VALSAD/123', location: 'Vapi' }));
  ok(await api('admin', 'POST', `/erp/projects/${np.id}/archive`, { reason: 'Test' }));
  assert.ok(ok(await api('admin', 'GET', '/erp/projects?archived=1')).some(p => p.id === np.id));
  assert.ok(!ok(await api('admin', 'GET', '/erp/projects')).some(p => p.id === np.id), 'archived project hidden from active list');
  ok(await api('admin', 'POST', `/erp/projects/${np.id}/restore`)); assert.ok(ok(await api('admin', 'GET', '/erp/projects')).some(p => p.id === np.id && p.rera_no === 'PR/GJ/VALSAD/123'));
  const dash = ok(await api('admin', 'GET', '/erp/dashboard'));
  for (const k of ['projects', 'units', 'sales', 'collections', 'leads', 'people', 'loans', 'construction', 'purchase', 'stock', 'accounts', 'profit', 'trend', 'alerts']) assert.ok(k in dash, k);
  assert.equal(dash.trend.length, 6); assert.ok(dash.alerts.some(a => /approvals|issues|late|overdue|follow-ups|stock/.test(a.text)) || dash.alerts.length === 0);
  ok(await api('admin', 'GET', `/erp/dashboard?project_id=${S.p}`));
  assert.equal((await api('ravi', 'GET', '/erp/dashboard')).status, 403);
  ok(await api('admin', 'GET', '/erp/documents?expiring=1'));
  const x = await fetch(API + '/accounts/export/trial-balance', { headers: { Authorization: `Bearer ${T.admin}` } }); assert.equal(x.status, 200); assert.match(x.headers.get('content-type'), /spreadsheet/);
});

test('inventory CRUD: add, duplicate, edit with history, bulk edit preview → save (price %), delete → recycle bin → restore, import with row errors', async () => {
  const p = ok(await api('admin', 'GET', '/crm/all-projects'))[0];
  const a = ok(await api('admin', 'POST', `/crm/projects/${p.id}/units`, { label: 'INV-1', category: 'Flat', config: '2 BHK', floor: 1, carpet_sqft: 600, saleable_sqft: 1000, rate: 3000000, facing: 'East' }));
  assert.equal((await api('admin', 'POST', `/crm/projects/${p.id}/units`, { label: 'inv-1' })).status, 400, 'duplicate unit no. refused (any case)');
  assert.equal((await api('admin', 'POST', `/crm/projects/${p.id}/units`, { label: 'INV-X', facing: 'Up' })).status, 400, 'bad facing refused');
  const dup = ok(await api('admin', 'POST', `/crm/units/${a.id}/duplicate`, { label: 'INV-2' })); assert.equal(Number(dup.rate), 3000000); assert.equal(dup.config, '2 BHK');
  ok(await api('admin', 'PATCH', `/crm/units/${a.id}`, { rate: 3100000, note: 'Corner unit' }));
  const det = ok(await api('admin', 'GET', `/crm/units/${a.id}/detail`)); const h = det.history.find(x => x.action === 'update'); assert.equal(Number(h.old.rate), 3000000); assert.equal(Number(h.new.rate), 3100000);
  // bulk edit: preview first, nothing saved
  const pv = ok(await api('admin', 'POST', '/crm/inventory/bulk-edit', { unit_ids: [a.id, dup.id], set: { facing: 'North' }, price: { mode: 'pct', value: 10, round_to: 1000 } }));
  assert.equal(pv.dry_run, true); assert.equal(pv.will_change, 2); assert.deepEqual(pv.rows.find(r => r.id === a.id).changes.rate, [3100000, 3410000]);
  assert.equal(ok(await api('admin', 'GET', `/crm/units/${a.id}/detail`)).unit.facing, 'East', 'preview changes nothing');
  const sv = ok(await api('admin', 'POST', '/crm/inventory/bulk-edit', { unit_ids: [a.id, dup.id], set: { facing: 'North' }, price: { mode: 'pct', value: 10, round_to: 1000 }, dry_run: false, reason: 'Rate revision Dec' })); assert.equal(sv.changed, 2);
  const u2 = ok(await api('admin', 'GET', `/crm/units/${dup.id}/detail`)).unit; assert.equal(u2.facing, 'North'); assert.equal(u2.rate, 3300000);
  assert.equal((await api('admin', 'POST', '/crm/inventory/bulk-edit', { unit_ids: [a.id], set: { status: 'sold' } })).status, 400, 'bulk edit cannot set sold');
  // list / filters / paging
  const ls = ok(await api('admin', 'GET', `/crm/inventory/units?project_id=${p.id}&q=INV-&size=1&page=2`)); assert.equal(ls.total, 2); assert.equal(ls.rows.length, 1);
  // delete: preview, admin only, booked kept, recycle bin, restore
  const units = ok(await api('admin', 'GET', `/crm/projects/${p.id}/units`)); const booked = units.find(x => x.booking_id);
  const dp = ok(await api('admin', 'POST', '/crm/inventory/delete', { unit_ids: [a.id, dup.id, ...(booked ? [booked.id] : [])] })); assert.equal(dp.will_delete.length, 2); if (booked) assert.ok(dp.kept.some(k => k.id === booked.id));
  assert.equal((await api('ravi', 'POST', '/crm/inventory/delete', { unit_ids: [a.id], reason: 'x', dry_run: false })).status, 403, 'only admin deletes');
  assert.equal((await api('admin', 'POST', '/crm/inventory/delete', { unit_ids: [a.id], dry_run: false })).status, 400, 'reason required');
  const dd = ok(await api('admin', 'POST', '/crm/inventory/delete', { unit_ids: [a.id, dup.id, ...(booked ? [booked.id] : [])], reason: 'Entered by mistake', dry_run: false })); assert.equal(dd.deleted, 2);
  assert.ok(!ok(await api('admin', 'GET', `/crm/projects/${p.id}/units`)).some(x => x.id === a.id), 'gone from every list');
  assert.equal((await api('admin', 'POST', `/crm/projects/${p.id}/units`, { label: 'INV-1' })).status, 400, 'deleted unit no. must be restored, not re-added');
  const bin = ok(await api('admin', 'GET', `/crm/inventory/bin?project_id=${p.id}`)); assert.ok(bin.some(x => x.id === a.id));
  const rs = ok(await api('admin', 'POST', '/crm/inventory/restore', { ids: [a.id] })); assert.equal(rs.restored, 1);
  const back = ok(await api('admin', 'GET', `/crm/units/${a.id}/detail`)); assert.equal(back.unit.label, 'INV-1'); assert.equal(back.unit.note, 'Corner unit'); assert.ok(back.history.some(x => x.action === 'restore') && back.history.some(x => x.action === 'delete'));
  // import: preview with row errors, then import good rows, new project only when allowed
  const ExcelJS = (await import('exceljs')).default; const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Units');
  ws.addRow(['PROJECT', 'UNIT NO.', 'TYPE', 'FLOOR', 'PRICE (₹)', 'FACING', 'STATUS']);
  ws.addRow([p.name, 'INV-1', '2BHK', 1, 3500000, 'East', 'Available']); ws.addRow([p.name, 'INV-3', '3BHK', 'abc', 'xyz', 'Up', 'Available']); ws.addRow([p.name, 'INV-4', '3BHK', 2, 4000000, 'West', 'Hold']);
  ws.addRow([p.name, 'INV-4', '3BHK', 2, 4000000, 'West', 'Hold']); ws.addRow(['Brand New Project ' + Date.now(), 'N-1', '2BHK', 0, 2000000, '', '']);
  const buf = Buffer.from(await wb.xlsx.writeBuffer()); const fd = () => { const f = new FormData(); f.append('file', new Blob([buf]), 'units.xlsx'); return f; };
  const prev = ok(await api('admin', 'POST', '/crm/inventory/import', fd()));
  assert.equal(prev.will_update, 1); assert.equal(prev.will_add, 1); assert.equal(prev.errors, 3);
  const bad = prev.rows.find(r => r.unit === 'INV-3'); assert.equal(bad.row, 3); assert.ok(bad.errors.some(e => /floor/.test(e)) && bad.errors.some(e => /price/.test(e)) && bad.errors.some(e => /facing/.test(e)));
  assert.ok(prev.rows.find(r => r.row === 5).errors.some(e => /twice/.test(e))); assert.ok(prev.rows.find(r => r.row === 6).errors.some(e => /does not exist/.test(e)));
  const f2 = fd(); f2.append('dry_run', 'false'); f2.append('create_projects', 'true'); const run = ok(await api('admin', 'POST', '/crm/inventory/import', f2));
  assert.equal(run.job.status, 'done'); assert.equal(run.job.added, 2); assert.equal(run.job.updated, 1); assert.equal(run.job.errors.length, 2);
  const er = await fetch(API + `/crm/import-jobs/${run.job_id}/errors`, { headers: { Authorization: `Bearer ${T.admin}` } }); assert.equal(er.status, 200);
  assert.equal(ok(await api('admin', 'GET', `/crm/units/${a.id}/detail`)).unit.rate, 3500000, 'existing unit updated, not duplicated');
  const x = await fetch(API + `/crm/inventory/export?project_id=${p.id}`, { headers: { Authorization: `Bearer ${T.admin}` } }); assert.equal(x.status, 200);
});
