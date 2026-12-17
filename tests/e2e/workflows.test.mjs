// End-to-end API tests against a running backend + PostgreSQL seeded with demo data.
// Run: API_URL=http://localhost:4000/api DEMO_PASSWORD=... node --test tests/e2e/
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { istToday, addDays, yearOf, workDayFrom, workRunFrom } from './_dates.mjs';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PW = process.env.DEMO_PASSWORD;
const T = {};
async function api(who, method, path, body, raw = false) {
  const headers = {}; if (who) headers.Authorization = `Bearer ${T[who]}`;
  let payload;
  if (body instanceof FormData) payload = body; else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(API + path, { method, headers, body: payload });
  if (raw) return { status: r.status, headers: r.headers, buf: Buffer.from(await r.arrayBuffer()) };
  const txt = await r.text(); let json; try { json = JSON.parse(txt); } catch { json = txt; }
  return { status: r.status, body: json };
}
const ok = (r, msg) => { assert.ok(r.status >= 200 && r.status < 300, `${msg ?? ''} → HTTP ${r.status}: ${JSON.stringify(r.body).slice(0, 400)}`); return r.body; };
// holidays of this year and next (for the employee) as a Set of 'YYYY-MM-DD'
async function holidaySet(who, from = 0) { const y = yearOf(istToday()); const out = new Set();
  for (const yr of [y + from, y, y + 1]) for (const h of ok(await api(who, 'GET', `/me/holidays?year=${yr}`))) out.add(String(h.holiday_date).slice(0, 10)); return out; }
// a leave date in next year has no balance yet (it is credited on 1 January) → HR grants it so date-relative tests also pass in late December
async function ensureNextYear(who, eid, code, date, days) {
  if (yearOf(date) <= yearOf(istToday())) return;
  const b = ok(await api(who, 'GET', `/me/leave/balances?year=${yearOf(date)}`)).find(x => x.code === code);
  if (b && Number(b.usable ?? b.available) >= days) return;
  ok(await api('hr', 'POST', '/leave/balances/adjust', { employee_id: eid, leave_type_id: b?.leave_type_id ?? (ok(await api(who, 'GET', '/me/leave/balances'))).find(x => x.code === code).leave_type_id, year: yearOf(date), days, entry_type: 'grant', reason: 'e2e: next year balance for a date-relative test' }), 'grant next-year balance');
}

function png(w, h, rgb) {
  const crc = b => { const c = Buffer.alloc(4); c.writeUInt32BE(zlib.crc32(b) >>> 0); return c; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); return Buffer.concat([len, td, crc(td)]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = []; for (let y = 0; y < h; y++) { rows.push(0); for (let x = 0; x < w; x++) { const line = (y % 14 < 2 && x > 10 && x < w - 10) ? 0.55 : 1; rows.push(rgb[0] * line, rgb[1] * line, rgb[2] * line); } }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.from(rows))), chunk('IEND', Buffer.alloc(0))]);
}
function wav() { const n = 4410, b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(22050, 24); b.writeUInt32LE(44100, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 8) * 8000), 44 + i * 2); return b; }
const form = (fields, file, name, type) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.append(k, String(v)); if (file) f.append('file', new Blob([file], { type }), name); return f; };
const ids = {};

before(async () => {
  assert.ok(PW, 'DEMO_PASSWORD env var required');
  for (const [k, email] of Object.entries({ admin: 'admin@shreedeshik.demo', hr: 'hr@shreedeshik.demo', acc: 'accounts@shreedeshik.demo', site: 'site@shreedeshik.demo', pm: 'pm@shreedeshik.demo', ravi: 'ravi@shreedeshik.demo', anjali: 'anjali@shreedeshik.demo', deepak: 'deepak@shreedeshik.demo', kavita: 'kavita@shreedeshik.demo', mohit: 'mohit@shreedeshik.demo', sunita: 'sunita@shreedeshik.demo' })) {
    const r = await api(null, 'POST', '/auth/login', { email, password: PW }); T[k] = ok(r, `login ${k}`).token;
  }
  const emps = ok(await api('admin', 'GET', '/employees'));
  for (const e of emps) ids[e.first_name.toLowerCase()] = e.id;
  // these tests punch at any time of day → the late / early "reason first" rules are tested separately (last test)
  await punchRules(false);
  // These tests punch in "today". When the run day is a company holiday (e.g. 25 Dec) it is taken out for the run and put back afterwards.
  for (const h of ok(await api('admin', 'GET', '/m/holidays')).filter(x => String(x.holiday_date).slice(0, 10) === istToday())) {
    parkedHolidays.push(h); ok(await api('admin', 'DELETE', `/m/holidays/${h.id}`), 'park today\'s holiday');
  }
});
const parkedHolidays = [];
after(async () => {
  for (const h of parkedHolidays) ok(await api('admin', 'POST', '/m/holidays', Object.fromEntries(Object.entries({ holiday_date: String(h.holiday_date).slice(0, 10), name: h.name, scope: h.scope, holiday_type: h.holiday_type, is_paid: h.is_paid, is_compulsory: h.is_compulsory, department_id: h.department_id, site_id: h.site_id, employee_id: h.employee_id }).filter(([, v]) => v != null))), 'restore holiday');
});
async function punchRules(on) {
  const cur = ok(await api('admin', 'GET', '/settings')).find(s => s.key === 'punch_out_reminder').value;
  ok(await api('admin', 'PATCH', '/settings/punch_out_reminder', { value: { ...cur, late_reason_required: on, early_reason_required: on } }));
}

// ---------------------------------------------------------------- Auth & security
test('login / authentication', async () => {
  assert.equal((await api(null, 'POST', '/auth/login', { email: 'admin@shreedeshik.demo', password: 'wrong-password-1' })).status, 401);
  assert.equal((await api(null, 'GET', '/employees')).status, 401);
  assert.equal((await api(null, 'POST', '/setup/initial-admin', { email: 'x@y.com', password: 'Abcdefgh1234', first_name: 'X' })).status, 403, 'setup must be locked once users exist');
  const byCode = await api(null, 'POST', '/auth/login', { email: 'SDI-0006', password: PW }); ok(byCode, 'login with employee ID');
  const me = ok(await api('ravi', 'GET', '/auth/me')); assert.equal(me.role, 'employee'); assert.equal(me.employee.employee_code, 'SDI-0006');
  assert.equal((await api(null, 'GET', '/employees', undefined).then(() => fetch(API + '/employees', { headers: { Authorization: 'Bearer forged.token.value' } }))).status, 401);
});

test('role-based permissions', async () => {
  assert.equal((await api('ravi', 'GET', '/employees')).status, 403, 'employee cannot list employees');
  assert.equal((await api('ravi', 'PATCH', `/employees/${ids.ravi}`, { monthly_salary: 999999 })).status, 403, 'employee cannot change salary');
  assert.equal((await api('site', 'GET', '/payroll/runs')).status, 403, 'site manager cannot see payroll');
  assert.equal((await api('ravi', 'GET', '/gps/live')).status, 403, 'employee cannot view GPS');
  assert.equal((await api('hr', 'POST', '/payroll/runs/1/lock')).status, 403, 'HR cannot lock payroll');
  assert.equal((await api('acc', 'PATCH', '/branding', { tagline: 'x' })).status, 403, 'accountant cannot change branding');
  const scoped = ok(await api('site', 'GET', '/employees'));
  assert.ok(scoped.length > 0 && scoped.every(e => e.site === 'Ayodhya Villa – Main Site' || e.manager_name?.includes('Suresh')), 'site manager sees only own site');
  const ravi = ok(await api('hr', 'GET', `/employees/${ids.ravi}`)); assert.ok(ravi.bank_account && !ravi.bank_account.includes('•'), 'HR sees decrypted bank account');
  const viaSite = ok(await api('site', 'GET', `/employees/${ids.ravi}`)); assert.ok(viaSite.bank_account.includes('•'), 'site manager sees masked bank account'); assert.equal(viaSite.monthly_salary, undefined, 'salary hidden from site manager');
});

// ---------------------------------------------------------------- Employees
test('employee creation and editing (auto ID, login, salary authorization, audit)', async () => {
  const r = ok(await api('hr', 'POST', '/employees', { first_name: 'Test', last_name: 'Joiner', email: 'test.joiner@shreedeshik.demo', joining_date: '2026-11-20', department_id: 1, create_login: true, bank_account: '123456789012' }));
  assert.match(r.employee_code, /^SDI-\d{4}$/); assert.ok(r.account.temporary_password);
  ids.joiner = r.id;
  assert.equal((await api('hr', 'PATCH', `/employees/${r.id}`, { monthly_salary: 21000 })).status, 400, 'salary change needs reason');
  ok(await api('hr', 'PATCH', `/employees/${r.id}`, { monthly_salary: 21000, salary_change_reason: 'Offer letter' }));
  const log = ok(await api('admin', 'GET', '/audit-logs?entity=employees')); assert.ok(log.some(l => l.action === 'update.salary' && l.entity_id === String(r.id)));
  const login = await api(null, 'POST', '/auth/login', { email: 'test.joiner@shreedeshik.demo', password: r.account.temporary_password }); assert.equal(ok(login).must_change_password, true);
  const dup = await api('hr', 'POST', '/employees', { first_name: 'Dup', email: 'test.joiner@shreedeshik.demo', joining_date: '2026-11-20' }); assert.equal(dup.status, 409);
  ok(await api('ravi', 'PATCH', '/me/profile', { phone: '9899999999' }));
  assert.equal((await api('ravi', 'PATCH', '/me/profile', { monthly_salary: 1 })).status, 400, 'self-service cannot touch non-editable fields');
  assert.equal((await api('ravi', 'PATCH', '/me/profile', { bank_account: '111122223333' })).status, 400, 'sensitive profile fields cannot bypass approval');
  { const me = ok(await api('ravi', 'GET', '/me/profile')); const back = {}; for (const f of me.self_editable_fields.filter(f => f !== 'photo_file_id')) back[f] = me[f] ?? '';
    ok(await api('ravi', 'PATCH', '/me/profile', back), 'web form sends every field back unchanged (masked IDs too) – saved without an approval');
    assert.equal((await api('ravi', 'PATCH', '/me/profile', { ...back, address: 'New address 12' })).status, 400, 'a real address change still needs approval'); }
  assert.equal((await api('ravi', 'POST', '/me/profile-change-requests', { pan: 'ABCDE12', reason: 'Invalid PAN' })).status, 400, 'invalid PAN is rejected');
  assert.equal((await api('ravi', 'POST', '/me/profile-change-requests', { aadhaar: '12345', reason: 'Invalid Aadhaar' })).status, 400, 'invalid Aadhaar is rejected');
  const request = ok(await api('ravi', 'POST', '/me/profile-change-requests', { bank_account: '111122223333', ifsc: 'SBIN0001234', pan: 'abcde1234f', aadhaar: '1234 5678 9012', reason: 'Updated bank account and KYC' }));
  assert.equal(request.status, 'pending');
  const mine = ok(await api('ravi', 'GET', '/me/profile-change-requests'));
  assert.ok(mine.some(x => x.id === request.id && x.status === 'pending'), 'employee can track own request');
  const inbox = ok(await api('hr', 'GET', '/approvals/inbox?status=pending'));
  const task = inbox.find(x => x.request_type === 'profile_change' && x.request_id === request.id);
  assert.ok(task, 'HR receives profile change approval task');
  assert.ok(String(task.summary.requested_changes).includes('bank account') && !String(task.summary.requested_changes).includes('111122223333'), 'approval details mask bank account');
  ok(await api('hr', 'POST', `/approvals/${task.id}/decide`, { decision: 'approve', comment: 'Verified' }));
  const updated = ok(await api('hr', 'GET', `/employees/${ids.ravi}`));
  assert.equal(updated.bank_account, '111122223333', 'approved value is applied to employee profile');
  assert.equal(updated.pan, 'ABCDE1234F', 'PAN is normalized and applied after approval');
  assert.equal(updated.aadhaar, '123456789012', 'Aadhaar whitespace is removed and applied after approval');
});

