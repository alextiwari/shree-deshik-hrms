/**
 * End-to-end API tests on a REAL PostgreSQL database (fresh schema each run).
 *   TEST_DATABASE_URL=postgres://… npm test   (from /backend)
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
import { localDate } from '../backend/src/common/time';
import { daysOfPeriod } from '../payroll-engine/src';

let app: INestApplication; let pg: Client;
const api = () => request(app.getHttpServer());
const T: Record<string, string> = {};
const ID: Record<string, number> = {};
const as = (who: string) => ({ Authorization: `Bearer ${T[who]}` });
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
const today = localDate();
const prev = (() => { const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`); d.setUTCDate(0); return d.toISOString().slice(0, 7); })();
const prevDays = daysOfPeriod(prev);
const wd = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
const ist = (d: string, t: string) => new Date(`${d}T${t}:00+05:30`).toISOString();

beforeAll(async () => {
  pg = new Client({ connectionString: process.env.DATABASE_URL }); await pg.connect();
  await pg.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(process.env.DATABASE_URL, `${__dirname}/../database/migrations`);
  // first Super Admin exactly as scripts/create-admin.ts does (no default password)
  await pg.query(`INSERT INTO company (id, name, tagline) VALUES (1,'Shree Deshik Infra','Your Future, Our Foundation')`);
  const e = (await pg.query(`INSERT INTO employees (code, full_name, mobile, joining_date) VALUES ('SDI-' || lpad(nextval('employee_code_seq')::text,4,'0'),'Owner (test)','9800000000','2024-01-01') RETURNING id`)).rows[0];
  await pg.query(`INSERT INTO users (employee_id, login, password_hash, role, must_change_password) VALUES ($1,'owner',$2,'super_admin',false)`, [e.id, await hash('Owner#Pass2026')]);
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = configure(mod.createNestApplication()); await app.init();
});
afterAll(async () => { await app?.close(); await pg?.end(); });

describe('Security & authentication', () => {
  test('health is public, everything else needs login', async () => {
    await api().get('/api/v1/health').expect(200);
    await api().get('/api/v1/employees').expect(401);
  });
  test('Super Admin logs in; wrong password rejected', async () => {
    await api().post('/api/v1/auth/login').send({ login: 'owner', password: 'wrong-password1' }).expect(401);
    const r = await api().post('/api/v1/auth/login').send({ login: 'owner', password: 'Owner#Pass2026' }).expect(200);
    T.sa = r.body.accessToken; expect(r.body.user.role).toBe('super_admin');
  });
  test('account locks after 5 failed attempts', async () => {
    const e = (await pg.query(`INSERT INTO employees (code, full_name, mobile, joining_date) VALUES ('SDI-9999','Lock Test','9800000099','2024-01-01') RETURNING id`)).rows[0];
    await pg.query(`INSERT INTO users (employee_id, login, password_hash, role) VALUES ($1,'locktest',$2,'employee')`, [e.id, await hash('Right#Pass2026')]);
    for (let i = 0; i < 5; i++) await api().post('/api/v1/auth/login').send({ login: 'locktest', password: `bad${i}xxxxxxx` }).expect(401);
    const r = await api().post('/api/v1/auth/login').send({ login: 'locktest', password: 'Right#Pass2026' }).expect(401);
    expect(r.body.message).toMatch(/locked/);
  });
  test('audit log is append-only in the database', async () => {
    await expect(pg.query('UPDATE audit_logs SET action=$1', ['x'])).rejects.toThrow(/append-only/);
  });
});

describe('Organisation (Module 2) & Projects/Sites (Module 3)', () => {
  test('departments, designations, duplicates rejected', async () => {
    for (const n of ['Management', 'HR & Admin', 'Accounts', 'Site Execution', 'Sales & CRM']) ID[`d_${n}`] = (await api().post('/api/v1/departments').set(as('sa')).send({ name: n }).expect(201)).body.id;
    await api().post('/api/v1/departments').set(as('sa')).send({ name: 'Accounts' }).expect(400);
    for (const n of ['Director', 'HR Manager', 'Accountant', 'Site Manager', 'Site Engineer', 'Office Assistant']) ID[`g_${n}`] = (await api().post('/api/v1/designations').set(as('sa')).send({ name: n }).expect(201)).body.id;
  });
  test('project and geofenced site; invalid coordinates rejected', async () => {
    ID.project = (await api().post('/api/v1/projects').set(as('sa')).send({ code: 'AV', name: 'Ayodhya Villa', location: 'Vapi', projectType: 'Residential' }).expect(201)).body.id;
    ID.site = (await api().post('/api/v1/sites').set(as('sa')).send({ projectId: ID.project, name: 'Ayodhya Villa – Main Gate', latitude: 20.3795, longitude: 72.9218, radiusM: 200 }).expect(201)).body.id;
    ID.office = (await api().post('/api/v1/sites').set(as('sa')).send({ name: 'Head Office – Vapi', latitude: 20.372, longitude: 72.905, radiusM: 120 }).expect(201)).body.id;
    await api().post('/api/v1/sites').set(as('sa')).send({ name: 'Bad', latitude: 120, longitude: 72, radiusM: 100 }).expect(400);
  });
});

describe('Employees (Module 1) & users (Module 24)', () => {
  const mk = (o: any) => ({ joiningDate: '2025-04-01', employmentType: 'Permanent', ...o });
  test('automatic IDs, encrypted bank account, validation', async () => {
    const hr = await api().post('/api/v1/employees').set(as('sa')).send(mk({ fullName: 'Anita Desai', mobile: '9811111111', departmentId: ID['d_HR & Admin'], designationId: ID['g_HR Manager'], grossSalary: 60000, bankAccount: '123456789012', ifsc: 'BARB0VAPIXX', pan: 'ABCDE1234F' })).expect(201);
    expect(hr.body.code).toMatch(/^SDI-\d{4}$/); expect(hr.body.bank_account).toMatch(/^X+9012$/); expect(hr.body.bank_account_enc).toBeUndefined();
    ID.hr = hr.body.id;
    const raw = (await pg.query('SELECT bank_account_enc FROM employees WHERE id=$1', [ID.hr])).rows[0].bank_account_enc;
    expect(raw).not.toContain('123456789012');
    await api().post('/api/v1/employees').set(as('sa')).send(mk({ fullName: 'X', mobile: '12' })).expect(400);
    await api().post('/api/v1/employees').set(as('sa')).send(mk({ fullName: 'Bad IFSC', mobile: '9811111112', ifsc: 'bad' })).expect(400);
  });
  test('create team with reporting lines; circular hierarchy blocked', async () => {
    ID.acc = (await api().post('/api/v1/employees').set(as('sa')).send(mk({ fullName: 'Mahesh Agarwal', mobile: '9822222222', departmentId: ID.d_Accounts, designationId: ID.g_Accountant, grossSalary: 52000 })).expect(201)).body.id;
    ID.sm = (await api().post('/api/v1/employees').set(as('sa')).send(mk({ fullName: 'Nilesh Bhatt', mobile: '9833333333', departmentId: ID['d_Site Execution'], designationId: ID['g_Site Manager'], projectId: ID.project, siteId: ID.site, grossSalary: 65000 })).expect(201)).body.id;
    ID.eng = (await api().post('/api/v1/employees').set(as('sa')).send(mk({ fullName: 'Rahul Patel', mobile: '9844444444', departmentId: ID['d_Site Execution'], designationId: ID['g_Site Engineer'], reportingManagerId: ID.sm, projectId: ID.project, siteId: ID.site, grossSalary: 31000 })).expect(201)).body.id;
    ID.pt = (await api().post('/api/v1/employees').set(as('sa')).send(mk({ fullName: 'Kavita Rathod', mobile: '9855555555', departmentId: ID['d_HR & Admin'], designationId: ID['g_Office Assistant'], reportingManagerId: ID.hr, employmentType: 'Part-time', siteId: ID.office, grossSalary: 15000 })).expect(201)).body.id;
    const cur = (await api().get(`/api/v1/employees/${ID.sm}`).set(as('sa')).expect(200)).body;
    await api().patch(`/api/v1/employees/${ID.sm}`).set(as('sa')).send(mk({ fullName: cur.full_name, mobile: cur.mobile, reportingManagerId: ID.eng, departmentId: cur.department_id, projectId: ID.project, siteId: ID.site, grossSalary: 65000 })).expect(400);
  });
  test('transfer history recorded when organisation changes', async () => {
    const cur = (await api().get(`/api/v1/employees/${ID.eng}`).set(as('sa')).expect(200)).body;
    await api().patch(`/api/v1/employees/${ID.eng}`).set(as('sa')).send(mk({ fullName: cur.full_name, mobile: cur.mobile, departmentId: cur.department_id, designationId: cur.designation_id, reportingManagerId: ID.sm, projectId: ID.project, siteId: ID.office, grossSalary: 31000, transferReason: 'Temporary office duty' })).expect(200);
    const back = (await api().get(`/api/v1/employees/${ID.eng}`).set(as('sa')).expect(200)).body;
    expect(back.transfers[0].changes.siteId).toEqual([ID.site, ID.office]);
    await api().patch(`/api/v1/employees/${ID.eng}`).set(as('sa')).send(mk({ fullName: cur.full_name, mobile: cur.mobile, departmentId: cur.department_id, designationId: cur.designation_id, reportingManagerId: ID.sm, projectId: ID.project, siteId: ID.site, grossSalary: 31000 })).expect(200);
  });
  test('bulk import is all-or-nothing', async () => {
    const before = (await pg.query('SELECT count(*)::int n FROM employees')).rows[0].n;
    await api().post('/api/v1/employees/import').set(as('sa')).send({ rows: [mk({ fullName: 'Import One', mobile: '9866666661' }), mk({ fullName: 'Import Two', mobile: 'bad' })] }).expect(400);
    expect((await pg.query('SELECT count(*)::int n FROM employees')).rows[0].n).toBe(before);
    const ok = await api().post('/api/v1/employees/import').set(as('sa')).send({ rows: [mk({ fullName: 'Import One', mobile: '9866666661' }), mk({ fullName: 'Import Two', mobile: '9866666662' })] }).expect(201);
    expect(ok.body.imported).toBe(2);
  });
  test('user accounts per role; first login must change password', async () => {
    const mkUser = async (key: string, employeeId: number, role: string) => {
      const cr = await api().post('/api/v1/users').set(as('sa')).send({ employeeId, login: key, role, initialPassword: 'Temp#Pass2026' });
      if (cr.status !== 201) throw new Error(JSON.stringify(cr.body));
      const r = await api().post('/api/v1/auth/login').send({ login: key, password: 'Temp#Pass2026' }).expect(200);
      expect(r.body.mustChangePassword).toBe(true);
      T[key] = r.body.accessToken;
      await api().post('/api/v1/auth/change-password').set(as(key)).send({ current: 'Temp#Pass2026', next: `${key}#Secure2026` }).expect(200);
    };
    await mkUser('hr', ID.hr, 'hr_manager'); await mkUser('acc', ID.acc, 'accountant'); await mkUser('sm', ID.sm, 'site_manager');
    await mkUser('eng', ID.eng, 'employee'); await mkUser('pt', ID.pt, 'employee');
    await api().post('/api/v1/users').set(as('sa')).send({ employeeId: ID.eng, login: 'dup', role: 'employee', initialPassword: 'Temp#Pass2026' }).expect(400);
    await api().post('/api/v1/users').set(as('sa')).send({ employeeId: ID.acc, login: 'weak', role: 'employee', initialPassword: 'short' }).expect(400);
  });
  test('role permissions: salary hidden from site manager, employee blocked from admin APIs', async () => {
    const list = (await api().get('/api/v1/employees').set(as('sm')).expect(200)).body.rows;
    expect(list.find((x: any) => x.id === ID.eng).gross_salary).toBeUndefined();
    expect((await api().get('/api/v1/employees').set(as('acc')).expect(200)).body.rows.find((x: any) => x.id === ID.eng).gross_salary).toBe(31000);
    await api().get('/api/v1/employees').set(as('eng')).expect(403);
    await api().post('/api/v1/employees').set(as('acc')).send(mk({ fullName: 'Nope', mobile: '9877777777' })).expect(403);
    await api().post('/api/v1/users').set(as('hr')).send({ employeeId: ID.acc, login: 'x', role: 'super_admin', initialPassword: 'Temp#Pass2026' }).expect(403);
  });
  test('self-service: employee edits allowed fields only', async () => {
    await api().patch('/api/v1/me/profile').set(as('eng')).send({ emergencyContact: 'Father 98250 00000' }).expect(200);
    await api().patch('/api/v1/me/profile').set(as('eng')).send({ grossSalary: 99999 }).expect(400);
    expect((await api().get('/api/v1/me/profile').set(as('eng')).expect(200)).body.gross_salary).toBe(31000);
  });
  test('CSV export escapes spreadsheet formulas', async () => {
    await api().post('/api/v1/employees').set(as('sa')).send(mk({ fullName: '=HYPERLINK("x")', mobile: '9888888888' })).expect(201);
    const csv = (await api().get('/api/v1/employees/export.csv').set(as('hr')).expect(200)).text;
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe('Shifts & roster (Module 6) – employee-specific hours', () => {
  test('create office, site, part-time and night shifts; invalid break rejected', async () => {
    const s = async (b: any) => (await api().post('/api/v1/shifts').set(as('hr')).send(b).expect(201)).body.id;
    ID.sOffice = await s({ name: 'General Office', shiftType: 'General', startTime: '10:00', endTime: '19:00', breakMinutes: 60, graceMinutes: 15, weeklyOffs: [0] });
    ID.sSite = await s({ name: 'Site Morning', shiftType: 'Morning', startTime: '08:30', endTime: '17:30', breakMinutes: 45, graceMinutes: 10, weeklyOffs: [0] });
    ID.sPart = await s({ name: 'Part-time Morning', shiftType: 'Custom', startTime: '09:00', endTime: '13:00', breakMinutes: 0, graceMinutes: 10, weeklyOffs: [0, 6] });
    ID.sNight = await s({ name: 'Night Security', shiftType: 'Night', startTime: '21:00', endTime: '07:00', breakMinutes: 30, graceMinutes: 10, weeklyOffs: [3] });
    await api().post('/api/v1/shifts').set(as('hr')).send({ name: 'Bad', shiftType: 'Custom', startTime: '09:00', endTime: '10:00', breakMinutes: 90, graceMinutes: 0, weeklyOffs: [] }).expect(400);
    await api().post('/api/v1/shifts').set(as('acc')).send({ name: 'Nope', shiftType: 'Custom', startTime: '09:00', endTime: '10:00', breakMinutes: 0, graceMinutes: 0, weeklyOffs: [] }).expect(403);
  });
  test('assign shifts with effective dates; roster shows them', async () => {
    const from = `${prev}-01`;
    await api().post('/api/v1/shifts/assign').set(as('hr')).send({ employeeIds: [ID.hr, ID.acc], shiftId: ID.sOffice, effectiveFrom: from }).expect(201);
    await api().post('/api/v1/shifts/assign').set(as('hr')).send({ employeeIds: [ID.sm, ID.eng], shiftId: ID.sSite, effectiveFrom: from }).expect(201);
    await api().post('/api/v1/shifts/assign').set(as('hr')).send({ employeeIds: [ID.pt], shiftId: ID.sPart, effectiveFrom: from }).expect(201);
    const roster = (await api().get(`/api/v1/roster?from=${today}&days=3`).set(as('sm')).expect(200)).body;
    expect(roster.map((r: any) => r.employee.id)).toEqual([ID.eng]); // site manager sees only his team
    expect(roster[0].days[0].shift.start).toBe('08:30');
  });
});

describe('Rules engine (Module 7) – versions, approval, preview', () => {
  const office = { name: 'Office Staff Rule', effectiveFrom: '2024-01-01', dailyRequiredMin: 480, fullDayMin: 480, halfDayMin: 240, lateFreePerMonth: 3, latePenaltyType: 'half_day', perDayBasis: 'calendar' };
  test('HR drafts and submits; HR cannot approve; Super Admin approves', async () => {
    const r = await api().post('/api/v1/rules').set(as('hr')).send({ ruleKey: 'office', ...office }).expect(201);
    ID.ruleOffice = r.body.id; expect(r.body.status).toBe('draft');
    await api().post('/api/v1/rules').set(as('hr')).send({ ruleKey: 'bad', ...office, halfDayMin: 600 }).expect(400);
    await api().post(`/api/v1/rules/${ID.ruleOffice}/submit`).set(as('hr')).expect(200);
    await api().post(`/api/v1/rules/${ID.ruleOffice}/approve`).set(as('hr')).expect(403);
    expect((await api().post(`/api/v1/rules/${ID.ruleOffice}/approve`).set(as('sa')).expect(200)).body.status).toBe('approved');
  });
  test('maker-checker: Super Admin cannot approve own rule', async () => {
    const r = await api().post('/api/v1/rules').set(as('sa')).send({ ruleKey: 'site', name: 'Site Rule', effectiveFrom: '2024-01-01', dailyRequiredMin: 495, fullDayMin: 450, halfDayMin: 240, overtimeEnabled: true, overtimeAfterMin: 540, overtimeRate: 1.5, lateFreePerMonth: 4, latePenaltyType: 'fixed_amount', latePenaltyAmount: 150 }).expect(201);
    ID.ruleSite = r.body.id;
    await api().post(`/api/v1/rules/${ID.ruleSite}/submit`).set(as('sa')).expect(200);
    await api().post(`/api/v1/rules/${ID.ruleSite}/approve`).set(as('sa')).expect(403);
    await pg.query(`UPDATE attendance_rules SET created_by=(SELECT id FROM users WHERE login='hr') WHERE id=$1`, [ID.ruleSite]); // re-attribute for the rest of the test
    await api().post(`/api/v1/rules/${ID.ruleSite}/approve`).set(as('sa')).expect(200);
  });
  test('part-time 4-hour rule and scoped assignments (company / department / employee)', async () => {
    const r = await api().post('/api/v1/rules').set(as('hr')).send({ ruleKey: 'part-time', name: 'Part-time 4h', effectiveFrom: '2024-01-01', dailyRequiredMin: 240, fullDayMin: 225, halfDayMin: 120 }).expect(201);
    await api().post(`/api/v1/rules/${r.body.id}/submit`).set(as('hr')).expect(200);
    await api().post(`/api/v1/rules/${r.body.id}/approve`).set(as('sa')).expect(200);
    await api().post('/api/v1/rules/assignments').set(as('hr')).send({ ruleKey: 'office', scopeType: 'company', effectiveFrom: '2024-01-01' }).expect(201);
    await api().post('/api/v1/rules/assignments').set(as('hr')).send({ ruleKey: 'site', scopeType: 'department', scopeId: ID['d_Site Execution'], effectiveFrom: '2024-01-01' }).expect(201);
    await api().post('/api/v1/rules/assignments').set(as('hr')).send({ ruleKey: 'part-time', scopeType: 'employee', scopeId: ID.pt, effectiveFrom: '2024-01-01' }).expect(201);
    expect((await api().get(`/api/v1/rules/resolve?employeeId=${ID.pt}`).set(as('hr')).expect(200)).body.rule.name).toBe('Part-time 4h');
    expect((await api().get(`/api/v1/rules/resolve?employeeId=${ID.eng}`).set(as('hr')).expect(200)).body.rule.name).toBe('Site Rule');
    expect((await api().get(`/api/v1/rules/resolve?employeeId=${ID.acc}`).set(as('hr')).expect(200)).body.rule.name).toBe('Office Staff Rule');
  });
  test('new version stays pending; current version keeps applying', async () => {
    const v2 = await api().post('/api/v1/rules/office/versions').set(as('hr')).send({ ...office, effectiveFrom: today, lateFreePerMonth: 5 }).expect(201);
    expect(v2.body.version).toBe(2); ID.ruleOfficeV2 = v2.body.id;
    await api().post(`/api/v1/rules/${v2.body.id}/submit`).set(as('hr')).expect(200);
    expect((await api().get(`/api/v1/rules/resolve?employeeId=${ID.acc}`).set(as('hr')).expect(200)).body.rule.version).toBe(1);
  });
});

describe('Attendance & GPS (Module 4)', () => {
  test('GPS punch requires consent', async () => {
    await api().post('/api/v1/attendance/punch-in').set(as('eng')).send({ lat: 20.3795, lng: 72.9218, accuracyM: 8 }).expect(403);
    await api().post('/api/v1/me/gps-consent').set(as('eng')).send({ consent: true }).expect(201);
  });
  test('fake image rejected; real selfie + inside geofence punch-in with server time', async () => {
    await api().post('/api/v1/attendance/punch-in').set(as('eng')).field('lat', '20.3796').field('lng', '72.9219').field('accuracyM', '9')
      .attach('selfie', Buffer.from('not an image'), { filename: 'x.png', contentType: 'image/png' }).expect(400);
    const r = await api().post('/api/v1/attendance/punch-in').set(as('eng')).field('lat', '20.3796').field('lng', '72.9219').field('accuracyM', '9')
      .attach('selfie', PNG, { filename: 'selfie.png', contentType: 'image/png' }).expect(200);
    expect(r.body.in_inside_geofence).toBe(true); expect(r.body.in_site_id).toBe(ID.site); expect(r.body.in_selfie_file_id).toBeTruthy(); expect(r.body.trackingActive).toBe(true);
    expect(Math.abs(Date.parse(r.body.punch_in_at) - Date.now())).toBeLessThan(60000);
    await api().post('/api/v1/attendance/punch-in').set(as('eng')).send({ lat: 20.3796, lng: 72.9219, accuracyM: 9 }).expect(400);
  });
  test('outside geofence and low accuracy are flagged; punch-out stops tracking', async () => {
    const r = await api().post('/api/v1/attendance/punch-out').set(as('eng')).send({ lat: 20.45, lng: 72.99, accuracyM: 150 }).expect(200);
    expect(r.body.out_inside_geofence).toBe(false); expect(r.body.flags).toEqual(expect.arrayContaining(['outside_geofence', 'low_accuracy'])); expect(r.body.trackingActive).toBe(false);
  });
  test('daily register is scoped to the team', async () => {
    const rows = (await api().get(`/api/v1/attendance/daily?date=${today}`).set(as('sm')).expect(200)).body;
    expect(rows.map((r: any) => r.employee_id)).toEqual([ID.eng]);
    await api().get(`/api/v1/attendance/calendar?employeeId=${ID.acc}&month=${prev}`).set(as('sm')).expect(403);
  });
});

describe('Different working-hour policies in the calendar', () => {
  test('load previous month attendance', async () => {
    const work = prevDays.filter((d) => wd(d) !== 0);
    for (const d of work) {
      await pg.query(`INSERT INTO attendance_records (employee_id, work_date, punch_in_at, punch_out_at, source) VALUES ($1,$2,$3,$4,'android')`, [ID.acc, d, ist(d, '10:00'), ist(d, '19:05')]);
      if (wd(d) !== 6) await pg.query(`INSERT INTO attendance_records (employee_id, work_date, punch_in_at, punch_out_at, source) VALUES ($1,$2,$3,$4,'android')`, [ID.pt, d, ist(d, '09:00'), ist(d, '13:00')]);
      await pg.query(`INSERT INTO attendance_records (employee_id, work_date, punch_in_at, punch_out_at, source) VALUES ($1,$2,$3,$4,'android')`, [ID.eng, d, ist(d, '08:30'), ist(d, '17:30')]);
      await pg.query(`INSERT INTO attendance_records (employee_id, work_date, punch_in_at, punch_out_at, source) VALUES ($1,$2,$3,$4,'android')`, [ID.hr, d, ist(d, '10:00'), ist(d, '19:00')]);
      await pg.query(`INSERT INTO attendance_records (employee_id, work_date, punch_in_at, punch_out_at, source) VALUES ($1,$2,$3,$4,'android')`, [ID.sm, d, ist(d, '08:30'), ist(d, '17:30')]);
    }
  });
  test('4 hours = full day for part-time, but 7h30 = half day for office staff', async () => {
    const work = prevDays.filter((d) => wd(d) !== 0 && wd(d) !== 6);
    const pt = (await api().get(`/api/v1/attendance/calendar?employeeId=${ID.pt}&month=${prev}`).set(as('hr')).expect(200)).body;
    expect(pt.days.find((x: any) => x.date === work[0]).status).toBe('present');
    await api().put(`/api/v1/attendance/${ID.acc}/${work[1]}`).set(as('hr')).send({ punchInAt: ist(work[1], '10:00'), punchOutAt: ist(work[1], '18:30'), reason: 'Left early – verified by HR' }).expect(200);
    const acc = (await api().get(`/api/v1/attendance/calendar?employeeId=${ID.acc}&month=${prev}`).set(as('hr')).expect(200)).body;
    expect(acc.days.find((x: any) => x.date === work[1]).status).toBe('half_day');
    const hist = (await api().get(`/api/v1/attendance/${ID.acc}/${work[1]}/history`).set(as('hr')).expect(200)).body;
    expect(hist[0].reason).toMatch(/verified by HR/);
  });
  test('HR edit needs a reason; punch-out before punch-in rejected', async () => {
    const d = prevDays.find((x) => wd(x) === 2)!;
    await api().put(`/api/v1/attendance/${ID.acc}/${d}`).set(as('hr')).send({ punchOutAt: ist(d, '18:00') }).expect(400);
    await api().put(`/api/v1/attendance/${ID.acc}/${d}`).set(as('hr')).send({ punchInAt: ist(d, '20:00'), reason: 'testing invalid times' }).expect(400);
  });
});

describe('Attendance corrections', () => {
  test('employee requests, manager approves, attendance updated with history', async () => {
    const d = prevDays.filter((x) => wd(x) === 4)[1];
    await pg.query('UPDATE attendance_records SET punch_out_at=NULL WHERE employee_id=$1 AND work_date=$2', [ID.eng, d]);
    let cal = (await api().get(`/api/v1/attendance/calendar?employeeId=${ID.eng}&month=${prev}`).set(as('sm')).expect(200)).body;
    expect(cal.days.find((x: any) => x.date === d)).toMatchObject({ status: 'missed_punch', pay: 1 });
    const c = (await api().post('/api/v1/attendance/corrections').set(as('eng')).send({ workDate: d, correctionType: 'missed_punch_out', requestedOut: ist(d, '17:40'), reason: 'Phone battery died at site' }).expect(201)).body;
    await api().post(`/api/v1/attendance/corrections/${c.id}/decide`).set(as('eng')).send({ approve: true }).expect(403);
    await api().post(`/api/v1/attendance/corrections/${c.id}/decide`).set(as('sm')).send({ approve: true, comment: 'Verified with site log' }).expect(200);
    cal = (await api().get(`/api/v1/attendance/calendar?employeeId=${ID.eng}&month=${prev}`).set(as('sm')).expect(200)).body;
    expect(cal.days.find((x: any) => x.date === d).status).toBe('present');
    await api().post(`/api/v1/attendance/corrections/${c.id}/decide`).set(as('sm')).send({ approve: true }).expect(400);
  });
});

describe('Payroll (Module 8) – calculate, approve, lock', () => {
  test('preview explains every deduction with its rule', async () => {
    const absent = prevDays.filter((x) => wd(x) === 3)[0];
    await pg.query('DELETE FROM attendance_records WHERE employee_id=$1 AND work_date=$2', [ID.eng, absent]);
    const p = (await api().get(`/api/v1/payroll/preview?employeeId=${ID.eng}&period=${prev}`).set(as('acc')).expect(200)).body;
    const line = p.pay.lines.find((l: any) => l.code === 'absent');
    expect(line).toMatchObject({ date: absent, rule: 'Site Rule v1' });
    expect(line.amount).toBeCloseTo(31000 / prevDays.length, 1);
    expect(p.pay.net).toBeCloseTo(31000 - 31000 / prevDays.length, 1);
    await api().get(`/api/v1/payroll/preview?employeeId=${ID.eng}&period=${prev}`).set(as('sm')).expect(403);
  });
  test('maker-checker approval, locking rules, locked payroll is immutable', async () => {
    const run = (await api().post('/api/v1/payroll/runs').set(as('acc')).send({ period: prev }).expect(200)).body;
    expect(run.status).toBe('calculated'); expect(run.totals.employees).toBeGreaterThanOrEqual(5);
    await api().post(`/api/v1/payroll/runs/${prev}/lock`).set(as('sa')).send({}).expect(400);              // not approved yet
    await api().post(`/api/v1/payroll/runs/${prev}/approve`).set(as('acc')).expect(403);                   // accountant cannot approve
    await api().post(`/api/v1/payroll/runs/${prev}/approve`).set(as('hr')).expect(200);
    await api().post(`/api/v1/payroll/runs/${prev}/lock`).set(as('hr')).send({}).expect(403);              // only Super Admin locks
    const lines = (await api().get(`/api/v1/payroll/runs/${prev}`).set(as('acc')).expect(200)).body.lines;
    const warned = lines.filter((l: any) => l.warnings.length).length;
    if (warned) await api().post(`/api/v1/payroll/runs/${prev}/lock`).set(as('sa')).send({}).expect(400);
    await api().post(`/api/v1/payroll/runs/${prev}/lock`).set(as('sa')).send({ acknowledgeWarnings: true, reason: 'Reviewed with HR' }).expect(200);
    await api().post('/api/v1/payroll/runs').set(as('acc')).send({ period: prev }).expect(400);
    await expect(pg.query('UPDATE payroll_lines SET net = net + 1')).rejects.toThrow(/locked/);
  });
  test('locked month: attendance and rules cannot change it retroactively', async () => {
    await api().put(`/api/v1/attendance/${ID.acc}/${prevDays[10]}`).set(as('hr')).send({ punchOutAt: ist(prevDays[10], '20:00'), reason: 'late change attempt' }).expect(400);
    const v = await api().post('/api/v1/rules/office/versions').set(as('hr')).send({ name: 'Office Staff Rule', effectiveFrom: `${prev}-15`, dailyRequiredMin: 480, fullDayMin: 420, halfDayMin: 240 }).expect(201);
    await api().post(`/api/v1/rules/${v.body.id}/submit`).set(as('hr')).expect(200);
    await api().post(`/api/v1/rules/${v.body.id}/approve`).set(as('sa')).expect(400);
  });
  test('employee sees only finalised payslips', async () => {
    const list = (await api().get('/api/v1/me/payslips').set(as('eng')).expect(200)).body;
    expect(list.map((x: any) => x.period)).toEqual([prev]);
    await api().get(`/api/v1/me/payslips/${today.slice(0, 7)}`).set(as('eng')).expect(404);
    expect((await api().get(`/api/v1/me/payslips/${prev}`).set(as('eng')).expect(200)).body.breakdown.lines.length).toBeGreaterThan(0);
  });
  test('rule preview compares a draft with the current rule (nothing saved)', async () => {
    const r = (await api().post(`/api/v1/rules/${ID.ruleOfficeV2}/preview`).set(as('hr')).send({ employeeId: ID.acc, period: prev }).expect(200)).body;
    expect(r.preview.rule).toBe('Office Staff Rule v2'); expect(r.current.rule).toBe('Office Staff Rule v1'); expect(typeof r.difference).toBe('number');
  });
  test('every change is in the audit log', async () => {
    const acts = (await pg.query('SELECT DISTINCT action FROM audit_logs')).rows.map((r) => r.action);
    expect(acts).toEqual(expect.arrayContaining(['employee_created', 'rule_approved', 'punch_in', 'attendance_edited', 'correction_approved', 'payroll_calculated', 'payroll_approved', 'payroll_locked']));
  });
});
