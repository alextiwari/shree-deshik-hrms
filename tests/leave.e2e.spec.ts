/**
 * Phase 2 end-to-end: Modules 9, 10, 11, 12 + notifications + dashboard on a REAL PostgreSQL database.
 */
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://hrms:hrms@localhost:5432/sdi_hrms_test';
process.env.UPLOAD_DIR = '/tmp/sdi-test-storage';

import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { Client } from 'pg';
import { hash } from '@node-rs/argon2';
import { migrate } from '../backend/scripts/migrate';
import { AppModule } from '../backend/src/app.module';
import { configure } from '../backend/src/bootstrap';
import { addDays, localDate } from '../backend/src/common/time';
import { daysOfPeriod } from '../payroll-engine/src';

let app: INestApplication; let pg: Client;
const api = () => request(app.getHttpServer());
const T: Record<string, string> = {}; const E: Record<string, number> = {}; const U: Record<string, number> = {}; const L: Record<string, number> = {};
const as = (k: string) => ({ Authorization: `Bearer ${T[k]}` });
const today = localDate();
const prev = (() => { const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`); d.setUTCDate(0); return d.toISOString().slice(0, 7); })();
const wd = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
const prevWork = daysOfPeriod(prev).filter((d) => wd(d) !== 0);
const ist = (d: string, t: string) => new Date(`${d}T${t}:00+05:30`).toISOString();
let nextWork = addDays(today, 1); while (wd(nextWork) === 0) nextWork = addDays(nextWork, 1);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

async function person(key: string, name: string, role: string, dept: number | null, mgr: number | null) {
  const e = (await pg.query(`INSERT INTO employees (code, full_name, mobile, joining_date, department_id, reporting_manager_id, gross_salary)
    VALUES ('SDI-' || lpad(nextval('employee_code_seq')::text,4,'0'), $1, '98' || lpad((random()*1e8)::int::text, 8, '0'), '2024-01-01', $2, $3, 30000) RETURNING id`, [name, dept, mgr])).rows[0];
  const u = (await pg.query(`INSERT INTO users (employee_id, login, password_hash, role, must_change_password) VALUES ($1,$2,$3,$4,false) RETURNING id`, [e.id, key, await hash(`${key}#Pass2026`), role])).rows[0];
  E[key] = e.id; U[key] = u.id;
}

beforeAll(async () => {
  pg = new Client({ connectionString: process.env.DATABASE_URL }); await pg.connect();
  await pg.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(process.env.DATABASE_URL, `${__dirname}/../database/migrations`);
  await pg.query(`INSERT INTO company (id, name, tagline) VALUES (1,'Shree Deshik Infra','Your Future, Our Foundation')`);
  const dSite = (await pg.query(`INSERT INTO departments (name) VALUES ('Site Execution') RETURNING id`)).rows[0].id;
  const dSales = (await pg.query(`INSERT INTO departments (name) VALUES ('Sales') RETURNING id`)).rows[0].id;
  const dHr = (await pg.query(`INSERT INTO departments (name) VALUES ('HR') RETURNING id`)).rows[0].id;
  await person('owner', 'Rajesh Shah', 'super_admin', null, null);
  await person('hr', 'Anita Desai', 'hr_manager', dHr, E.owner);
  await person('acc', 'Mahesh Agarwal', 'accountant', null, E.owner);
  await person('vikram', 'Vikram Mehta', 'department_head', dSite, E.owner);
  await person('rahul', 'Rahul Patel', 'employee', dSite, E.vikram);
  await person('kiran', 'Kiran Rao', 'department_head', dSales, E.owner);
  await person('priya', 'Priya Joshi', 'employee', dSales, E.kiran);
  await pg.query('UPDATE departments SET head_employee_id=$1 WHERE id=$2', [E.vikram, dSite]);
  await pg.query('UPDATE departments SET head_employee_id=$1 WHERE id=$2', [E.kiran, dSales]);
  await pg.query('UPDATE company SET head_employee_id=$1', [E.owner]);
  const sh = (await pg.query(`INSERT INTO shifts (name, start_time, end_time, break_minutes, grace_minutes, weekly_offs) VALUES ('Office','09:00','18:00',60,15,'{0}') RETURNING id`)).rows[0].id;
  for (const k of Object.keys(E)) await pg.query(`INSERT INTO employee_shifts (employee_id, shift_id, effective_from) VALUES ($1,$2,$3)`, [E[k], sh, `${prev}-01`]);
  await pg.query(`INSERT INTO attendance_rules (rule_key, version, name, status, effective_from, daily_required_min, full_day_min, half_day_min, created_by, approved_by, approved_at)
    VALUES ('office',1,'Office Rule','approved','2024-01-01',480,480,240,$1,$2,now())`, [U.hr, U.owner]);
  await pg.query(`INSERT INTO rule_assignments (rule_key, scope_type, effective_from) VALUES ('office','company','2024-01-01')`);
  for (const k of ['rahul', 'priya', 'hr', 'acc', 'vikram', 'kiran']) for (const d of prevWork) await pg.query(`INSERT INTO attendance_records (employee_id, work_date, punch_in_at, punch_out_at) VALUES ($1,$2,$3,$4)`, [E[k], d, ist(d, '09:00'), ist(d, '18:00')]);
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = configure(mod.createNestApplication()); await app.init();
  for (const k of Object.keys(E)) T[k] = (await api().post('/api/v1/auth/login').send({ login: k, password: `${k}#Pass2026` }).expect(200)).body.accessToken;
});
afterAll(async () => { await app?.close(); await pg?.end(); });

describe('Module 10 – leave types & balances', () => {
  test('HR configures paid, unpaid, emergency, permission and WFH types', async () => {
    const t = async (b: any) => (await api().post('/api/v1/leave/types').set(as('hr')).send({ allowHalfDay: true, ...b }).expect(201)).body.id;
    L.EL = await t({ code: 'EL', name: 'Earned Leave', category: 'leave', isPaid: true, deductsBalance: true, annualQuota: 15 });
    L.CL = await t({ code: 'CL', name: 'Casual Leave', category: 'leave', isPaid: true, deductsBalance: true, annualQuota: 2 });
    L.UL = await t({ code: 'UL', name: 'Unpaid Leave', category: 'leave', isPaid: false, deductsBalance: false, annualQuota: 0, allowHourly: true });
    L.EML = await t({ code: 'EML', name: 'Emergency Leave', category: 'leave', isPaid: true, isEmergency: true, deductsBalance: true, annualQuota: 3 });
    L.MED = await t({ code: 'MED', name: 'Medical Leave', category: 'leave', isPaid: true, deductsBalance: true, annualQuota: 6, requiresDocument: true });
    L.LATE = await t({ code: 'LATE', name: 'Late Coming Permission', category: 'permission', permissionKind: 'late_coming', isPaid: true, deductsBalance: false, annualQuota: 0, allowHourly: true });
    L.WFH = await t({ code: 'WFH', name: 'Work From Home', category: 'wfh', isPaid: true, deductsBalance: false, annualQuota: 0 });
    await api().post('/api/v1/leave/types').set(as('hr')).send({ code: 'BAD', name: 'Bad', category: 'permission', isPaid: true, deductsBalance: false, annualQuota: 0 }).expect(400);
    await api().post('/api/v1/leave/types').set(as('rahul')).send({ code: 'NO', name: 'No', category: 'leave', isPaid: true, deductsBalance: true, annualQuota: 1 }).expect(403);
  });
  test('balances start from the yearly quota', async () => {
    const b = (await api().get('/api/v1/leave/balances').set(as('priya')).expect(200)).body;
    expect(b.find((x: any) => x.code === 'EL').available).toBe(15);
  });
});

describe('Module 11 – configurable workflows', () => {
  test('default sequential, department-specific parallel, emergency any-one, permission single-level', async () => {
    const w = (b: any) => api().post('/api/v1/leave/workflows').set(as('hr')).send({ scopeType: 'default', isEmergency: false, allowDirectAdmin: true, notifyRoles: ['hr_manager'], priority: 0, isActive: true, ...b }).expect(201);
    await w({ name: 'Default: Manager → HR', steps: [{ stepOrder: 1, approverType: 'reporting_manager', parallelRule: 'all', isFinalAuthority: false }, { stepOrder: 2, approverType: 'hr_manager', parallelRule: 'any', isFinalAuthority: true }] });
    const site = (await pg.query(`SELECT id FROM departments WHERE name='Site Execution'`)).rows[0].id;
    await w({ name: 'Site: Manager → (Dept head ∥ HR)', scopeType: 'department', scopeId: site, notifyRoles: ['hr_manager', 'accountant'], steps: [{ stepOrder: 1, approverType: 'reporting_manager', parallelRule: 'all', isFinalAuthority: false },
      { stepOrder: 2, approverType: 'department_head', parallelRule: 'all', isFinalAuthority: false }, { stepOrder: 2, approverType: 'hr_manager', parallelRule: 'all', isFinalAuthority: false }] });
    await w({ name: 'Emergency: any one', isEmergency: true, priority: 100, steps: [{ stepOrder: 1, approverType: 'reporting_manager', parallelRule: 'any', isFinalAuthority: true }, { stepOrder: 1, approverType: 'hr_manager', parallelRule: 'any', isFinalAuthority: true }, { stepOrder: 1, approverType: 'company_head', parallelRule: 'any', isFinalAuthority: true }] });
    await w({ name: 'Permissions: Manager', leaveTypeIds: [L.LATE], priority: 10, steps: [{ stepOrder: 1, approverType: 'reporting_manager', parallelRule: 'any', isFinalAuthority: true }] });
    await api().post('/api/v1/leave/workflows').set(as('hr')).send({ name: 'x', scopeType: 'default', isEmergency: false, allowDirectAdmin: true, notifyRoles: [], priority: 0, isActive: true, steps: [] }).expect(400);
  });
});

describe('Module 11 – applying and approving', () => {
  let id: number;
  test('half-day request routes to manager first; HR notified only; self-approval blocked', async () => {
    const r = (await api().post('/api/v1/leave/requests').set(as('priya')).send({ leaveTypeId: L.CL, durationType: 'half_day', halfDaySession: 'second_half', startDate: nextWork, reason: 'Bank work' }).expect(201)).body;
    id = r.id; expect(r.request_no).toMatch(/^LV-/); expect(r.total_days).toBe(0.5);
    expect(r.approvals.map((a: any) => [a.step_order, a.approver_name])).toEqual([[1, 'Kiran Rao'], [2, 'Anita Desai']]);
    const hrN = (await api().get('/api/v1/notifications').set(as('hr')).expect(200)).body.find((n: any) => n.ref_id === id);
    expect(hrN.is_approval_request).toBe(false);
    await api().post(`/api/v1/leave/requests/${id}/approve`).set(as('hr')).send({}).expect(403);
    await api().post(`/api/v1/leave/requests/${id}/approve`).set(as('priya')).send({}).expect(403);
  });
  test('balance is reserved; overlapping request blocked', async () => {
    expect((await api().get('/api/v1/leave/balances').set(as('priya')).expect(200)).body.find((x: any) => x.code === 'CL')).toMatchObject({ pending: 0.5, available: 1.5 });
    await api().post('/api/v1/leave/requests').set(as('priya')).send({ leaveTypeId: L.EL, durationType: 'full_day', startDate: nextWork, reason: 'Clash' }).expect(400);
  });
  test('sequential: manager → HR; rejection needs a reason; employee told who decided', async () => {
    expect((await api().post(`/api/v1/leave/requests/${id}/approve`).set(as('kiran')).send({ comment: 'OK' }).expect(200)).body.status).toBe('in_review');
    await api().post(`/api/v1/leave/requests/${id}/reject`).set(as('hr')).send({}).expect(400);
    const r = (await api().post(`/api/v1/leave/requests/${id}/approve`).set(as('hr')).send({ comment: 'Approved' }).expect(200)).body;
    expect(r.status).toBe('approved'); expect(r.decided_by_name).toBe('Anita Desai'); expect(r.paid_days).toBe(0.5);
    const n = (await api().get('/api/v1/notifications').set(as('priya')).expect(200)).body;
    expect(n.some((x: any) => /APPROVED/.test(x.title) && /Anita Desai/.test(x.body))).toBe(true);
  });
  test('parallel stage needs every approver; a person appears only once', async () => {
    const r = (await api().post('/api/v1/leave/requests').set(as('rahul')).send({ leaveTypeId: L.EL, durationType: 'multi_day', startDate: prevWork[3], endDate: prevWork[4], reason: 'Family function' }).expect(201)).body;
    L.rahulLeave = r.id; L.rahulDays = 2;
    expect(r.approvals.map((a: any) => a.approver_name)).toEqual(['Vikram Mehta', 'Anita Desai']); // Vikram is manager AND department head – listed once
    await api().post(`/api/v1/leave/requests/${r.id}/approve`).set(as('vikram')).send({}).expect(200);
    expect((await api().post(`/api/v1/leave/requests/${r.id}/approve`).set(as('hr')).send({}).expect(200)).body.status).toBe('approved');
  });
  test('emergency: only a date, everyone alerted, any one approver decides', async () => {
    const r = (await api().post('/api/v1/leave/emergency').set(as('rahul')).send({ startDate: nextWork }).expect(201)).body;
    expect(r.request_no).toMatch(/^EM-/); expect(r.is_emergency).toBe(true); expect(r.approvals).toHaveLength(3);
    for (const k of ['vikram', 'hr', 'owner']) expect((await api().get('/api/v1/notifications?unread=true').set(as(k)).expect(200)).body.some((n: any) => n.ref_id === r.id && n.is_approval_request)).toBe(true);
    expect((await api().post(`/api/v1/leave/requests/${r.id}/approve`).set(as('owner')).send({ comment: 'Go' }).expect(200)).body.status).toBe('approved');
  });
  test('Super Admin direct decision is recorded as an override', async () => {
    const r = (await api().post('/api/v1/leave/requests').set(as('priya')).send({ leaveTypeId: L.EL, durationType: 'full_day', startDate: addDays(nextWork, 14), reason: 'Personal' }).expect(201)).body;
    const out = (await api().post(`/api/v1/leave/requests/${r.id}/approve`).set(as('owner')).send({ override: true, comment: 'Direct' }).expect(200)).body;
    expect(out.status).toBe('approved'); expect(out.approvals.some((a: any) => a.is_override)).toBe(true);
  });
  test('cancel releases the reserved balance', async () => {
    const before = (await api().get('/api/v1/leave/balances').set(as('rahul')).expect(200)).body.find((x: any) => x.code === 'EL');
    const r = (await api().post('/api/v1/leave/requests').set(as('rahul')).send({ leaveTypeId: L.EL, durationType: 'multi_day', startDate: addDays(nextWork, 20), endDate: addDays(nextWork, 22), reason: 'Trip' }).expect(201)).body;
    await api().post(`/api/v1/leave/requests/${r.id}/cancel`).set(as('rahul')).send({ reason: 'Plan changed' }).expect(200);
    expect((await api().get('/api/v1/leave/balances').set(as('rahul')).expect(200)).body.find((x: any) => x.code === 'EL').available).toBe(before.available);
  });
  test('documents: required type flags missing papers; file visible to approver only', async () => {
    const r = (await api().post('/api/v1/leave/requests').set(as('rahul')).field('leaveTypeId', String(L.MED)).field('durationType', 'full_day').field('startDate', addDays(nextWork, 30)).field('reason', 'Surgery')
      .attach('documents', PDF, { filename: 'certificate.pdf', contentType: 'application/pdf' }).expect(201)).body;
    expect(r.documentation_pending).toBe(false);
    const fid = r.attachments[0].id;
    await api().get(`/api/v1/leave/files/${fid}`).set(as('vikram')).expect(200);
    await api().get(`/api/v1/leave/files/${fid}`).set(as('priya')).expect(403);
  });
});

describe('Module 12 – leave in attendance & payroll', () => {
  test('approved leave shows as Leave, never Absent, and is paid', async () => {
    await pg.query('DELETE FROM attendance_records WHERE employee_id=$1 AND work_date = ANY($2)', [E.rahul, [prevWork[3], prevWork[4]]]);
    const cal = (await api().get(`/api/v1/attendance/calendar?employeeId=${E.rahul}&month=${prev}`).set(as('vikram')).expect(200)).body;
    expect(cal.days.find((d: any) => d.date === prevWork[3]).status).toBe('leave');
    expect(cal.days.find((d: any) => d.date === prevWork[4]).status).toBe('leave');
    const pay = (await api().get(`/api/v1/payroll/preview?employeeId=${E.rahul}&period=${prev}`).set(as('acc')).expect(200)).body.pay;
    expect(pay.deductions).toBe(0);
  });
  test('unpaid leave is deducted with its reason; pending leave is never deducted', async () => {
    await pg.query('DELETE FROM attendance_records WHERE employee_id=$1 AND work_date = ANY($2)', [E.priya, [prevWork[6], prevWork[8]]]);
    const ul = (await api().post('/api/v1/leave/requests').set(as('priya')).send({ leaveTypeId: L.UL, durationType: 'full_day', startDate: prevWork[6], reason: 'Personal work' }).expect(201)).body;
    await api().post(`/api/v1/leave/requests/${ul.id}/approve`).set(as('kiran')).send({}).expect(200);
    await api().post(`/api/v1/leave/requests/${ul.id}/approve`).set(as('hr')).send({}).expect(200);
    await api().post('/api/v1/leave/requests').set(as('priya')).send({ leaveTypeId: L.EL, durationType: 'full_day', startDate: prevWork[8], reason: 'Pending one' }).expect(201);
    const p = (await api().get(`/api/v1/payroll/preview?employeeId=${E.priya}&period=${prev}`).set(as('acc')).expect(200)).body;
    expect(p.pay.lines.map((l: any) => l.code)).toEqual(['unpaid_leave']);
    expect(p.days.find((d: any) => d.date === prevWork[8]).status).toBe('leave_pending');
    expect(p.warnings.join(' ')).toMatch(/pending/);
  });
  test('balance exhausted → extra days become unpaid (policy: LOP when balance runs out)', async () => {
    await pg.query('DELETE FROM attendance_records WHERE employee_id=$1 AND work_date = ANY($2)', [E.rahul, [prevWork[10], prevWork[11], prevWork[12]]]);
    const r = (await api().post('/api/v1/leave/requests').set(as('rahul')).send({ leaveTypeId: L.CL, durationType: 'multi_day', startDate: prevWork[10], endDate: prevWork[12], reason: 'Village' }).expect(201)).body;
    await api().post(`/api/v1/leave/requests/${r.id}/approve`).set(as('vikram')).send({}).expect(200);
    const out = (await api().post(`/api/v1/leave/requests/${r.id}/approve`).set(as('hr')).send({}).expect(200)).body;
    expect([out.paid_days, out.unpaid_days]).toEqual([2, out.total_days - 2]);
    const n = (await api().get('/api/v1/notifications').set(as('rahul')).expect(200)).body;
    expect(n.some((x: any) => /unpaid as per policy/.test(x.body))).toBe(true);
  });
  test('approved work from home counts as a paid working day', async () => {
    await pg.query('DELETE FROM attendance_records WHERE employee_id=$1 AND work_date=$2', [E.acc, prevWork[2]]);
    const r = (await api().post('/api/v1/leave/requests').set(as('acc')).send({ leaveTypeId: L.WFH, durationType: 'full_day', startDate: prevWork[2], reason: 'Audit files at home' }).expect(201)).body;
    await api().post(`/api/v1/leave/requests/${r.id}/approve`).set(as('owner')).send({}).expect(200);
    await api().post(`/api/v1/leave/requests/${r.id}/approve`).set(as('hr')).send({}).expect(200);
    const p = (await api().get(`/api/v1/payroll/preview?employeeId=${E.acc}&period=${prev}`).set(as('hr')).expect(200)).body;
    expect(p.days.find((d: any) => d.date === prevWork[2]).status).toBe('wfh'); expect(p.pay.deductions).toBe(0);
  });
  test('advance late-coming permission is matched with the actual punch', async () => {
    const nowMin = (() => { const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()).split(':').map(Number); return p[0] * 60 + p[1]; })();
    const endM = Math.min(1439, nowMin + 60); const startM = Math.max(0, endM - 180);
    const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    const r = (await api().post('/api/v1/leave/requests').set(as('rahul')).send({ leaveTypeId: L.LATE, startDate: today, startTime: hhmm(startM), endTime: hhmm(endM), reason: 'Hospital visit' }).expect(201)).body;
    expect(r.request_no).toMatch(/^PR-/); expect(r.approvals.map((a: any) => a.approver_name)).toEqual(['Vikram Mehta']);
    const ok = (await api().post(`/api/v1/leave/requests/${r.id}/approve`).set(as('vikram')).send({}).expect(200)).body;
    expect(ok.permission.compliance).toBe('pending');
    await api().post('/api/v1/me/gps-consent').set(as('rahul')).send({ consent: true }).expect(201);
    await api().post('/api/v1/attendance/punch-in').set(as('rahul')).send({ lat: 20.3795, lng: 72.9218, accuracyM: 10 }).expect(200);
    expect((await api().get(`/api/v1/leave/requests/${r.id}`).set(as('rahul')).expect(200)).body.permission.compliance).toBe('within_window');
    await api().post('/api/v1/leave/requests').set(as('rahul')).send({ leaveTypeId: L.LATE, startDate: prevWork[0], startTime: '09:00', endTime: '10:00', reason: 'too late' }).expect(400);
  });
});