// ---------------------------------------------------------------- Attendance & GPS
test('GPS consent is required, geofence evaluated, tracking stops after punch-out', async () => {
  const office = { latitude: 26.7923, longitude: 82.1999, accuracy_m: 9 };
  assert.equal((await api('kavita', 'POST', '/me/attendance/punch-in', office)).status, 403, 'no consent → location refused');
  const k = ok(await api('kavita', 'POST', '/me/attendance/punch-in', { duty_type: 'field' })); assert.equal(k.tracking, 'not_consented');
  const d = ok(await api('deepak', 'POST', '/me/attendance/punch-in', office)); assert.equal(d.geofence.within, true); assert.equal(d.tracking, 'started');
  assert.equal((await api('deepak', 'POST', '/me/attendance/punch-in', office)).status, 409, 'double punch-in blocked');
  const now = Date.now();
  const pts = ok(await api('deepak', 'POST', '/me/gps/points', { points: [{ latitude: 26.7930, longitude: 82.2010, accuracy_m: 10, recorded_at: new Date(now - 60000).toISOString() }, { latitude: 26.8000, longitude: 82.2100, accuracy_m: 12, recorded_at: new Date(now - 30000).toISOString() }, { latitude: 0, longitude: 0, recorded_at: new Date().toISOString() }] }));
  assert.equal(pts.accepted, 2); assert.equal(pts.rejected, 1);
  const live = ok(await api('admin', 'GET', '/gps/live')); const dl = live.find(x => x.employee_id === ids.deepak);
  assert.equal(dl.tracking, 'active'); assert.equal(dl.freshness, 'live');
  const kl = live.find(x => x.employee_id === ids.kavita); assert.ok(kl.latitude == null && kl.freshness === 'unavailable', 'never fakes a location');
  const out = ok(await api('deepak', 'POST', '/me/attendance/punch-out', office)); assert.equal(out.tracking, 'stopped');
  assert.equal((await api('deepak', 'POST', '/me/gps/points', { points: [{ latitude: 26.79, longitude: 82.2, recorded_at: new Date().toISOString() }] })).status, 409, 'no tracking after punch-out');
  const route = ok(await api('admin', 'GET', `/gps/route?employee_id=${ids.deepak}`)); assert.ok(route.points.length >= 3 && route.distance_m > 0);
});

test('Punched out by mistake → punch in again the same day; timer resumes; reminder replies recorded; dashboard lists names', async () => {
  const far = { latitude: 26.9000, longitude: 82.3000, accuracy_m: 6 };   // ~15 km from site: punching is still allowed, distance recorded
  const t0 = ok(await api('deepak', 'GET', '/me/attendance/today')); assert.equal(t0.punched_in, false); assert.equal(t0.sessions.length, 1);
  const again = ok(await api('deepak', 'POST', '/me/attendance/punch-in', far), 're-punch-in after early punch-out');
  assert.equal(again.session_seq, 2); assert.ok(again.worked_before_minutes >= 0); assert.equal(again.geofence.within, false); assert.ok(again.geofence.distance_m > 1000);
  assert.equal((await api('deepak', 'POST', '/me/attendance/punch-in', far)).status, 409, 'cannot open two sessions');
  const t1 = ok(await api('deepak', 'GET', '/me/attendance/today')); assert.equal(t1.punched_in, true); assert.equal(t1.sessions.length, 2); assert.ok(t1.open_session && !t1.open_session.out_at);
  assert.equal((await api('deepak', 'POST', '/me/attendance/punch-out-reminder', { action: 'reason' })).status, 400, 'reason text required');
  ok(await api('deepak', 'POST', '/me/attendance/punch-out-reminder', { action: 'still_working' }));
  ok(await api('deepak', 'POST', '/me/attendance/punch-out-reminder', { action: 'reason', reason: 'Slab casting at site, staying till 9 PM' }));
  const daily1 = ok(await api('admin', 'GET', '/attendance/daily')); const dd = daily1.find(x => x.id === ids.deepak);
  assert.equal(dd.currently_working, true); assert.equal(dd.session_count, 2); assert.equal(dd.declaration.action, 'reason'); assert.ok(dd.designation !== undefined && 'photo_file_id' in dd);
  const out2 = ok(await api('deepak', 'POST', '/me/attendance/punch-out', { ...far, reason: 'Work finished' }));
  assert.equal(out2.can_punch_in_again, true);
  const sess = ok(await api('admin', 'GET', `/attendance/${out2.attendance_id}/sessions`)); assert.equal(sess.length, 2); assert.ok(sess.every(x => x.out_at));
  const decl = ok(await api('admin', 'GET', `/attendance/${out2.attendance_id}/declarations`)); assert.ok(decl.length >= 3);
  const dash = ok(await api('admin', 'GET', '/dashboard')); assert.ok(dash.present >= 1);
});

test('different working-hour policies per employee (no fixed 8 hours)', async () => {
  const sunita = ok(await api('admin', 'GET', `/attendance/monthly?period=2026-10&employee_id=${ids.sunita}`)); assert.equal(sunita.required_daily_minutes, 510, 'employee-specific 8.5h');
  const anjali = ok(await api('admin', 'GET', `/attendance/monthly?period=2026-10&employee_id=${ids.anjali}`)); assert.equal(anjali.required_daily_minutes, 360, '6h field shift');
  const ravi = ok(await api('admin', 'GET', `/attendance/monthly?period=2026-10&employee_id=${ids.ravi}`)); assert.equal(ravi.required_daily_minutes, 480, '9h site shift minus 1h break');
  assert.equal(anjali.days.find(d => d.date === '2026-10-03').status, 'weekly_off', 'individual weekly off (Saturday)');
  assert.equal(ravi.days.find(d => d.date === '2026-10-02').status, 'holiday');
});

test('attendance correction request → manager approval updates attendance', async () => {
  const c = ok(await api('mohit', 'POST', '/me/attendance/corrections', { work_date: '2026-11-25', requested_in: '08:00', requested_out: '17:30', reason: 'Phone battery died at site' }));
  const inbox = ok(await api('pm', 'GET', '/approvals/inbox')); const t = inbox.find(x => x.request_type === 'attendance_correction' && x.request_id === c.id);
  assert.ok(t, 'reporting manager (Vikram) receives the correction');
  ok(await api('pm', 'POST', `/approvals/${t.id}/decide`, { decision: 'approve', comment: 'Verified with site log' }));
  const m = ok(await api('mohit', 'GET', '/me/attendance?period=2026-11')); const day = m.days.find(d => d.date === '2026-11-25');
  assert.equal(day.status, 'present'); assert.ok(day.worked_minutes >= 500);
});

// ---------------------------------------------------------------- Leave & approvals
test('multi-level sequential leave approval, balance, attendance calendar, notifications', async () => {
  // two working days (no Sunday) in the last week, inside one leave year – emergency leave may be applied up to 7 days later
  const hol = await holidaySet('ravi', -1); const off = n => { const d = ist(n); return d.getUTCDay() === 0 || hol.has(d.toISOString().slice(0, 10)); };
  const ist = (n) => new Date(Date.now() + 330 * 60000 - n * 864e5); const yr = n => ist(n).toISOString().slice(0, 4);
  let k = 2; while (off(k) || off(k + 1) || yr(k) !== yr(k + 1)) k++;
  const D1 = ist(k + 1).toISOString().slice(0, 10), D2 = ist(k).toISOString().slice(0, 10);
  // balance of the leave year the days fall in (in early January that is last year)
  const balOf = async () => ok(await api('ravi', 'GET', `/me/leave/balances?year=${D1.slice(0, 4)}`)).find(b => b.code === 'CL');
  const bal0 = await balOf();
  const l = ok(await api('ravi', 'POST', '/me/leave', { request_kind: 'full_day', leave_type_id: bal0.leave_type_id, from_date: D1, to_date: D2, reason: 'Family function', is_emergency: true }));
  assert.equal(l.days, 2); assert.equal(l.workflow.mode, 'sequential');
  assert.equal((await api('ravi', 'POST', '/me/leave', { request_kind: 'full_day', leave_type_id: bal0.leave_type_id, from_date: D2, to_date: D2, reason: 'x', is_emergency: true })).status, 409, 'overlap blocked');
  assert.ok(!ok(await api('hr', 'GET', '/approvals/inbox')).some(t => t.request_type === 'leave' && t.request_id === l.id), 'HR waits for level 1');
  // Ravi is a Site Supervisor → policy §7: Project Manager first, then HR
  const t1 = ok(await api('pm', 'GET', '/approvals/inbox')).find(t => t.request_type === 'leave' && t.request_id === l.id);
  assert.equal(t1.approver_kind, 'project_manager');
  assert.equal((await api('pm', 'POST', `/approvals/${t1.id}/decide`, { decision: 'reject' })).status, 400, 'rejection needs comment');
  assert.equal((await api('hr', 'POST', `/approvals/${t1.id}/decide`, { decision: 'approve' })).status, 403, 'cannot act on someone else\'s task');
  ok(await api('pm', 'POST', `/approvals/${t1.id}/decide`, { decision: 'approve', comment: 'OK from project' }));
  const t2 = ok(await api('hr', 'GET', '/approvals/inbox')).find(t => t.request_type === 'leave' && t.request_id === l.id); assert.ok(t2, 'HR gets level 2');
  const res = ok(await api('hr', 'POST', `/approvals/${t2.id}/decide`, { decision: 'approve', comment: 'Approved' })); assert.equal(res.final_status, 'approved');
  const bal1 = await balOf(); assert.equal(bal1.used - bal0.used, 2);
  const cal = ok(await api('ravi', 'GET', `/me/attendance?period=${D1.slice(0, 7)}`)); assert.equal(cal.days.find(d => d.date === D1).status, 'on_leave', 'approved leave shown on calendar, not absent');
  const notes = ok(await api('ravi', 'GET', '/me/notifications')); assert.ok(notes.some(n => n.title.includes('APPROVED')));
});

test('half-day, hourly permission, late-arrival permission, rejection, insufficient balance', async () => {
  const bal = ok(await api('mohit', 'GET', '/me/leave/balances'));
  // dates a few working days ahead (relative to today, so the test does not depend on the run date)
  const hol = await holidaySet('mohit'); const d1 = workDayFrom(addDays(istToday(), 3), [0], hol), d2 = workDayFrom(addDays(d1, 1), [0], hol), d3 = workDayFrom(addDays(d2, 1), [0], hol);
  await ensureNextYear('mohit', ids.mohit, 'SL', d1, 1);
  const half = ok(await api('mohit', 'POST', '/me/leave', { request_kind: 'half_day', leave_type_id: bal.find(b => b.code === 'SL').leave_type_id, from_date: d1, half_day_session: 'second_half', reason: 'Doctor visit' })); assert.equal(half.days, 0.5);
  const perm = ok(await api('mohit', 'POST', '/me/leave', { request_kind: 'late_arrival', from_date: d2, hours: 2, reason: 'Bank work' })); assert.equal(perm.hours, 2);
  const hourly = ok(await api('mohit', 'POST', '/me/leave', { request_kind: 'hourly', from_date: d3, from_time: '13:00', to_time: '16:00', reason: 'Personal' })); assert.equal(hourly.hours, 3);
  const e0 = addDays(d3, 7); assert.equal((await api('mohit', 'POST', '/me/leave', { request_kind: 'full_day', leave_type_id: bal.find(b => b.code === 'EMG').leave_type_id, from_date: e0, to_date: addDays(e0, 17), reason: 'long' })).status, 400, 'insufficient balance');
  const t = ok(await api('pm', 'GET', '/approvals/inbox')).find(x => x.request_type === 'leave' && x.request_id === hourly.id);
  ok(await api('pm', 'POST', `/approvals/${t.id}/decide`, { decision: 'reject', comment: 'Concrete pour scheduled that afternoon' }));
  const mine = ok(await api('mohit', 'GET', '/me/leave')); assert.equal(mine.find(x => x.id === hourly.id).status, 'rejected');
  const ah = await holidaySet('anjali', -1);
  ok(await api('anjali', 'POST', '/me/leave', { request_kind: 'emergency', from_date: (() => { let d = new Date(Date.now() + 330 * 60000 - 2 * 864e5); while (d.getUTCDay() === 0 || d.getUTCDay() === 6 || ah.has(d.toISOString().slice(0, 10))) d = new Date(d - 864e5); return d.toISOString().slice(0, 10); })(), reason: 'Child unwell – emergency' })); // stays pending for preview
});

test('parallel approval workflow (configurable)', async () => {
  const wf = ok(await api('admin', 'POST', '/m/approval_workflows', { request_type: 'leave', name: 'Sales – parallel', scope_department_id: 5, mode: 'parallel', steps: [{ approver: 'reporting_manager' }, { approver: 'hr' }] }));
  const bal = ok(await api('anjali', 'GET', '/me/leave/balances'));
  // EL needs 15 days' notice: two working days (Anjali: Sat + Sun off) ~16 days ahead; in late December that is next year → HR credits next year's EL first
  const elFrom = workRunFrom(addDays(istToday(), 16), 2, [0, 6], await holidaySet('anjali')), elTo = addDays(elFrom, 1);
  await ensureNextYear('anjali', ids.anjali, 'EL', elTo, 2);
  const l = ok(await api('anjali', 'POST', '/me/leave', { request_kind: 'full_day', leave_type_id: bal.find(b => b.code === 'EL').leave_type_id, from_date: elFrom, to_date: elTo, reason: 'Travel' }));
  assert.equal(l.workflow.mode, 'parallel'); assert.equal(l.workflow.pending_approvers, 2, 'both approvers notified at once');
  const a = ok(await api('admin', 'GET', '/approvals/inbox')).find(t => t.request_type === 'leave' && t.request_id === l.id);
  ok(await api('admin', 'POST', `/approvals/${a.id}/decide`, { decision: 'approve', comment: 'ok' }));
  assert.equal(ok(await api('anjali', 'GET', '/me/leave')).find(x => x.id === l.id).status, 'pending', 'parallel needs all approvals');
  const h = ok(await api('hr', 'GET', '/approvals/inbox')).find(t => t.request_type === 'leave' && t.request_id === l.id);
  ok(await api('hr', 'POST', `/approvals/${h.id}/decide`, { decision: 'approve', comment: 'ok' }));
  assert.equal(ok(await api('anjali', 'GET', '/me/leave')).find(x => x.id === l.id).status, 'approved');
  ok(await api('admin', 'DELETE', `/m/approval_workflows/${wf.id}`));
});

