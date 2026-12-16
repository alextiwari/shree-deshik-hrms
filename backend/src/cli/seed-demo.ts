/**
 * DEMO DATA SEEDER — for preview / training environments only.
 * Refuses to run when NODE_ENV=production. All seeded people are fictional and marked "(Demo)" in notes.
 * Usage: DEMO_PASSWORD='YourDemoPass123' node dist/cli/seed-demo.js
 */
import { Client } from 'pg';
import bcrypt from 'bcryptjs';
import { config } from '../core/config';
import { migrate } from '../db/migrate';
import { encrypt } from '../core/crypto';
import { generateToneWav } from '@sdi/audio-studio';
import { SHREE_DESHIK_LIGHT, SHREE_DESHIK_DARK } from '@sdi/theme-builder';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

if (config.isProd) { console.error('Refusing to seed demo data in production.'); process.exit(1); }
const PW = process.env.DEMO_PASSWORD;
if (!PW || PW.length < 10) { console.error('Set DEMO_PASSWORD (min 10 chars) — there is no default password.'); process.exit(1); }

let seed = 20261128; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pickR = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];

async function main() {
  await migrate(() => {});
  const c = new Client({ connectionString: config.databaseUrl }); await c.connect();
  const q = async (sql: string, p: any[] = []) => (await c.query(sql, p)).rows;
  if ((await q('SELECT count(*)::int n FROM users'))[0].n > 0) { console.log('Database already has users — demo seed skipped.'); await c.end(); return; }
  await c.query('BEGIN');
  const hash = await bcrypt.hash(PW as string, 10);

  const dept = async (name: string) => (await q('INSERT INTO departments(company_id, name) VALUES (1,$1) RETURNING id', [name]))[0].id;
  const D = { mgmt: await dept('Management'), hr: await dept('Human Resources'), acc: await dept('Accounts'), civil: await dept('Civil & Construction'), sales: await dept('Sales & CRM'), admin: await dept('Administration') };
  const desig = async (name: string, level: number) => (await q('INSERT INTO designations(name, level) VALUES ($1,$2) RETURNING id', [name, level]))[0].id;
  const G = { md: await desig('Managing Director', 10), hrm: await desig('HR Manager', 7), acct: await desig('Senior Accountant', 6), pm: await desig('Project Manager', 7), se: await desig('Site Engineer', 5), sup: await desig('Site Supervisor', 4), sx: await desig('Sales Executive', 3), oa: await desig('Office Assistant', 2), drv: await desig('Driver', 2) };
  const proj = async (code: string, name: string, client: string, budget: number) => (await q(`INSERT INTO projects(company_id, code, name, client_name, start_date, status, budget) VALUES (1,$1,$2,$3,'2026-01-15','active',$4) RETURNING id`, [code, name, client, budget]))[0].id;
  const P = { av: await proj('AV', 'Ayodhya Villa', 'Plotted villas – 51 units', 85000000), de: await proj('DE', 'Divine Enclave', 'Residential enclave', 62000000), ai: await proj('AIP', 'Ananta Industrial Park', 'Industrial plots', 140000000) };
  // NOTE: sample coordinates for preview; replace with surveyed site coordinates in Site Management.
  const site = async (pid: number, name: string, lat: number, lng: number, r: number) => (await q('INSERT INTO sites(project_id, name, address, latitude, longitude, geofence_radius_m) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [pid, name, 'Sample location – update in Site Management', lat, lng, r]))[0].id;
  const S = { office: await site(P.av, 'Head Office', 26.7922, 82.1998, 150), av: await site(P.av, 'Ayodhya Villa – Main Site', 26.7701, 82.1405, 300), de: await site(P.de, 'Divine Enclave – Block A', 26.8145, 82.2190, 250), ai: await site(P.ai, 'Ananta Industrial Park – Gate 1', 26.7425, 82.2601, 400) };
  const shift = async (name: string, t: string, s: string, e: string, br: number, gr: number) => (await q('INSERT INTO shifts(name, shift_type, start_time, end_time, break_minutes, grace_minutes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [name, t, s, e, br, gr]))[0].id;
  const SH = { office: await shift('Office General 09:30–18:30', 'general', '09:30', '18:30', 60, 10), site: await shift('Site Day 08:00–17:00', 'site', '08:00', '17:00', 60, 15), field: await shift('Field 10:00–16:00 (6h)', 'field', '10:00', '16:00', 0, 10), night: await shift('Night Security 22:00–06:00', 'night', '22:00', '06:00', 30, 10) };

  // Policies (versioned; active from 2026-01-01). Admin can change all of these values in Salary Rules.
  const att = { full_day_threshold: { type: 'percent', value: 90 }, half_day_threshold: { type: 'percent', value: 50 }, early_leave_grace_minutes: 10, missing_punch_treatment: 'missed_punch', overtime: { enabled: true, min_minutes_beyond_required: 30, max_minutes_per_day: 240 } };
  const sal = { days_basis: 'calendar', paid_weekly_offs: true, paid_holidays: true, half_day_pay_fraction: 0.5, short_hours: 'prorata', late: { method: 'half_day_after_n', n: 3, free_instances: 2 }, early_departure: { method: 'fixed_per_instance', amount: 100, free_instances: 2 }, overtime: { enabled: true, rate_multiplier: 2 }, prorate_fixed_allowances: true, basic_percent_of_gross: 50,
    statutory: { pf: { enabled: true, employee_percent: 12, wage_ceiling: 15000 }, esi: { enabled: true, employee_percent: 0.75, gross_ceiling: 21000 }, professional_tax: { enabled: false, monthly_amount: 0 } }, max_total_deduction_percent: 50 };
  const daily = { ...sal, days_basis: 'working_days', paid_weekly_offs: false, late: { method: 'per_minute', amount: 2, free_minutes: 30 }, statutory: { ...sal.statutory, pf: { ...sal.statutory.pf, enabled: false } } };
  await q(`INSERT INTO policies(policy_key, kind, name, version, rules, effective_from, status, change_reason, approved_at) VALUES
    ('default','attendance','Standard Attendance Rules',1,$1,'2026-01-01','active','Initial configuration',now()),
    ('default','salary','Standard Monthly Salary',1,$2,'2026-01-01','active','Initial configuration',now()),
    ('daily-wage','salary','Daily Wage – Site Workers',1,$3,'2026-01-01','active','Initial configuration',now())`, [JSON.stringify(att), JSON.stringify(sal), JSON.stringify(daily)]);

  const role = async (k: string) => (await q('SELECT id FROM roles WHERE key=$1', [k]))[0].id;
  let n = 0;
  const emp = async (o: any) => {
    n++; const code = `SDI-${String(n).padStart(4, '0')}`; await q(`SELECT nextval('employee_code_seq')`);
    const r = (await q(`INSERT INTO employees(employee_code, first_name, last_name, email, phone, joining_date, employment_type, status, company_id, department_id, designation_id, project_id, site_id, shift_id, reporting_manager_id, senior_id, monthly_salary, salary_basis, daily_rate, salary_policy_key, weekly_off_days, daily_hours, bank_account_enc, ifsc, bank_name, gps_consent_at, address)
      VALUES ($1,$2,$3,$4,$5,$6,$7,'active',1,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,'SBIN0001234','State Bank of India',$22,'Demo address, Ayodhya (Demo)') RETURNING id`,
      [code, o.first, o.last, o.email, o.phone, o.join ?? '2025-04-01', o.type ?? 'full_time', o.dept, o.desig, o.proj ?? null, o.site, o.shift, o.mgr ?? null, o.senior ?? null, o.salary ?? 0, o.basis ?? 'monthly', o.daily ?? null, o.policy ?? null, o.offs ?? [0], o.hours ?? null, encrypt(String(30000000000 + n * 7919)), o.consent === false ? null : '2026-01-05T04:00:00Z']))[0].id;
    if (o.role) await q('INSERT INTO users(email, password_hash, role_id, employee_id) VALUES ($1,$2,$3,$4)', [o.email, hash, await role(o.role), r]);
    return r;
  };
  const md = await emp({ first: 'Rajesh', last: 'Deshik', email: 'admin@shreedeshik.demo', phone: '9800000001', dept: D.mgmt, desig: G.md, site: S.office, shift: SH.office, salary: 150000, role: 'super_admin', offs: [0] });
  const hr = await emp({ first: 'Priya', last: 'Sharma', email: 'hr@shreedeshik.demo', phone: '9800000002', dept: D.hr, desig: G.hrm, site: S.office, shift: SH.office, mgr: md, salary: 55000, role: 'hr_manager', offs: [0] });
  const acc = await emp({ first: 'Amit', last: 'Gupta', email: 'accounts@shreedeshik.demo', phone: '9800000003', dept: D.acc, desig: G.acct, site: S.office, shift: SH.office, mgr: md, salary: 48000, role: 'accountant', offs: [0] });
  const pm = await emp({ first: 'Vikram', last: 'Singh', email: 'pm@shreedeshik.demo', phone: '9800000004', dept: D.civil, desig: G.pm, proj: P.av, site: S.av, shift: SH.site, mgr: md, salary: 70000, role: 'department_head', offs: [0] });
  const sm = await emp({ first: 'Suresh', last: 'Yadav', email: 'site@shreedeshik.demo', phone: '9800000005', dept: D.civil, desig: G.se, proj: P.av, site: S.av, shift: SH.site, mgr: pm, salary: 42000, role: 'site_manager', offs: [0] });
  await q('UPDATE departments SET head_employee_id=$1 WHERE id=$2', [pm, D.civil]); await q('UPDATE departments SET head_employee_id=$1 WHERE id=$2', [hr, D.hr]); await q('UPDATE departments SET head_employee_id=$1 WHERE id IN ($2,$3)', [md, D.mgmt, D.acc]);
  const workers = [
    await emp({ first: 'Ravi', last: 'Kumar', email: 'ravi@shreedeshik.demo', phone: '9800000011', dept: D.civil, desig: G.sup, proj: P.av, site: S.av, shift: SH.site, mgr: sm, senior: sm, salary: 26000, role: 'employee' }),
    await emp({ first: 'Anjali', last: 'Verma', email: 'anjali@shreedeshik.demo', phone: '9800000012', dept: D.sales, desig: G.sx, proj: P.de, site: S.de, shift: SH.field, mgr: md, salary: 24000, role: 'employee', offs: [0, 6] }),
    await emp({ first: 'Mohit', last: 'Tiwari', email: 'mohit@shreedeshik.demo', phone: '9800000013', dept: D.civil, desig: G.se, proj: P.ai, site: S.ai, shift: SH.site, mgr: pm, salary: 38000, role: 'employee' }),
    await emp({ first: 'Sunita', last: 'Devi', email: 'sunita@shreedeshik.demo', phone: '9800000014', dept: D.admin, desig: G.oa, site: S.office, shift: SH.office, mgr: hr, salary: 16000, role: 'employee', hours: 8.5 }),
    await emp({ first: 'Ramesh', last: 'Prajapati', email: 'ramesh@shreedeshik.demo', phone: '9800000015', dept: D.civil, desig: G.sup, proj: P.av, site: S.av, shift: SH.site, mgr: sm, type: 'daily_wage', basis: 'daily', daily: 750, policy: 'daily-wage', role: 'employee' }),
    await emp({ first: 'Deepak', last: 'Mishra', email: 'deepak@shreedeshik.demo', phone: '9800000016', dept: D.admin, desig: G.drv, site: S.office, shift: SH.office, mgr: hr, salary: 18000, role: 'employee' }),
    await emp({ first: 'Kavita', last: 'Pandey', email: 'kavita@shreedeshik.demo', phone: '9800000017', dept: D.sales, desig: G.sx, proj: P.av, site: S.office, shift: SH.field, mgr: md, salary: 22000, role: 'employee', offs: [3], consent: false }),
    await emp({ first: 'Arjun', last: 'Maurya', email: 'arjun@shreedeshik.demo', phone: '9800000018', dept: D.civil, desig: G.sup, proj: P.de, site: S.de, shift: SH.night, mgr: pm, salary: 20000, role: 'employee' }),
  ];
  const all = [md, hr, acc, pm, sm, ...workers];
  await q(`INSERT INTO org_approvers(approver_type, user_id) SELECT 'hr', id FROM users WHERE email='hr@shreedeshik.demo' UNION ALL SELECT 'accountant', id FROM users WHERE email='accounts@shreedeshik.demo' UNION ALL SELECT 'company_head', id FROM users WHERE email='admin@shreedeshik.demo'`);
  // Leave policy: staff categories decide the approval chain (policy §7); balances go through the leave ledger
  await q(`UPDATE employees SET staff_category = CASE
      WHEN id=$1 THEN 'senior_management' WHEN id IN ($2,$3) THEN 'site_engineer'
      WHEN email IN ('ravi@shreedeshik.demo','arjun@shreedeshik.demo') THEN 'site_supervisor' WHEN email='mohit@shreedeshik.demo' THEN 'site_engineer'
      WHEN email='ramesh@shreedeshik.demo' THEN 'site_labour' ELSE 'office_staff' END`, [md, pm, sm]);
  await q(`UPDATE projects SET manager_employee_id=$1`, [pm]);
  await q(`UPDATE sites SET supervisor_employee_id=(SELECT id FROM employees WHERE email='ravi@shreedeshik.demo') WHERE id=$1`, [S.av]);
  await q(`UPDATE employees SET gender = CASE WHEN first_name IN ('Priya','Anjali','Sunita','Kavita') THEN 'female' ELSE 'male' END WHERE gender IS NULL`);
  await q(`UPDATE leave_types SET annual_quota = CASE code WHEN 'CL' THEN 7 WHEN 'SL' THEN 7 WHEN 'EMG' THEN 3 ELSE annual_quota END`);
  // Leave years 2026 … current year (India time): the demo database must have a balance for "this year" whenever it is seeded
  // (on the live server the January year-opening job does this; demo / CI data would otherwise stop at 2026).
  const curYear = Number(new Date(Date.now() + 330 * 60000).toISOString().slice(0, 4));
  for (let y = 2026; y <= Math.max(2026, curYear); y++) {
    await q(`INSERT INTO leave_ledger(employee_id, leave_type_id, year, entry_type, days, note) SELECT e.id, t.id, $1::int, 'annual_credit', t.annual_quota, 'Credited 1 Jan ' || $1::text FROM employees e CROSS JOIN leave_types t WHERE t.deducts_balance AND t.annual_quota > 0 AND t.credit_mode IN ('annual_fixed','manual')`, [y]);
    await q(`INSERT INTO leave_ledger(employee_id, leave_type_id, year, entry_type, days, note) SELECT e.id, t.id, $1::int, 'carry_forward', 15, 'EL brought forward from ' || ($1::int - 1)::text FROM employees e CROSS JOIN leave_types t WHERE t.code='EL'`, [y]);
  }
  await q(`INSERT INTO leave_balances(employee_id, leave_type_id, year, allocated, carried_forward) SELECT employee_id, leave_type_id, year, sum(days), COALESCE(sum(days) FILTER (WHERE entry_type='carry_forward'),0) FROM leave_ledger GROUP BY 1,2,3
    ON CONFLICT (employee_id, leave_type_id, year) DO UPDATE SET allocated=EXCLUDED.allocated, carried_forward=EXCLUDED.carried_forward`);
  await q(`INSERT INTO holidays(holiday_date, name, holiday_type, is_compulsory) VALUES ('2026-01-26','Republic Day','national',true),('2026-03-04','Holi','festival',false),('2026-08-15','Independence Day','national',true),('2026-10-02','Gandhi Jayanti','national',true),('2026-10-20','Dussehra','festival',false),('2026-11-08','Diwali','festival',false),('2026-11-09','Govardhan Puja','festival',false),('2026-12-25','Christmas','festival',false)`);
  for (let y = 2027; y <= curYear; y++) await q(`INSERT INTO holidays(holiday_date, name, holiday_type, is_compulsory) VALUES ($1,'Republic Day','national',true),($2,'Independence Day','national',true),($3,'Gandhi Jayanti','national',true),($4,'Christmas','festival',false) ON CONFLICT DO NOTHING`, [`${y}-01-26`, `${y}-08-15`, `${y}-10-02`, `${y}-12-25`]);

  // Historical attendance (Oct 1 → yesterday) with realistic variation
  const hol = new Set((await q('SELECT holiday_date::text d FROM holidays')).map(r => r.d));
  const shifts = Object.fromEntries((await q('SELECT id, start_time::text s, end_time::text e FROM shifts')).map(r => [r.id, r]));
  const emps = await q('SELECT id, shift_id, weekly_off_days, site_id FROM employees');
  const siteRows = Object.fromEntries((await q('SELECT id, latitude, longitude FROM sites')).map(r => [r.id, r]));
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  for (let d = new Date('2026-10-01T00:00:00Z'); d.toISOString().slice(0, 10) < today; d.setUTCDate(d.getUTCDate() + 1)) {
    const ds = d.toISOString().slice(0, 10); if (hol.has(ds)) continue;
    for (const e of emps) {
      if (e.weekly_off_days.includes(d.getUTCDay())) continue;
      const r = rnd(); if (r < 0.04) continue; // absent
      const sh = shifts[e.shift_id]; const [sh_h, sh_m] = sh.s.split(':').map(Number); const [eh, em] = sh.e.split(':').map(Number);
      const lateBy = r < 0.12 ? 15 + Math.floor(rnd() * 40) : Math.floor(rnd() * 12) - 6;
      const inMin = sh_h * 60 + sh_m + lateBy;
      let outMin = eh * 60 + em + (r > 0.9 ? 60 + Math.floor(rnd() * 90) : Math.floor(rnd() * 20) - 5);
      if (r > 0.04 && r < 0.06) outMin = inMin + 240; // half day
      if (outMin <= inMin) outMin += 1440;
      const base = Date.parse(ds + 'T00:00:00+05:30');
      const pin = new Date(base + inMin * 60000), pout = new Date(base + outMin * 60000);
      const s = siteRows[e.site_id]; const jitter = () => (rnd() - 0.5) * 0.0012;
      await q(`INSERT INTO attendance(employee_id, work_date, punch_in_at, punch_out_at, in_lat, in_lng, in_accuracy_m, in_within_geofence, in_site_id, out_lat, out_lng, out_within_geofence, late_minutes, worked_minutes, day_status, source)
        VALUES ($1,$2,$3,$4,$5,$6,$7,true,$8,$5,$6,true,$9,$10,'present','mobile')`, [e.id, ds, pin, pout, Number(s.latitude) + jitter(), Number(s.longitude) + jitter(), 8 + Math.round(rnd() * 20), e.site_id, Math.max(0, lateBy > 10 ? lateBy : 0), outMin - inMin - 60]);
    }
  }
  // Today: some employees currently working with live GPS sessions (Saturday – employees with Sat off are excluded)
  const nowMs = Date.now();
  for (const e of emps.filter(x => [pm, sm, workers[0], workers[2], workers[4], acc, hr].includes(x.id))) {
    const s = siteRows[e.site_id]; const started = new Date(nowMs - (2 + rnd() * 4) * 3600000);
    const a = (await q(`INSERT INTO attendance(employee_id, work_date, punch_in_at, in_lat, in_lng, in_accuracy_m, in_within_geofence, in_site_id, source) VALUES ($1,$2,$3,$4,$5,12,true,$6,'mobile') RETURNING id`, [e.id, today, started, s.latitude, s.longitude, e.site_id]))[0].id;
    const gs = (await q('INSERT INTO gps_sessions(employee_id, attendance_id, started_at) VALUES ($1,$2,$3) RETURNING id', [e.id, a, started]))[0].id;
    let lat = Number(s.latitude), lng = Number(s.longitude); let dist = 0; const pts = 14;
    for (let i = 0; i < pts; i++) {
      const t = new Date(started.getTime() + (nowMs - 60000 - started.getTime()) * i / (pts - 1));
      const nl = lat + (rnd() - 0.5) * 0.002, ng = lng + (rnd() - 0.5) * 0.002; dist += Math.hypot((nl - lat) * 111000, (ng - lng) * 99000); lat = nl; lng = ng;
      await q('INSERT INTO gps_points(session_id, employee_id, latitude, longitude, accuracy_m, recorded_at, battery_pct, nearest_site_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [gs, e.id, lat, lng, 6 + Math.round(rnd() * 25), t, 40 + Math.round(rnd() * 55), e.site_id]);
    }
    await q('UPDATE gps_sessions SET point_count=$2, distance_m=$3 WHERE id=$1', [gs, pts, Math.round(dist)]);
  }

  // Assets
  const cat = async (code: string) => (await q('SELECT id FROM asset_categories WHERE code=$1', [code]))[0].id;
  const asset = async (code: string, c: string, name: string, brand: string, model: string, serial: string, cost: number, extra: any = {}) => (await q(`INSERT INTO assets(asset_code, category_id, name, brand, model, serial_no, imei, phone_number, registration_no, purchase_date, purchase_cost, warranty_until, condition, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'2025-06-10',$10,'2027-06-09','good','in_stock') RETURNING id`, [code, await cat(c), name, brand, model, serial, extra.imei ?? null, extra.phone ?? null, extra.reg ?? null, cost]))[0].id;
  const A = [await asset('AST-LAP-001', 'LAPTOP', 'Dell Latitude 3440', 'Dell', 'Latitude 3440', 'DL3440-7781', 62000), await asset('AST-LAP-002', 'LAPTOP', 'HP ProBook 440', 'HP', 'ProBook 440 G10', 'HP440-1123', 58000),
    await asset('AST-MOB-001', 'MOBILE', 'Samsung Galaxy M35', 'Samsung', 'M35', 'SM-M35-551', 18000, { imei: '356789104455661' }), await asset('AST-SIM-001', 'SIM', 'Jio Postpaid SIM', 'Jio', 'Postpaid', 'SIM-89910', 0, { phone: '9800100001' }),
    await asset('AST-VEH-001', 'VEHICLE', 'Mahindra Bolero', 'Mahindra', 'Bolero B6', 'MBOL-2025-11', 980000, { reg: 'UP42 AB 1234' }), await asset('AST-TAB-001', 'TABLET', 'Lenovo Tab M10', 'Lenovo', 'M10 Gen 3', 'LTM10-883', 16000),
    await asset('AST-TOOL-001', 'TOOLS', 'Total Station (Survey)', 'Sokkia', 'iM-52', 'SOK-iM52-09', 420000), await asset('AST-ID-001', 'IDCARD', 'Employee ID Card', 'SDI', 'PVC', 'ID-0011', 150)];
  const issue = async (aid: number, eid: number, ack: boolean) => { await q(`INSERT INTO asset_assignments(asset_id, employee_id, issued_at, issued_by, issue_condition, acknowledged_at) VALUES ($1,$2,'2026-09-01T05:00:00Z',1,'good',$3)`, [aid, eid, ack ? '2026-09-01T06:00:00Z' : null]); await q(`UPDATE assets SET status='assigned', current_employee_id=$2 WHERE id=$1`, [aid, eid]); };
  await issue(A[0], acc, true); await issue(A[2], sm, true); await issue(A[3], sm, true); await issue(A[4], workers[5], true); await issue(A[6], workers[2], false); await issue(A[7], workers[0], false);

  // Allowances
  const at = async (code: string) => (await q('SELECT id FROM allowance_types WHERE code=$1', [code]))[0].id;
  const petrol = (await q(`INSERT INTO employee_allowances(allowance_type_id, scope, employee_id, amount, monthly_limit, effective_from, notes) VALUES ($1,'employee',$2,3.5,3500,'2026-04-01','₹3.5/km, max ₹3,500/month') RETURNING id`, [await at('PETROL'), workers[1]]))[0].id;
  await q(`INSERT INTO employee_allowances(allowance_type_id, scope, department_id, amount, effective_from) VALUES ($1,'department',$2,500,'2026-04-01')`, [await at('MOBILE'), D.sales]);
  await q(`INSERT INTO employee_allowances(allowance_type_id, scope, project_id, amount, effective_from) VALUES ($1,'project',$2,80,'2026-04-01')`, [await at('FOOD'), P.ai]);
  await q(`INSERT INTO employee_allowances(allowance_type_id, scope, employee_id, amount, effective_from) VALUES ($1,'employee',$2,2000,'2026-04-01')`, [await at('VEHICLE'), pm]);
  for (let i = 1; i <= 20; i++) await q(`INSERT INTO allowance_usage(employee_allowance_id, employee_id, usage_date, quantity, note) VALUES ($1,$2,$3,$4,'Client visits')`, [petrol, workers[1], `2026-10-${String(i).padStart(2, '0')}`, 30 + Math.round(rnd() * 40)]);
  await q(`INSERT INTO salary_advances(employee_id, kind, principal, monthly_installment, issued_on, approved_by) VALUES ($1,'advance',10000,2500,'2026-09-15',1)`, [workers[3]]);

  // Audio: original generated tones (licence-free) for each event
  const storage = config.storageDir; fs.mkdirSync(path.join(storage, 'seed'), { recursive: true });
  const tones: [string, string, number[]][] = [['good_morning', 'Morning chime', [523, 659, 784]], ['good_afternoon', 'Afternoon chime', [587, 740, 880]], ['attendance_success', 'Punch-in success', [784, 1047]], ['checkout_thanks', 'Check-out thank you', [880, 698, 587]], ['attendance_reminder', 'Attendance reminder', [660, 660, 880]], ['late_alert', 'Late alert', [440, 330, 440, 330]], ['duty_ending', 'Duty ending', [698, 587, 523]], ['custom_ringtone', 'Classic ring', [880, 0, 880, 0, 880]]];
  for (const [cat2, title, f] of tones) {
    const buf = Buffer.from(generateToneWav(f, 200)); const name = `seed/${crypto.randomUUID()}.wav`; fs.writeFileSync(path.join(storage, name), buf);
    const fid = (await q(`INSERT INTO files(original_name, stored_name, mime_type, size_bytes, sha256, purpose) VALUES ($1,$2,'audio/wav',$3,$4,'audio') RETURNING id`, [`${title}.wav`, name, buf.length, crypto.createHash('sha256').update(buf).digest('hex')]))[0].id;
    const clip = (await q(`INSERT INTO audio_clips(file_id, title, category, source, license_note, duration_sec) VALUES ($1,$2,$3,'company_recording','Original tone generated by the system',$4) RETURNING id`, [fid, title, cat2, f.length * 0.2]))[0].id;
    await q(`INSERT INTO audio_assignments(event_key, clip_id, scope) VALUES ($1,$2,'company')`, [cat2, clip]);
  }

  // Themes
  await q(`INSERT INTO themes(name, target, light, dark, default_mode, is_active_admin, is_active_employee) VALUES ('Shree Deshik Corporate','both',$1,$2,'light',NOT EXISTS (SELECT 1 FROM themes WHERE is_active_admin),true)`, [JSON.stringify(SHREE_DESHIK_LIGHT), JSON.stringify(SHREE_DESHIK_DARK)]);
  await q(`INSERT INTO themes(name, target, light, dark, default_mode) VALUES ('Royal Navy','both',$1,$2,'dark')`, [JSON.stringify({ ...SHREE_DESHIK_LIGHT, primary: '#1F4FA8', accent: '#E06A37', sidebar: '#0E1B36' }), JSON.stringify({ ...SHREE_DESHIK_DARK, primary: '#5B8DEF', primaryText: '#0A1020' })]);

  // Announcements, tasks, work logs, recruitment
  await q(`INSERT INTO announcements(title, body, created_by) VALUES ('Safety week at all sites','Helmets and safety shoes are mandatory at every site from Monday. Site managers will conduct toolbox talks at 8:15 AM.',1),('Diwali bonus credited','Festival bonus has been processed with October payroll. Check your payslip in the app.',1)`);
  await q(`INSERT INTO tasks(title, description, assigned_to, assigned_by, project_id, site_id, priority, due_date, status) VALUES
    ('Complete plinth inspection – Villas 12-18','Check levels and photograph reinforcement before casting',$1,1,$2,$3,'high','2026-11-30','in_progress'),
    ('Submit weekly material consumption','Cement, steel, sand – Ayodhya Villa',$4,1,$2,$3,'medium','2026-11-29','open'),
    ('Site visit with buyers – Divine Enclave','3 families visiting Sunday',$5,1,$6,$7,'medium','2026-11-29','open'),
    ('Boundary survey – Industrial Park Gate 1','Use total station AST-TOOL-001',$8,1,$9,$10,'urgent','2026-11-28','submitted')`, [workers[0], P.av, S.av, sm, workers[1], P.de, S.de, workers[2], P.ai, S.ai]);
  await q(`INSERT INTO work_logs(employee_id, log_date, activity_type, project_id, site_id, title, description, hours, km_travelled, achievements) VALUES
    ($1,'2026-11-27','site_visit',$2,$3,'Shuttering check & labour allocation','Villa 14-16 shuttering approved',8,12,'3 villas ready for casting'),
    ($4,'2026-11-27','client_meeting',$5,$6,'Buyer meeting – plot B-21','Explained payment plan',5,46,'Token received for B-21'),
    ($7,'2026-11-27','purchase',$8,$9,'Bought binding wire & PVC pipes','Local vendor, bill attached in expenses',2,18,null)`, [workers[0], P.av, S.av, workers[1], P.de, S.de, workers[2], P.ai, S.ai]);
  const op = (await q(`INSERT INTO job_openings(title, department_id, designation_id, site_id, positions) VALUES ('Site Engineer (Civil)',$1,$2,$3,2) RETURNING id`, [D.civil, G.se, S.ai]))[0].id;
  await q(`INSERT INTO candidates(opening_id, full_name, phone, email, stage) VALUES ($1,'Nikhil Srivastava','9811111111','nikhil.demo@example.com','interview'),($1,'Pooja Rawat','9822222222','pooja.demo@example.com','screening')`, [op]);

  await c.query('COMMIT'); await c.end();
  console.log(`Demo data seeded: ${all.length} employees. Logins: admin@shreedeshik.demo, hr@…, accounts@…, site@…, pm@…, ravi@…, anjali@… (password from DEMO_PASSWORD).`);
}
main().catch(e => { console.error(e); process.exit(1); });
