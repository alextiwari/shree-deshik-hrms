/**
 * DEMO DATA ONLY – for previews, training and acceptance testing on a SEPARATE demo database.
 * Every demo person is named "(DEMO)" and every login uses the demo password below.
 * The script refuses to run when NODE_ENV=production or when the database already has users.
 *
 *   DATABASE_URL=postgres://…/sdi_hrms_demo API_URL=http://localhost:4000 npm run seed:demo
 * (run `npm run migrate` first and keep the API running on API_URL)
 */
import { Client } from 'pg';
import { hash } from '@node-rs/argon2';

const DEMO_PASSWORD = 'Demo#Pass2026';
const API = `${process.env.API_URL || 'http://localhost:4000'}/api/v1`;
const ist = (d: string, t: string) => new Date(`${d}T${t}:00+05:30`).toISOString();
const iso = (d: Date) => d.toISOString().slice(0, 10);
const todayIST = () => iso(new Date(Date.now() + 5.5 * 3600e3));
const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return iso(x); };
const dow = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to load demo data with NODE_ENV=production');
  const pg = new Client({ connectionString: process.env.DATABASE_URL }); await pg.connect();
  if ((await pg.query('SELECT count(*)::int n FROM users')).rows[0].n) throw new Error('Database already has users – demo data goes only into an empty demo database');
  const today = todayIST(); const first = `${today.slice(0, 7)}-01`; const prevStart = (() => { const d = new Date(`${first}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return iso(d); })();
  const q = async (s: string, p: any[] = []) => (await pg.query(s, p)).rows;
  const one = async (s: string, p: any[] = []) => (await q(s, p))[0];

  await q(`INSERT INTO company (id, name, tagline, city, state) VALUES (1,'Shree Deshik Infra (DEMO)','Your Future, Our Foundation','Surat','Gujarat') ON CONFLICT (id) DO NOTHING`).catch(() => q(`INSERT INTO company (id, name, tagline) VALUES (1,'Shree Deshik Infra (DEMO)','Your Future, Our Foundation') ON CONFLICT (id) DO NOTHING`));
  const dept: Record<string, number> = {};
  for (const n of ['Management', 'HR & Admin', 'Accounts', 'Site Execution', 'Sales']) dept[n] = (await one(`INSERT INTO departments (name) VALUES ($1) RETURNING id`, [n])).id;
  const desig: Record<string, number> = {};
  for (const n of ['Director', 'HR Manager', 'Accountant', 'Site Engineer', 'Site Supervisor', 'Sales Executive', 'Sales Head']) desig[n] = (await one(`INSERT INTO designations (name) VALUES ($1) RETURNING id`, [n])).id;
  const p1 = (await one(`INSERT INTO projects (code, name, location, project_type) VALUES ('AYV','Ayodhya Villa (DEMO)','Surat','Residential') RETURNING id`)).id;
  const p2 = (await one(`INSERT INTO projects (code, name, location, project_type) VALUES ('AIP','Ananta Industrial Park (DEMO)','Kim, Surat','Industrial') RETURNING id`)).id;
  const s1 = (await one(`INSERT INTO sites (project_id, name, latitude, longitude, radius_m) VALUES ($1,'Ayodhya Villa – main gate (DEMO)',21.1702,72.8311,250) RETURNING id`, [p1])).id;
  const s2 = (await one(`INSERT INTO sites (project_id, name, latitude, longitude, radius_m) VALUES ($1,'Ananta – plot office (DEMO)',21.3990,72.9250,300) RETURNING id`, [p2])).id;

  const E: Record<string, number> = {};
  const people: [string, string, string, string, string, string | null, number, number | null, number | null][] = [
    ['owner', 'Rajesh Shah (DEMO)', 'super_admin', 'Management', 'Director', null, 150000, null, null],
    ['hr', 'Anita Desai (DEMO)', 'hr_manager', 'HR & Admin', 'HR Manager', 'owner', 45000, null, null],
    ['accounts', 'Mahesh Agarwal (DEMO)', 'accountant', 'Accounts', 'Accountant', 'owner', 40000, null, null],
    ['vikram', 'Vikram Mehta (DEMO)', 'site_manager', 'Site Execution', 'Site Engineer', 'owner', 55000, p1, s1],
    ['rahul', 'Rahul Patel (DEMO)', 'employee', 'Site Execution', 'Site Supervisor', 'vikram', 28000, p1, s1],
    ['suresh', 'Suresh Chauhan (DEMO)', 'employee', 'Site Execution', 'Site Supervisor', 'vikram', 26000, p2, s2],
    ['kiran', 'Kiran Rao (DEMO)', 'department_head', 'Sales', 'Sales Head', 'owner', 60000, null, null],
    ['priya', 'Priya Joshi (DEMO)', 'employee', 'Sales', 'Sales Executive', 'kiran', 32000, null, null],
    ['neha', 'Neha Solanki (DEMO)', 'employee', 'Sales', 'Sales Executive', 'kiran', 30000, null, null],
  ];
  const pw = await hash(DEMO_PASSWORD);
  for (const [k, name, role, d, g, mgr, sal, proj, site] of people) {
    E[k] = (await one(`INSERT INTO employees (code, full_name, mobile, email, joining_date, department_id, designation_id, reporting_manager_id, gross_salary, project_id, site_id, gps_consent)
      VALUES ('SDI-' || lpad(nextval('employee_code_seq')::text,4,'0'), $1, $2, $3, '2024-04-01', $4, $5, $6, $7, $8, $9, true) RETURNING id`,
      [name, `90000000${String(Object.keys(E).length + 10).padStart(2, '0')}`, `${k}@demo.invalid`, dept[d], desig[g], mgr ? E[mgr] : null, sal, proj, site])).id;
    await q(`INSERT INTO users (employee_id, login, password_hash, role, must_change_password) VALUES ($1,$2,$3,$4,false)`, [E[k], k, pw, role]);
  }
  await q('UPDATE departments SET head_employee_id=$1 WHERE id=$2', [E.vikram, dept['Site Execution']]);
  await q('UPDATE departments SET head_employee_id=$1 WHERE id=$2', [E.kiran, dept.Sales]);
  await q('UPDATE departments SET head_employee_id=$1 WHERE id=$2', [E.hr, dept['HR & Admin']]);
  await q('UPDATE projects SET manager_employee_id=$1', [E.vikram]);
  await q('UPDATE company SET head_employee_id=$1', [E.owner]);

  // Shifts: office 9–6 (Sunday off); site 8–5 with Sunday off; Neha works a 6-hour part-time day with Saturday + Sunday off
  const office = (await one(`INSERT INTO shifts (name, start_time, end_time, break_minutes, grace_minutes, weekly_offs) VALUES ('Office 9–6','09:00','18:00',60,15,'{0}') RETURNING id`)).id;
  const siteSh = (await one(`INSERT INTO shifts (name, start_time, end_time, break_minutes, grace_minutes, weekly_offs) VALUES ('Site 8–5','08:00','17:00',60,10,'{0}') RETURNING id`)).id;
  const part = (await one(`INSERT INTO shifts (name, start_time, end_time, break_minutes, grace_minutes, weekly_offs) VALUES ('Part-time 10–4','10:00','16:00',0,10,'{0,6}') RETURNING id`)).id;
  const shiftOf = (k: string) => (['vikram', 'rahul', 'suresh'].includes(k) ? siteSh : k === 'neha' ? part : office);
  for (const k of Object.keys(E)) await q(`INSERT INTO employee_shifts (employee_id, shift_id, effective_from) VALUES ($1,$2,$3)`, [E[k], shiftOf(k), prevStart]);
  await q(`INSERT INTO attendance_rules (rule_key, version, name, status, effective_from, daily_required_min, full_day_min, half_day_min, created_by, approved_by, approved_at)
    VALUES ('standard',1,'Standard 8-hour rule (DEMO)','approved','2024-01-01',480,480,240,(SELECT id FROM users WHERE login='hr'),(SELECT id FROM users WHERE login='owner'),now())`);
  await q(`INSERT INTO rule_assignments (rule_key, scope_type, effective_from) VALUES ('standard','company','2024-01-01')`);
  await q(`INSERT INTO attendance_rules (rule_key, version, name, status, effective_from, daily_required_min, full_day_min, half_day_min, created_by, approved_by, approved_at)
    VALUES ('parttime',1,'Part-time 6-hour rule (DEMO)','approved','2024-01-01',360,360,180,(SELECT id FROM users WHERE login='hr'),(SELECT id FROM users WHERE login='owner'),now())`);
  await q(`INSERT INTO rule_assignments (rule_key, scope_type, scope_id, effective_from) VALUES ('parttime','employee',$1,'2024-01-01')`, [E.neha]);
  await q(`INSERT INTO holidays (holiday_date, name, scope_type) VALUES ($1,'Demo Holiday','company')`, [addDays(prevStart, 14)]).catch(() => {});

  // Attendance: previous month + this month up to yesterday, with a few late / short / missed days
  const times: Record<number, [string, string]> = { [office]: ['09:00', '18:05'], [siteSh]: ['07:58', '17:02'], [part]: ['10:00', '16:00'] };
  let n = 0;
  for (let d = prevStart; d < today; d = addDays(d, 1)) {
    for (const k of Object.keys(E)) {
      const sh = shiftOf(k); if (dow(d) === 0 || (sh === part && dow(d) === 6)) continue;
      n++; let [i, o] = times[sh];
      if (n % 23 === 0) i = sh === siteSh ? '08:40' : '09:45';  // late
      if (n % 37 === 0) o = sh === siteSh ? '13:00' : '14:00'; // short day
      if (n % 53 === 0) continue;                             // absent
      const missedOut = n % 61 === 0;
      await q(`INSERT INTO attendance_records (employee_id, work_date, punch_in_at, punch_out_at, in_lat, in_lng, in_inside_geofence) VALUES ($1,$2,$3,$4,$5,$6,true) ON CONFLICT DO NOTHING`,
        [E[k], d, ist(d, i), missedOut ? null : ist(d, o), 21.1702, 72.8311]).catch(async () => q(`INSERT INTO attendance_records (employee_id, work_date, punch_in_at, punch_out_at) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [E[k], d, ist(d, i), missedOut ? null : ist(d, o)]));
    }
  }
  await pg.end();

  // Everything below goes through the real API, exactly as the apps would
  const tok: Record<string, string> = {};
  const call = async (who: string, path: string, body?: any, method = body ? 'POST' : 'GET') => {
    const r = await fetch(`${API}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(tok[who] ? { Authorization: `Bearer ${tok[who]}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${who} ${method} ${path} → ${r.status} ${JSON.stringify(j.message || j)}`);
    return j;
  };
  for (const k of Object.keys(E)) tok[k] = (await call(k, '/auth/login', { login: k, password: DEMO_PASSWORD })).accessToken;
  const L: Record<string, number> = {};
  const t = async (b: any) => (L[b.code] = (await call('hr', '/leave/types', { allowHalfDay: true, isEmergency: false, allowHourly: false, requiresDocument: false, isActive: true, ...b })).id);
  await t({ code: 'EL', name: 'Earned Leave', category: 'leave', isPaid: true, deductsBalance: true, annualQuota: 15, color: '#2E7D32' });
  await t({ code: 'CL', name: 'Casual Leave', category: 'leave', isPaid: true, deductsBalance: true, annualQuota: 7, color: '#1565C0' });
  await t({ code: 'SL', name: 'Sick Leave', category: 'leave', isPaid: true, deductsBalance: true, annualQuota: 7, requiresDocument: false, color: '#6A1B9A' });
  await t({ code: 'UL', name: 'Unpaid Leave', category: 'leave', isPaid: false, deductsBalance: false, annualQuota: 0, allowHourly: true, color: '#C62828' });
  await t({ code: 'EML', name: 'Emergency Leave', category: 'leave', isPaid: true, isEmergency: true, deductsBalance: true, annualQuota: 3, color: '#D84315' });
  await t({ code: 'LATE', name: 'Late Coming Permission', category: 'permission', permissionKind: 'late_coming', isPaid: true, deductsBalance: false, annualQuota: 0, allowHourly: true, color: '#F9A825' });
  await t({ code: 'WFH', name: 'Work From Home', category: 'wfh', isPaid: true, deductsBalance: false, annualQuota: 0, color: '#00838F' });
  const w = (b: any) => call('hr', '/leave/workflows', { scopeType: 'default', isEmergency: false, allowDirectAdmin: true, notifyRoles: ['hr_manager'], priority: 0, isActive: true, ...b });
  await w({ name: 'Default: Manager → HR', steps: [{ stepOrder: 1, approverType: 'reporting_manager', parallelRule: 'all', isFinalAuthority: false }, { stepOrder: 2, approverType: 'hr_manager', parallelRule: 'any', isFinalAuthority: true }] });
  await w({ name: 'Site team: Manager → (Dept head ∥ HR)', scopeType: 'department', scopeId: Number(dept['Site Execution']), notifyRoles: ['hr_manager', 'accountant'], steps: [{ stepOrder: 1, approverType: 'reporting_manager', parallelRule: 'all', isFinalAuthority: false }, { stepOrder: 2, approverType: 'department_head', parallelRule: 'all', isFinalAuthority: false }, { stepOrder: 2, approverType: 'hr_manager', parallelRule: 'all', isFinalAuthority: false }] });
  await w({ name: 'Emergency: any one of Manager / HR / Owner', isEmergency: true, priority: 100, steps: ['reporting_manager', 'hr_manager', 'company_head'].map((a) => ({ stepOrder: 1, approverType: a, parallelRule: 'any', isFinalAuthority: true })) });
  await w({ name: 'Permissions & WFH: Manager only', leaveTypeIds: [L.LATE, L.WFH], priority: 10, steps: [{ stepOrder: 1, approverType: 'reporting_manager', parallelRule: 'any', isFinalAuthority: true }] });

  let nx = addDays(today, 1); while (dow(nx) === 0 || dow(nx) === 6) nx = addDays(nx, 1);
  const prevWork = (k: number) => { let d = addDays(prevStart, k); while (dow(d) === 0) d = addDays(d, 1); return d; };
  const req = (who: string, b: any) => call(who, '/leave/requests', { submittedVia: 'android', ...b });
  const a1 = await req('rahul', { leaveTypeId: L.EL, durationType: 'multi_day', startDate: prevWork(8), endDate: addDays(prevWork(8), 1), reason: 'Family function in village' });
  await call('vikram', `/leave/requests/${a1.id}/approve`, { comment: 'OK, site covered by Suresh' }); await call('hr', `/leave/requests/${a1.id}/approve`, { comment: 'Approved' });
  const a2 = await req('priya', { leaveTypeId: L.CL, durationType: 'half_day', halfDaySession: 'second_half', startDate: prevWork(20), reason: 'Bank work' });
  await call('kiran', `/leave/requests/${a2.id}/approve`, { comment: 'Fine' }); await call('hr', `/leave/requests/${a2.id}/approve`, {});
  const r1 = await req('suresh', { leaveTypeId: L.CL, durationType: 'full_day', startDate: nx, reason: 'Personal work' });
  await call('vikram', `/leave/requests/${r1.id}/reject`, { comment: 'Slab casting that day – please choose another date' });
  await req('priya', { leaveTypeId: L.EL, durationType: 'multi_day', startDate: addDays(nx, 7), endDate: addDays(nx, 9), reason: 'Sister’s wedding' });
  const p = await req('neha', { leaveTypeId: L.SL, durationType: 'full_day', startDate: nx, reason: 'Doctor appointment' });
  await call('kiran', `/leave/requests/${p.id}/approve`, { comment: 'Get well soon' }); // now waiting for HR
  const emDay = dow(today) === 0 ? addDays(today, 1) : today; // Sunday is a weekly off – the demo then shows tomorrow's emergency leave
  await call('rahul', '/leave/emergency', { startDate: emDay, reason: 'Father admitted to hospital', submittedVia: 'android' });
  await req('suresh', { leaveTypeId: L.UL, durationType: 'hourly', startDate: nx, startTime: '14:00', hours: 2, reason: 'Electricity bill office' });

  // ---------------- Phase 3 demo data (all through the API) ----------------
  const form = async (who: string, path: string, fields: Record<string, string>, files: [string, string, string, Buffer][]) => {
    const fd = new FormData(); Object.entries(fields).forEach(([k, v]) => fd.append(k, v));
    for (const [field, name, type, buf] of files) fd.append(field, new Blob([buf], { type }), name);
    const r = await fetch(`${API}${path}`, { method: 'POST', headers: { Authorization: `Bearer ${tok[who]}` }, body: fd });
    const j: any = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${who} POST ${path} → ${r.status} ${JSON.stringify(j.message || j)}`); return j;
  };
  const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n% DEMO receipt');
  // Assets (13–14)
  const cPhone = (await call('hr', '/assets/categories', { name: 'Mobile Phone', trackImei: true })).id;
  const cLaptop = (await call('hr', '/assets/categories', { name: 'Laptop' })).id;
  const cTools = (await call('hr', '/assets/categories', { name: 'Tools & Equipment' })).id;
  await call('hr', '/assets/categories', { name: 'SIM Card', trackImei: true }); await call('hr', '/assets/categories', { name: 'ID Card' });
  const ph1 = (await call('hr', '/assets', { categoryId: cPhone, name: 'Redmi Note 13 (DEMO)', brand: 'Xiaomi', imei: '356938035643809', purchaseDate: '2026-04-10', purchaseCost: 14999, warrantyUntil: '2027-04-09', condition: 'new' })).id;
  const ph2 = (await call('hr', '/assets', { categoryId: cPhone, name: 'Samsung M14 (DEMO)', brand: 'Samsung', imei: '352099001761481', purchaseDate: '2025-12-01', purchaseCost: 12499, warrantyUntil: addDays(today, 20), condition: 'good' })).id;
  const lp1 = (await call('hr', '/assets', { categoryId: cLaptop, name: 'Dell Latitude 3540 (DEMO)', brand: 'Dell', serialNo: 'DL3540-0091', purchaseDate: '2025-06-15', purchaseCost: 52000, warrantyUntil: '2028-06-14' })).id;
  const tl1 = (await call('hr', '/assets', { categoryId: cTools, name: 'Leica level machine (DEMO)', serialNo: 'LV-2231', purchaseCost: 38000, projectId: Number(p1) })).id;
  await call('hr', '/assets', { categoryId: cTools, name: 'Bosch drill (DEMO)', serialNo: 'BD-552', purchaseCost: 6500 });
  const asg = await call('hr', `/assets/${ph1}/issue`, { employeeId: Number(E.rahul), condition: 'new', note: 'With charger and cover' });
  await call('rahul', `/assets/assignments/${asg.id}/acknowledge`, { note: 'Received in good condition' });
  await call('hr', `/assets/${lp1}/issue`, { employeeId: Number(E.vikram), condition: 'good' });
  await call('hr', `/assets/${tl1}/issue`, { employeeId: Number(E.suresh), condition: 'good', expectedReturn: addDays(today, -3) });
  await call('hr', `/assets/${ph2}/issue`, { employeeId: Number(E.priya), condition: 'good' });
  await call('hr', `/assets/${ph2}/return`, { condition: 'damaged', note: 'Screen cracked', recoveryAmount: 2500, recoveryReason: 'Screen cracked – employee says it fell at a client site (DEMO)' });
  // Allowances & advances (15) – created by HR / Accounts, approved by the Owner (maker-checker)
  const at = async (b: any) => (await call('hr', '/allowances/types', b)).id;
  const aMob = await at({ code: 'MOBILE', name: 'Mobile & internet', calcMethod: 'fixed_monthly', defaultRate: 500, prorate: true });
  const aFood = await at({ code: 'FOOD', name: 'Site food', calcMethod: 'per_present_day', defaultRate: 80, monthlyCap: 2000 });
  const aPetrol = await at({ code: 'PETROL', name: 'Petrol (own vehicle)', calcMethod: 'per_km', defaultRate: 3.5 });
  for (const b of [{ allowanceTypeId: aMob, scopeType: 'department', scopeId: Number(dept['Site Execution']) }, { allowanceTypeId: aFood, scopeType: 'department', scopeId: Number(dept['Site Execution']) },
    { allowanceTypeId: aMob, scopeType: 'department', scopeId: Number(dept.Sales), rate: 750 }]) {
    const a = await call('hr', '/allowances/assignments', { ...b, effectiveFrom: prevStart }); await call('owner', `/allowances/assignments/${a.id}/approve`, {});
  }
  await call('accounts', '/allowances/assignments', { allowanceTypeId: aMob, scopeType: 'employee', scopeId: Number(E.neha), rate: 300, effectiveFrom: today, note: 'Part-time – waiting for approval (DEMO)' });
  const adv = await call('hr', '/advances', { employeeId: Number(E.suresh), kind: 'advance', amount: 6000, monthlyRecovery: 2000, startPeriod: prevStart.slice(0, 7), reason: 'Family function (DEMO)' });
  await call('owner', `/advances/${adv.id}/decide`, { decision: 'approve', paymentReference: 'DEMO-UTR-ADV1' });
  // Expenses (16–18)
  const ec = async (b: any) => (await call('accounts', '/expenses/categories', b)).id;
  const eTravel = await ec({ code: 'TRAVEL', name: 'Bus / train / auto', unit: 'amount', perClaimLimit: 1500, requiresReceipt: true });
  const eKm = await ec({ code: 'OWNVEH', name: 'Own vehicle (km)', unit: 'km', allowanceTypeId: aPetrol, requiresReceipt: false });
  const eMat = await ec({ code: 'MATERIAL', name: 'Site material purchase', unit: 'amount', requiresReceipt: true });
  const eMeal = await ec({ code: 'MEAL', name: 'Meals with client/vendor', unit: 'amount', perClaimLimit: 1000, requiresReceipt: false });
  const wl = await call('rahul', '/work-logs', { logDate: addDays(today, -2), activity: 'vendor_meeting', projectId: Number(p1), fromPlace: 'Ayodhya Villa site', toPlace: 'Kim cement depot', distanceKm: 42, description: 'Negotiated cement rate for slab casting (DEMO)', outcome: 'Rate fixed ₹365/bag' });
  await call('rahul', '/work-logs', { logDate: addDays(today, -1), activity: 'site_work', projectId: Number(p1), description: 'Supervised plinth beam shuttering, Block B (DEMO)' });
  await call('priya', '/work-logs', { logDate: addDays(today, -1), activity: 'client_meeting', description: 'Site visit with 2 villa buyers (DEMO)', outcome: '1 booking expected' });
  const c1 = await call('rahul', '/expenses/claims', { title: 'Kim cement depot visit (DEMO)', projectId: Number(p1), items: [
    { expenseDate: addDays(today, -2), categoryId: eKm, description: 'Bike to Kim and back', quantity: 42, workLogId: wl.id },
    { expenseDate: addDays(today, -2), categoryId: eMat, description: 'Binding wire 5 kg', amount: 650 },
    { expenseDate: addDays(today, -2), categoryId: eMeal, description: 'Tea & snacks with depot staff', amount: 180 }] });
  await form('rahul', `/expenses/claims/${c1.id}/attachments`, { itemId: String(c1.items.find((i: any) => i.description === 'Binding wire 5 kg').id) }, [['files', 'binding-wire-bill.pdf', 'application/pdf', PDF]]);
  await call('rahul', `/expenses/claims/${c1.id}/submit`, {});
  const c2 = await call('priya', '/expenses/claims', { title: 'Client site visits (DEMO)', items: [{ expenseDate: addDays(today, -6), categoryId: eTravel, description: 'Auto fare – 3 trips', amount: 540 }, { expenseDate: addDays(today, -6), categoryId: eMeal, description: 'Lunch with buyers', amount: 1200 }] });
  await form('priya', `/expenses/claims/${c2.id}/attachments`, {}, [['files', 'receipts.pdf', 'application/pdf', PDF]]);
  await call('priya', `/expenses/claims/${c2.id}/submit`, {});
  const c2d = await call('accounts', `/expenses/claims/${c2.id}`);
  await call('accounts', `/expenses/claims/${c2.id}/review`, { action: 'approve', comment: 'Lunch limited to policy', items: c2d.items.map((i: any) => (i.description === 'Lunch with buyers' ? { id: i.id, approvedAmount: 1000, adjustReason: 'Meal limit ₹1000 per claim' } : { id: i.id, approvedAmount: i.amount })) });
  await call('accounts', `/expenses/claims/${c2.id}/payments`, { amount: 1540, paidOn: today, method: 'upi', reference: 'DEMO-UPI-0001' });
  const c3 = await call('suresh', '/expenses/claims', { title: 'Hardware purchase (DEMO)', projectId: Number(p2), items: [{ expenseDate: addDays(today, -4), categoryId: eMat, description: 'PVC pipes & fittings', amount: 2350 }] });
  await form('suresh', `/expenses/claims/${c3.id}/attachments`, {}, [['files', 'pvc-bill.pdf', 'application/pdf', PDF]]);
  await call('suresh', `/expenses/claims/${c3.id}/submit`, {});
  await call('accounts', `/expenses/claims/${c3.id}/review`, { action: 'approve' });
  // Tasks, appraisal & training (22)
  const t1 = await call('vikram', '/tasks', { title: 'Check plinth beam reinforcement – Block B (DEMO)', assigneeIds: [Number(E.rahul), Number(E.suresh)], projectId: Number(p1), priority: 'high', dueDate: addDays(today, 2) });
  await form('rahul', `/tasks/${t1[0].id}/update`, { status: 'completed', note: 'Checked all 14 beams, photos attached' }, [['photos', 'beams.pdf', 'application/pdf', PDF]]);
  await call('vikram', '/tasks', { title: 'Collect cube test report (DEMO)', assigneeIds: [Number(E.suresh)], projectId: Number(p2), priority: 'medium', dueDate: addDays(today, 5) });
  await call('kiran', '/tasks', { title: 'Follow up 5 site-visit leads (DEMO)', assigneeIds: [Number(E.priya), Number(E.neha)], priority: 'urgent', dueDate: addDays(today, 1) });
  const tr = await call('hr', '/trainings', { title: 'Working at height – safety (DEMO)', mode: 'on_site', startDate: addDays(today, 3), endDate: addDays(today, 3), trainer: 'Safety officer' });
  await call('hr', `/trainings/${tr.id}/participants`, { employeeIds: [Number(E.rahul), Number(E.suresh), Number(E.vikram)] });
  await call('vikram', '/appraisals', { employeeId: Number(E.rahul), periodLabel: 'FY 2026-27 H1 (DEMO)', periodFrom: '2026-04-01', periodTo: '2026-09-30', ratings: { Quality: 4, Timeliness: 4, Safety: 5, Teamwork: 4 }, strengths: 'Careful with checks', improvements: 'Daily reporting', goals: 'Lead Block C' });
  // HR lifecycle (23)
  const op = await call('hr', '/recruitment/openings', { title: 'Site Supervisor (DEMO)', departmentId: Number(dept['Site Execution']), positions: 2, description: 'Diploma civil, 2+ years' });
  const cand = async (n: string, m: string, stage?: any) => { const c = await form('hr', '/recruitment/candidates', { openingId: String(op.id), fullName: n, mobile: m, source: 'Referral' }, [['resume', `${n.split(' ')[0]}.pdf`, 'application/pdf', PDF]]); if (stage) await call('hr', `/recruitment/candidates/${c.id}/stage`, stage); return c; };
  await cand('Mehul Rana (DEMO)', '9000000101', { stage: 'interview', interviewAt: new Date(Date.now() + 2 * 864e5).toISOString() });
  await cand('Jignesh Vasava (DEMO)', '9000000102', { stage: 'offered', offeredSalary: 24000 });
  await cand('Ravi Gamit (DEMO)', '9000000103');
  await call('hr', '/announcements', { title: 'Slab casting on Saturday (DEMO)', body: 'All Ayodhya Villa site staff report at 7:00 am. Helmets and shoes compulsory.', audience: 'department', audienceId: Number(dept['Site Execution']), pinned: true });
  await call('hr', '/announcements', { title: 'Diwali holidays (DEMO)', body: 'Office closed as per the holiday list. Sites will inform separately.', audience: 'all' });
  await call('hr', '/hr/warnings', { employeeId: Number(E.suresh), level: 'verbal', subject: 'Helmet not worn (DEMO)', details: 'Seen on the 2nd floor slab without a helmet. Safety rules must be followed.' });
  await form('rahul', `/employees/${E.rahul}/documents`, { docType: 'id_proof', title: 'ID proof (DEMO scan)' }, [['file', 'id.pdf', 'application/pdf', PDF]]);
  await call('neha', '/exits', { exitType: 'resignation', reason: 'Higher studies (DEMO)', requestedLastDay: addDays(today, 30), noticeDays: 30 });

  // Previous month payroll: Accountant calculates, HR approves (maker-checker). Locking is left to the Super Admin in the UI.
  const period = prevStart.slice(0, 7);
  await call('accounts', '/payroll/runs', { period }); await call('hr', `/payroll/runs/${period}/approve`, {});
  // ---------------- Phase 4 demo data ----------------
  // a short generated beep (no third-party audio rights involved)
  const tone = (freq: number, beeps: number) => {
    const rate = 16000; const len = Math.round(rate * 0.25); const gap = Math.round(rate * 0.12); const n = beeps * (len + gap); const b = Buffer.alloc(44 + n * 2);
    b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) { const k = i % (len + gap); const v = k < len ? Math.sin((2 * Math.PI * freq * i) / rate) * 0.4 * Math.min(1, k / 200, (len - k) / 200) : 0; b.writeInt16LE(Math.round(v * 32767), 44 + i * 2); }
    return b;
  };
  const lic = 'Generated test tone – no third-party rights (DEMO)';
  const sChime = await form('hr', '/sounds', { name: 'Morning chime (DEMO)', category: 'greeting', licenseNote: lic, durationSec: '0.7' }, [['file', 'chime.wav', 'audio/wav', tone(880, 2)]]);
  const sAlert = await form('hr', '/sounds', { name: 'Attendance alert (DEMO)', category: 'missing_attendance', licenseNote: lic, durationSec: '1.1' }, [['file', 'alert.wav', 'audio/wav', tone(1320, 3)]]);
  const sTask = await form('hr', '/sounds', { name: 'Soft ping (DEMO)', category: 'general', licenseNote: lic, durationSec: '0.4' }, [['file', 'ping.wav', 'audio/wav', tone(660, 1)]]);
  for (const [eventKey, soundId, scopeType, scopeId] of [['greeting_morning', sChime.id, 'company'], ['missing_attendance', sAlert.id, 'company'], ['task_assigned', sTask.id, 'company'], ['reminder', sChime.id, 'department', Number(dept['Site Execution'])]] as [string, number, string, number?][])
    await call('hr', '/sounds/assignments', { eventKey, soundId, scopeType, scopeId });
  await form('rahul', '/me/sounds', { name: 'My voice note (DEMO)', category: 'ringtone', durationSec: '0.4' }, [['file', 'mine.wav', 'audio/wav', tone(523, 1)]]);
  await call('hr', '/reminders', { title: 'Toolbox safety talk (DEMO)', message: 'Safety briefing at the site office in 10 minutes – helmets on.', audience: 'department', audienceId: Number(dept['Site Execution']), scheduleType: 'weekly', timeOfDay: '10:00', daysOfWeek: [1, 4], skipWhen: ['off_day', 'on_leave', 'not_punched_in'] });
  await call('rahul', '/reminders', { title: 'Call cement supplier (DEMO)', message: 'Confirm Monday delivery of 200 bags', scheduleType: 'once', runAt: new Date(Date.parse(`${addDays(today, 1)}T11:00:00+05:30`)).toISOString() });
  // branding: the built-in mark as an uploaded logo + a draft theme for the employee app
  const fsMod = await import('fs'); const pathMod = await import('path');
  const markPath = pathMod.join(__dirname, '../../admin-web/public/brand/mark.png');
  if (fsMod.existsSync(markPath)) {
    const logo = await form('owner', '/branding/assets', { kind: 'logo', label: 'Shree Deshik mark' }, [['file', 'mark.png', 'image/png', fsMod.readFileSync(markPath)]]);
    await call('owner', '/themes', { name: 'Monsoon blue (DEMO draft)', target: 'employee', mode: 'light', logoAssetId: logo.id,
      tokens: { primary: '#1D4ED8', secondary: '#0B1B3A', accent: '#F59E0B', background: '#F1F5FB', surface: '#FFFFFF', text: '#0F172A', muted: '#5B6B82', success: '#15803D', warning: '#B45309', danger: '#B91C1C', radius: 16, font: 'Poppins' } });
  }
  // GPS: a past day's route for route-playback training (DEMO database only – never live data)
  const pg2 = new Client({ connectionString: process.env.DATABASE_URL }); await pg2.connect();
  const att = (await pg2.query(`SELECT id, work_date::text AS d, punch_in_at, punch_out_at FROM attendance_records WHERE employee_id=$1 AND work_date < $2 AND punch_out_at IS NOT NULL ORDER BY work_date DESC LIMIT 1`, [E.rahul, today])).rows[0];
  if (att) {
    const sess = (await pg2.query(`INSERT INTO gps_sessions (employee_id, attendance_id, started_at, ended_at, end_reason) VALUES ($1,$2,$3,$4,'punch_out') RETURNING id`, [E.rahul, att.id, att.punch_in_at, att.punch_out_at])).rows[0].id;
    const site = { lat: 21.1702, lng: 72.8311 }; const depot = { lat: 21.2340, lng: 72.8650 };
    const t0 = new Date(att.punch_in_at).getTime(); let prev: any = null; let dist = 0; let n = 0;
    const leg = (a: any, b: any, f: number) => ({ lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f });
    for (let i = 0; i <= 270; i += 3) { // every 3 minutes for 9 hours: site → depot (11:00–11:45) → site
      const min = i; let p = site;
      if (min >= 180 && min < 225) p = leg(site, depot, (min - 180) / 45); else if (min >= 225 && min < 285) p = min < 255 ? depot : leg(depot, site, (min - 255) / 30);
      const jitter = { lat: p.lat + (Math.sin(i) * 0.00012), lng: p.lng + (Math.cos(i) * 0.00012) };
      const at = new Date(t0 + min * 60e3 * 2); if (at > new Date(att.punch_out_at)) break;
      const inside = Math.hypot((jitter.lat - site.lat) * 111320, (jitter.lng - site.lng) * 103900) < 250;
      await pg2.query(`INSERT INTO gps_points (session_id, employee_id, recorded_at, lat, lng, accuracy_m, battery_pct, site_id, quality) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'ok')`, [sess, E.rahul, at, jitter.lat, jitter.lng, 8 + (i % 7), 95 - Math.floor(i / 6), inside ? s1 : null]);
      if (prev) dist += Math.hypot((jitter.lat - prev.lat) * 111320, (jitter.lng - prev.lng) * 103900); prev = jitter; n++;
    }
    await pg2.query(`UPDATE gps_sessions SET points=$1, distance_m=$2, last_seen_at=(SELECT max(recorded_at) FROM gps_points WHERE session_id=$3) WHERE id=$3`, [n, Math.round(dist), sess]);
    await pg2.query(`INSERT INTO gps_site_visits (session_id, employee_id, site_id, entered_at, left_at) VALUES ($1,$2,$3,$4,$5),($1,$2,$3,$6,$7)`, [sess, E.rahul, s1, att.punch_in_at, new Date(t0 + 360 * 60e3), new Date(t0 + 540 * 60e3), att.punch_out_at]);
  }
  await pg2.end();

  console.log(`DEMO data loaded. Logins: ${Object.keys(E).join(', ')} – password ${DEMO_PASSWORD}. Payroll ${period} is approved and waiting for the Super Admin to lock. GPS: one past-day demo route for Rahul (no live data is invented).`);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