// ---------------------------------------------------------------- Expenses & reimbursements
test('expense: bill upload, multi-level approval with verified amount, payments, duplicate prevention, ledgers, downloads', async () => {
  const cats = ok(await api('ravi', 'GET', '/m/expense_categories'));
  const bill = ok(await api('ravi', 'POST', '/me/files?purpose=receipt', form({}, png(240, 320, [250, 248, 240]), 'petrol-bill.png', 'image/png')));
  assert.equal((await api('ravi', 'POST', '/me/files?purpose=receipt', form({}, Buffer.from('<script>alert(1)</script>'.padEnd(64)), 'x.png', 'image/png'))).status, 400, 'non-image rejected by content sniffing');
  const x = ok(await api('ravi', 'POST', '/me/expenses', { category_id: cats.find(c => c.code === 'PETROL').id, project_id: 1, site_id: 2, expense_date: '2026-11-26', purpose: 'Site supervision travel', submitted_amount: 1450, attachment_file_ids: [bill.id], submit: true }));
  assert.equal(x.status, 'submitted');
  const dup = ok(await api('ravi', 'POST', '/me/expenses', { category_id: cats.find(c => c.code === 'PETROL').id, expense_date: '2026-11-26', purpose: 'Same again', submitted_amount: 1450, attachment_file_ids: [bill.id] }));
  assert.equal((await api('ravi', 'POST', `/me/expenses/${dup.id}/submit`)).status, 409, 'duplicate claim blocked');
  const t1 = ok(await api('site', 'GET', '/approvals/inbox')).find(t => t.request_type === 'expense' && t.request_id === x.id);
  assert.equal(t1.summary.attachments.length, 1);
  ok(await api('site', 'POST', `/approvals/${t1.id}/decide`, { decision: 'approve', comment: 'Verified km', approved_amount: 1300 }));
  const t2 = ok(await api('acc', 'GET', '/approvals/inbox')).find(t => t.request_type === 'expense' && t.request_id === x.id);
  ok(await api('acc', 'POST', `/approvals/${t2.id}/decide`, { decision: 'approve', comment: 'OK' }));
  const claim = ok(await api('acc', 'GET', `/expenses/${x.id}`)); assert.equal(claim.status, 'approved'); assert.equal(claim.approved_amount, 1300); assert.equal(claim.submitted_amount, 1450);
  const dl = await api('acc', 'GET', `/files/${bill.id}?download=1`, undefined, true); assert.equal(dl.status, 200); assert.equal(dl.buf.subarray(1, 4).toString(), 'PNG', 'accountant downloads original bill');
  assert.equal((await api('mohit', 'GET', `/files/${bill.id}`, undefined, true)).status, 403, 'other employees cannot open the bill');
  ok(await api('acc', 'POST', `/expenses/${x.id}/payments`, { amount: 800, payment_date: '2026-11-28', method: 'upi', reference: 'UPI-TEST-0001' }));
  assert.equal((await api('acc', 'POST', `/expenses/${x.id}/payments`, { amount: 500, payment_date: '2026-11-28', method: 'upi', reference: 'UPI-TEST-0001' })).status, 409, 'duplicate transaction reference blocked');
  assert.equal((await api('acc', 'POST', `/expenses/${x.id}/payments`, { amount: 600, payment_date: '2026-11-28', method: 'upi', reference: 'UPI-TEST-0002' })).status, 409, 'over-payment blocked');
  const fin = ok(await api('acc', 'POST', `/expenses/${x.id}/payments`, { amount: 500, payment_date: '2026-11-28', method: 'bank_transfer', reference: 'NEFT-TEST-0002' })); assert.equal(fin.claim_status, 'paid'); assert.equal(fin.remaining, 0);
  assert.equal((await api('acc', 'POST', `/expenses/${x.id}/payments`, { amount: 1, payment_date: '2026-11-28', method: 'cash', reference: 'C1' })).status, 400, 'paid claim cannot be paid again');
  const led = ok(await api('ravi', 'GET', '/me/ledger')); assert.equal(led.totals.expense_approved, 1300); assert.equal(led.totals.reimbursement_paid, 1300); assert.equal(led.totals.outstanding_reimbursement, 0);
  const pl = ok(await api('acc', 'GET', '/ledger/project/1')); assert.ok(pl.entries.some(e => e.ref_type === 'expense_claim' && e.ref_id === x.id));
  // a claim reimbursed through payroll (for payroll test) and pending ones for preview
  const bill2 = ok(await api('mohit', 'POST', '/me/files?purpose=receipt', form({}, png(200, 280, [245, 245, 250]), 'material.png', 'image/png')));
  ids.payrollClaim = ok(await api('mohit', 'POST', '/me/expenses', { category_id: cats.find(c => c.code === 'MATERIAL').id, project_id: 3, site_id: 4, expense_date: '2026-10-20', purpose: 'Binding wire & PVC', submitted_amount: 2350, pay_via: 'payroll', attachment_file_ids: [bill2.id], submit: true })).id;
  for (const who of ['pm', 'acc']) { const t = ok(await api(who, 'GET', '/approvals/inbox')).find(t => t.request_type === 'expense' && t.request_id === ids.payrollClaim); ok(await api(who, 'POST', `/approvals/${t.id}/decide`, { decision: 'approve', comment: 'ok' })); }
  for (const [who, cat, amt, purpose, w] of [['anjali', 'TRAVEL', 640, 'Auto fare – buyer site visit', 210], ['ravi', 'FOOD', 380, 'Labour team lunch – overtime day', 220]]) {
    const b = ok(await api(who, 'POST', '/me/files?purpose=receipt', form({}, png(w, 260, [250, 250, 245]), 'bill.png', 'image/png')));
    ok(await api(who, 'POST', '/me/expenses', { category_id: cats.find(c => c.code === cat).id, project_id: 1, expense_date: '2026-11-27', purpose, submitted_amount: amt, attachment_file_ids: [b.id], submit: true }));
  }
});

// ---------------------------------------------------------------- Payroll
test('salary calculation, maker-checker approval, locking, payslip generation & download', async () => {
  const run = ok(await api('acc', 'POST', '/payroll/runs', { period: '2026-10' }));
  assert.equal(run.errors.length, 0, JSON.stringify(run.errors)); assert.ok(run.employees >= 13);
  const detail = ok(await api('acc', 'GET', `/payroll/runs/${run.id}`));
  for (const i of detail.items) assert.equal(Math.round((i.gross - i.total_deductions) * 100) / 100, i.net, `net = gross − deductions for ${i.employee_code}`);
  // Verify one salary by hand from its own breakdown
  const ravi = detail.items.find(i => i.employee_id === ids.ravi); const it = ok(await api('acc', 'GET', `/payroll/items/${ravi.id}`)); const bd = it.breakdown;
  assert.equal(bd.rates.divisor, 31); assert.equal(bd.rates.day_rate, Math.round(26000 / 31 * 100) / 100);
  const lop = bd.deductions.find(d => d.code === 'LOP'); const unpaid = bd.days.absent + bd.days.unpaid_leave + bd.days.missed_punch;
  if (unpaid > 0 && !bd.days.half_day) assert.equal(lop.amount, Math.round(unpaid * 26000 / 31 * 100) / 100);
  const pf = bd.deductions.find(d => d.code === 'PF'); assert.ok(pf, 'PF applied per policy');
  const mohit = ok(await api('acc', 'GET', `/payroll/items/${detail.items.find(i => i.employee_id === ids.mohit).id}`));
  assert.ok(mohit.breakdown.earnings.some(e => e.code === `RMB_${ids.payrollClaim}` && e.amount === 2350), 'payroll reimbursement included');
  const anj = ok(await api('acc', 'GET', `/payroll/items/${detail.items.find(i => i.employee_id === ids.anjali).id}`));
  const petrol = anj.breakdown.earnings.find(e => e.code === 'ALW_PETROL'); assert.ok(petrol && petrol.amount <= 3500, 'per-km petrol allowance with monthly cap');
  const ramesh = ok(await api('acc', 'GET', `/payroll/items/${detail.items.find(i => i.employee_id === ids.ramesh).id}`));
  assert.equal(ramesh.breakdown.earnings[0].code, 'WAGES', 'daily-wage policy applied');
  assert.equal((await api('ravi', 'GET', '/me/payslips')).body.length, 0, 'not visible before lock');
  ok(await api('acc', 'POST', `/payroll/runs/${run.id}/submit`));
  assert.equal((await api('acc', 'POST', `/payroll/runs/${run.id}/approve`)).status, 403, 'accountant lacks approve permission');
  const ap = await api('hr', 'POST', `/payroll/runs/${run.id}/approve`, {});
  if (ap.status === 400) ok(await api('hr', 'POST', `/payroll/runs/${run.id}/approve`, { acknowledge_warnings: true }), 'approve with acknowledged warnings'); else ok(ap);
  assert.equal((await api('acc', 'POST', `/payroll/runs/${run.id}/lock`)).status, 403, 'accountant prepares, Manager/Director lock');
  ok(await api('admin', 'POST', `/payroll/runs/${run.id}/lock`));
  assert.equal((await api('acc', 'POST', `/payroll/runs/${run.id}/recalculate`)).status, 400, 'locked run cannot be recalculated');
  const slips = ok(await api('ravi', 'GET', '/me/payslips')); assert.equal(slips[0].period, '2026-10');
  const pdf = await api('ravi', 'GET', `/payslips/${slips[0].id}.pdf`, undefined, true); assert.equal(pdf.status, 200); assert.equal(pdf.buf.subarray(0, 5).toString(), '%PDF-');
  ids.raviSlip = slips[0].id;
  assert.equal((await api('mohit', 'GET', `/payslips/${slips[0].id}.pdf`, undefined, true)).status, 403, 'cannot download another employee\'s payslip');
  const att = ok(await api('admin', 'GET', `/attendance/monthly?period=2026-10&employee_id=${ids.ravi}`)).days.find(d => d.attendance_id);
  assert.equal((await api('admin', 'PATCH', `/attendance/${att.attendance_id}`, { punch_in_at: '2026-10-05T03:00:00Z', reason: 'test' })).status, 409, 'locked period attendance is frozen');
  const claim = ok(await api('acc', 'GET', `/expenses/${ids.payrollClaim}`)); assert.equal(claim.status, 'paid'); assert.equal(claim.payments[0].method, 'payroll');
  const mled = ok(await api('mohit', 'GET', '/me/ledger')); assert.equal(mled.totals.reimbursement_paid, 2350, 'no double counting');
  const curPeriod = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 7);
  const fut = await api('acc', 'POST', '/payroll/runs', { period: curPeriod }); assert.equal(fut.status, 400, 'payroll only after the period has ended');
});

test('policy versioning: effective dates, preview, approval, no retroactive change to locked payroll', async () => {
  const pols = ok(await api('admin', 'GET', '/policies?kind=salary')); const cur = pols.find(p => p.policy_key === 'default' && p.status === 'active');
  const bad = await api('hr', 'POST', '/policies', { policy_key: 'default', kind: 'salary', name: 'Broken', rules: { ...cur.rules, half_day_pay_fraction: 3 }, effective_from: '2026-12-01', change_reason: 'x' }); assert.equal(bad.status, 400);
  const v2 = ok(await api('hr', 'POST', '/policies', { policy_key: 'default', kind: 'salary', name: 'Standard Monthly Salary', rules: { ...cur.rules, late: { method: 'fixed_per_instance', amount: 150, free_instances: 3 } }, effective_from: '2026-12-01', change_reason: 'Management decision: flat late fee' }));
  assert.equal(v2.version, 2);
  const prev = ok(await api('hr', 'POST', `/policies/${v2.id}/preview`, { employee_id: ids.ravi, period: '2026-11' })); assert.ok('difference' in prev);
  const retro = ok(await api('hr', 'POST', '/policies', { policy_key: 'default', kind: 'salary', name: 'Retro', rules: cur.rules, effective_from: '2026-10-15', change_reason: 'Back-dated change attempt (blocked: October payroll is locked)' }));
  assert.equal((await api('hr', 'POST', `/policies/${retro.id}/submit`)).status, 409, 'cannot change finalized payroll retroactively');
  ok(await api('hr', 'POST', `/policies/${v2.id}/submit`));
  const t = ok(await api('admin', 'GET', '/approvals/inbox')).find(x => x.request_type === 'policy_change' && x.request_id === v2.id);
  ok(await api('admin', 'POST', `/approvals/${t.id}/decide`, { decision: 'approve', comment: 'Approved by MD' }));
  const after = ok(await api('admin', 'GET', '/policies?kind=salary')); assert.equal(after.find(p => p.id === v2.id).status, 'active'); assert.equal(after.find(p => p.id === cur.id).status, 'superseded');
});

