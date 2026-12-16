// Leave Management Module — policy rules, calculations and integrations, against the running API + PostgreSQL.
// Runs after workflows.test.mjs on the demo database (node --test --test-concurrency=1 tests/e2e/*.test.mjs).
// Direct SQL is used only to create history that cannot be produced through the API on a given day
// (a full year of past attendance, last year's balances).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import bcrypt from 'bcryptjs';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD;
const db = new pg.Client({ connectionString: process.env.DATABASE_URL || 'postgres://hrms:hrms@127.0.0.1:54329/hrms' });
const T = {}; const ids = {}; let types = {}; let sunitaWeek, arjunThu; let parked = [];
const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
// first date on/after `from` that is a working day for this employee (not a weekly off, not a holiday) – keeps the tests independent of today's date
async function workDay(eid, from) { const e = (await sql('SELECT weekly_off_days FROM employees WHERE id=$1', [eid]))[0]; const offs = (e?.weekly_off_days ?? [0]).map(Number);
  const hol = new Set((await sql('SELECT holiday_date::text d FROM holidays')).map(r => r.d)); let d = from; for (let i = 0; i < 30 && (offs.includes(new Date(d + 'T00:00:00Z').getUTCDay()) || hol.has(d)); i++) d = addDays(d, 1); return d; }
// first working day from `from` with no open leave request of this employee (keeps date-based tests independent of the run date)
async function freeDay(eid, from) { let d = await workDay(eid, from);
  for (let i = 0; i < 30 && (await sql(`SELECT 1 FROM leave_requests WHERE employee_id=$1 AND $2::date BETWEEN from_date AND to_date AND status NOT IN ('cancelled','rejected')`, [eid, d])).length; i++) d = await workDay(eid, addDays(d, 1));
  return d; }
const Y = Number(today.slice(0, 4)); const yearOf = d => Number(d.slice(0, 4)); const dow = d => new Date(d + 'T00:00:00Z').getUTCDay();
// a date in next year has no balance yet (credited on 1 January) → HR grants it, so the date-relative tests also pass in late December
async function ensureBal(eid, code, date, days) { const y = yearOf(date); if (y <= Y) return; const have = await ledgerSum(eid, code, y); if (have >= days) return;
  ok(await api('hr', 'POST', '/leave/balances/adjust', { employee_id: eid, leave_type_id: types[code], year: y, days: days - have, entry_type: 'grant', reason: 'e2e: next year balance for a date-relative test' }), `grant ${code} ${y}`); }
const holSet = async () => new Set((await sql('SELECT holiday_date::text d FROM holidays')).map(r => r.d));
const madeHolidays = [];  // test holidays added in future weeks (removed again in after())
async function addHoliday(d, name = 'E2E test holiday') { madeHolidays.push((await sql(`INSERT INTO holidays(holiday_date, name, holiday_type, is_compulsory) VALUES ($1,$2,'other',false) RETURNING id`, [d, name]))[0].id); return name; }
const nextWeekday = (from, wd) => { let d = from; while (new Date(d + 'T00:00:00Z').getUTCDay() !== wd) d = addDays(d, 1); return d; };