describe('Module 9 – payslips & locking', () => {
  test('finalise payroll, then employee downloads a real PDF payslip', async () => {
    await pg.query(`UPDATE leave_requests SET status='cancelled' WHERE status IN ('pending','in_review') AND start_date < $1`, [`${today.slice(0, 7)}-01`]);
    await pg.query(`DELETE FROM leave_request_days WHERE request_id IN (SELECT id FROM leave_requests WHERE status='cancelled')`);
    await api().post('/api/v1/payroll/runs').set(as('acc')).send({ period: prev }).expect(200);
    await api().post(`/api/v1/payroll/runs/${prev}/approve`).set(as('hr')).expect(200);
    await api().get(`/api/v1/me/payslips/${prev}/pdf`).set(as('priya')).expect(404);   // not locked yet
    await api().post(`/api/v1/payroll/runs/${prev}/lock`).set(as('owner')).send({ acknowledgeWarnings: true, reason: 'Reviewed' }).expect(200);
    const pdf = await api().get(`/api/v1/me/payslips/${prev}/pdf`).set(as('priya')).buffer(true).parse((res, cb) => { const ch: Buffer[] = []; res.on('data', (c: Buffer) => ch.push(c)); res.on('end', () => cb(null, Buffer.concat(ch))); }).expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf'); expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF'); expect((pdf.body as Buffer).length).toBeGreaterThan(1500);
    await api().get(`/api/v1/payroll/runs/${prev}/payslips/${E.priya}/pdf`).set(as('acc')).expect(200);
    await api().get(`/api/v1/payroll/runs/${prev}/payslips/${E.priya}/pdf`).set(as('rahul')).expect(403);
  });
  test('no leave changes inside a locked month', async () => {
    await api().post('/api/v1/leave/requests').set(as('priya')).send({ leaveTypeId: L.EL, durationType: 'full_day', startDate: prevWork[15], reason: 'late entry' }).expect(400);
    await api().post(`/api/v1/leave/requests/${L.rahulLeave}/cancel`).set(as('hr')).send({ reason: 'revoke' }).expect(400);
  });
});