// ---------------------------------------------------------------- Assets
test('asset assignment, acknowledgement, transfer, return, repair, exit clearance', async () => {
  const assets = ok(await api('admin', 'GET', '/m/assets')); const lap = assets.find(a => a.asset_code === 'AST-LAP-002'); const tab = assets.find(a => a.asset_code === 'AST-TAB-001');
  ok(await api('admin', 'POST', `/assets/${lap.id}/assign`, { employee_id: ids.mohit, issue_condition: 'good' }));
  assert.equal((await api('admin', 'POST', `/assets/${lap.id}/assign`, { employee_id: ids.ravi, issue_condition: 'good' })).status, 409, 'cannot double-assign');
  const mine = ok(await api('mohit', 'GET', '/me/assets')); const a = mine.find(x => x.asset_code === 'AST-LAP-002');
  ok(await api('mohit', 'POST', `/me/assets/${a.assignment_id}/acknowledge`));
  ok(await api('admin', 'POST', `/assets/${lap.id}/transfer`, { to_employee_id: ids.ravi, condition: 'good' }));
  ok(await api('admin', 'POST', `/assets/${lap.id}/return`, { return_condition: 'fair', notes: 'Keyboard worn' }));
  ok(await api('admin', 'POST', `/assets/${lap.id}/repair`, { sent_on: '2026-11-28', vendor: 'Dell Service Centre', issue: 'Keyboard replacement' }));
  ok(await api('admin', 'POST', `/assets/${lap.id}/repair-complete`, { returned_on: '2026-11-28', cost: 2400, condition: 'good' }));
  const h = ok(await api('admin', 'GET', `/assets/${lap.id}/history`)); assert.equal(h.assignments.length, 2); assert.equal(h.repairs.length, 1);
  ok(await api('admin', 'POST', `/assets/${tab.id}/assign`, { employee_id: ids.anjali, issue_condition: 'new' })); // pending acknowledgement for preview
  const ex = ok(await api('hr', 'POST', '/exits', { employee_id: ids.deepak, exit_type: 'resignation', last_working_day: '2026-12-31', reason: 'Relocating' }));
  const cl = ok(await api('hr', 'GET', `/exits/${ex.id}/clearance`)); assert.equal(cl.can_settle, false); assert.ok(cl.unreturned_assets.some(x => x.asset_code === 'AST-VEH-001'), 'exit flags unreturned vehicle');
  assert.equal((await api('hr', 'POST', `/exits/${ex.id}/settle`, { settlement: { note: 'x' } })).status, 400);
});

// ---------------------------------------------------------------- Audio, reminders, themes
test('ringtone uploads, employee preferences, reminder scheduling', async () => {
  assert.equal((await api('admin', 'POST', '/audio/clips', form({ title: 'Bad', category: 'custom_ringtone', source: 'licensed_library', license_note: 'x' }, png(4, 4, [0, 0, 0]), 'x.wav', 'audio/wav'))).status, 400, 'non-audio rejected');
  assert.equal((await api('admin', 'POST', '/audio/clips', form({ title: 'No licence', category: 'custom_ringtone', source: 'licensed_library' }, wav(), 'a.wav', 'audio/wav'))).status, 400, 'licence note required');
  const clip = ok(await api('admin', 'POST', '/audio/clips', form({ title: 'Site bell', category: 'attendance_reminder', source: 'licensed_library', license_note: 'Licensed – company sound pack #42' }, wav(), 'bell.wav', 'audio/wav')));
  assert.equal(clip.duration_sec, 0.2);
  const mine = ok(await api('ravi', 'POST', '/me/audio/clips', form({ title: 'My voice reminder', category: 'attendance_reminder', source: 'employee_recording' }, wav(), 'me.wav', 'audio/wav')));
  ok(await api('ravi', 'POST', '/me/audio/prefs', { event_key: 'attendance_reminder', clip_id: mine.id }));
  assert.equal((await api('mohit', 'POST', '/me/audio/prefs', { event_key: 'attendance_reminder', clip_id: mine.id })).status, 400, "cannot use someone else's personal clip");
  const a = ok(await api('ravi', 'GET', '/me/audio')); assert.equal(a.events.find(e => e.event_key === 'attendance_reminder').clip_id, mine.id);
  assert.equal(a.events.find(e => e.event_key === 'good_morning').source, 'company');
  const f = await api('ravi', 'GET', `/files/${a.library.find(l => l.id === mine.id).file_id}`, undefined, true); assert.equal(f.status, 200);
  const rem = ok(await api('ravi', 'GET', '/me/reminders/today')); assert.equal(rem.guarantee, false); assert.ok(Array.isArray(rem.plan));
  const remDec = ok(await api('ravi', 'GET', '/me/reminders/today')); assert.ok(remDec.plan.every(p => p.scheduled_for));
});

test('branding, logo upload and theme changes apply without code changes', async () => {
  assert.equal((await api('admin', 'POST', '/themes', { name: 'Bad', light: { primary: 'orange' }, dark: {} })).status, 400);
  const pub0 = ok(await api(null, 'GET', '/public/branding'));
  const th = ok(await api('admin', 'POST', '/themes', { name: 'Test Emerald', light: { ...pub0.admin_theme.light, primary: '#0F7B5F' }, dark: pub0.admin_theme.dark }));
  ok(await api('admin', 'POST', `/themes/${th.id}/activate`, { for: 'employee' }));
  const pub = ok(await api(null, 'GET', '/public/branding')); assert.equal(pub.employee_theme.light.primary, '#0F7B5F'); assert.notEqual(pub.admin_theme.light.primary, '#0F7B5F');
  ok(await api('admin', 'POST', `/themes/${pub0.admin_theme.id}/activate`, { for: 'both' }));
  ok(await api('admin', 'DELETE', `/themes/${th.id}`));
  const logo = ok(await api('admin', 'POST', '/branding/logo', form({}, png(64, 64, [224, 106, 55]), 'logo.png', 'image/png')));
  ok(await api('admin', 'PATCH', '/branding', { tagline: 'YOUR FUTURE, OUR FOUNDATION' }));
  const pub2 = ok(await api(null, 'GET', '/public/branding')); assert.equal(pub2.logo_url, logo.url);
  assert.equal((await fetch(API.replace(/\/api$/, '') + pub2.logo_url)).status, 200, 'logo publicly served');
});

test('tasks, work logs, dashboard KPIs, reports export', async () => {
  const t = ok(await api('site', 'POST', '/tasks', { title: 'Curing check – Villa 9', assigned_to: ids.ravi, priority: 'high', due_date: '2026-11-29', project_id: 1 }));
  ok(await api('ravi', 'POST', `/me/tasks/${t.id}/status`, { status: 'submitted', completion_note: 'Done, photos in log' }));
  ok(await api('site', 'POST', `/tasks/${t.id}/decide`, { decision: 'complete' }));
  ok(await api('ravi', 'POST', '/me/worklogs', { log_date: '2026-11-28', activity_type: 'site_visit', title: 'Curing & slab check', project_id: 1, site_id: 2, hours: 6, km_travelled: 8 }));
  const d = ok(await api('admin', 'GET', '/dashboard')); assert.ok(d.total_employees >= 13); assert.ok(d.currently_working >= 1); assert.ok(d.pending_approvals.total >= 1);
  const csv = await api('admin', 'GET', '/reports/attendance-monthly?period=2026-10&format=csv', undefined, true); assert.equal(csv.status, 200); assert.match(csv.buf.toString().split('\n')[0], /employee_code/);
  const xl = await api('admin', 'GET', '/reports/payroll-register?format=xlsx', undefined, true); assert.equal(xl.buf.subarray(0, 2).toString(), 'PK');
  const ex = await api('hr', 'GET', '/employees-export.xlsx', undefined, true); assert.equal(ex.status, 200);
});

test('fingerprint (trusted device) login, set password without old one, forgot-password request to HR', async () => {
  assert.equal((await api('mohit', 'POST', '/auth/devices', { password: 'wrong-password-1', device_name: 'Test phone' })).status, 400);
  const dev = ok(await api('mohit', 'POST', '/auth/devices', { password: PW, device_name: 'Test phone' }));
  const t = ok(await api(null, 'POST', '/auth/device-login', { device_id: dev.device_id, device_secret: dev.device_secret })); assert.ok(t.token);
  assert.equal((await api(null, 'POST', '/auth/device-login', { device_id: dev.device_id, device_secret: 'x' + dev.device_secret })).status, 401, 'wrong secret refused');
  assert.equal((await api(null, 'POST', '/auth/device-set-password', { device_id: dev.device_id, device_secret: dev.device_secret, new_password: 'short' })).status, 400);
  ok(await api(null, 'POST', '/auth/device-set-password', { device_id: dev.device_id, device_secret: dev.device_secret, new_password: 'NewPass-2026-mohit' }));
  ok(await api(null, 'POST', '/auth/login', { email: 'mohit@shreedeshik.demo', password: 'NewPass-2026-mohit' }), 'new password works');
  const f = ok(await api(null, 'POST', '/auth/forgot-password', { login: 'sunita@shreedeshik.demo' })); assert.ok(f.ok);
  ok(await api(null, 'POST', '/auth/forgot-password', { login: 'nobody@nowhere.test' }), 'same answer for unknown accounts');
  const reqs = ok(await api('admin', 'GET', '/password-reset-requests')); const r = reqs.find(x => x.email === 'sunita@shreedeshik.demo'); assert.ok(r);
  const notes = ok(await api('admin', 'GET', '/me/notifications')); assert.ok(notes.some(n => n.category === 'password_reset'));
  ok(await api('admin', 'POST', `/users/${r.user_id}/reset-password`));
  assert.ok(!ok(await api('admin', 'GET', '/password-reset-requests')).some(x => x.email === 'sunita@shreedeshik.demo'), 'resolved by reset');
});


test('WhatsApp daily report: numbers + times saved, PDF with signed public link, manual share links, safe without API token', async () => {
  assert.equal((await api('hr', 'PUT', '/whatsapp-report/settings', { enabled: true })).status, 403, 'only settings managers');
  assert.equal((await api('admin', 'PUT', '/whatsapp-report/settings', { times: ['25:00'] })).status, 400);
  assert.equal((await api('admin', 'PUT', '/whatsapp-report/settings', { recipients: [{ name: 'X', phone: 'abc' }] })).status, 400);
  const cfg = ok(await api('admin', 'PUT', '/whatsapp-report/settings', { enabled: true, recipients: [{ name: 'Owner', phone: '98250 12345' }, { name: 'Manager', phone: '+91 99099 88776' }], times: ['19:00', '10:30'], access_token: 'EAAtest-secret-token', phone_number_id: '123' }));
  assert.deepEqual(cfg.times, ['10:30', '19:00']); assert.equal(cfg.has_token, true); assert.equal(cfg.access_token_enc, undefined, 'token never returned');
  const all = ok(await api('admin', 'GET', '/settings')); assert.ok(!all.some(s => s.key === 'whatsapp_report'), 'not exposed in generic settings');
  const pv = ok(await api('admin', 'GET', '/whatsapp-report/preview')); assert.equal(pv.share.length, 2); assert.ok(pv.share[0].url.startsWith('https://wa.me/919825012345?text='));
  assert.ok(pv.text.includes('Present') && pv.counts.total > 0);
  const link = new URL(pv.pdf_link, 'http://x'); const pdf = await api(null, 'GET', link.pathname.replace(/^\/api/, '') + link.search, undefined, true);
  assert.equal(pdf.status, 200); assert.equal(pdf.buf.subarray(0, 4).toString(), '%PDF');
  assert.equal((await api(null, 'GET', link.pathname.replace(/^\/api/, '') + '?exp=9999999999&sig=bad', undefined, true)).status, 404, 'unsigned link refused');
  ok(await api('admin', 'PUT', '/whatsapp-report/settings', { access_token: null }));
  const sent = ok(await api('admin', 'POST', '/whatsapp-report/send-now', {})); assert.ok(sent.results.every(r => r.status === 'skipped'), 'no API token → nothing sent, logged');
  const log = ok(await api('admin', 'GET', '/whatsapp-report/log')); assert.ok(log.length >= 2);
});

