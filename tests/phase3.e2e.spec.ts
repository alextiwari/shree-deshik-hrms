/**
 * Phase 3 end-to-end on a REAL PostgreSQL database:
 * Modules 13–14 (assets), 15 (allowances + advances in payroll), 16–18 (work logs, expenses, receipts, payments, ledgers),
 * 22 (tasks, performance, appraisals, training), 23 (recruitment, onboarding, documents, warnings, announcements, exit, F&F).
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
const T: Record<string, string> = {}; const E: Record<string, number> = {}; const U: Record<string, number> = {}; const X: Record<string, any> = {};
const as = (k: string) => ({ Authorization: `Bearer ${T[k]}` });
const today = localDate();
const thisMonth = today.slice(0, 7);
const prev = (() => { const d = new Date(`${thisMonth}-01T00:00:00Z`); d.setUTCDate(0); return d.toISOString().slice(0, 7); })();
const wd = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
const ist = (d: string, t: string) => new Date(`${d}T${t}:00+05:30`).toISOString();
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
const FAKE_PNG = Buffer.from('this is not really an image');
const line = (pay: any, label: RegExp) => pay.lines.find((l: any) => label.test(l.label));

async function person(key: string, name: string, role: string, dept: number | null, mgr: number | null, salary = 30000) {
  const e = (await pg.query(`INSERT INTO employees (code, full_name, mobile, joining_date, department_id, reporting_manager_id, gross_salary)
    VALUES ('SDI-' || lpad(nextval('employee_code_seq')::text,4,'0'), $1, '98' || lpad((random()*1e8)::int::text, 8, '0'), '2024-01-01', $2, $3, $4) RETURNING id`, [name, dept, mgr, salary])).rows[0];
  const u = (await pg.query(`INSERT INTO users (employee_id, login, password_hash, role, must_change_password) VALUES ($1,$2,$3,$4,false) RETURNING id`, [e.id, key, await hash(`${key}#Pass2026`), role])).rows[0];
  E[key] = e.id; U[key] = u.id;
}

beforeAll(async () => {
  pg = new Client({ connectionString: process.env.DATABASE_URL }); await pg.connect();
  await pg.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(process.env.DATABASE_URL, `${__dirname}/../database/migrations`);
  await pg.query(`INSERT INTO company (id, name, tagline) VALUES (1,'Shree Deshik Infra','Your Future, Our Foundation')`);
  X.dSite = (await pg.query(`INSERT INTO departments (name) VALUES ('Site Execution') RETURNING id`)).rows[0].id;
  X.dSales = (await pg.query(`INSERT INTO departments (name) VALUES ('Sales') RETURNING id`)).rows[0].id;
  X.project = (await pg.query(`INSERT INTO projects (code, name) VALUES ('AYV','Ayodhya Villa') RETURNING id`)).rows[0].id;
  await person('owner', 'Rajesh Shah', 'super_admin', null, null);
  await person('hr', 'Anita Desai', 'hr_manager', null, E.owner);
  await person('acc', 'Mahesh Agarwal', 'accountant', null, E.owner);
  await person('vikram', 'Vikram Mehta', 'site_manager', X.dSite, E.owner);
  await person('rahul', 'Rahul Patel', 'employee', X.dSite, E.vikram, 30000);
  await person('suresh', 'Suresh Chauhan', 'employee', X.dSite, E.vikram);
  await person('kiran', 'Kiran Rao', 'department_head', X.dSales, E.owner);
  await person('priya', 'Priya Joshi', 'employee', X.dSales, E.kiran);
  await pg.query('UPDATE departments SET head_employee_id=$1 WHERE id=$2', [E.kiran, X.dSales]);
  await pg.query('UPDATE employees SET project_id=$1 WHERE id = ANY($2)', [X.project, [E.rahul, E.suresh, E.vikram]]);
  const sh = (await pg.query(`INSERT INTO shifts (name, start_time, end_time, break_minutes, grace_minutes, weekly_offs) VALUES ('Office','09:00','18:00',60,15,'{0}') RETURNING id`)).rows[0].id;
  for (const k of Object.keys(E)) await pg.query(`INSERT INTO employee_shifts (employee_id, shift_id, effective_from) VALUES ($1,$2,$3)`, [E[k], sh, `${prev}-01`]);
  await pg.query(`INSERT INTO attendance_rules (rule_key, version, name, status, effective_from, daily_required_min, full_day_min, half_day_min, created_by, approved_by, approved_at, per_day_basis)
    VALUES ('office',1,'Office Rule','approved','2024-01-01',480,480,240,$1,$2,now(),'fixed_30')`, [U.hr, U.owner]);
  await pg.query(`INSERT INTO rule_assignments (rule_key, scope_type, effective_from) VALUES ('office','company','2024-01-01')`);
  const work = [...daysOfPeriod(prev), ...daysOfPeriod(thisMonth).filter((d) => d < today)].filter((d) => wd(d) !== 0);
  for (const k of Object.keys(E)) for (const d of work) await pg.query(`INSERT INTO attendance_records (employee_id, work_date, punch_in_at, punch_out_at) VALUES ($1,$2,$3,$4)`, [E[k], d, ist(d, '09:00'), ist(d, '18:00')]);
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = configure(mod.createNestApplication()); await app.init();
  for (const k of Object.keys(E)) T[k] = (await api().post('/api/v1/auth/login').send({ login: k, password: `${k}#Pass2026` }).expect(200)).body.accessToken;
});
afterAll(async () => { await app?.close(); await pg?.end(); });

// ===================================================================== Modules 13–14
describe('Modules 13–14 – assets, assignment, return, recovery', () => {
  test('inventory: categories, IMEI rules, duplicates, employee cannot add', async () => {
    X.catPhone = (await api().post('/api/v1/assets/categories').set(as('hr')).send({ name: 'Mobile Phone', trackImei: true }).expect(201)).body.id;
    X.catLaptop = (await api().post('/api/v1/assets/categories').set(as('hr')).send({ name: 'Laptop' }).expect(201)).body.id;
    await api().post('/api/v1/assets').set(as('hr')).send({ categoryId: X.catPhone, name: 'Redmi Note' }).expect(400);
    const a = (await api().post('/api/v1/assets').set(as('hr')).send({ categoryId: X.catPhone, name: 'Redmi Note 13', brand: 'Xiaomi', imei: '356938035643809', purchaseDate: '2026-01-10', purchaseCost: 14999, warrantyUntil: '2027-01-09' }).expect(201)).body;
    expect(a.asset_code).toMatch(/^AST-\d{4}$/); expect(a.status).toBe('in_stock'); X.phone = a.id;
    await api().post('/api/v1/assets').set(as('hr')).send({ categoryId: X.catPhone, name: 'Copy', imei: '356938035643809' }).expect(400);
    await api().post('/api/v1/assets').set(as('hr')).send({ categoryId: X.catLaptop, name: 'Dell', warrantyUntil: '2020-01-01', purchaseDate: '2021-01-01' }).expect(400);
    await api().post('/api/v1/assets').set(as('rahul')).send({ categoryId: X.catLaptop, name: 'Mine' }).expect(403);
    X.laptop = (await api().post('/api/v1/assets').set(as('hr')).send({ categoryId: X.catLaptop, name: 'Dell Latitude', serialNo: 'DL-77', purchaseCost: 52000 }).expect(201)).body.id;
  });
  test('invoice upload checks file content; download works', async () => {
    await api().post(`/api/v1/assets/${X.phone}/invoice`).set(as('hr')).attach('file', FAKE_PNG, { filename: 'x.png', contentType: 'image/png' }).expect(400);
    await api().post(`/api/v1/assets/${X.phone}/invoice`).set(as('hr')).attach('file', PDF, { filename: 'invoice.pdf', contentType: 'application/pdf' }).expect(201);
    const r = await api().get(`/api/v1/assets/${X.phone}/invoice`).set(as('acc')).expect(200);
    expect(r.headers['content-disposition']).toContain('invoice.pdf');
  });
  test('issue → employee notified → only the receiver can acknowledge; cannot issue twice', async () => {
    const asg = (await api().post(`/api/v1/assets/${X.phone}/issue`).set(as('hr')).send({ employeeId: E.rahul, condition: 'new', note: 'With charger' }).expect(200)).body;
    await api().post(`/api/v1/assets/${X.phone}/issue`).set(as('hr')).send({ employeeId: E.priya, condition: 'new' }).expect(400);
    expect((await api().get('/api/v1/notifications').set(as('rahul')).expect(200)).body.some((n: any) => /Asset issued/.test(n.title))).toBe(true);
    await api().post(`/api/v1/assets/assignments/${asg.id}/acknowledge`).set(as('priya')).send({}).expect(403);
    expect((await api().post(`/api/v1/assets/assignments/${asg.id}/acknowledge`).set(as('rahul')).send({ note: 'Received OK' }).expect(200)).body.acknowledged_at).toBeTruthy();
    const mine = (await api().get('/api/v1/me/assets').set(as('rahul')).expect(200)).body;
    expect(mine[0]).toMatchObject({ asset_code: expect.stringMatching(/^AST-/), returned_on: null });
  });
  test('transfer closes the old assignment and opens a new one', async () => {
    await api().post(`/api/v1/assets/${X.phone}/transfer`).set(as('hr')).send({ employeeId: E.priya, condition: 'good' }).expect(200);
    const a = (await api().get(`/api/v1/assets/${X.phone}`).set(as('hr')).expect(200)).body;
    expect(a.current_employee_id).toBe(E.priya);
    expect(a.assignments.map((x: any) => [x.full_name, x.closed_reason])).toEqual([['Priya Joshi', null], ['Rahul Patel', 'transferred']]);
    expect(a.events.map((e: any) => e.event)).toEqual(expect.arrayContaining(['created', 'invoice_uploaded', 'issued', 'acknowledged', 'transferred']));
  });
  test('damaged return → in repair; recovery is only proposed and needs a different, authorised person', async () => {
    await api().post(`/api/v1/assets/${X.phone}/return`).set(as('hr')).send({ condition: 'damaged', recoveryAmount: 3000 }).expect(400); // reason needed
    const r = (await api().post(`/api/v1/assets/${X.phone}/return`).set(as('hr')).send({ condition: 'damaged', note: 'Screen broken', recoveryAmount: 3000, recoveryReason: 'Screen broken due to misuse – employee agreed in writing' }).expect(200)).body;
    expect(r.recovery_status).toBe('proposed');
    expect((await api().get(`/api/v1/assets/${X.phone}`).set(as('hr')).expect(200)).body.status).toBe('in_repair');
    await api().post(`/api/v1/assets/assignments/${r.id}/recovery`).set(as('hr')).send({ decision: 'approve', comment: 'ok fine' }).expect(403);
    await api().post(`/api/v1/assets/assignments/${r.id}/recovery`).set(as('owner')).send({ decision: 'approve', comment: 'Reduced', amount: 5000 }).expect(400);
    const d = (await api().post(`/api/v1/assets/assignments/${r.id}/recovery`).set(as('owner')).send({ decision: 'approve', comment: 'Half of the repair cost', amount: 1500 }).expect(200)).body;
    expect(d).toMatchObject({ recovery_status: 'approved', recovery_amount: 1500 });
  });
  test('repair history and cost; unreturned report; summary', async () => {
    await api().post(`/api/v1/assets/${X.phone}/repair`).set(as('hr')).send({ action: 'in', cost: 2800, vendor: 'Mi Service', note: 'Screen replaced', condition: 'good' }).expect(200);
    const a = (await api().get(`/api/v1/assets/${X.phone}`).set(as('hr')).expect(200)).body;
    expect(a.status).toBe('in_stock'); expect(a.repairCost).toBe(2800);
    await api().post(`/api/v1/assets/${X.laptop}/issue`).set(as('hr')).send({ employeeId: E.suresh, condition: 'good', expectedReturn: addDays(today, -1) }).expect(200);
    const un = (await api().get('/api/v1/assets/reports/unreturned').set(as('acc')).expect(200)).body;
    expect(un.map((x: any) => [x.full_name, x.reason])).toEqual([['Suresh Chauhan', 'overdue']]);
    await api().post(`/api/v1/assets/${X.laptop}/return`).set(as('hr')).send({ condition: 'good' }).expect(200);
    const s = (await api().get('/api/v1/assets/summary').set(as('acc')).expect(200)).body;
    expect(s.byStatus.find((x: any) => x.status === 'in_stock').n).toBe(2);
  });
});

// ===================================================================== Module 15
describe('Module 15 – allowances & advances flow into payroll', () => {
  test('types; assignments need approval by someone else; most specific scope wins', async () => {
    const t = (b: any) => api().post('/api/v1/allowances/types').set(as('hr')).send(b).expect(201).then((r) => r.body.id);
    X.mobile = await t({ code: 'MOB', name: 'Mobile', calcMethod: 'fixed_monthly', defaultRate: 1000, prorate: true });
    X.food = await t({ code: 'FOOD', name: 'Food', calcMethod: 'per_present_day', defaultRate: 100, monthlyCap: 2000 });
    X.petrol = await t({ code: 'PETROL', name: 'Petrol', calcMethod: 'per_km', defaultRate: 4 });
    const a1 = (await api().post('/api/v1/allowances/assignments').set(as('hr')).send({ allowanceTypeId: X.mobile, scopeType: 'department', scopeId: X.dSite, effectiveFrom: `${prev}-01` }).expect(201)).body;
    expect(a1.status).toBe('pending_approval');
    await api().post(`/api/v1/allowances/assignments/${a1.id}/approve`).set(as('hr')).send({}).expect(403);
    await api().post(`/api/v1/allowances/assignments/${a1.id}/approve`).set(as('acc')).send({}).expect(403); // no approve right
    expect((await api().post(`/api/v1/allowances/assignments/${a1.id}/approve`).set(as('owner')).send({}).expect(200)).body.status).toBe('active');
    const a2 = (await api().post('/api/v1/allowances/assignments').set(as('acc')).send({ allowanceTypeId: X.food, scopeType: 'department', scopeId: X.dSite, effectiveFrom: `${prev}-01` }).expect(201)).body;
    const a3 = (await api().post('/api/v1/allowances/assignments').set(as('acc')).send({ allowanceTypeId: X.food, scopeType: 'employee', scopeId: E.rahul, rate: 50, monthlyCap: 1000, effectiveFrom: `${prev}-01` }).expect(201)).body;
    for (const a of [a2, a3]) await api().post(`/api/v1/allowances/assignments/${a.id}/approve`).set(as('hr')).send({}).expect(200);
    X.foodDept = a2.id;
  });
  test('payroll preview shows allowance lines with their calculation', async () => {
    const r = (await api().get(`/api/v1/payroll/preview?employeeId=${E.rahul}&period=${prev}`).set(as('acc')).expect(200)).body;
    expect(line(r.pay, /Allowance: Mobile/)).toMatchObject({ kind: 'earning', amount: 1000 });
    const food = line(r.pay, /Allowance: Food/); // employee-level ₹50 × days, capped at ₹1000 (department ₹100 ignored for Rahul)
    expect(food.amount).toBe(1000); expect(food.detail).toMatch(/₹50 ×.*capped at ₹1000/);
    const s = (await api().get(`/api/v1/payroll/preview?employeeId=${E.suresh}&period=${prev}`).set(as('acc')).expect(200)).body;
    expect(line(s.pay, /Allowance: Food/).amount).toBe(2000);
    expect(line((await api().get(`/api/v1/payroll/preview?employeeId=${E.priya}&period=${prev}`).set(as('acc')).expect(200)).body.pay, /Allowance/)).toBeUndefined();
  });
  test('pause stops the allowance; resume restores it; history kept', async () => {
    await api().post(`/api/v1/allowances/assignments/${X.foodDept}/status`).set(as('hr')).send({ action: 'pause', reason: 'Canteen opened at site' }).expect(200);
    expect(line((await api().get(`/api/v1/payroll/preview?employeeId=${E.suresh}&period=${prev}`).set(as('acc')).expect(200)).body.pay, /Food/)).toBeUndefined();
    await api().post(`/api/v1/allowances/assignments/${X.foodDept}/status`).set(as('hr')).send({ action: 'resume', reason: 'Canteen closed' }).expect(200);
    const h = (await api().get(`/api/v1/allowances/assignments/${X.foodDept}/history`).set(as('hr')).expect(200)).body;
    expect(h.map((x: any) => x.action)).toEqual(['created', 'approved', 'pause', 'resume']);
    expect((await api().get('/api/v1/me/allowances').set(as('rahul')).expect(200)).body.map((x: any) => x.name)).toEqual(expect.arrayContaining(['Mobile', 'Food']));
  });
  test('advance: maker-checker, then recovered in payroll', async () => {
    const a = (await api().post('/api/v1/advances').set(as('hr')).send({ employeeId: E.rahul, kind: 'advance', amount: 5000, monthlyRecovery: 2000, startPeriod: prev, reason: 'Medical emergency at home' }).expect(201)).body;
    await api().post(`/api/v1/advances/${a.id}/decide`).set(as('hr')).send({ decision: 'approve' }).expect(403);
    await api().post(`/api/v1/advances`).set(as('hr')).send({ employeeId: E.rahul, kind: 'advance', amount: 100, monthlyRecovery: 500, startPeriod: prev, reason: 'Too much recovery' }).expect(400);
    expect((await api().post(`/api/v1/advances/${a.id}/decide`).set(as('owner')).send({ decision: 'approve', paymentReference: 'UTR-ADV-1' }).expect(200)).body.status).toBe('active');
    X.advance = a.id;
    const r = (await api().get(`/api/v1/payroll/preview?employeeId=${E.rahul}&period=${prev}`).set(as('acc')).expect(200)).body;
    expect(line(r.pay, /Advance recovery/)).toMatchObject({ kind: 'deduction', amount: 2000 });
  });
});

// ===================================================================== Modules 16–18
describe('Modules 16–18 – work logs, claims, receipts, review, payment, ledgers', () => {
  test('categories (amount / per-km linked to allowance) and work logs', async () => {
    const c = (b: any) => api().post('/api/v1/expenses/categories').set(as('acc')).send(b).expect(201).then((r) => r.body.id);
    X.travel = await c({ code: 'TRAVEL', name: 'Travel tickets', unit: 'amount', perClaimLimit: 1000, requiresReceipt: true });
    X.fuel = await c({ code: 'FUEL', name: 'Own vehicle', unit: 'km', allowanceTypeId: X.petrol, requiresReceipt: false });
    X.meal = await c({ code: 'MEAL', name: 'Meals', unit: 'amount', requiresReceipt: false });
    await api().post('/api/v1/expenses/categories').set(as('hr')).send({ code: 'NO', name: 'No', unit: 'amount' }).expect(403);
    await api().post('/api/v1/work-logs').set(as('rahul')).send({ logDate: addDays(today, 1), activity: 'site_visit', description: 'Future' }).expect(400);
    X.log = (await api().post('/api/v1/work-logs').set(as('rahul')).send({ logDate: addDays(today, -2), activity: 'vendor_meeting', projectId: X.project, fromPlace: 'Office', toPlace: 'Kim', distanceKm: 50, description: 'Cement vendor rate negotiation' }).expect(201)).body.id;
    expect((await api().get('/api/v1/work-logs').set(as('vikram')).expect(200)).body).toHaveLength(1);
    expect((await api().get('/api/v1/work-logs').set(as('priya')).expect(200)).body).toHaveLength(0);
  });
  test('draft → receipts required → submit (number + reviewers notified)', async () => {
    const d = (await api().post('/api/v1/expenses/claims').set(as('rahul')).send({ title: 'Kim vendor visit', projectId: X.project, items: [
      { expenseDate: addDays(today, -2), categoryId: X.travel, description: 'Bus tickets', amount: 1200 },
      { expenseDate: addDays(today, -2), categoryId: X.fuel, description: 'Bike to Kim and back', quantity: 50, workLogId: X.log },
      { expenseDate: addDays(today, -2), categoryId: X.meal, description: 'Lunch', amount: 300 }] }).expect(201)).body;
    expect(d).toMatchObject({ status: 'draft', submitted_amount: 1700, claim_no: null });
    expect(d.items.find((i: any) => i.category === 'Own vehicle')).toMatchObject({ quantity: 50, rate: 4, amount: 200 });
    X.claim = d.id; X.items = Object.fromEntries(d.items.map((i: any) => [i.description, i.id]));
    await api().post(`/api/v1/expenses/claims/${X.claim}/submit`).set(as('rahul')).expect(400);
    await api().post(`/api/v1/expenses/claims/${X.claim}/attachments`).set(as('rahul')).field('itemId', String(X.items['Bus tickets'])).attach('files', PDF, { filename: 'bus.pdf', contentType: 'application/pdf' }).expect(201);
    const s = (await api().post(`/api/v1/expenses/claims/${X.claim}/submit`).set(as('rahul')).expect(200)).body;
    expect(s.claim_no).toMatch(/^EXP-\d{4}-\d{5}$/); expect(s.status).toBe('submitted');
    expect((await api().get('/api/v1/notifications').set(as('acc')).expect(200)).body.some((n: any) => n.ref_id === X.claim && n.is_approval_request)).toBe(true);
    await api().put(`/api/v1/expenses/claims/${X.claim}`).set(as('rahul')).send({ title: 'x', items: [{ expenseDate: today, categoryId: X.meal, description: 'x', amount: 1 }] }).expect(400);
  });
  test('who can see and review', async () => {
    await api().post(`/api/v1/expenses/claims/${X.claim}/review`).set(as('rahul')).send({ action: 'approve' }).expect(403);
    await api().get(`/api/v1/expenses/claims/${X.claim}`).set(as('vikram')).expect(200);
    await api().post(`/api/v1/expenses/claims/${X.claim}/review`).set(as('vikram')).send({ action: 'approve' }).expect(403);
    await api().get(`/api/v1/expenses/claims/${X.claim}`).set(as('priya')).expect(403);
    const aid = (await api().get(`/api/v1/expenses/claims/${X.claim}`).set(as('acc')).expect(200)).body.attachments[0].id;
    await api().get(`/api/v1/expenses/attachments/${aid}`).set(as('priya')).expect(403);
    expect((await api().get(`/api/v1/expenses/attachments/${aid}`).set(as('acc')).expect(200)).headers['content-type']).toContain('application/pdf');
  });
  test('request info → employee edits and resubmits; reviewer sees policy warnings', async () => {
    await api().post(`/api/v1/expenses/claims/${X.claim}/review`).set(as('acc')).send({ action: 'request_info' }).expect(400);
    await api().post(`/api/v1/expenses/claims/${X.claim}/review`).set(as('acc')).send({ action: 'request_info', comment: 'Add the purpose of the lunch' }).expect(200);
    const c = (await api().put(`/api/v1/expenses/claims/${X.claim}`).set(as('rahul')).send({ title: 'Kim vendor visit', projectId: X.project, items: [
      { expenseDate: addDays(today, -2), categoryId: X.travel, description: 'Bus tickets', amount: 1200 },
      { expenseDate: addDays(today, -2), categoryId: X.fuel, description: 'Bike to Kim and back', quantity: 50, workLogId: X.log },
      { expenseDate: addDays(today, -2), categoryId: X.meal, description: 'Lunch', purpose: 'Lunch with vendor team', amount: 300 }] }).expect(200)).body;
    X.items = Object.fromEntries(c.items.map((i: any) => [i.description, i.id]));
    expect((await api().post(`/api/v1/expenses/claims/${X.claim}/submit`).set(as('rahul')).expect(200)).body.status).toBe('submitted');
    const v = (await api().get(`/api/v1/expenses/claims/${X.claim}`).set(as('acc')).expect(200)).body;
    expect(v.warnings.some((w: string) => /per-claim limit/.test(w))).toBe(true);
    expect(v.events.map((e: any) => e.action)).toEqual(['draft_saved', 'receipt_uploaded', 'submitted', 'info_requested', 'edited', 'resubmitted']);
  });
  test('approve a verified amount – reductions need a reason', async () => {
    await api().post(`/api/v1/expenses/claims/${X.claim}/review`).set(as('acc')).send({ action: 'approve', items: [{ id: X.items['Bus tickets'], approvedAmount: 1000 }] }).expect(400);
    await api().post(`/api/v1/expenses/claims/${X.claim}/review`).set(as('acc')).send({ action: 'approve', items: [{ id: X.items['Bus tickets'], approvedAmount: 1300, adjustReason: 'x' }] }).expect(400);
    const r = (await api().post(`/api/v1/expenses/claims/${X.claim}/review`).set(as('acc')).send({ action: 'approve', comment: 'Verified', items: [{ id: X.items['Bus tickets'], approvedAmount: 1000, adjustReason: 'Policy limit ₹1000' }] }).expect(200)).body;
    expect(r).toMatchObject({ status: 'approved', submitted_amount: 1700, approved_amount: 1500, paid_amount: 0, payable: 1500 });
  });
  test('payment: part payments, no overpayment, duplicate reference blocked', async () => {
    await api().post(`/api/v1/expenses/claims/${X.claim}/payments`).set(as('hr')).send({ amount: 100, paidOn: today, method: 'upi', reference: 'U1' }).expect(403);
    await api().post(`/api/v1/expenses/claims/${X.claim}/payments`).set(as('acc')).send({ amount: 100, paidOn: today, method: 'upi' }).expect(400);
    let r = (await api().post(`/api/v1/expenses/claims/${X.claim}/payments`).set(as('acc')).send({ amount: 1000, paidOn: today, method: 'bank_transfer', reference: 'UTR0001' }).expect(200)).body;
    expect(r).toMatchObject({ status: 'payment_processing', paid_amount: 1000, payable: 500 });
    await api().post(`/api/v1/expenses/claims/${X.claim}/payments`).set(as('acc')).send({ amount: 600, paidOn: today, method: 'bank_transfer', reference: 'UTR0002' }).expect(400);
    await api().post(`/api/v1/expenses/claims/${X.claim}/payments`).set(as('acc')).send({ amount: 500, paidOn: today, method: 'bank_transfer', reference: 'utr0001' }).expect(400);
    r = (await api().post(`/api/v1/expenses/claims/${X.claim}/payments`).set(as('acc')).send({ amount: 500, paidOn: today, method: 'bank_transfer', reference: 'UTR0002' }).expect(200)).body;
    expect(r).toMatchObject({ status: 'paid', paid_amount: 1500, payable: 0 }); expect(r.payments).toHaveLength(2);
    await api().post(`/api/v1/expenses/claims/${X.claim}/payments`).set(as('acc')).send({ amount: 1, paidOn: today, method: 'cash' }).expect(400);
  });
  test('claim paid through payroll cannot also be paid directly', async () => {
    const c = (await api().post('/api/v1/expenses/claims').set(as('priya')).send({ title: 'Client lunch', items: [{ expenseDate: `${prev}-20`, categoryId: X.meal, description: 'Client lunch', amount: 300 }] }).expect(201)).body;
    await api().post(`/api/v1/expenses/claims/${c.id}/submit`).set(as('priya')).expect(200);
    await api().post(`/api/v1/expenses/claims/${c.id}/review`).set(as('hr')).send({ action: 'approve' }).expect(200);
    await api().post(`/api/v1/expenses/claims/${c.id}/schedule`).set(as('acc')).send({ payVia: 'payroll', payrollPeriod: prev }).expect(200);
    await api().post(`/api/v1/expenses/claims/${c.id}/payments`).set(as('acc')).send({ amount: 300, paidOn: today, method: 'cash' }).expect(400);
    X.priyaClaim = c.id;
    const p = (await api().get(`/api/v1/payroll/preview?employeeId=${E.priya}&period=${prev}`).set(as('acc')).expect(200)).body;
    expect(line(p.pay, /Reimbursement EXP-/)).toMatchObject({ kind: 'earning', amount: 300 });
  });
  test('ledgers keep submitted / approved / paid / payable apart; statement; CSV', async () => {
    const l = (await api().get('/api/v1/ledgers/employees').set(as('acc')).expect(200)).body;
    expect(l.find((x: any) => x.employee_id === E.rahul)).toMatchObject({ submitted: 1700, approved: 1500, paid: 1500, payable: 0, advance_outstanding: 5000 });
    expect(l.find((x: any) => x.employee_id === E.priya)).toMatchObject({ approved: 300, paid: 0, payable: 300 });
    const s = (await api().get(`/api/v1/ledgers/employees/${E.rahul}`).set(as('rahul')).expect(200)).body;
    expect(s).toMatchObject({ companyOwesEmployee: 0, employeeOwesCompany: 5000 });
    await api().get(`/api/v1/ledgers/employees/${E.rahul}`).set(as('priya')).expect(403);
    const pr = (await api().get('/api/v1/ledgers/projects').set(as('acc')).expect(200)).body;
    expect(pr.filter((x: any) => x.name === 'Ayodhya Villa').reduce((a: number, x: any) => a + Number(x.approved), 0)).toBe(1500);
    const csv = (await api().get('/api/v1/ledgers/export.csv?type=employees').set(as('acc')).expect(200)).text;
    expect(csv.split('\n')[0]).toBe('code,full_name,department,submitted,in_review,approved,rejected,paid,payable,advance_outstanding');
    await api().get('/api/v1/ledgers/employees').set(as('vikram')).expect(403);
  });
});

// ===================================================================== payroll lock settles everything once
describe('Payroll lock settles advances and payroll reimbursements exactly once', () => {
  test('calculate → approve → lock', async () => {
    const run = (await api().post('/api/v1/payroll/runs').set(as('acc')).send({ period: prev }).expect(200)).body;
    expect(run.totals.earnings).toBeGreaterThan(0);
    await api().post(`/api/v1/payroll/runs/${prev}/approve`).set(as('hr')).send({}).expect(200);
    await api().post(`/api/v1/payroll/runs/${prev}/lock`).set(as('owner')).send({ acknowledgeWarnings: true, reason: 'Reviewed in test' }).expect(200);
    const rec = (await pg.query('SELECT * FROM advance_recoveries WHERE advance_id=$1', [X.advance])).rows;
    expect(rec.map((r: any) => [r.period, r.source, Number(r.amount)])).toEqual([[prev, 'payroll', 2000]]);
    const c = (await api().get(`/api/v1/expenses/claims/${X.priyaClaim}`).set(as('priya')).expect(200)).body;
    expect(c).toMatchObject({ status: 'paid', paid_amount: 300 }); expect(c.payments[0]).toMatchObject({ method: 'payroll', reference: expect.stringContaining(`PAYROLL-${prev}`) });
  });
  test('allowances and advances cannot start inside a locked month', async () => {
    await api().post('/api/v1/allowances/assignments').set(as('hr')).send({ allowanceTypeId: X.mobile, scopeType: 'employee', scopeId: E.priya, effectiveFrom: `${prev}-15` }).expect(400);
    await api().post('/api/v1/advances').set(as('hr')).send({ employeeId: E.priya, kind: 'loan', amount: 10000, monthlyRecovery: 1000, startPeriod: prev, reason: 'Two-wheeler' }).expect(400);
  });
});

// ===================================================================== Module 22
describe('Module 22 – tasks, performance, appraisals, training', () => {
  test('team task: one row per person; only own team', async () => {
    await api().post('/api/v1/tasks').set(as('vikram')).send({ title: 'Plinth beam check', assigneeIds: [E.priya] }).expect(403);
    await api().post('/api/v1/tasks').set(as('rahul')).send({ title: 'x', assigneeIds: [E.suresh] }).expect(403);
    const t = (await api().post('/api/v1/tasks').set(as('vikram')).send({ title: 'Plinth beam check – Block B', assigneeIds: [E.rahul, E.suresh], projectId: X.project, priority: 'high', dueDate: addDays(today, 3) }).expect(201)).body;
    expect(t).toHaveLength(2); expect(t[0].group_id).toBe(t[0].id); expect(t[1].group_id).toBe(t[0].id); expect(t[0].task_no).toMatch(/^TSK-/);
    X.task = t[0].id;
    expect((await api().get('/api/v1/tasks?view=mine').set(as('rahul')).expect(200)).body).toHaveLength(1);
    await api().get(`/api/v1/tasks/${X.task}`).set(as('priya')).expect(403);
  });
  test('progress with photo → submitted for approval → reopen needs a note → complete', async () => {
    await api().post(`/api/v1/tasks/${X.task}/update`).set(as('suresh')).field('note', 'x').expect(403);
    let r = (await api().post(`/api/v1/tasks/${X.task}/update`).set(as('rahul')).field('progress', '40').field('note', 'Shuttering done').attach('photos', PNG, { filename: 'site.png', contentType: 'image/png' }).expect(200)).body;
    expect(r).toMatchObject({ status: 'in_progress', progress: 40 }); expect(r.attachments).toHaveLength(1);
    r = (await api().post(`/api/v1/tasks/${X.task}/update`).set(as('rahul')).field('status', 'completed').field('note', 'All checked').expect(200)).body;
    expect(r).toMatchObject({ status: 'submitted', progress: 100 });
    expect((await api().get('/api/v1/notifications').set(as('vikram')).expect(200)).body.some((n: any) => n.ref_id === X.task && n.is_approval_request)).toBe(true);
    await api().post(`/api/v1/tasks/${X.task}/review`).set(as('rahul')).send({ decision: 'complete' }).expect(403);
    await api().post(`/api/v1/tasks/${X.task}/review`).set(as('vikram')).send({ decision: 'reopen' }).expect(400);
    expect((await api().post(`/api/v1/tasks/${X.task}/review`).set(as('vikram')).send({ decision: 'reopen', note: 'Photo of corner rebar missing' }).expect(200)).body.status).toBe('reopened');
    await api().post(`/api/v1/tasks/${X.task}/update`).set(as('rahul')).field('status', 'completed').attach('photos', PNG, { filename: 'corner.png', contentType: 'image/png' }).expect(200);
    r = (await api().post(`/api/v1/tasks/${X.task}/review`).set(as('vikram')).send({ decision: 'complete', note: 'Good' }).expect(200)).body;
    expect(r.status).toBe('completed'); expect(r.updates.map((u: any) => u.status)).toEqual(['open', 'in_progress', 'submitted', 'reopened', 'submitted', 'completed']);
  });
  test('performance summary, appraisal share & acknowledge', async () => {
    const s = (await api().get(`/api/v1/performance/summary?employeeId=${E.rahul}`).set(as('vikram')).expect(200)).body;
    expect(s).toMatchObject({ assigned: 1, completed: 1, on_time: 1, reopened: 1, work_logs: 1 });
    await api().get(`/api/v1/performance/summary?employeeId=${E.priya}`).set(as('vikram')).expect(403);
    const base = { periodLabel: 'FY26 H2', periodFrom: `${today.slice(0, 4)}-01-01`, periodTo: today };
    await api().post('/api/v1/appraisals').set(as('vikram')).send({ ...base, employeeId: E.rahul, ratings: { Quality: 6 } }).expect(400);
    await api().post('/api/v1/appraisals').set(as('vikram')).send({ ...base, employeeId: E.vikram, ratings: { Quality: 5 } }).expect(403);
    const a = (await api().post('/api/v1/appraisals').set(as('vikram')).send({ ...base, employeeId: E.rahul, ratings: { Quality: 4, Timeliness: 5, Safety: 3 }, strengths: 'Careful checks' }).expect(201)).body;
    expect(a.overall).toBe(4);
    expect((await api().get('/api/v1/me/appraisals').set(as('rahul')).expect(200)).body).toHaveLength(0); // drafts are private
    const sh = (await api().post(`/api/v1/appraisals/${a.id}/share`).set(as('vikram')).expect(200)).body;
    expect(sh.task_summary).toMatchObject({ completed: 1 });
    await api().post(`/api/v1/appraisals/${a.id}/acknowledge`).set(as('priya')).send({}).expect(403);
    expect((await api().post(`/api/v1/appraisals/${a.id}/acknowledge`).set(as('rahul')).send({ comment: 'Thank you' }).expect(200)).body.status).toBe('acknowledged');
  });
  test('training: nominate and record completion', async () => {
    const t = (await api().post('/api/v1/trainings').set(as('hr')).send({ title: 'Scaffold safety', mode: 'on_site', startDate: today, endDate: today, trainer: 'Safety officer' }).expect(201)).body;
    await api().post('/api/v1/trainings').set(as('vikram')).send({ title: 'x', mode: 'online', startDate: today, endDate: today }).expect(403);
    await api().post(`/api/v1/trainings/${t.id}/participants`).set(as('hr')).send({ employeeIds: [E.rahul, E.suresh] }).expect(200);
    await api().put(`/api/v1/trainings/${t.id}/participants/${E.rahul}`).set(as('hr')).send({ status: 'completed', score: 92 }).expect(200);
    expect((await api().get('/api/v1/me/trainings').set(as('rahul')).expect(200)).body[0]).toMatchObject({ my_status: 'completed', score: 92 });
  });
});

// ===================================================================== Module 23
describe('Module 23 – recruitment, onboarding, documents, warnings, announcements', () => {
  test('recruitment → offer → hire creates the employee and onboarding checklist', async () => {
    const o = (await api().post('/api/v1/recruitment/openings').set(as('hr')).send({ title: 'Site Supervisor', departmentId: X.dSite, positions: 1 }).expect(201)).body;
    const c = (await api().post('/api/v1/recruitment/candidates').set(as('hr')).field('openingId', String(o.id)).field('fullName', 'Mehul Rana').field('mobile', '9876543210').field('source', 'Referral')
      .attach('resume', PDF, { filename: 'mehul.pdf', contentType: 'application/pdf' }).expect(201)).body;
    await api().post('/api/v1/recruitment/candidates').set(as('hr')).field('openingId', String(o.id)).field('fullName', 'Mehul R').field('mobile', '9876543210').expect(400);
    await api().post(`/api/v1/recruitment/candidates/${c.id}/stage`).set(as('hr')).send({ stage: 'interview' }).expect(400);
    await api().post(`/api/v1/recruitment/candidates/${c.id}/hire`).set(as('hr')).send({ joiningDate: today, grossSalary: 22000 }).expect(400);
    await api().post(`/api/v1/recruitment/candidates/${c.id}/stage`).set(as('hr')).send({ stage: 'interview', interviewAt: new Date().toISOString() }).expect(200);
    await api().post(`/api/v1/recruitment/candidates/${c.id}/stage`).set(as('hr')).send({ stage: 'offered' }).expect(400);
    await api().post(`/api/v1/recruitment/candidates/${c.id}/stage`).set(as('hr')).send({ stage: 'offered', offeredSalary: 22000 }).expect(200);
    await api().post(`/api/v1/recruitment/candidates/${c.id}/hire`).set(as('vikram')).send({ joiningDate: today, grossSalary: 22000 }).expect(403);
    const h = (await api().post(`/api/v1/recruitment/candidates/${c.id}/hire`).set(as('hr')).send({ joiningDate: today, grossSalary: 22000, reportingManagerId: E.vikram }).expect(200)).body;
    expect(h.employee.code).toMatch(/^SDI-\d{4}$/); expect(h.openingClosed).toBe(true);
    const ob = (await api().get(`/api/v1/onboarding/${h.employee.id}`).set(as('hr')).expect(200)).body;
    expect(ob).toHaveLength(8);
    expect((await api().post(`/api/v1/onboarding/items/${ob[0].id}`).set(as('hr')).send({ done: true }).expect(200)).body.done_at).toBeTruthy();
    expect((await api().get(`/api/v1/employees/${h.employee.id}/documents`).set(as('hr')).expect(200)).body[0].title).toBe('Resume');
  });
  test('documents are visible only to HR and the employee', async () => {
    const d = (await api().post(`/api/v1/employees/${E.rahul}/documents`).set(as('rahul')).field('docType', 'id_proof').field('title', 'Aadhaar card').attach('file', PDF, { filename: 'id.pdf', contentType: 'application/pdf' }).expect(201)).body;
    await api().get(`/api/v1/employees/${E.rahul}/documents`).set(as('priya')).expect(403);
    await api().get(`/api/v1/employees/${E.rahul}/documents`).set(as('vikram')).expect(403);
    await api().get(`/api/v1/documents/${d.id}/file`).set(as('vikram')).expect(403);
    await api().post(`/api/v1/documents/${d.id}/verify`).set(as('rahul')).expect(403);
    expect((await api().post(`/api/v1/documents/${d.id}/verify`).set(as('hr')).expect(200)).body.verified_at).toBeTruthy();
    await api().get(`/api/v1/documents/${d.id}/file`).set(as('rahul')).expect(200);
  });
  test('warnings: issued, notified, acknowledged only by the employee', async () => {
    const w = (await api().post('/api/v1/hr/warnings').set(as('hr')).send({ employeeId: E.suresh, level: 'written', subject: 'Helmet not worn on site', details: 'Seen without a helmet on the 3rd floor slab twice this week.' }).expect(201)).body;
    await api().post('/api/v1/hr/warnings').set(as('vikram')).send({ employeeId: E.suresh, level: 'verbal', subject: 'x', details: 'xxxxxxxxxxxx' }).expect(403);
    await api().post(`/api/v1/hr/warnings/${w.id}/acknowledge`).set(as('rahul')).send({}).expect(403);
    expect((await api().post(`/api/v1/hr/warnings/${w.id}/acknowledge`).set(as('suresh')).send({ response: 'Will follow' }).expect(200)).body.acknowledged_at).toBeTruthy();
  });
  test('announcements reach only their audience', async () => {
    const a = (await api().post('/api/v1/announcements').set(as('hr')).send({ title: 'Slab casting Saturday', body: 'All site staff report at 7 am.', audience: 'department', audienceId: X.dSite }).expect(201)).body;
    expect(a.recipients).toBe(3); // Vikram, Rahul, Suresh
    expect((await api().get('/api/v1/announcements').set(as('rahul')).expect(200)).body.map((x: any) => x.title)).toContain('Slab casting Saturday');
    expect((await api().get('/api/v1/announcements').set(as('priya')).expect(200)).body.map((x: any) => x.title)).not.toContain('Slab casting Saturday');
    await api().post('/api/v1/announcements').set(as('hr')).send({ title: 'Diwali holidays', body: 'Office closed.', audience: 'all', pinned: true }).expect(201);
    expect((await api().get('/api/v1/announcements').set(as('priya')).expect(200)).body[0].title).toBe('Diwali holidays');
  });
});

describe('Module 23 – exit, clearance and Full & Final', () => {
  test('setup: Rahul holds a laptop and has an approved, unpaid claim', async () => {
    X.asg = (await api().post(`/api/v1/assets/${X.laptop}/issue`).set(as('hr')).send({ employeeId: E.rahul, condition: 'good' }).expect(200)).body.id;
    const c = (await api().post('/api/v1/expenses/claims').set(as('rahul')).send({ title: 'Site tea', items: [{ expenseDate: addDays(today, -1), categoryId: X.meal, description: 'Tea for labour', amount: 400 }] }).expect(201)).body;
    await api().post(`/api/v1/expenses/claims/${c.id}/submit`).set(as('rahul')).expect(200);
    await api().post(`/api/v1/expenses/claims/${c.id}/review`).set(as('acc')).send({ action: 'approve' }).expect(200);
    X.rahulClaim2 = c.id;
  });
  test('employee resigns; HR accepts; checklist built from real records', async () => {
    await api().post('/api/v1/exits').set(as('rahul')).send({ exitType: 'termination', reason: 'xxxxx', requestedLastDay: today }).expect(400);
    const x = (await api().post('/api/v1/exits').set(as('rahul')).send({ exitType: 'resignation', reason: 'Moving to my home town', requestedLastDay: today, noticeDays: 0 }).expect(201)).body;
    await api().post('/api/v1/exits').set(as('rahul')).send({ exitType: 'resignation', reason: 'Again please', requestedLastDay: today }).expect(400);
    X.exit = x.id;
    const d = (await api().post(`/api/v1/exits/${x.id}/decide`).set(as('hr')).send({ decision: 'accept', approvedLastDay: today, comment: 'Notice waived' }).expect(200)).body;
    expect(d.status).toBe('clearance'); expect(d.employee_status).toBe('Notice period');
    expect(d.clearance.map((c: any) => c.item_key)).toEqual(expect.arrayContaining([`asset:${X.asg}`, 'claims', 'leave', 'handover', 'access', 'accounts']));
    expect(d.outstanding.advances[0].outstanding).toBe(3000);
    const un = (await api().get('/api/v1/assets/reports/unreturned').set(as('hr')).expect(200)).body;
    expect(un.find((u: any) => u.full_name === 'Rahul Patel').reason).toBe('leaving');
  });
  test('asset item clears itself only when the asset is returned', async () => {
    const x = (await api().get(`/api/v1/exits/${X.exit}`).set(as('hr')).expect(200)).body;
    const item = x.clearance.find((c: any) => c.item_key === `asset:${X.asg}`);
    await api().post(`/api/v1/exits/${X.exit}/clearance/${item.id}`).set(as('hr')).send({ status: 'cleared' }).expect(400);
    await api().post(`/api/v1/exits/${X.exit}/clearance/${item.id}`).set(as('hr')).send({ status: 'waived', note: 'Lost?' }).expect(403);
    await api().post(`/api/v1/assets/${X.laptop}/return`).set(as('hr')).send({ condition: 'good' }).expect(200);
    const r = (await api().post(`/api/v1/exits/${X.exit}/refresh`).set(as('hr')).expect(200)).body;
    expect(r.clearance.find((c: any) => c.item_key === `asset:${X.asg}`).status).toBe('cleared');
    expect(r.clearance.find((c: any) => c.item_key === 'claims').status).toBe('cleared');
  });
  test('F&F prepared with every line explained; approval is maker-checker and needs full clearance', async () => {
    const p = (await api().post(`/api/v1/exits/${X.exit}/fnf/prepare`).set(as('hr')).send({ adjustments: [{ kind: 'earning', label: 'Bonus (pro-rata)', amount: 1000, reason: 'Festival bonus as per letter' }] }).expect(200)).body;
    const codes = p.fnf.lines.map((l: any) => l.code);
    expect(codes).toEqual(expect.arrayContaining(['salary', 'reimbursement', 'advance_recovery', 'manual']));
    expect(p.fnf.lines.find((l: any) => l.code === 'advance_recovery').amount).toBe(3000);
    expect(p.fnf.lines.find((l: any) => l.code === 'reimbursement').amount).toBe(400);
    expect(p.fnf.net).toBe(Math.round((p.fnf.earnings - p.fnf.deductions) * 100) / 100);
    await api().post(`/api/v1/exits/${X.exit}/fnf/approve`).set(as('hr')).expect(403);
    await api().post(`/api/v1/exits/${X.exit}/fnf/approve`).set(as('owner')).expect(400); // handover / access / accounts pending
    const items = (await api().get(`/api/v1/exits/${X.exit}`).set(as('hr')).expect(200)).body.clearance;
    const id = (k: string) => items.find((c: any) => c.item_key === k).id;
    await api().post(`/api/v1/exits/${X.exit}/clearance/${id('accounts')}`).set(as('vikram')).send({ status: 'cleared' }).expect(403);
    await api().post(`/api/v1/exits/${X.exit}/clearance/${id('handover')}`).set(as('vikram')).send({ status: 'cleared', note: 'Drawings handed over' }).expect(200);
    await api().post(`/api/v1/exits/${X.exit}/clearance/${id('access')}`).set(as('hr')).send({ status: 'cleared' }).expect(200);
    await api().post(`/api/v1/exits/${X.exit}/clearance/${id('accounts')}`).set(as('acc')).send({ status: 'cleared' }).expect(200);
    expect((await api().get('/api/v1/me/exit').set(as('rahul')).expect(200)).body.fnf).toBeNull(); // draft not shown to the employee
    expect((await api().post(`/api/v1/exits/${X.exit}/fnf/approve`).set(as('owner')).expect(200)).body.fnf.status).toBe('approved');
    await api().post(`/api/v1/exits/${X.exit}/fnf/prepare`).set(as('hr')).send({}).expect(400); // approved = frozen
  });
  test('payment closes everything: advance, claim, employee Exited, login disabled at once', async () => {
    await api().post(`/api/v1/exits/${X.exit}/fnf/pay`).set(as('hr')).send({ paidOn: today, method: 'bank_transfer', reference: 'FNF-UTR-1' }).expect(403);
    await api().post(`/api/v1/exits/${X.exit}/fnf/pay`).set(as('acc')).send({ paidOn: today, method: 'bank_transfer' }).expect(400);
    const r = (await api().post(`/api/v1/exits/${X.exit}/fnf/pay`).set(as('acc')).send({ paidOn: today, method: 'bank_transfer', reference: 'FNF-UTR-1' }).expect(200)).body;
    expect(r.status).toBe('closed'); expect(r.fnf.status).toBe('paid'); expect(r.employee_status).toBe('Exited');
    expect((await pg.query('SELECT status FROM salary_advances WHERE id=$1', [X.advance])).rows[0].status).toBe('closed');
    expect((await pg.query('SELECT status, paid_amount FROM expense_claims WHERE id=$1', [X.rahulClaim2])).rows[0]).toMatchObject({ status: 'paid', paid_amount: 400 });
    await api().get('/api/v1/me/profile').set(as('rahul')).expect(401);
    await api().post('/api/v1/auth/login').send({ login: 'rahul', password: 'rahul#Pass2026' }).expect(401);
    await expect(pg.query(`UPDATE fnf_settlements SET net=0 WHERE exit_id=$1`, [X.exit])).rejects.toThrow(/paid and final/);
  });
  test('payroll does not pay the final month again', async () => {
    const run = (await api().post('/api/v1/payroll/runs').set(as('acc')).send({ period: thisMonth }).expect(200)).body;
    expect(run.totals.skipped.some((s: string) => /Full & Final/.test(s))).toBe(true);
  });
  test('every Phase 3 money action is in the audit log', async () => {
    const a = (await api().get('/api/v1/audit?limit=1000').set(as('owner')).expect(200)).body.map((x: any) => x.action);
    expect(a).toEqual(expect.arrayContaining(['asset_issued', 'asset_recovery_approved', 'allowance_approved', 'advance_approved', 'expense_approve', 'expense_paid', 'payroll_locked', 'fnf_prepared', 'fnf_approved', 'fnf_paid', 'candidate_hired', 'warning_issued']));
  });
});