async function api(who, method, path, body, raw = false) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  if (raw) return { status: r.status, headers: r.headers, buf: Buffer.from(await r.arrayBuffer()) };
  const txt = await r.text(); let json; try { json = JSON.parse(txt); } catch { json = txt; }
  return { status: r.status, body: json };
}
const ok = (r, msg) => { assert.ok(r.status >= 200 && r.status < 300, `${msg ?? ''} → HTTP ${r.status}: ${JSON.stringify(r.body).slice(0, 500)}`); return r.body; };
const fails = (r, status, msg) => { assert.equal(r.status, status, `${msg} → got ${r.status}: ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };
const sql = async (q, p = []) => (await db.query(q, p)).rows;
const bal = async (who, code, year) => (ok(await api(who, 'GET', `/me/leave/balances${year ? '?year=' + year : ''}`))).find(b => b.code === code);
const ledgerSum = async (eid, code, year) => Number((await sql(`SELECT COALESCE(sum(g.days),0) s FROM leave_ledger g JOIN leave_types t ON t.id=g.leave_type_id WHERE g.employee_id=$1 AND t.code=$2 AND g.year=$3`, [eid, code, year]))[0].s);
async function approveAll(requestType, requestId) {
  for (let i = 0; i < 4; i++) {
    const tasks = await sql(`SELECT t.id, u.email FROM approval_tasks t JOIN users u ON u.id=t.approver_user_id WHERE request_type=$1 AND request_id=$2 AND status='pending'`, [requestType, requestId]);
    if (!tasks.length) return;
    for (const t of tasks) { const who = Object.entries(LOGINS).find(([, e]) => e === t.email)?.[0] ?? 'admin'; ok(await api(who, 'POST', `/approvals/${t.id}/decide`, { decision: 'approve', comment: 'ok' }), `approve ${requestType} as ${who}`); }
  }
}
const LOGINS = { admin: 'admin@shreedeshik.demo', hr: 'hr@shreedeshik.demo', acc: 'accounts@shreedeshik.demo', pm: 'pm@shreedeshik.demo', site: 'site@shreedeshik.demo', sunita: 'sunita@shreedeshik.demo', arjun: 'arjun@shreedeshik.demo', kavita: 'kavita@shreedeshik.demo', ravi: 'ravi@shreedeshik.demo' };

before(async () => {
  assert.ok(PW, 'DEMO_PASSWORD env var required');
  await db.connect();
  // earlier suites change some demo passwords / lock accounts: restore the demo password for the users this suite needs
  const hash = await bcrypt.hash(PW, 10);
  for (const [k, email] of Object.entries(LOGINS)) {
    let r = await api(null, 'POST', '/auth/login', { email, password: PW });
    if (r.status >= 300) { await sql(`UPDATE users SET password_hash=$2, failed_logins=0, locked_until=NULL, is_active=true WHERE email=$1`, [email, hash]); r = await api(null, 'POST', '/auth/login', { email, password: PW }); }
    T[k] = ok(r, `login ${k}`).token;
  }
  for (const e of await sql(`SELECT id, lower(first_name) n FROM employees`)) ids[e.n] = e.id;
  types = Object.fromEntries((await sql(`SELECT code, id FROM leave_types`)).map(r => [r.code, r.id]));
  await sql(`UPDATE system_settings SET value = value || '{"late_reason_required": false, "early_reason_required": false}'::jsonb WHERE key='punch_out_reminder'`);
  // tests punch in "today": when the run day is a holiday (e.g. 25 Dec) it is moved out of the way and restored in after()
  parked = await sql(`DELETE FROM holidays WHERE holiday_date=$1 RETURNING *`, [today]);
});
after(async () => {
  for (const h of parked) await sql(`INSERT INTO holidays(id, holiday_date, name, scope, department_id, site_id, employee_id, is_paid, holiday_type, is_compulsory) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING`, [h.id, h.holiday_date, h.name, h.scope, h.department_id, h.site_id, h.employee_id, h.is_paid, h.holiday_type, h.is_compulsory]);
  if (madeHolidays.length) await sql('DELETE FROM holidays WHERE id = ANY($1)', [madeHolidays]); await db.end(); });

// ------------------------------------------------------------------ policy configuration
test('policy defaults match the Shree Deshik Infra policy and are editable only by Admin/HR', async () => {
  const s = ok(await api('sunita', 'GET', '/leave/settings')).values;
  assert.equal(s.el_eligibility_days, 240); assert.equal(s.el_days_per_credit, 20); assert.equal(s.el_max_accumulation, 63); assert.equal(s.festival_holidays_per_year, 8);
  const lt = ok(await api('sunita', 'GET', '/m/leave_types'));
  const by = Object.fromEntries(lt.map(t => [t.code, t]));
  assert.equal(Number(by.CL.annual_quota), 7); assert.equal(by.CL.credit_mode, 'annual_fixed'); assert.equal(by.CL.carry_forward, false); assert.equal(by.CL.min_notice_days, 2);
  assert.equal(Number(by.SL.annual_quota), 7); assert.equal(by.SL.carry_forward, false);
  assert.equal(by.EL.credit_mode, 'el_accrual'); assert.equal(Number(by.EL.max_accumulation), 63); assert.equal(by.EL.min_notice_days, 15); assert.equal(by.EL.encashable_on_exit, true);
  for (const c of ['CO', 'ML', 'PL', 'LWP']) assert.ok(by[c], `${c} exists`);
  assert.equal(by.LWP.is_paid, false);
  fails(await api('sunita', 'PUT', '/leave/settings', { comp_off_expiry_days: 60 }), 403, 'employee cannot change policy');
  fails(await api('hr', 'PUT', '/leave/settings', { el_max_accumulation: -1 }), 400, 'validated');
  ok(await api('hr', 'PUT', '/leave/settings', { comp_off_expiry_days: 60 }));
  assert.equal(ok(await api('hr', 'GET', '/leave/settings')).values.comp_off_expiry_days, 60);
  ok(await api('hr', 'PUT', '/leave/settings', { comp_off_expiry_days: 90 }));
  const audit = ok(await api('admin', 'GET', '/audit-logs?entity=system_settings')); assert.ok(audit.some(a => a.action === 'leave.settings'), 'policy change audited');
  fails(await api('hr', 'PATCH', '/m/leave_balances/1', { allocated: 99 }), 403, 'balances cannot be edited directly, only through the ledger');
});

// ------------------------------------------------------------------ application rules
test('notice periods, emergency exception, holidays & weekly offs excluded, unique request IDs', async () => {
  // a working day less than 2 days away (today, or the next working day when today is a weekly off / holiday)
  const tomorrow = await workDay(ids.sunita, today);
  fails(await api('sunita', 'POST', '/me/leave', { request_kind: 'full_day', leave_type_id: types.CL, from_date: tomorrow, reason: 'Personal' }), 400, 'CL needs 2 days notice');
  const em = ok(await api('sunita', 'POST', '/me/leave', { request_kind: 'full_day', leave_type_id: types.CL, from_date: tomorrow, reason: 'Fever at home', is_emergency: true }), 'emergency CL allowed');
  assert.match(em.request_no, /^LV-\d{4}-\d{6}$/); assert.equal(em.status, 'pending');
  ok(await api('sunita', 'POST', `/me/leave/${em.id}/cancel`, { reason: 'Recovered' }));
  fails(await api('sunita', 'POST', '/me/leave', { request_kind: 'full_day', leave_type_id: types.EL, from_date: addDays(today, 5), reason: 'Trip' }), 400, 'EL needs 15 days notice');
  // Sunita: weekly off Sunday. A whole Mon → Sun week ≥ 3 days ahead, inside one leave year, with a holiday (one is added if the week has none)
  let mon = nextWeekday(addDays(today, 3), 1); if (yearOf(mon) !== yearOf(addDays(mon, 6))) mon = addDays(mon, 7);
  let hol = await holSet(); const weekDays = () => Array.from({ length: 6 }, (_, i) => addDays(mon, i)).filter(d => !hol.has(d));
  if (weekDays().length === 6) { await addHoliday(addDays(mon, 3)); hol = await holSet(); }
  const expect = weekDays().length; sunitaWeek = mon;
  await ensureBal(ids.sunita, 'CL', mon, 7);
  const w = ok(await api('sunita', 'POST', '/me/leave', { request_kind: 'full_day', leave_type_id: types.CL, from_date: mon, to_date: addDays(mon, 6), reason: 'Native place' }));
  assert.ok(expect < 6); assert.equal(w.days, expect, 'Sunday and holiday are not counted');
  assert.deepEqual(w.year_split, { [yearOf(mon)]: expect });
  fails(await api('sunita', 'POST', '/me/leave', { request_kind: 'half_day', leave_type_id: types.SL, from_date: addDays(mon, 1), half_day_session: 'first_half', reason: 'x' }), 409, 'overlap with existing request blocked');
});

test('pending requests reserve balance; cross-year leave is charged to each year', async () => {
  const b = await bal('sunita', 'CL', yearOf(sunitaWeek));
  assert.ok(b.pending >= 4, 'pending visible'); assert.equal(b.usable, b.available - b.pending);
  // Mon + Tue of the following week (inside one leave year)
  let m2 = addDays(sunitaWeek, 7); if (yearOf(m2) !== yearOf(addDays(m2, 1))) m2 = addDays(m2, 7);
  const b2 = yearOf(m2) === yearOf(sunitaWeek) ? b : await bal('sunita', 'CL', yearOf(m2)); const hol = await holSet(); const need = [m2, addDays(m2, 1)].filter(d => !hol.has(d)).length;
  const r = await api('sunita', 'POST', '/me/leave', { request_kind: 'full_day', leave_type_id: types.CL, from_date: m2, to_date: addDays(m2, 1), reason: 'more' });
  if ((b2?.usable ?? 0) >= need) ok(r); else fails(r, 400, 'insufficient after reservation');
  // 30 Dec → 2 Jan spans two leave years; next year's SL is not credited yet → refused with the year in the message
  const ny = await sql(`SELECT 1 FROM leave_ledger WHERE employee_id=$1 AND leave_type_id=$2 AND year=$3`, [ids.sunita, types.SL, Y + 1]); const y0 = ny.length ? Y + 1 : Y;
  const x = fails(await api('sunita', 'POST', '/me/leave', { request_kind: 'full_day', leave_type_id: types.SL, from_date: `${y0}-12-30`, to_date: `${y0 + 1}-01-02`, reason: 'travel' }), 400, 'next year part has no balance yet');
  assert.match(x.message, new RegExp(String(y0 + 1)));
});

test('approval debits the balance exactly once; cancellation reverses exactly once', async () => {
  const sd = await freeDay(ids.sunita, addDays(today, 3)), sy = yearOf(sd); await ensureBal(ids.sunita, 'SL', sd, 1);
  const before = await ledgerSum(ids.sunita, 'SL', sy);
  const r = ok(await api('sunita', 'POST', '/me/leave', { request_kind: 'half_day', leave_type_id: types.SL, from_date: sd, half_day_session: 'second_half', reason: 'Doctor' }));
  assert.equal(r.days, 0.5);
  assert.equal(await ledgerSum(ids.sunita, 'SL', sy), before, 'nothing deducted while pending');
  await approveAll('leave', r.id);
  assert.equal(ok(await api('sunita', 'GET', '/me/leave')).find(x => x.id === r.id).status, 'approved');
  assert.equal(await ledgerSum(ids.sunita, 'SL', sy), before - 0.5, 'half day deducts 0.5');
  const done = (await sql(`SELECT id FROM approval_tasks WHERE request_type='leave' AND request_id=$1 AND status='approved'`, [r.id]))[0];
  fails(await api('admin', 'POST', `/approvals/${done.id}/decide`, { decision: 'approve', comment: 'again' }), 400, 'cannot approve twice');
  assert.equal((await sql(`SELECT count(*)::int n FROM leave_ledger WHERE ref_type='leave_request' AND ref_id=$1 AND entry_type='debit'`, [r.id]))[0].n, 1, 'single debit row');
  ok(await api('hr', 'POST', `/leave-requests/${r.id}/cancel`, { reason: 'Clinic closed' }));
  assert.equal(await ledgerSum(ids.sunita, 'SL', sy), before, 'restored');
  fails(await api('hr', 'POST', `/leave-requests/${r.id}/cancel`, { reason: 'again' }), 400, 'cannot cancel twice');
  const b = (await sql(`SELECT b.allocated - b.used - b.lapsed - b.encashed - b.carried_out av FROM leave_balances b WHERE employee_id=$1 AND leave_type_id=$2 AND year=$3`, [ids.sunita, types.SL, sy]))[0];
  assert.equal(Number(b.av), before, 'cache equals ledger');
});

test('parallel duplicate submissions create exactly one request', async () => {
  const d = await freeDay(ids.kavita, addDays(today, 3)); // CL needs 2 days' notice
  await ensureBal(ids.kavita, 'CL', d, 1);
  const res = await Promise.all(Array.from({ length: 6 }, () => api('kavita', 'POST', '/me/leave', { request_kind: 'full_day', leave_type_id: types.CL, from_date: d, reason: 'double tap' })));
  assert.equal(res.filter(r => r.status === 201 || r.status === 200).length, 1, d + ' ' + res.map(r => r.status + JSON.stringify(r.body).slice(0, 160)).join(','));
  assert.ok(res.filter(r => r.status === 409).length === 5);
});

// ------------------------------------------------------------------ approval hierarchy (policy §7)
test('approval chain follows staff category: labour → site supervisor → project manager; senior management → management → director', async () => {
  const ramesh = ids.ramesh; // site labour at Ayodhya Villa, supervisor Ravi, project manager Vikram
  const pick = async (eid, far, near) => { const d = await workDay(eid, yearOf(addDays(today, far)) === Y ? addDays(today, far) : addDays(today, near)); await ensureBal(eid, 'CL', d, 1); return d; };
  const rd = await pick(ramesh, 20, 4), md0 = await pick(ids.rajesh, 22, 6);
  const l = ok(await api('hr', 'POST', '/leave-requests', { employee_id: ramesh, request_kind: 'full_day', leave_type_id: types.CL, from_date: rd, reason: 'Village function' }));
  const trail = ok(await api('hr', 'GET', `/leave-requests/${l.id}/trail`));
  assert.deepEqual(trail.map(t => t.approver_kind), ['site_supervisor', 'project_manager']);
  assert.equal(trail[0].approver_email, 'ravi@shreedeshik.demo'); assert.equal(trail[1].approver_email, 'pm@shreedeshik.demo');
  assert.equal(trail[0].status, 'pending'); assert.equal(trail[1].status, 'waiting');
  const pmDash = ok(await api('pm', 'GET', '/leave/team/dashboard')); assert.ok(pmDash.team.some(t => t.id === ramesh), 'project manager sees project staff');
  const md = ok(await api('hr', 'POST', '/leave-requests', { employee_id: ids.rajesh, request_kind: 'full_day', leave_type_id: types.CL, from_date: md0, reason: 'Board meeting travel' }));
  const t2 = ok(await api('hr', 'GET', `/leave-requests/${md.id}/trail`)); assert.ok(t2.length >= 1 && ['management', 'director', 'super_admin', 'hr'].includes(t2[0].approver_kind), JSON.stringify(t2));
  assert.ok(!t2.some(t => t.approver_email === 'admin@shreedeshik.demo'), 'nobody approves own leave');
});

// ------------------------------------------------------------------ payroll & attendance integration
test('approved paid leave → no salary deduction; approved LWP → loss of pay of exactly one day; attendance shows On Leave', async () => {
  const pol = ok(await api('admin', 'GET', '/policies?kind=salary')).find(p => p.policy_key === 'default' && ['active', 'superseded'].includes(p.status));
  const preview = async () => ok(await api('admin', 'POST', `/policies/${pol.id}/preview`, { employee_id: ids.sunita, period: '2026-11' })).current;
  const lopOf = r => r.deductions.find(d => d.code === 'LOP')?.amount ?? 0;
  // Make 16 & 17 Nov plain absences first, so the comparison is clean
  await sql(`DELETE FROM attendance WHERE employee_id=$1 AND work_date IN ('2026-11-16','2026-11-17')`, [ids.sunita]);
  const base = await preview();
  // (Sunita's 2026 CL is used up first → insufficient-balance rule; SL is used for the paid day)
  const cl26 = await bal('sunita', 'CL', 2026); if (cl26.usable > 0) ok(await api('hr', 'POST', '/leave/balances/adjust', { employee_id: ids.sunita, leave_type_id: types.CL, year: 2026, days: -cl26.usable, reason: 'e2e: use up CL' }));
  fails(await api('hr', 'POST', '/leave-requests', { employee_id: ids.sunita, request_kind: 'full_day', leave_type_id: types.CL, from_date: '2026-11-16', reason: 'x', direct_approve: true, approve_comment: 'x' }), 400, 'HR cannot exceed balance either');
  const cl = ok(await api('hr', 'POST', '/leave-requests', { employee_id: ids.sunita, request_kind: 'full_day', leave_type_id: types.SL, from_date: '2026-11-16', reason: 'Called in sick', direct_approve: true, approve_comment: 'Informed on phone' }));
  assert.equal(cl.status, 'approved');
  const afterCl = await preview();
  assert.ok(Math.abs(lopOf(afterCl) - (lopOf(base) - base.rates.day_rate)) <= 0.02, `absence replaced by paid leave → one day less LOP (${lopOf(base)} → ${lopOf(afterCl)}, day ${base.rates.day_rate})`);
  assert.equal(afterCl.days.paid_leave - base.days.paid_leave, 1);
  const lwp = ok(await api('hr', 'POST', '/leave-requests', { employee_id: ids.sunita, request_kind: 'full_day', leave_type_id: types.LWP, from_date: '2026-11-17', reason: 'Personal work', direct_approve: true, approve_comment: 'LWP as no reason' }));
  const afterLwp = await preview();
  assert.equal(afterLwp.days.unpaid_leave - afterCl.days.unpaid_leave, 1, 'LWP counted as unpaid leave');
  assert.equal(lopOf(afterLwp), lopOf(afterCl), 'LWP day was already an absence: same LOP, now explained as unpaid leave');
  const cal = ok(await api('admin', 'GET', `/attendance/monthly?period=2026-11&employee_id=${ids.sunita}`));
  assert.equal(cal.days.find(d => d.date === '2026-11-16').status, 'on_leave'); assert.equal(cal.days.find(d => d.date === '2026-11-16').leave.is_paid, true);
  assert.equal(cal.days.find(d => d.date === '2026-11-17').leave.is_paid, false);
  const rep = ok(await api('hr', 'GET', `/leave/reports/lwp?period=2026-11&employee_id=${ids.sunita}`));
  assert.equal(rep.rows[0].lwp_days, 1); assert.ok(rep.rows[0].lwp_deduction > 0);
  assert.ok(lwp.request_no);
});

// ------------------------------------------------------------------ compensatory off & festival holiday work
test('comp-off: earned on weekly off (expiry), double wages for festival holiday, cannot be claimed for a working day or twice', async () => {
  // recent dates (claims are allowed within 30 days): last Sunday, the Monday after it, and a festival holiday a few days before that Sunday
  let sun = addDays(today, -1); while (new Date(sun + 'T00:00:00Z').getUTCDay() !== 0) sun = addDays(sun, -1);
  const monday = addDays(sun, 1), diwali = addDays(sun, -3);
  await sql(`DELETE FROM holidays WHERE holiday_date=$1 AND scope='company'`, [diwali]);
  await sql(`INSERT INTO holidays(holiday_date, name, scope, is_paid, holiday_type) VALUES ($1, 'Test festival', 'company', true, 'festival')`, [diwali]);
  await sql(`DELETE FROM attendance WHERE employee_id=$1 AND work_date IN ($2,$3)`, [ids.sunita, sun, diwali]);
  for (const d of [sun, diwali]) await sql(`INSERT INTO attendance(employee_id, work_date, punch_in_at, punch_out_at, worked_minutes, duty_type, source) VALUES ($1,$2,($2::date + time '04:00')::timestamptz,($2::date + time '12:30')::timestamptz,510,'office','admin')`, [ids.sunita, d]);
  fails(await api('sunita', 'POST', '/me/comp-off', { work_date: monday, reason: 'x' }), 400, 'normal working day');
  const c1 = ok(await api('sunita', 'POST', '/me/comp-off', { work_date: sun, reason: 'Stock audit on Sunday' }));
  assert.equal(c1.day_kind, 'weekly_off'); assert.equal(Number(c1.days), 1);
  fails(await api('sunita', 'POST', '/me/comp-off', { work_date: sun, reason: 'again' }), 409, 'duplicate claim');
  await approveAll('comp_off', c1.id);
  const lot = (await sql('SELECT status, expires_on::text expires_on FROM comp_off_earnings WHERE id=$1', [c1.id]))[0];
  assert.equal(lot.status, 'approved'); assert.equal(lot.expires_on, addDays(sun, 90));
  const co = await bal('sunita', 'CO'); assert.equal(co.available, 1);
  const c2 = ok(await api('sunita', 'POST', '/me/comp-off', { work_date: diwali, reason: 'Diwali site security' }));
  assert.equal(c2.day_kind, 'festival_holiday');
  await approveAll('comp_off', c2.id);
  const adj = (await sql(`SELECT * FROM payroll_adjustments WHERE employee_id=$1 AND label LIKE 'Holiday work%'`, [ids.sunita]))[0];
  assert.ok(adj, 'double wages posted to payroll'); assert.equal(Number(adj.amount), Math.round(16000 / 26 * 2 * 100) / 100);
  assert.equal((await bal('sunita', 'CO')).available, 2);
  // use 1 CO, FIFO from the earliest expiry
  const use = ok(await api('sunita', 'POST', '/me/leave', { request_kind: 'full_day', leave_type_id: types.CO, from_date: await freeDay(ids.sunita, nextWeekday(addDays(today, 3), 3)), reason: 'Comp off' }));
  await approveAll('leave', use.id);
  assert.equal((await bal('sunita', 'CO')).available, 1);
  assert.equal(Number((await sql('SELECT days_used FROM comp_off_earnings WHERE id=$1', [c2.id]))[0].days_used), 1, 'earliest-expiring lot (Diwali) used first');
  // expiry job: force the remaining lot to be past its expiry
  await sql(`UPDATE comp_off_earnings SET expires_on=$2 WHERE id=$1`, [c1.id, addDays(today, -1)]);
  const ex = ok(await api('hr', 'POST', '/leave/jobs/comp-off-expiry', {})); assert.ok(ex.expired_days >= 1);
  assert.equal((await bal('sunita', 'CO')).available, 0);
  const ex2 = ok(await api('hr', 'POST', '/leave/jobs/comp-off-expiry', {})); assert.equal(ex2.expired_days, 0, 'expiry idempotent');
});

// ------------------------------------------------------------------ WFH (policy §9)
test('WFH punch needs an approved WFH request; WFH is recorded separately', async () => {
  // Kavita's weekly off is Wednesday: on a Wednesday the WFH day would be an off-day, so move her off-day to Sunday for this test
  const kOff = ok(await api('admin', 'GET', `/employees/${ids.kavita}`)).weekly_off_days; if ((kOff ?? []).includes(new Date(today + 'T12:00:00Z').getUTCDay())) ok(await api('admin', 'PATCH', `/employees/${ids.kavita}`, { weekly_off_days: [0] }));
  const r = await api('kavita', 'POST', '/me/attendance/punch-in', { duty_type: 'wfh' });
  fails(r, 403, 'WFH without approval (checked before anything else)');
  ok(await api('hr', 'POST', '/leave-requests', { employee_id: ids.kavita, request_kind: 'wfh', from_date: today, reason: 'Client calls from home', direct_approve: true, approve_comment: 'Approved by Sales head' }));
  const p = await api('kavita', 'POST', '/me/attendance/punch-in', { duty_type: 'wfh' });
  assert.ok([200, 201].includes(p.status) || (p.status === 409 && /already punched/i.test(p.body.message)), JSON.stringify(p.body));
  const rep = ok(await api('hr', 'GET', `/leave/reports/wfh?from=${today}&to=${today}`)); assert.ok(rep.rows.some(x => x.employee_code && x.punched === 'Yes'));
});

test('a punch-in left open on an earlier day does not block today: it is closed at shift end and today punch-in works', async () => {
  const eid = ids.kavita; const old = addDays(today, -3);
  await sql(`DELETE FROM attendance_sessions WHERE attendance_id IN (SELECT id FROM attendance WHERE employee_id=$1 AND work_date IN ($2,$3))`, [eid, today, old]);
  await sql(`DELETE FROM attendance_history WHERE attendance_id IN (SELECT id FROM attendance WHERE employee_id=$1 AND work_date IN ($2,$3))`, [eid, today, old]);
  await sql(`DELETE FROM attendance WHERE employee_id=$1 AND work_date IN ($2,$3)`, [eid, today, old]);
  await sql(`UPDATE attendance_sessions SET out_at=now() WHERE employee_id=$1 AND out_at IS NULL`, [eid]);
  const a = (await sql(`INSERT INTO attendance(employee_id, work_date, punch_in_at) VALUES ($1,$2,($2::date + time '10:05') AT TIME ZONE 'Asia/Kolkata') RETURNING id`, [eid, old]))[0];
  await sql(`INSERT INTO attendance_sessions(attendance_id, employee_id, seq, in_at) VALUES ($1,$2,1,($3::date + time '10:05') AT TIME ZONE 'Asia/Kolkata')`, [a.id, eid, old]);
  const t = ok(await api('kavita', 'GET', '/me/attendance/today')); assert.equal(t.punched_in, false, 'app shows Punch in');
  const p = await api('kavita', 'POST', '/me/attendance/punch-in', { duty_type: 'wfh' });
  assert.ok([200, 201].includes(p.status), JSON.stringify(p.body));
  const o = (await sql('SELECT punch_out_at FROM attendance WHERE id=$1', [a.id]))[0]; assert.ok(o.punch_out_at, 'old day closed');
  assert.equal((await sql(`SELECT count(*)::int n FROM attendance_sessions WHERE employee_id=$1 AND out_at IS NULL`, [eid]))[0].n, 1, 'only today open');
  assert.equal(ok(await api('kavita', 'GET', '/me/attendance/today')).punched_in, true);
});

// ------------------------------------------------------------------ unauthorized absence (policy §12)
test('absence without information is marked, HR records explanation, converts to LWP; due process before disciplinary', async () => {
  const day = '2026-11-24';
  await sql(`DELETE FROM attendance WHERE employee_id=$1 AND work_date=$2`, [ids.arjun, day]);
  await sql(`DELETE FROM leave_requests WHERE employee_id=$1 AND $2::date BETWEEN from_date AND to_date AND status='pending'`, [ids.arjun, day]);
  const r = ok(await api('hr', 'POST', '/leave/jobs/unauthorized', { date: day })); assert.ok(r.marked >= 1);
  const again = ok(await api('hr', 'POST', '/leave/jobs/unauthorized', { date: day })); assert.equal(again.marked, 0, 'idempotent');
  const ua = ok(await api('hr', 'GET', `/leave/unauthorized?from=${day}&to=${day}`)).find(a => a.employee_id === ids.arjun); assert.ok(ua);
  fails(await api('hr', 'PATCH', `/leave/unauthorized/${ua.id}`, { status: 'disciplinary' }), 400, 'explanation first');
  ok(await api('hr', 'PATCH', `/leave/unauthorized/${ua.id}`, { status: 'contacted', explanation: 'Bike broke down, phone off' }));
  const conv = ok(await api('hr', 'POST', `/leave/unauthorized/${ua.id}/convert`, { comment: 'No balance requested – LWP' }));
  assert.equal(conv.status, 'approved');
  const after = ok(await api('hr', 'GET', `/leave/unauthorized?from=${day}&to=${day}`)).find(a => a.id === ua.id); assert.equal(after.status, 'converted_lwp'); assert.equal(after.request_no, conv.request_no);
});

// ------------------------------------------------------------------ year opening: CL/SL lapse & credit, EL accrual (Gujarat S&E Act Sec 18)
test('year-end: CL/SL lapse & fresh credit, EL = 1 per 20 days worked if ≥240 days, 63-day cap, refusal → encashment, idempotent', async () => {
  // Three test employees who worked through 2025 (history inserted directly)
  const mk = async (code, first) => (await sql(`INSERT INTO employees(employee_code, first_name, joining_date, status, department_id, shift_id, weekly_off_days, monthly_salary, staff_category, attendance_policy_key, salary_policy_key)
      SELECT $1, $2, '2025-01-01', 'active', department_id, shift_id, '{0}', 26000, 'office_staff', attendance_policy_key, salary_policy_key FROM employees WHERE id=$3 RETURNING id`, [code, first, ids.sunita]))[0].id;
  const A = await mk('YE-0001', 'Yearend250'), B = await mk('YE-0002', 'Yearend200'), C = await mk('YE-0003', 'Yearendrefused');
  const workDays = async (eid, n) => sql(`INSERT INTO attendance(employee_id, work_date, punch_in_at, punch_out_at, worked_minutes, duty_type, source)
      SELECT $1, d::date, (d::date + time '04:00')::timestamptz, (d::date + time '13:00')::timestamptz, 540, 'office', 'admin'
      FROM generate_series('2025-01-01'::date, '2025-12-31'::date, '1 day') d WHERE extract(dow from d) <> 0 AND d::date NOT IN (SELECT holiday_date FROM holidays) ORDER BY d LIMIT $2`, [eid, n]);
  await workDays(A, 250); await workDays(B, 200); await workDays(C, 260);
  const L = (eid, code, year, type, days, note) => sql(`INSERT INTO leave_ledger(employee_id, leave_type_id, year, entry_type, days, note) VALUES ($1,$2,$3,$4,$5,$6)`, [eid, types[code], year, type, days, note]);
  for (const e of [A, B, C]) { await L(e, 'CL', 2025, 'annual_credit', 7, 'test'); await L(e, 'SL', 2025, 'annual_credit', 7, 'test'); }
  await L(A, 'CL', 2025, 'debit', -2, 'used'); await L(A, 'EL', 2025, 'opening', 55, 'test opening');
  await L(B, 'EL', 2025, 'opening', 10, 'test opening');
  await L(C, 'EL', 2025, 'opening', 60, 'test opening');
  await sql(`INSERT INTO leave_requests(employee_id, request_no, request_kind, leave_type_id, from_date, to_date, days, reason, status, statutory_refusal, notice_days) VALUES ($1,'LV-TEST-REF','full_day',$2,'2025-06-10','2025-06-12',3,'test','rejected',true,20)`, [C, types.EL]);

  const prev = ok(await api('hr', 'GET', '/leave/year-end/2026/preview'));
  const rowA = prev.rows.find(r => r.employee_id === A);
  assert.equal(rowA.el.worked, 250); assert.equal(rowA.el.eligible, true); assert.equal(rowA.el.accrual, 12, '250 / 20 = 12 (whole days)');
  assert.equal(await ledgerSum(A, 'EL', 2026), 0, 'preview writes nothing');

  const run = ok(await api('hr', 'POST', '/leave/year-end/2026/run', { confirm: true, employee_ids: [A, B, C] }));
  assert.equal(run.errors.length, 0, JSON.stringify(run.errors));
  // CL: 5 unused 2025 days lapse, 7 credited for 2026; SL: 7 lapse, 7 credited
  assert.equal(await ledgerSum(A, 'CL', 2025), 0); assert.equal(await ledgerSum(A, 'CL', 2026), 7);
  assert.equal((await sql(`SELECT -days d FROM leave_ledger WHERE employee_id=$1 AND leave_type_id=$2 AND year=2025 AND entry_type='lapse'`, [A, types.CL]))[0].d, '5.00');
  assert.equal(await ledgerSum(A, 'SL', 2026), 7);
  // EL A: 55 + 12 = 67 → capped at 63, 4 lapse (no refusal)
  assert.equal(await ledgerSum(A, 'EL', 2026), 63); assert.equal(await ledgerSum(A, 'EL', 2025), 0);
  assert.equal((await sql(`SELECT -days d FROM leave_ledger WHERE employee_id=$1 AND leave_type_id=$2 AND entry_type='cap_excess'`, [A, types.EL]))[0].d, '4.00');
  // EL B: 200 days < 240 → no accrual, 10 carried
  assert.equal(await ledgerSum(B, 'EL', 2026), 10);
  assert.equal((await sql(`SELECT count(*)::int n FROM leave_ledger WHERE employee_id=$1 AND entry_type='el_accrual'`, [B]))[0].n, 0);
  // EL C: 60 + 13 = 73 → 63 carried, 10 encashment due because EL applied 20 days ahead was refused (Sec 18(6))
  assert.equal(await ledgerSum(C, 'EL', 2026), 63);
  assert.equal((await sql(`SELECT -days d FROM leave_ledger WHERE employee_id=$1 AND leave_type_id=$2 AND entry_type='encashment_due'`, [C, types.EL]))[0].d, '10.00');
  const enc = ok(await api('hr', 'GET', `/leave/encashment/${C}`)); assert.equal(enc.statutory_due[0].days, 10); assert.equal(enc.per_day, Math.round(26000 / 26 * 100) / 100);

  // Re-run: nothing changes
  const count = async () => (await sql(`SELECT count(*)::int n FROM leave_ledger WHERE employee_id = ANY($1)`, [[A, B, C]]))[0].n;
  const n1 = await count();
  ok(await api('hr', 'POST', '/leave/year-end/2026/run', { confirm: true, employee_ids: [A, B, C] }));
  assert.equal(await count(), n1, 'year-end is idempotent'); assert.equal(await ledgerSum(A, 'EL', 2026), 63); assert.equal(await ledgerSum(A, 'CL', 2026), 7);

  // cap also enforced on manual adjustment
  fails(await api('hr', 'POST', '/leave/balances/adjust', { employee_id: A, leave_type_id: types.EL, year: 2026, days: 1, reason: 'test' }), 400, 'EL above 63 refused');
  fails(await api('hr', 'POST', '/leave/balances/adjust', { employee_id: A, leave_type_id: types.EL, year: 2026, days: -2 }), 400, 'reason required');
  const adj = ok(await api('hr', 'POST', '/leave/balances/adjust', { employee_id: A, leave_type_id: types.EL, year: 2026, days: -2, reason: 'Correction after audit' }));
  assert.equal(adj.before, 63); assert.equal(adj.after, 61);
  fails(await api('hr', 'POST', `/leave/year-end/${Y + 2}/run`, { confirm: true }), 400, 'future year refused');
  fails(await api('sunita', 'POST', '/leave/year-end/2026/run', { confirm: true }), 403, 'employee cannot run');
  await sql(`DELETE FROM attendance WHERE employee_id = ANY($1)`, [[A, B, C]]);
});

test('new joiner gets pro-rated CL/SL through the ledger', async () => {
  const r = ok(await api('hr', 'POST', '/employees', { first_name: 'Midyear', last_name: 'Joiner', joining_date: `${today.slice(0, 4)}-07-01`, department_id: 1 }));
  const rows = await sql(`SELECT t.code, g.days, g.entry_type FROM leave_ledger g JOIN leave_types t ON t.id=g.leave_type_id WHERE g.employee_id=$1`, [r.id]);
  const cl = rows.find(x => x.code === 'CL'); assert.equal(cl.entry_type, 'joining_credit'); assert.equal(Number(cl.days), 3.5, '7 × 6/12');
});

// ------------------------------------------------------------------ dashboards
test('Employee, Manager and HR dashboards', async () => {
  const me = ok(await api('sunita', 'GET', '/me/leave/dashboard'));
  for (const k of ['cl', 'sl', 'el', 'co']) assert.ok(me[k], `${k} balance`);
  assert.ok(typeof me.counts.pending === 'number' && typeof me.lwp_days === 'number' && me.month && Array.isArray(me.recent));
  const team = ok(await api('pm', 'GET', '/leave/team/dashboard')); assert.ok(team.team_size > 0 && Array.isArray(team.pending_approvals));
  fails(await api('sunita', 'GET', '/leave/team/dashboard'), 403, 'employees have no team view');
  const hr = ok(await api('hr', 'GET', '/leave/hr/dashboard')); assert.ok(Array.isArray(hr.balances_by_type) && hr.holidays.required === 8 && Array.isArray(hr.alerts));
  fails(await api('pm', 'GET', '/leave/hr/dashboard'), 403, 'HR dashboard is HR only');
  const all = ok(await api('pm', 'GET', '/leave/balances')); const everyone = ok(await api('hr', 'GET', '/leave/balances'));
  assert.ok(all.length > 0 && new Set(all.map(b => b.employee_id)).size < new Set(everyone.map(b => b.employee_id)).size, 'manager sees only own team balances');
  const led = ok(await api('sunita', 'GET', '/me/leave/ledger')); assert.ok(led.some(l => l.entry_type === 'debit'));
});

test('festival holidays: compulsory three + check against 8', async () => {
  const ny = Y + 1; // next year has no holidays in the demo data yet (works in any year)
  const c = ok(await api('hr', 'GET', `/leave/holidays/check/${ny}`)); assert.equal(c.ok, false); assert.equal(c.missing_compulsory.length, 3);
  const s = ok(await api('hr', 'POST', `/leave/holidays/statutory/${ny}`)); assert.equal(s.added.length, 3); assert.equal(s.check.missing_compulsory.length, 0);
  assert.equal(ok(await api('hr', 'POST', `/leave/holidays/statutory/${ny}`)).added.length, 0, 'idempotent');
});

// ------------------------------------------------------------------ reports
test('all leave reports open as JSON, Excel and PDF', async () => {
  const list = ok(await api('hr', 'GET', '/leave/reports'));
  assert.ok(list.length >= 9);
  const q = { daily: `date=${today}`, monthly: 'period=2026-11', ledger: `employee_id=${ids.sunita}&year=2026`, department: 'year=2026', site: 'year=2026', annual: 'year=2026', lwp: 'period=2026-11', pending: '', el_carry_forward: 'year=2026', unauthorized: 'year=2026', comp_off: 'year=2026', wfh: `from=${today}&to=${today}` };
  for (const { key } of list) {
    const j = ok(await api('hr', 'GET', `/leave/reports/${key}?${q[key] ?? ''}`), key); assert.ok(Array.isArray(j.rows) && j.cols.length, key);
    const x = await api('hr', 'GET', `/leave/reports/${key}?${q[key] ?? ''}&format=xlsx`, undefined, true); assert.equal(x.status, 200, key); assert.equal(x.buf.subarray(0, 2).toString(), 'PK', `${key} xlsx`);
    const p = await api('hr', 'GET', `/leave/reports/${key}?${q[key] ?? ''}&format=pdf`, undefined, true); assert.equal(p.status, 200, key); assert.equal(p.buf.subarray(0, 5).toString(), '%PDF-', `${key} pdf`);
  }
  const mon = ok(await api('hr', 'GET', '/leave/reports/monthly?period=2026-11')); const s = mon.rows.find(r => r.employee?.startsWith('Sunita'));
  assert.ok(s && s.SL >= 1 && s.LWP >= 1, `monthly report counts approved SL and LWP: ${JSON.stringify(s)}`);
  fails(await api('sunita', 'GET', '/leave/reports/daily'), 403, 'employees cannot open company reports');
});

// ------------------------------------------------------------------ easy apply: preview + popups
test('preview shows working days, skipped holidays, balance left and approver names – and saves nothing', async () => {
  const before = (await sql(`SELECT count(*)::int n FROM leave_requests`))[0].n;
  // Thursday → Monday ≥ 3 days ahead with a holiday on Friday (added if there is none) and Sunday off: Thu, Sat, Mon are counted
  const hol = await holSet(); let thu = nextWeekday(addDays(today, 3), 4);
  for (let i = 0; i < 20 && ([0, 2, 4].some(k => hol.has(addDays(thu, k))) || yearOf(thu) !== yearOf(addDays(thu, 4))); i++) thu = addDays(thu, 7);
  const fri = addDays(thu, 1); const holName = hol.has(fri) ? (await sql(`SELECT name FROM holidays WHERE holiday_date=$1 LIMIT 1`, [fri]))[0].name : await addHoliday(fri);
  arjunThu = thu; await ensureBal(ids.arjun, 'CL', thu, 7);
  const p = ok(await api('arjun', 'POST', '/me/leave/preview', { request_kind: 'full_day', leave_type_id: types.CL, from_date: thu, to_date: addDays(thu, 4) }), 'preview without reason');
  assert.equal(p.days, 3, 'Thu, Sat, Mon – holiday and Sunday skipped');
  assert.deepEqual(p.excluded.map(x => x.why).sort(), [holName, 'Weekly off'].sort());
  assert.equal(p.balance_after, 4); assert.equal(p.leave_type.code, 'CL');
  assert.ok(p.approvers.length >= 1 && p.approvers[0].names.length, JSON.stringify(p.approvers));
  assert.equal((await sql(`SELECT count(*)::int n FROM leave_requests`))[0].n, before, 'nothing saved');
  fails(await api('arjun', 'POST', '/me/leave/preview', { request_kind: 'full_day', leave_type_id: types.CL, from_date: thu, to_date: addDays(thu, 37) }), 400, 'same validation as submit');
});

test('employee gets each approval / rejection once (popup feed)', async () => {
  const old = ok(await api('arjun', 'GET', '/me/leave/updates'));
  assert.ok(old.leave.some(l => l.status === 'approved'), 'earlier HR regularisation (LWP) is also reported');
  ok(await api('arjun', 'POST', '/me/leave/updates/seen', { leave_ids: old.leave.map(l => l.id) }));
  const a = ok(await api('arjun', 'POST', '/me/leave', { request_kind: 'full_day', leave_type_id: types.CL, from_date: arjunThu, reason: 'Day before the holiday' }));
  assert.ok(a.approvers?.length && a.approvers[0].name, 'submit response names the approver');
  assert.equal((ok(await api('arjun', 'GET', '/me/leave/updates'))).leave.length, 0, 'nothing while pending');
  await approveAll('leave', a.id);
  const sat = addDays(arjunThu, 2); await ensureBal(ids.arjun, 'SL', sat, 1);
  const b = ok(await api('arjun', 'POST', '/me/leave', { request_kind: 'half_day', leave_type_id: types.SL, from_date: sat, half_day_session: 'first_half', reason: 'Dentist' }));
  const t = (await sql(`SELECT t.id, u.email FROM approval_tasks t JOIN users u ON u.id=t.approver_user_id WHERE request_type='leave' AND request_id=$1 AND status='pending'`, [b.id]))[0];
  const who = Object.entries(LOGINS).find(([, e]) => e === t.email)?.[0] ?? 'admin';
  ok(await api(who, 'POST', `/approvals/${t.id}/decide`, { decision: 'reject', comment: 'Site inspection that day' }));
  const u = ok(await api('arjun', 'GET', '/me/leave/updates'));
  const ap = u.leave.find(l => l.id === a.id), rj = u.leave.find(l => l.id === b.id);
  assert.equal(ap.status, 'approved'); assert.ok(ap.decided_by);
  assert.equal(rj.status, 'rejected'); assert.equal(rj.decision_comment, 'Site inspection that day');
  ok(await api('arjun', 'POST', '/me/leave/updates/seen', { leave_ids: [a.id, b.id] }));
  assert.equal(ok(await api('arjun', 'GET', '/me/leave/updates')).leave.length, 0, 'shown only once');
  ok(await api('sunita', 'POST', '/me/leave/updates/seen', { leave_ids: [a.id] }));
});