test('Super Admin can make anyone Admin (all rights); only Super Admin can create Super Admins', async () => {
  const users = ok(await api('admin', 'GET', '/users')); const ravi = users.find(u => u.email === 'ravi@shreedeshik.demo'); const hrU = users.find(u => u.email === 'hr@shreedeshik.demo');
  ok(await api('admin', 'PATCH', `/users/${ravi.id}`, { role_key: 'admin' }));
  const ravTok = ok(await api(null, 'POST', '/auth/login', { email: 'ravi@shreedeshik.demo', password: PW })).token;
  const me = await fetch(API + '/auth/me', { headers: { Authorization: `Bearer ${ravTok}` } }).then(r => r.json()); assert.ok(me.permissions.includes('roles.manage') && me.permissions.includes('payroll.run'));
  const r1 = await fetch(API + `/users/${hrU.id}`, { method: 'PATCH', headers: { Authorization: `Bearer ${ravTok}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ role_key: 'super_admin' }) }); assert.equal(r1.status, 403, 'admin cannot create super admin');
  const adm = users.find(u => u.email === 'admin@shreedeshik.demo');
  const r2 = await fetch(API + `/users/${adm.id}`, { method: 'PATCH', headers: { Authorization: `Bearer ${ravTok}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ is_active: false }) }); assert.equal(r2.status, 403, 'admin cannot touch super admin');
  ok(await api('admin', 'PATCH', `/users/${ravi.id}`, { role_key: 'employee' }));
});