describe('Notifications & dashboard', () => {
  test('unread count, mark read, device registration', async () => {
    expect((await api().get('/api/v1/notifications/count').set(as('priya')).expect(200)).body.unread).toBeGreaterThan(0);
    await api().post('/api/v1/notifications/read-all').set(as('priya')).expect(200);
    expect((await api().get('/api/v1/notifications/count').set(as('priya')).expect(200)).body.unread).toBe(0);
    await api().post('/api/v1/notifications/devices').set(as('priya')).send({ token: 'test-fcm-token-0123456789abcdef', platform: 'android' }).expect(200);
  });
  test('dashboard KPIs; leave calendar; employees cannot see admin dashboard', async () => {
    const d = (await api().get('/api/v1/dashboard/summary').set(as('owner')).expect(200)).body;
    expect(d.total).toBe(7); expect(d.present).toBeGreaterThanOrEqual(1); expect(d.week).toHaveLength(7);
    await api().get('/api/v1/dashboard/summary').set(as('rahul')).expect(403);
    const cal = (await api().get(`/api/v1/leave/calendar?month=${prev}`).set(as('hr')).expect(200)).body;
    expect(cal.requests.length).toBeGreaterThan(2);
    const mine = (await api().get(`/api/v1/leave/calendar?month=${prev}`).set(as('priya')).expect(200)).body;
    expect(mine.requests.every((r: any) => r.employee_id === E.priya)).toBe(true);
  });
  test('audit log readable by HR, not by accountant', async () => {
    expect((await api().get('/api/v1/audit?entity=leave_request').set(as('hr')).expect(200)).body.length).toBeGreaterThan(5);
    await api().get('/api/v1/audit').set(as('acc')).expect(403);
  });
});