test('Phase 1: per-person rights ON/OFF (with expiry), Founder role limits, bulk logins, selfie rules', async () => {
  const users = ok(await api('admin', 'GET', '/users')); const ravi = users.find(u => u.email === 'ravi@shreedeshik.demo'); const admin = users.find(u => u.email === 'admin@shreedeshik.demo');
  // grant one right for a limited time, then revoke, then back to role default
  assert.equal((await api('ravi', 'GET', '/materials/stock')).status, 403);
  ok(await api('admin', 'POST', `/users/${ravi.id}/permissions`, { permission: 'materials.read', mode: 'grant', expires_at: new Date(Date.now() + 86400000).toISOString() }));
  ok(await api('ravi', 'GET', '/materials/stock'), 'granted right works immediately');
  const view = ok(await api('admin', 'GET', `/users/${ravi.id}/permissions`)); assert.ok(view.effective.includes('materials.read') && view.overrides.length === 1);
  ok(await api('admin', 'POST', `/users/${ravi.id}/permissions`, { permission: 'materials.read', mode: 'inherit' }));
  assert.equal((await api('ravi', 'GET', '/materials/stock')).status, 403, 'removed');
  assert.equal((await api('admin', 'POST', `/users/${admin.id}/permissions`, { permission: 'payroll.run', mode: 'revoke' })).status, 403, 'super admin cannot be reduced');
  assert.equal((await api('admin', 'POST', `/users/${ravi.id}/permissions`, { permission: 'nope', mode: 'grant' })).status, 400);
  // Founder: sees everything, approves, gives tasks — cannot add employees or give rights
  ok(await api('admin', 'PATCH', `/users/${ravi.id}`, { role_key: 'founder' }));
  const ft = ok(await api(null, 'POST', '/auth/login', { email: 'ravi@shreedeshik.demo', password: PW })).token;
  const F = (m, p, b) => fetch(API + p, { method: m, headers: { Authorization: `Bearer ${ft}`, 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  assert.equal((await F('GET', '/dashboard')).status, 200); assert.equal((await F('GET', '/approvals/inbox')).status, 200); assert.equal((await F('GET', '/materials/stock')).status, 200);
  assert.equal((await F('POST', '/employees', { first_name: 'X', joining_date: '2026-11-01' })).status, 403, 'founder cannot add employees');
  assert.equal((await F('POST', `/users/${admin.id}/permissions`, { permission: 'roles.manage', mode: 'grant' })).status, 403, 'founder cannot give rights');
  assert.equal((await F('PATCH', `/users/${ravi.id}`, { role_key: 'admin' })).status, 403);
  ok(await api('admin', 'PATCH', `/users/${ravi.id}`, { role_key: 'employee' }));
  // bulk logins
  const e1 = ok(await api('admin', 'POST', '/employees', { first_name: 'Bulk', last_name: 'One', joining_date: '2026-11-01', phone: '9000000001' }));
  const e2 = ok(await api('admin', 'POST', '/employees', { first_name: 'Bulk', last_name: 'Two', joining_date: '2026-11-01' }));
  const bulk = ok(await api('admin', 'POST', '/users/bulk-create', { employee_ids: [e1.id, e2.id] })); assert.equal(bulk.created, 2);
  const b1 = bulk.users.find(x => x.employee_id === e1.id); ok(await api(null, 'POST', '/auth/login', { email: b1.login, password: b1.temporary_password }), 'login with Employee ID');
  assert.equal(ok(await api('admin', 'POST', '/users/bulk-create', { employee_ids: [e1.id] })).created, 0, 'no duplicates');
  // selfie rules: person > designation > department > site > company default
  const me = ok(await api('deepak', 'GET', '/auth/me')); const prof = ok(await api('admin', 'GET', `/employees/${me.employee.id}`));
  ok(await api('admin', 'POST', '/m/selfie_rules', { scope: 'department', department_id: prof.department_id, mode: 'off' }));
  assert.equal(ok(await api('deepak', 'GET', '/me/attendance/today')).selfie_mode, 'off');
  ok(await api('admin', 'PATCH', `/employees/${me.employee.id}`, { selfie_mode: 'required' }));
  const td = ok(await api('deepak', 'GET', '/me/attendance/today')); assert.equal(td.selfie_mode, 'required'); assert.equal(td.selfie_required, true);
  assert.equal((await api('deepak', 'POST', '/me/attendance/punch-in', { latitude: 26.79, longitude: 82.2, accuracy_m: 5 })).status, 400, 'selfie required for this person');
  ok(await api('admin', 'PATCH', `/employees/${me.employee.id}`, { selfie_mode: null }));
});

test('Phase 1: material stock per site — IN, USED, transfer with receipt & shortage, notifications, low stock, report', async () => {
  const sites = ok(await api('admin', 'GET', '/m/sites')); const [A, B] = sites; const mats = ok(await api('admin', 'GET', '/m/materials')); const cem = mats.find(m => m.name.startsWith('Cement'));
  ok(await api('admin', 'PATCH', `/m/materials/${cem.id}`, { min_stock: 100 }));
  const bill = ok(await api('admin', 'POST', '/materials/files', form({}, png(30, 30, [200, 90, 40]), 'bill.png', 'image/png')));
  const inn = ok(await api('admin', 'POST', '/materials/movements', { kind: 'in', material_id: cem.id, site_id: A.id, quantity: 500, rate: 380, supplier: 'UltraTech dealer', bill_file_id: bill.id }));
  assert.equal(Number(inn.amount), 190000); assert.ok(inn.movement_no.startsWith('MAT-'));
  ok(await api('admin', 'POST', '/materials/movements', { kind: 'used', material_id: cem.id, site_id: A.id, quantity: 50, note: 'Slab 3rd floor' }));
  assert.equal((await api('admin', 'POST', '/materials/movements', { kind: 'used', material_id: cem.id, site_id: A.id, quantity: 9999 })).status, 409, 'cannot use more than stock');
  const tr = ok(await api('admin', 'POST', '/materials/movements', { kind: 'transfer', material_id: cem.id, from_site_id: A.id, to_site_id: B.id, quantity: 200, vehicle_no: 'GJ15AB1234', driver_name: 'Bhavin' }));
  assert.equal(tr.status, 'in_transit');
  let st = ok(await api('admin', 'GET', '/materials/stock')); const qty = (sid) => st.find(s => s.id === sid).items.find(i => i.material_id === cem.id)?.qty ?? 0;
  assert.equal(qty(A.id), 250, '500 − 50 − 200 sent'); assert.equal(qty(B.id), 0, 'not yet received'); assert.equal(st.find(s => s.id === B.id).incoming_transfers, 1);
  assert.equal((await api('admin', 'POST', `/materials/movements/${tr.id}/receive`, { received_qty: 190 })).status, 400, 'shortage needs a reason');
  ok(await api('admin', 'POST', `/materials/movements/${tr.id}/receive`, { received_qty: 190, received_note: '10 bags torn' }));
  st = ok(await api('admin', 'GET', '/materials/stock')); assert.equal(qty(B.id), 190); assert.equal(qty(A.id), 250);
  assert.equal((await api('admin', 'POST', `/materials/movements/${tr.id}/receive`, { received_qty: 190 })).status, 409, 'only once');
  ok(await api('admin', 'POST', '/materials/movements', { kind: 'used', material_id: cem.id, site_id: A.id, quantity: 200 }));
  const notes = ok(await api('admin', 'GET', '/me/notifications')).filter(n => n.category === 'material');
  assert.ok(notes.some(n => n.title.includes('transfer')) && notes.some(n => n.title.includes('received')) && notes.some(n => n.title.startsWith('Low stock')), 'transfer, receipt and low-stock notifications');
  const accN = ok(await api('acc', 'GET', '/me/notifications')).filter(n => n.category === 'material'); assert.ok(accN.length >= 3, 'accountant is notified');
  assert.equal((await api('ravi', 'POST', '/materials/movements', { kind: 'in', material_id: cem.id, site_id: A.id, quantity: 1 })).status, 403, 'employees cannot enter material');
  const rep = ok(await api('admin', 'GET', '/materials/report')); const ra = rep.rows.find(r => r.site === A.name && r.material === cem.name);
  assert.equal(Number(ra.purchased), 500); assert.equal(Number(ra.used_out), 250); assert.equal(Number(ra.sent), 200); assert.equal(Number(ra.closing), 50);
  const x = await api('admin', 'GET', '/materials/report?format=xlsx', undefined, true); assert.equal(x.status, 200); assert.equal(x.buf.subarray(0, 2).toString(), 'PK');
  const mv = ok(await api('admin', 'GET', `/materials/movements?site_id=${B.id}`)); assert.ok(mv.some(m => m.id === tr.id && m.received_qty !== null));
});

test('auto update: app version for phones, mandatory policy, Update-now request (Super Admin only)', async () => {
  const fs = await import('node:fs'); const dir = (process.env.STORAGE_DIR || '/tmp/sdi-storage') + '/public'; fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(dir + '/app-version.json', JSON.stringify({ build: 21, version: '1.1.21', tag: 'v1.0.0-preview.21' }));
  let v = ok(await api(null, 'GET', '/public/app-version')); assert.equal(v.build, 21); assert.equal(v.min_build, 0); assert.equal(v.apk_url, '/download/SDI-Employee.apk');
  ok(await api('admin', 'POST', '/updates/app-policy', { force_latest: true, notes: 'Material stock' }));
  v = ok(await api(null, 'GET', '/public/app-version')); assert.equal(v.min_build, 21, 'older apps must update'); assert.equal(v.notes, 'Material stock');
  ok(await api('admin', 'POST', '/updates/app-policy', { force_latest: false, min_build: 0 }));
  assert.equal((await api('hr', 'POST', '/updates/request')).status, 403);
  ok(await api('admin', 'POST', '/updates/request')); assert.equal(ok(await api('admin', 'GET', '/updates/status')).update_requested, true);
  fs.rmSync((process.env.STORAGE_DIR || '/tmp/sdi-storage') + '/.update-now', { force: true });
});

test('security: one phone per employee, fake-GPS alert, login history, app version per phone', async () => {
  const H = (who, dev, extra = {}) => ({ Authorization: `Bearer ${T[who]}`, 'Content-Type': 'application/json', 'X-Device-Id': dev, 'X-Device-Name': `Phone ${dev}`, 'X-App-Build': '25', ...extra });
  const call = async (who, dev, method, path, body) => { const r = await fetch(API + path, { method, headers: H(who, dev), body: body ? JSON.stringify(body) : undefined }); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { status: r.status, body: j }; };
  const me = ok(await api('ravi', 'GET', '/auth/me')); const eid = me.employee.id;
  ok(await api('admin', 'POST', `/employees/${eid}/reset-device`));
  ok(await api('admin', 'PUT', '/security/device-lock', { enabled: true }));
  await call('ravi', 'phoneA', 'POST', '/me/attendance/punch-out', {});           // registers phone A (whatever the punch result)
  let ov = ok(await api('admin', 'GET', '/security/overview')); assert.equal(ov.devices.find(d => d.id === eid).bound_device_name, 'Phone phoneA');
  const other = await call('ravi', 'phoneB', 'POST', '/me/attendance/punch-in', { duty_type: 'field' });
  assert.equal(other.status, 403, 'another phone is blocked'); assert.match(other.body.message, /registered/);
  ov = ok(await api('admin', 'GET', '/security/overview')); assert.ok(ov.events.some(e => e.kind === 'other_device_punch' && e.employee_id === eid));
  ok(await api('admin', 'POST', `/employees/${eid}/reset-device`));
  assert.notEqual((await call('ravi', 'phoneB', 'POST', '/me/attendance/punch-out', {})).status === 403 && 'blocked', 'blocked', 'after reset the new phone works');
  ok(await api('admin', 'PUT', '/security/device-lock', { enabled: false }));
  // fake GPS
  ok(await call('ravi', 'phoneB', 'POST', '/me/security/mock-location', { action: 'punch in' }));
  assert.ok(ok(await api('admin', 'GET', '/me/notifications')).some(n => n.category === 'security' && n.title.startsWith('⚠ Fake GPS')));
  // login history + version per phone
  const lr = await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Device-Id': 'phoneB', 'X-Device-Name': 'Vivo Y20', 'X-App-Build': '25' }, body: JSON.stringify({ email: 'SDI-0006', password: 'wrong-password-1' }) });
  assert.equal(lr.status, 401);
  ov = ok(await api('admin', 'GET', '/security/overview')); assert.ok(ov.logins.some(l => l.device_name === 'Vivo Y20' && l.success === false));
  const ph = ok(await api('admin', 'GET', '/updates/phones')); assert.equal(ph.find(p => p.employee_code === 'SDI-0006').last_app_build, 25);
  assert.equal((await api('ravi', 'GET', '/security/overview')).status, 403);
});

test('documents verify, letters PDF, TV board, dashboard site filter, built-in sounds', async () => {
  const me = ok(await api('ravi', 'GET', '/auth/me')); const eid = me.employee.id;
  const f = ok(await api('ravi', 'POST', '/me/files?purpose=document', form({}, png(20, 20, [200, 10, 10]), 'aadhaar.png', 'image/png')));
  const doc = ok(await api('ravi', 'POST', '/me/documents', { doc_type: 'aadhaar', file_id: f.id })); assert.equal(doc.status, 'pending');
  ok(await api('admin', 'POST', `/employees/${eid}/documents/${doc.id}/verify`, { status: 'rejected', remarks: 'Blurred' }));
  let mine = ok(await api('ravi', 'GET', '/me/documents')); assert.equal(mine.find(d => d.id === doc.id).status, 'rejected');
  ok(await api('admin', 'POST', `/employees/${eid}/documents/${doc.id}/verify`, { status: 'verified' }));
  mine = ok(await api('ravi', 'GET', '/me/documents')); assert.equal(mine.find(d => d.id === doc.id).status, 'verified');
  for (const k of ['offer', 'appointment', 'salary', 'experience', 'relieving']) { const r = await api('admin', 'GET', `/employees/${eid}/letter/${k}`, undefined, true); assert.equal(r.status, 200, k); assert.equal(r.buf.subarray(0, 4).toString(), '%PDF'); }
  assert.equal((await api('ravi', 'GET', `/employees/${eid}/letter/offer`)).status, 403);
  const b = ok(await api('admin', 'GET', '/board/today')); assert.ok(b.rows.length > 0 && 'site' in b.rows[0]);
  const all = ok(await api('admin', 'GET', '/dashboard')); const sites = ok(await api('admin', 'GET', '/m/sites'));
  const one = ok(await api('admin', 'GET', `/dashboard?site_id=${sites[0].id}`)); assert.ok(one.total_employees <= all.total_employees);
  const dly = ok(await api('admin', 'GET', `/attendance/daily?site_id=${sites[0].id}`)); assert.equal(dly.length, one.total_employees);
  const au = ok(await api('ravi', 'GET', '/me/audio')); assert.ok(au.events.some(e => e.clip_id), 'sounds are configured');
});

test('task system v2: hierarchy, checklist, dependency, group, chat & expense, submit rules, rating, reopen, transfer, recurring, dashboard', async () => {
  const ravi = ok(await api('ravi', 'GET', '/auth/me')).employee.id; const anjali = ok(await api('anjali', 'GET', '/auth/me')).employee.id;
  const site = ok(await api('site', 'GET', '/auth/me')).employee.id;
  // designation level: smaller number = senior (Founder 1 … Peon 6). Ravi (4) cannot give work to Anjali (3).
  assert.equal((await api('ravi', 'POST', '/tasks', { title: 'x', assigned_to: anjali })).status, 403);
  assert.ok(ok(await api('ravi', 'GET', '/tasks-assignable')).every(p => p.id !== anjali));
  const first = ok(await api('site', 'POST', '/tasks', { title: 'Shuttering check', assigned_to: ravi, due_date: '2026-01-01', follow_up_by: site }));
  const t = ok(await api('site', 'POST', '/tasks', { title: 'Pour slab', assigned_to: ravi, checklist: ['Steel checked', 'Concrete ordered'], require_photo: true, depends_on: first.id, budget: 1000, priority: 'high' }));
  let det = ok(await api('ravi', 'GET', `/tasks/${t.id}`)); assert.equal(det.checklist.length, 2); assert.equal(det.is_assignee, true);
  assert.equal((await api('ravi', 'POST', `/me/tasks/${t.id}/start`, {})).status, 400, 'blocked by dependency');
  ok(await api('ravi', 'POST', `/me/tasks/${first.id}/start`, {})); ok(await api('ravi', 'POST', `/me/tasks/${first.id}/status`, { status: 'submitted', completion_note: 'done' }));
  ok(await api('site', 'POST', `/tasks/${first.id}/decide`, { decision: 'complete', rating: 5 }));
  ok(await api('ravi', 'POST', `/me/tasks/${t.id}/start`, {})); ok(await api('ravi', 'POST', `/me/tasks/${t.id}/pause`));
  assert.equal((await api('ravi', 'POST', `/me/tasks/${t.id}/status`, { status: 'submitted' })).status, 400, 'checklist pending');
  for (const c of det.checklist) ok(await api('ravi', 'POST', `/tasks/${t.id}/checklist/${c.id}`, { done: true }));
  assert.match((await api('ravi', 'POST', `/me/tasks/${t.id}/status`, { status: 'submitted' })).body.message, /photo/, 'photo required');
  const ph = ok(await api('ravi', 'POST', '/me/files?purpose=task', form({}, png(10, 10, [1, 2, 3]), 'after.png', 'image/png')));
  ok(await api('ravi', 'POST', `/tasks/${t.id}/comments`, { kind: 'expense', amount: 1200, body: 'Extra cement' }));
  assert.ok(ok(await api('site', 'GET', '/me/notifications')).some(n => n.title.startsWith('Budget')), 'over budget alert');
  ok(await api('site', 'POST', `/tasks/${t.id}/comments`, { body: 'Photo bhejo' }));
  ok(await api('ravi', 'POST', `/me/tasks/${t.id}/status`, { status: 'submitted', after_file_id: ph.id }));
  assert.equal((await api('site', 'POST', `/tasks/${t.id}/decide`, { decision: 'reopen' })).status, 400, 'reopen needs reason');
  ok(await api('site', 'POST', `/tasks/${t.id}/decide`, { decision: 'reopen', comment: 'Edge finishing pending' }));
  ok(await api('site', 'POST', `/tasks/${t.id}/transfer`, { to: anjali, note: 'Anjali will finish' }));
  det = ok(await api('anjali', 'GET', `/tasks/${t.id}`)); assert.equal(det.assigned_to, anjali); assert.ok(det.comments.some(c => c.kind === 'expense') && det.comments.some(c => c.body?.startsWith('Transferred')));
  assert.equal(Number(det.spent), 1200);
  // private task: hidden from other managers
  const priv = ok(await api('site', 'POST', '/tasks', { title: 'Secret', assigned_to: ravi, is_private: true }));
  assert.equal((await api('hr', 'GET', `/tasks/${priv.id}`)).status, 404);
  // group task
  const g = ok(await api('site', 'POST', '/tasks', { title: 'Safety meeting', assignees: [ravi, anjali] })); assert.equal(g.tasks.length, 2);
  // recurring: today's copy is created at once
  const rec = ok(await api('site', 'POST', '/tasks', { title: 'Daily site round', assigned_to: ravi, recurrence: { every: 'daily' }, checklist: ['Helmets'] }));
  const mine = ok(await api('ravi', 'GET', '/me/tasks')); const copy = mine.find(x => x.recurring_from === rec.id); assert.ok(copy, 'instance created'); assert.equal(copy.check_total, 1);
  assert.ok(!mine.some(x => x.id === rec.id), 'master hidden');
  assert.ok(ok(await api('admin', 'GET', '/tasks')).length > 0, 'super admin sees all'); assert.ok(ok(await api('admin', 'GET', '/tasks/dashboard')).people.length > 0);
  const dash = ok(await api('site', 'GET', '/tasks/dashboard')); assert.ok(dash.people.length > 0 && 'overdue' in dash);
  assert.ok(ok(await api('ravi', 'GET', '/task-templates')).length >= 4);
});

test('manager tools: my team, punch reminder, mark attendance, delegation, site daily report, approval details', async () => {
  const team = ok(await api('site', 'GET', '/team/today')); assert.ok(team.rows.length > 0 && 'open_tasks' in team.rows[0]);
  const ravi = ok(await api('ravi', 'GET', '/auth/me')).employee.id;
  ok(await api('site', 'POST', '/team/remind', { employee_ids: [ravi] }));
  assert.ok(ok(await api('ravi', 'GET', '/me/notifications')).some(n => n.title.includes('Punch in')));
  assert.equal((await api('site', 'POST', '/attendance/mark', { employee_id: ravi, work_date: '2026-11-02', punch_in_at: '2026-11-02T03:30:00Z' })).status, 400, 'reason required');
  const m = ok(await api('site', 'POST', '/attendance/mark', { employee_id: ravi, work_date: '2026-11-02', punch_in_at: '2026-11-02T03:30:00Z', punch_out_at: '2026-11-02T12:30:00Z', reason: 'Phone was not working' }));
  assert.equal(m.source, 'admin');
  // delegation: pm delegates to hr → hr sees pm's approvals and can decide
  const hrUser = ok(await api('hr', 'GET', '/auth/me')).user_id;
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  ok(await api('pm', 'POST', '/me/delegations', { to_user: hrUser, from_date: today, to_date: today }));
  const pmInbox = ok(await api('pm', 'GET', '/approvals/inbox')); const hrInbox = ok(await api('hr', 'GET', '/approvals/inbox'));
  if (pmInbox.length) { assert.ok(hrInbox.some(x => x.id === pmInbox[0].id && x.delegated), 'delegate sees it'); assert.ok(pmInbox[0].employee?.name, 'approval shows employee details'); }
  // site daily report
  const sites = ok(await api('site', 'GET', '/my-sites'));
  assert.equal((await api('site', 'POST', '/site-reports', { site_id: sites[0].id, work_done: '-', work_stopped: true })).status, 400, 'stop reason needed');
  const r = ok(await api('site', 'POST', '/site-reports', { site_id: sites[0].id, weather: 'rain', work_stopped: true, stop_reason: 'Heavy rain', work_done: 'Material covered', labour_count: 12 }));
  const list = ok(await api('admin', 'GET', `/site-reports?site_id=${sites[0].id}`)); assert.ok(list.some(x => x.id === r.id && 'staff_present' in x));
  ok(await api('pm', 'POST', `/site-reports/${r.id}/review`, { review_note: 'OK' }));
});

test('meetings with Sir: request, no double booking, free slots, approve / reschedule / redirect; reception visitor flow; founder screen', async () => {
  const hosts = ok(await api('acc', 'GET', '/meetings/hosts'));
  const host = hosts[0] ?? { id: ok(await api('admin', 'GET', '/auth/me')).user_id };
  const day = new Date(Date.now() + 330 * 60000 + 86400000).toISOString().slice(0, 10);
  const at = (hh) => new Date(`${day}T${hh}:00+05:30`).toISOString();
  const hostWho = hosts.length ? null : 'admin';
  const m1 = ok(await api('acc', 'POST', '/meetings', { host_user_id: host.id, visitor_name: 'Mehta Builders', visitor_phone: '9876500011', purpose: 'payment', start_at: at('11:00'), minutes: 30, priority: 'important' }));
  assert.equal(m1.status, 'requested');
  const clash = await api('hr', 'POST', '/meetings', { host_user_id: host.id, visitor_name: 'Bank', purpose: 'bank', start_at: at('11:15'), minutes: 30 });
  assert.equal(clash.status, 409, 'same time is refused'); assert.match(clash.body.message, /पहले से book/); assert.ok(clash.body.free?.length > 0, 'free slots offered');
  assert.equal((await api('hr', 'POST', '/meetings', { host_user_id: host.id, title: 'x', start_at: at('11:35'), minutes: 20 })).status, 409, '10-minute gap is kept');
  const slots = ok(await api('hr', 'GET', `/meetings/slots?host=${host.id}&date=${day}&minutes=30`)); assert.ok(!slots.free.includes(at('11:00')));
  assert.equal((await api('ravi', 'POST', '/meetings', { host_user_id: host.id, title: 'x', start_at: at('15:00') })).status, 403, 'employees cannot request');
  // host approves via admin override when no founder exists in demo
  const decider = hostWho ?? 'admin';
  const ap = ok(await api(decider, 'POST', `/meetings/${m1.id}/decide`, { decision: 'reschedule', start_at: at('12:00') })); assert.equal(ap.status, 'approved'); assert.ok(ap.whatsapp_url?.startsWith('https://wa.me/91'));
  assert.ok(ok(await api('acc', 'GET', '/me/notifications')).some(n => n.category === 'meeting'));
  // reception check-in finds the visitor again by phone and links the booked meeting
  const v = ok(await api('admin', 'POST', '/visits', { name: 'Mehta Builders', phone: '98765 00011', company: 'Mehta', host_user_id: host.id, purpose: 'payment', people_count: 2 }));
  const look = ok(await api('admin', 'GET', '/visitors/lookup?phone=9876500011')); assert.equal(look.name, 'Mehta Builders'); assert.equal(look.history.length, 1);
  ok(await api('admin', 'POST', `/visits/${v.id}/respond`, { action: 'send_in' }));
  ok(await api('admin', 'POST', `/visits/${v.id}/respond`, { action: 'left', outcome_note: 'Payment by 5th' }));
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const list = ok(await api('admin', 'GET', `/visits?date=${today}`)); assert.ok(list.some(x => x.id === v.id && x.status === 'left'));
  const rep = ok(await api('admin', 'GET', '/visitors/report')); assert.ok(rep.visits >= 1);
  assert.equal((await api('ravi', 'GET', '/visits')).status, 403);
  // founder screen
  const o = ok(await api('admin', 'GET', '/owner/today')); assert.ok('attendance' in o && 'important' in o && 'meetings' in o && o.greeting);
  assert.equal((await api('ravi', 'GET', '/owner/today')).status, 403);
});

test('voice assistant Shree: answers by role, does tasks & meetings, refuses what you cannot see', async () => {
  const ask = async (who, text) => ok(await api(who, 'POST', '/assistant/ask', { text }));
  let r = await ask('admin', 'आज कितने लोग आए?'); assert.equal(r.intent, 'attendance.count'); assert.match(r.reply, /लोग आए/);
  r = await ask('ravi', 'आज कितने लोग आए?'); assert.match(r.reply, /access में नहीं/, 'employee cannot see company attendance');
  r = await ask('ravi', 'मेरी छुट्टी कितनी बची है'); assert.equal(r.intent, 'me.leave');
  r = await ask('ravi', 'मेरे task बताओ'); assert.equal(r.intent, 'me.tasks');
  r = await ask('ravi', 'Ajay की salary कितनी है'); assert.match(r.reply, /access में नहीं/);
  r = await ask('admin', 'Ayodhya पर कौन है'); assert.equal(r.intent, 'attendance.who');
  r = await ask('admin', 'cement कितना बचा है'); assert.equal(r.intent, 'material');
  r = await ask('ravi', 'cement कितना बचा है'); assert.match(r.reply, /access में नहीं/);
  // changes are only prepared – they happen after the person approves (central Shree approval)
  r = await ask('site', 'Ravi को task दो कि कल तक shuttering साफ़ करे'); assert.equal(r.intent, 'task.create'); assert.ok(r.confirm?.action_id, 'task waits for approval');
  const done = ok(await api('site', 'POST', `/assistant/actions/${r.confirm.action_id}/approve`)); assert.ok(done.ok, JSON.stringify(done));
  const t = ok(await api('ravi', 'GET', `/tasks/${done.result.id}`)); assert.match(t.title, /shuttering/);
  r = await ask('acc', 'कल 4 बजे Patel ji के साथ meeting लगाओ'); assert.equal(r.intent, 'meeting.create'); if (!/host/.test(r.reply)) assert.ok(r.confirm?.action_id, 'meeting waits for approval');
  r = await ask('admin', 'blah blah'); assert.equal(r.intent, 'unknown');
  const log = ok(await api('admin', 'GET', '/assistant/log')); assert.ok(log.length >= 10);
  assert.equal((await api('ravi', 'GET', '/assistant/log')).status, 403);
});

test('employee extras: advance request → approve, complaint (anonymous) → reply, rules "I have read", urgent message, offline punch time', async () => {
  const a = ok(await api('ravi', 'POST', '/me/advance-requests', { amount: 6000, installments: 3, reason: 'Medical' }));
  assert.equal((await api('ravi', 'POST', '/me/advance-requests', { amount: 100, reason: 'x' })).status, 400, 'one pending at a time');
  assert.equal((await api('ravi', 'POST', `/advance-requests/${a.id}/decide`, { decision: 'approve' })).status, 403);
  const d = ok(await api('acc', 'POST', `/advance-requests/${a.id}/decide`, { decision: 'approve' })); assert.equal(d.status, 'approved'); assert.ok(d.advance_id);
  const c = ok(await api('ravi', 'POST', '/me/complaints', { category: 'facility', subject: 'Drinking water at site', body: 'No water cooler', anonymous: true }));
  const list = ok(await api('hr', 'GET', '/complaints')); const row = list.find(x => x.id === c.id); assert.equal(row.name, null, 'anonymous hides the name');
  ok(await api('hr', 'POST', `/complaints/${c.id}/reply`, { reply: 'Cooler arranged' })); assert.equal(ok(await api('ravi', 'GET', '/me/complaints'))[0].status, 'resolved');
  const pol = ok(await api('ravi', 'GET', '/me/policies')); assert.ok(pol.length >= 2 && !pol[0].acked_at);
  ok(await api('ravi', 'POST', `/me/policies/${pol[0].id}/ack`)); assert.ok(ok(await api('ravi', 'GET', '/me/policies')).find(p => p.id === pol[0].id).acked_at);
  const pp = ok(await api('hr', 'GET', '/company-policies')); assert.ok(pp.find(p => p.id === pol[0].id).acked >= 1);
  const u = ok(await api('hr', 'POST', '/announcements/urgent', { title: 'Site band – heavy rain', body: 'Aaj sab sites band rahengi' })); assert.ok(u.sent_to > 0);
  let ur = ok(await api('ravi', 'GET', '/me/urgent')); assert.ok(ur.some(x => x.id === u.id));
  ok(await api('ravi', 'POST', `/me/urgent/${u.id}/read`)); ur = ok(await api('ravi', 'GET', '/me/urgent')); assert.ok(!ur.some(x => x.id === u.id));
  // offline punch: a time from yesterday is refused
  const y = new Date(Date.now() - 30 * 3600000).toISOString();
  assert.equal((await api('anjali', 'POST', '/me/attendance/punch-in', { duty_type: 'field', offline_at: y })).status, 400);
});

test('Update E: material request → PO → received into stock, supplier bill & payment, labour, vehicle, safety check, progress, drawings', async () => {
  const sites = ok(await api('admin', 'GET', '/m/sites')); const mats = ok(await api('admin', 'GET', '/m/materials')); const site = sites[0].id; const cement = mats[0].id;
  const req = ok(await api('site', 'POST', '/material-requests', { site_id: site, items: [{ material_id: cement, qty: 50 }], note: 'Slab casting' }));
  assert.match(req.req_no, /^MR-/);
  ok(await api('admin', 'POST', `/material-requests/${req.id}/decide`, { decision: 'approved' }));
  const sup = ok(await api('acc', 'POST', '/suppliers', { name: 'Shah Cement Traders', phone: '9800000001', gstin: '24ABCDE1234F1Z5' }));
  assert.equal((await api('acc', 'POST', '/suppliers', { name: 'x', gstin: 'bad' })).status, 400);
  const before = ok(await api('admin', 'GET', '/materials/stock')).flatMap(x => x.items).filter(s => s.site_id === site && s.material_id === cement).reduce((a, s) => a + Number(s.qty), 0);
  const po = ok(await api('acc', 'POST', '/purchase-orders', { supplier_id: sup.id, site_id: site, request_id: req.id, items: [{ material_id: cement, qty: 50, rate: 400 }] }));
  assert.equal(po.status, 'draft'); assert.equal(Number(po.total), 23600);
  assert.equal((await api('acc', 'POST', `/purchase-orders/${po.id}/status`, { status: 'approved' })).status, 403, 'accountant cannot approve PO');
  ok(await api('admin', 'POST', `/purchase-orders/${po.id}/status`, { status: 'approved' }));
  ok(await api('acc', 'POST', `/purchase-orders/${po.id}/status`, { status: 'received', bill_no: 'SC-101' }));
  const after = ok(await api('admin', 'GET', '/materials/stock')).flatMap(x => x.items).filter(s => s.site_id === site && s.material_id === cement).reduce((a, s) => a + Number(s.qty), 0);
  assert.equal(after - before, 50, 'stock went up');
  ok(await api('acc', 'POST', '/supplier-payments', { supplier_id: sup.id, amount: 10000, mode: 'NEFT' }));
  const s2 = ok(await api('acc', 'GET', '/suppliers')).find(x => x.id === sup.id); assert.equal(Number(s2.due), 13600);
  assert.equal(ok(await api('admin', 'GET', '/material-requests')).find(x => x.id === req.id).status, 'received');
  const c = ok(await api('site', 'POST', '/contractors', { name: 'Raju Mistry', trade: 'Mason', site_id: site, daily_rate: 700 }));
  const la = ok(await api('site', 'POST', '/labour-attendance', { contractor_id: c.id, site_id: site, workers: 6 })); assert.equal(Number(la.amount), 4200);
  ok(await api('site', 'POST', '/labour-attendance', { contractor_id: c.id, site_id: site, workers: 8 }));
  assert.equal(ok(await api('admin', 'GET', '/contractors')).find(x => x.id === c.id).man_days_month, 8, 'same day updates, not duplicates');
  const v = ok(await api('site', 'POST', '/vehicles', { number: 'gj15ab1234', kind: 'Tractor' })); assert.equal(v.number, 'GJ15AB1234');
  assert.equal((await api('site', 'POST', '/vehicle-logs', { vehicle_id: v.id, start_km: 100, end_km: 90 })).status, 400);
  ok(await api('site', 'POST', '/vehicle-logs', { vehicle_id: v.id, start_km: 100, end_km: 140, fuel_litres: 10, fuel_amount: 950 }));
  const cl = ok(await api('site', 'GET', '/site-checklists')); assert.ok(cl.safety.length > 3);
  const chk = ok(await api('site', 'POST', '/site-checks', { site_id: site, kind: 'safety', items: cl.safety.map((t, i) => ({ text: t, ok: i > 0 })) })); assert.ok(chk.score < 100);
  const proj = ok(await api('admin', 'GET', '/m/projects'))[0].id;
  ok(await api('site', 'POST', '/project-progress', { project_id: proj, stage: cl.stages[0], percent: 100 }));
  const pg = ok(await api('admin', 'GET', '/project-progress')); assert.ok(pg.find(p => p.id === proj).overall > 0);
  const f = ok(await api('site', 'POST', '/me/files?purpose=document', form({}, png(10, 10, [0, 0, 0]), 'plan.png', 'image/png')));
  const d1 = ok(await api('site', 'POST', '/project-documents', { project_id: proj, title: 'Ground floor plan', file_id: f.id }));
  const d2 = ok(await api('site', 'POST', '/project-documents', { project_id: proj, title: 'Ground floor plan', file_id: f.id })); assert.equal(d2.version, d1.version + 1);
  assert.equal((await api('ravi', 'POST', '/labour-attendance', { contractor_id: c.id, site_id: site, workers: 1 })).status, 403);
});

test('family & insurance: Excel import with preview, policy PDF matched, self edit of bank / Aadhaar, login by name / nickname / mobile, code reset fallback, birthday wishes', async () => {
  const { createRequire } = await import('node:module'); const require = createRequire(new URL('../../backend/package.json', import.meta.url)); const ExcelJS = require('exceljs');
  const emps = ok(await api('admin', 'GET', '/employees')); const ravi = emps.find(e => e.id === ids.ravi);
  const first = ravi.first_name, last = ravi.last_name ?? 'Kumar';
  const wb = new ExcelJS.Workbook();
  const k = wb.addWorksheet('Employee & Family KYC'); k.addRow(['REGISTER']); k.addRow([]);
  k.addRow(['Sr. No.', 'Employee / Policyholder', 'Member Name', 'Relation', 'Date of Birth', 'Age (as in source)', 'Marital Status', 'Aadhaar Number']);
  k.addRow([1, `${first} X ${last}`.toUpperCase(), `${first} X ${last}`.toUpperCase(), 'SELF', new Date('1992-03-04'), 34, 'MARRIED', '123412341234']);
  k.addRow([2, `${first} X ${last}`.toUpperCase(), 'SITA TEST', 'WIFE', new Date('1995-06-07'), 30, null, '432143214321']);
  k.addRow([3, `${first} X ${last}`.toUpperCase(), 'EMPLOYEE NAME', 'RELATION', null, 'AGE', null, 'AADHAR NO']);
  k.addRow([4, 'NOBODY UNKNOWNPERSON', 'NOBODY UNKNOWNPERSON', 'SELF', new Date('1990-01-01'), 36, null, '111122223333']);
  const r = wb.addWorksheet('Policy Register'); r.addRow(['DETAILED']); r.addRow([]);
  r.addRow(['Policyholder', 'Policy No.', 'Plan', 'Cover Type', 'Start Date', 'End Date', 'Premium (₹)', 'Sum Insured', 'Insured Members', 'Nominee', 'Nominee Share', 'Pre-existing / Medical Declaration', 'Other Medical History', 'Source PDF', 'Insurer', 'Premium Due Date', 'Premium Paid Date', 'Premium Status', 'Insurance Contact Name', 'Insurance Contact Phone', 'Insurance Email', 'Payment Mode']);
  r.addRow([`${last} ${first}`, 'T9990001', 'Ultimate Care', 'Family Floater', new Date('2026-09-04'), new Date('2027-09-03'), 13131, 700000, '', 'Sita Test', 'Wife – 100%', 'Self: Diabetes', 'None declared', 'DOC-TEST-WA0099.pdf', 'Care Health Insurance', new Date('2027-08-20'), new Date('2026-09-04'), 'paid', 'Policy Desk', '9876543210', 'support@care.example', 'Annual']);
  const m = wb.addWorksheet('Insured Members'); m.addRow(['X']); m.addRow([]);
  m.addRow(['Policy No.', 'Employee / Policyholder', 'Insured Member', 'Relationship', 'DOB', 'Age at Policy Issue', 'Medical Declaration']);
  m.addRow(['T9990001', `${last} ${first}`, `${first} ${last}`, 'Self', new Date('1992-03-04'), 34, 'Diabetes']); m.addRow(['T9990001', `${last} ${first}`, 'Sita Test', 'Spouse', new Date('1995-06-07'), 31, 'None']);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const x = (fields) => form(fields, buf, 'ins.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal((await api('ravi', 'POST', '/insurance-import', x({}))).status, 403);
  const pv = ok(await api('hr', 'POST', '/insurance-import', x({})));
  const row = pv.preview.find(p => p.employee_id === ravi.id); assert.ok(row, 'Ravi matched'); assert.deepEqual(row.policies, ['T9990001']); assert.equal(row.family.length, 1);
  assert.ok(pv.preview.find(p => /nobody/i.test(p.excel_name)).employee_id === null, 'unknown person not matched');
  const ap = ok(await api('hr', 'POST', '/insurance-import', x({ apply: 1 }))); assert.equal(ap.policies_saved, 1); assert.equal(ap.family_saved, 1);
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
  const fd = new FormData(); fd.append('files', new Blob([pdf], { type: 'application/pdf' }), 'DOC-TEST-WA0099.pdf'); fd.append('files', new Blob([pdf], { type: 'application/pdf' }), 'random.pdf');
  const up = ok(await api('hr', 'POST', '/insurance-pdfs', fd)); assert.equal(up.find(u => u.file === 'DOC-TEST-WA0099.pdf').ok, true); assert.equal(up.find(u => u.file === 'random.pdf').ok, false);
  const fi = ok(await api('acc', 'GET', `/employees/${ravi.id}/family-insurance`));
  assert.equal(fi.family[0].aadhaar, '432143214321', 'accountant sees full Aadhaar'); assert.equal(fi.policies[0].members.length, 2); assert.ok(fi.policies[0].file_id); assert.match(fi.policies[0].medical_notes, /Diabetes/); assert.equal(String(fi.policies[0].premium_due_date).slice(0,10), '2027-08-20'); assert.equal(fi.policies[0].premium_status, 'paid'); assert.equal(fi.policies[0].insurer_contact_name, 'Policy Desk');
  const mine = ok(await api('ravi', 'GET', '/me/family-insurance')); assert.match(mine.family[0].aadhaar, /•+4321$/); assert.match(mine.policies[0].medical_notes, /Diabetes/, 'own record visible');
  const docs = ok(await api('admin', 'GET', `/employees/${ravi.id}`)); assert.equal(docs.aadhaar, '123412341234'); assert.equal(String(docs.date_of_birth).slice(0, 10), '1992-03-04');
  // employee edits own family + bank; HR / accountant are told
  const fam = ok(await api('ravi', 'POST', '/me/family', { name: 'Mohan Test', relation: 'father', aadhaar: '5555 6666 7777' }));
  assert.equal((await api('ravi', 'POST', '/me/family', { name: 'bad', relation: 'son', aadhaar: '123' })).status, 400);
  ok(await api('ravi', 'DELETE', `/me/family/${fam.id}`));
  assert.equal((await api('ravi', 'PATCH', '/me/profile', { ifsc: 'bad' })).status, 400);
  ok(await api('ravi', 'PATCH', '/me/profile', { phone: '98765 43210', email: 'ravi.new@example.com' }));
  const bankReq = ok(await api('ravi', 'POST', '/me/profile-change-requests', { bank_name: 'SBI', ifsc: 'SBIN0001234', bank_account: '000111222333', reason: 'Bank account update' }));
  const bankTask = ok(await api('hr', 'GET', '/approvals/inbox?status=pending')).find(x => x.request_type === 'profile_change' && x.request_id === bankReq.id);
  assert.ok(bankTask, 'bank changes go through HR approval');
  ok(await api('hr', 'POST', `/approvals/${bankTask.id}/decide`, { decision: 'approve', comment: 'Verified' }));
  // login by mobile, name, nickname
  ok(await api(null, 'POST', '/auth/login', { email: '9876543210', password: PW }), 'login by mobile');
  ok(await api(null, 'POST', '/auth/login', { email: `${first} ${last}`, password: PW }), 'login by full name');
  ok(await api('ravi', 'POST', '/me/nickname', { nickname: 'Ravi Bhai' }));
  assert.equal((await api('anjali', 'POST', '/me/nickname', { nickname: 'ravi bhai' })).status, 400, 'nickname unique');
  ok(await api(null, 'POST', '/auth/login', { email: 'ravi bhai', password: PW }), 'login by nickname');
  assert.equal((await api(null, 'POST', '/auth/login', { email: 'ravi bhai', password: 'wrong-pass-123' })).status, 401);
  // no mailbox set up → falls back to HR request
  assert.equal(ok(await api(null, 'POST', '/auth/forgot-password', { login: 'ravi bhai' })).channel, 'hr');
  assert.equal((await api(null, 'POST', '/auth/reset-with-code', { login: 'ravi bhai', code: '000000', new_password: 'NewPass12345' })).status, 400);
  // birthday: employee gets a wish, others get told, leaders were told a day before
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  ok(await api('admin', 'PATCH', `/employees/${ids.anjali}`, { date_of_birth: `1995-${today.slice(5)}` }));
  const b = ok(await api('admin', 'POST', '/jobs/birthdays/run', { date: today })); assert.ok(b.today >= 1);
  assert.ok(ok(await api('anjali', 'GET', '/me/notifications')).some(n => /Birthday|जन्मदिन/.test(n.title)));
  assert.ok(ok(await api('ravi', 'GET', '/me/notifications')).some(n => /Anjali/.test(n.body)));
  assert.equal(ok(await api('anjali', 'GET', '/me/celebration')).birthday, true);
  const yday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
  const b2 = ok(await api('admin', 'POST', '/jobs/birthdays/run', { date: yday })); assert.ok(b2.tomorrow >= 1);
  assert.ok(ok(await api('acc', 'GET', '/me/notifications')).some(n => /कल|Tomorrow/.test(n.body) && /Anjali/.test(n.body)));
  // mail settings: only settings.manage, password never returned
  assert.equal((await api('acc', 'GET', '/settings/mail')).status, 403);
  const ms = ok(await api('admin', 'PUT', '/settings/mail', { user: 'noreply@example.com', pass: 'secret-123' })); assert.equal(ms.has_pass, true); assert.equal(ms.pass, undefined);
  ok(await api('admin', 'PUT', '/settings/mail', { user: '' }));
});

test('late punch-in and early punch-out need a reason; shift schedule for phone alarms; Shree fills leave by voice (confirm first), cancels it, switches language, tells birthdays', async () => {
  // someone who has not punched in today
  let who = null;
  for (const k of ['mohit', 'anjali', 'ravi']) { const d = ok(await api(k, 'GET', '/me/attendance/today')); if (!d.attendance?.punch_in_at) { who = k; break; } }
  assert.ok(who, 'a test user without attendance today');
  const emp = ok(await api('admin', 'GET', `/employees/${ids[who]}`));
  const sh = ok(await api('admin', 'POST', '/m/shifts', { name: `Reason test ${Date.now()}`, shift_type: 'general', start_time: '00:01', end_time: '23:59', break_minutes: 0, grace_minutes: 0 }));
  ok(await api('admin', 'PATCH', `/employees/${ids[who]}`, { shift_id: sh.id, weekly_off_days: [] }));
  await punchRules(true);
  try {
    const sc = ok(await api(who, 'GET', '/me/attendance/schedule?days=3'));
    assert.equal(sc.days.length, 3); assert.equal(sc.days[0].working, true); assert.equal(sc.days[0].start.slice(0, 5), '00:01'); assert.equal(sc.pre_shift_reminder_minutes, 10);
    const td = ok(await api(who, 'GET', '/me/attendance/today')); assert.equal(td.plan.working, true); assert.equal(td.rules.late_reason_required, true);
    const late = await api(who, 'POST', '/me/attendance/punch-in', { latitude: 20.37, longitude: 72.9, accuracy_m: 10 });
    assert.equal(late.status, 400); assert.equal(late.body.code, 'LATE_REASON_REQUIRED'); assert.match(late.body.message, /LATE_REASON_REQUIRED/);
    ok(await api(who, 'POST', '/me/attendance/punch-in', { latitude: 20.37, longitude: 72.9, accuracy_m: 10, late_reason: 'Traffic jam at highway' }));
    assert.equal(ok(await api(who, 'GET', '/me/attendance/today')).attendance.late_reason, 'Traffic jam at highway');
    const early = await api(who, 'POST', '/me/attendance/punch-out', { latitude: 20.37, longitude: 72.9, accuracy_m: 10 });
    assert.equal(early.status, 400); assert.equal(early.body.code, 'EARLY_REASON_REQUIRED');
    ok(await api(who, 'POST', '/me/attendance/punch-out', { latitude: 20.37, longitude: 72.9, accuracy_m: 10, early_reason: 'Doctor appointment' }));
    assert.equal(ok(await api(who, 'GET', '/me/attendance/today')).attendance.early_reason, 'Doctor appointment');
    // overtime counts only with a reason
    assert.equal(ok(await api(who, 'POST', '/me/attendance/punch-out-reminder', { action: 'still_working' })).overtime_counted, false);
    assert.equal(ok(await api(who, 'POST', '/me/attendance/punch-out-reminder', { action: 'still_working', reason: 'Slab casting' })).overtime_counted, true);
  } finally {
    await punchRules(false);
    ok(await api('admin', 'PATCH', `/employees/${ids[who]}`, { shift_id: emp.shift_id ?? null, weekly_off_days: emp.weekly_off_days ?? [0] }));
  }
  // Shree: leave by voice → summary + confirm (nothing is sent before "yes")
  const before = ok(await api(who, 'GET', '/me/leave')).length;
  const a = ok(await api(who, 'POST', '/assistant/ask', { text: 'Shree mujhe leave lena hai, main 5 tarikh se 2 din ke liye Ujjain ghumne ja raha hoon', lang: 'hi' }));
  assert.equal(a.intent, 'leave.apply'); assert.equal(ok(await api(who, 'GET', '/me/leave')).length, before, 'not sent before confirm');
  if (a.confirm) {
    assert.equal(a.confirm.path, '/me/leave'); assert.equal(a.confirm.body.request_kind, 'full_day'); assert.match(a.confirm.body.reason, /Ujjain/i);
    const d1 = new Date(a.confirm.body.from_date + 'T00:00:00Z'), d2 = new Date(a.confirm.body.to_date + 'T00:00:00Z'); assert.equal(d1.getUTCDate(), 5); assert.equal((d2 - d1) / 86400000, 1);
    const sent = ok(await api(who, a.confirm.method, a.confirm.path, a.confirm.body)); assert.ok(sent.id || sent.request_no);
    const c = ok(await api(who, 'POST', '/assistant/ask', { text: 'meri 5 tarikh wali leave cancel karo', lang: 'hi' }));
    assert.equal(c.intent, 'leave.cancel'); assert.match(c.confirm.path, /^\/me\/leave\/\d+\/cancel$/); ok(await api(who, 'POST', c.confirm.path, c.confirm.body));
  } else { assert.match(a.reply, /⚠️/); }
  const w = ok(await api(who, 'POST', '/assistant/ask', { text: 'kal ghar se kaam karunga', lang: 'hi' })); assert.equal(w.intent, 'leave.apply');
  if (w.confirm) assert.equal(w.confirm.body.request_kind, 'wfh');
  const en = ok(await api(who, 'POST', '/assistant/ask', { text: 'Shree english mein baat karo' })); assert.deepEqual(en.action, { type: 'set_lang', lang: 'en' }); assert.match(en.reply, /English/);
  const hi = ok(await api(who, 'POST', '/assistant/ask', { text: 'hindi mein bolo' })); assert.equal(hi.action.lang, 'hi');
  const bd = ok(await api(who, 'POST', '/assistant/ask', { text: 'aaj kisi ka birth day hai', lang: 'hi' })); assert.equal(bd.intent, 'birthday');
  const ex = ok(await api(who, 'POST', '/assistant/ask', { text: '500 rupaye petrol ka kharcha daalo', lang: 'hi' })); assert.equal(ex.intent, 'expense'); assert.equal(ex.confirm.body.submitted_amount, 500);
});
