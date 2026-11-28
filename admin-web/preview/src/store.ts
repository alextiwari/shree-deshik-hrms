// Shared preview data store – ONE dataset used by both the Admin Desktop and
// the Employee App, exactly like the final system will share one PostgreSQL DB.
// All records are SAMPLE data for layout approval, not production records.
import { useSyncExternalStore } from 'react';

export type Any = any; // preview: loose typing on purpose

const KEY = 'sdi_hrms_preview_v3';
const pad = (n: number, l = 2) => String(n).padStart(l, '0');
export const todayStr = () => { const d = new Date(Date.now() + 5.5 * 3600e3); return d.toISOString().slice(0, 10); };
export const nowIso = () => new Date().toISOString();
export const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const dow = (d: string) => new Date(d + 'T00:00:00Z').getUTCDay();
export const toMin = (t: string) => { if (!t) return 0; const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };
export const fromMin = (m: number) => `${pad(Math.floor(m / 60))}:${pad(Math.round(m % 60))}`;

let seedN = 11;
const rnd = (a: number, b: number) => { seedN = (seedN * 9301 + 49297) % 233280; return a + Math.floor((seedN / 233280) * (b - a + 1)); };

function seed(): Any {
  seedN = 11;
  const today = todayStr();
  const month = today.slice(0, 7);
  const s: Any = { seq: 1000 };
  s.company = { name: 'Shree Deshik Infra', tagline: 'Your Future, Our Foundation', logo: '__SDI_LOGO__', favicon: '' };
  s.themes = [
    { id: 1, name: 'Deshik Orange (Corporate)', primary: '#E06C37', navy: '#0F1B2D', accent: '#16A34A', radius: 14, app: 'admin', active: true },
    { id: 2, name: 'Deshik Employee App', primary: '#E06C37', navy: '#13233A', accent: '#2563EB', radius: 18, app: 'employee', active: true },
    { id: 3, name: 'Festive Saffron', primary: '#F59E0B', navy: '#1E293B', accent: '#DC2626', radius: 12, app: 'admin', active: false },
  ];
  s.themeHistory = [{ at: nowIso(), by: 'System', text: 'Initial brand theme created' }];
  s.mode = 'light';
  s.departments = ['Management', 'HR & Admin', 'Accounts', 'Site Execution', 'Engineering', 'Sales & CRM', 'Purchase & Stores'].map((n, i) => ({ id: i + 1, name: n, headId: null }));
  s.designations = ['Director', 'HR Manager', 'Accountant', 'Project Manager', 'Site Manager', 'Site Engineer', 'Site Supervisor', 'Sales Manager', 'Sales Executive', 'Store Keeper', 'Driver', 'Office Assistant']
    .map((n, i) => ({ id: i + 1, name: n }));
  s.projects = [
    { id: 1, name: 'Ayodhya Villa', location: 'Vapi', status: 'Active', type: 'Residential', budget: 85000000 },
    { id: 2, name: 'Divine Enclave', location: 'Sanjan', status: 'Active', type: 'Residential', budget: 62000000 },
    { id: 3, name: 'Shree Deshik Industrial Park', location: 'Sarigam', status: 'Active', type: 'Industrial', budget: 140000000 },
    { id: 4, name: 'Ananta Industrial Park', location: 'Valvada', status: 'Planning', type: 'Industrial', budget: 95000000 },
  ];
  s.sites = [
    { id: 1, projectId: 1, name: 'Ayodhya Villa – Main Gate', lat: 20.3795, lng: 72.9218, radius: 200 },
    { id: 2, projectId: 2, name: 'Divine Enclave – Block A', lat: 20.2005, lng: 72.8007, radius: 250 },
    { id: 3, projectId: 3, name: 'Industrial Park – Plot Office', lat: 20.2803, lng: 72.8579, radius: 300 },
    { id: 4, projectId: 4, name: 'Ananta – Survey Office', lat: 20.3302, lng: 72.8971, radius: 200 },
    { id: 5, projectId: null, name: 'Head Office – Vapi', lat: 20.3720, lng: 72.9050, radius: 120 },
  ];
  // Module 6 – employee-specific working hours (no fixed 8h rule)
  s.shifts = [
    { id: 1, name: 'General Office', type: 'General', start: '10:00', end: '19:00', breakMin: 60, grace: 15, weeklyOff: [0] },
    { id: 2, name: 'Site Morning', type: 'Morning', start: '08:30', end: '17:30', breakMin: 45, grace: 10, weeklyOff: [0] },
    { id: 3, name: 'Site Evening', type: 'Evening', start: '14:00', end: '22:00', breakMin: 30, grace: 10, weeklyOff: [1] },
    { id: 4, name: 'Night Security', type: 'Night', start: '21:00', end: '07:00', breakMin: 30, grace: 10, weeklyOff: [3] },
    { id: 5, name: 'Part-time Morning', type: 'Custom', start: '09:00', end: '13:00', breakMin: 0, grace: 10, weeklyOff: [0, 6] },
  ];
  // Module 7 – rules engine: versioned, effective-dated, approval required
  s.rules = [
    { id: 1, name: 'Office Staff Rule', version: 3, status: 'Active', effectiveFrom: '2026-04-01', dailyMin: 480, weeklyMin: 2880, monthlyMin: 0, fullDayMin: 480, halfDayMin: 240,
      lateAfterGrace: true, lateFree: 3, latePenalty: 'half_day', earlyFree: 2, earlyPenalty: 'half_day', otEligible: false, otAfterMin: 0, otRate: 0,
      missingPunch: 'flag', holidayDutyRate: 2, scope: 'Department: HR & Admin, Accounts, Sales & CRM, Management', approvedBy: 'Rajesh Shah (Director)',
      history: [{ v: 1, at: '2025-04-01', text: 'Created – 9h required' }, { v: 2, at: '2025-10-01', text: 'Full day changed to 8h' }, { v: 3, at: '2026-04-01', text: 'Late free count 2 → 3' }] },
    { id: 2, name: 'Site Execution Rule', version: 2, status: 'Active', effectiveFrom: '2026-01-01', dailyMin: 495, weeklyMin: 2970, monthlyMin: 0, fullDayMin: 450, halfDayMin: 240,
      lateAfterGrace: true, lateFree: 4, latePenalty: 'amount', latePenaltyAmount: 150, earlyFree: 2, earlyPenalty: 'half_day', otEligible: true, otAfterMin: 540, otRate: 1.5,
      missingPunch: 'flag', holidayDutyRate: 2, scope: 'Department: Site Execution, Engineering', approvedBy: 'Rajesh Shah (Director)',
      history: [{ v: 1, at: '2025-04-01', text: 'Created' }, { v: 2, at: '2026-01-01', text: 'Overtime 1.5× after 9h enabled' }] },
    { id: 3, name: 'Part-time 4 Hours', version: 1, status: 'Active', effectiveFrom: '2026-06-01', dailyMin: 240, weeklyMin: 1200, monthlyMin: 0, fullDayMin: 225, halfDayMin: 120,
      lateAfterGrace: true, lateFree: 2, latePenalty: 'none', earlyFree: 2, earlyPenalty: 'none', otEligible: false, otAfterMin: 0, otRate: 0, missingPunch: 'flag', holidayDutyRate: 1,
      scope: 'Employee: Kavita Rathod', approvedBy: 'Anita Desai (HR)', history: [{ v: 1, at: '2026-06-01', text: 'Created for part-time staff' }] },
    { id: 4, name: 'Site Execution Rule (proposed)', version: 3, status: 'Pending approval', effectiveFrom: addDays(today, 10), dailyMin: 480, weeklyMin: 2880, monthlyMin: 0, fullDayMin: 450, halfDayMin: 240,
      lateAfterGrace: true, lateFree: 5, latePenalty: 'amount', latePenaltyAmount: 100, earlyFree: 2, earlyPenalty: 'half_day', otEligible: true, otAfterMin: 510, otRate: 1.5,
      missingPunch: 'flag', holidayDutyRate: 2, scope: 'Department: Site Execution, Engineering', approvedBy: '', history: [{ v: 3, at: today, text: 'Draft by Anita Desai – OT after 8.5h' }] },
  ];
  s.roles = ['Super Admin', 'HR Manager', 'Accountant', 'Site Manager', 'Department Head', 'Employee'];
  const people = [
    ['SDI-0001', 'Rajesh Shah', 'Management', 'Director', null, null, 5, 'Permanent', 150000, 1, 1, 'Super Admin'],
    ['SDI-0002', 'Anita Desai', 'HR & Admin', 'HR Manager', 'SDI-0001', null, 5, 'Permanent', 60000, 1, 1, 'HR Manager'],
    ['SDI-0003', 'Mahesh Agarwal', 'Accounts', 'Accountant', 'SDI-0001', null, 5, 'Permanent', 52000, 1, 1, 'Accountant'],
    ['SDI-0010', 'Vikram Mehta', 'Site Execution', 'Project Manager', 'SDI-0001', 1, 1, 'Permanent', 85000, 2, 2, 'Department Head'],
    ['SDI-0011', 'Nilesh Bhatt', 'Site Execution', 'Site Manager', 'SDI-0010', 3, 3, 'Permanent', 65000, 2, 2, 'Site Manager'],
    ['SDI-0145', 'Rahul Patel', 'Site Execution', 'Site Engineer', 'SDI-0010', 1, 1, 'Permanent', 42000, 2, 2, 'Employee'],
    ['SDI-0146', 'Suresh Yadav', 'Site Execution', 'Site Supervisor', 'SDI-0010', 2, 2, 'Contract', 28000, 2, 2, 'Employee'],
    ['SDI-0147', 'Imran Shaikh', 'Engineering', 'Site Engineer', 'SDI-0011', 3, 3, 'Permanent', 40000, 3, 2, 'Employee'],
    ['SDI-0020', 'Kiran Rao', 'Sales & CRM', 'Sales Manager', 'SDI-0001', null, 5, 'Permanent', 70000, 1, 1, 'Department Head'],
    ['SDI-0021', 'Priya Joshi', 'Sales & CRM', 'Sales Executive', 'SDI-0020', 1, 1, 'Permanent', 32000, 1, 1, 'Employee'],
    ['SDI-0030', 'Ramesh Chauhan', 'Purchase & Stores', 'Driver', 'SDI-0011', 3, 3, 'Contract', 22000, 2, 2, 'Employee'],
    ['SDI-0031', 'Kavita Rathod', 'HR & Admin', 'Office Assistant', 'SDI-0002', null, 5, 'Part-time', 14000, 5, 3, 'Employee'],
  ];
  const dept = (n: string) => s.departments.find((d: Any) => d.name === n).id;
  const desg = (n: string) => s.designations.find((d: Any) => d.name === n).id;
  s.employees = [];
  people.forEach(([code, name, d, g, mgr, project, site, type, salary, shift, rule, role], i) => {
    s.employees.push({ id: i + 1, code, name, dept: dept(d as string), desig: desg(g as string), managerCode: mgr, projectId: project, siteId: site, type, salary,
      shiftId: shift, ruleId: rule, role, status: 'Active', joining: `202${4 + (i % 3)}-0${1 + (i % 9)}-1${i % 9}`, mobile: `98${rnd(10000000, 99999999)}`,
      email: `${String(name).split(' ')[0].toLowerCase()}@shreedeshikinfra.example`, bank: { name: 'Bank of Baroda', acc: `XXXXXX${rnd(1000, 9999)}`, ifsc: 'BARB0VAPIXX' },
      emergency: `+91 9${rnd(100000000, 999999999)}`, weeklyOff: null, gpsConsent: code !== 'SDI-0030', photo: '' });
  });
  s.employees.forEach((e: Any) => { e.managerId = e.managerCode ? s.employees.find((x: Any) => x.code === e.managerCode).id : null; });
  s.departments.forEach((d: Any) => { const h = { 'Management': 1, 'HR & Admin': 2, 'Accounts': 3, 'Site Execution': 4, 'Sales & CRM': 9 } as Any; d.headId = h[d.name] || null; });

  s.holidays = [['2026-01-26', 'Republic Day'], ['2026-03-04', 'Holi'], ['2026-08-15', 'Independence Day'], ['2026-10-02', 'Gandhi Jayanti'], ['2026-10-20', 'Dussehra'],
    ['2026-11-09', 'Diwali'], ['2026-11-10', 'Gujarati New Year'], ['2026-12-25', 'Christmas (optional)'], ['2027-01-26', 'Republic Day']]
    .map(([d, n], i) => ({ id: i + 1, date: d, name: n, scope: n.includes('optional') ? 'Optional' : 'Company' }));

  // ---- attendance for this month up to yesterday + today (in progress) ----
  s.attendance = [];
  const first = `${month}-01`;
  const hol = new Set(s.holidays.filter((h: Any) => h.scope === 'Company').map((h: Any) => h.date));
  for (let d = first; d <= today; d = addDays(d, 1)) {
    for (const e of s.employees) {
      const sh = s.shifts.find((x: Any) => x.id === e.shiftId);
      if (sh.weeklyOff.includes(dow(d)) || hol.has(d)) continue;
      if (e.code === 'SDI-0147' && d === addDays(today, -4)) continue;
      if (e.code === 'SDI-0145' && [addDays(today, -9), addDays(today, -8)].includes(d)) continue;
      const late = rnd(0, 9) === 0 ? rnd(16, 45) : rnd(-12, 12);
      const inM = toMin(sh.start) + late;
      const span = (toMin(sh.end) - toMin(sh.start) + 1440) % 1440;
      const outM = inM + span + rnd(0, 70);
      const isToday = d === today;
      if (isToday && (e.code === 'SDI-0147' || e.code === 'SDI-0030')) continue;
      s.attendance.push({ id: s.attendance.length + 1, empId: e.id, date: d, inMin: inM, outMin: isToday ? null : outM, siteId: e.siteId,
        accuracy: rnd(4, 28), selfie: e.code !== 'SDI-0031', source: 'Android', inGeofence: rnd(0, 20) !== 0 });
    }
  }
  s.corrections = [
    { id: 1, empId: 7, date: addDays(today, -2), type: 'Missed punch-out', requested: '18:05', reason: 'Phone battery died at site', status: 'Pending' },
    { id: 2, empId: 10, date: addDays(today, -6), type: 'Wrong site', requested: 'Ayodhya Villa', reason: 'Visited client site first', status: 'Approved' },
  ];
  // ---- GPS sessions (sample) ----
  s.gps = s.employees.filter((e: Any) => e.gpsConsent && e.siteId && s.attendance.some((a: Any) => a.empId === e.id && a.date === today)).map((e: Any) => {
    const site = s.sites.find((x: Any) => x.id === e.siteId);
    const route = Array.from({ length: 8 }, (_, k) => ({ lat: site.lat + (rnd(-40, 40) / 10000) * (k / 4), lng: site.lng + (rnd(-40, 40) / 10000) * (k / 4), t: fromMin(toMin('09:00') + k * 35) }));
    return { empId: e.id, lat: route[7].lat, lng: route[7].lng, accuracy: rnd(5, 35), updatedMinAgo: rnd(0, 25), battery: rnd(22, 96), route, km: (rnd(8, 160) / 10) };
  });

  // ---- Leave (Modules 10–12) ----
  s.leaveTypes = [
    ['EL', 'Earned / Paid Leave', 15, true], ['CL', 'Casual Leave', 8, true], ['SL', 'Sick Leave', 7, true], ['EML', 'Emergency Leave', 3, true],
    ['UL', 'Unpaid Leave', 0, false], ['HRP', 'Hourly Permission', 0, true], ['LATE', 'Late Coming Permission', 0, true], ['EARLY', 'Early Going Permission', 0, true],
    ['BRK', 'Short Break', 0, true], ['WFH', 'Work From Home', 0, true],
  ].map(([code, name, quota, paid], i) => ({ id: i + 1, code, name, quota, paid, balanceImpact: Number(quota) > 0, halfDay: Number(quota) > 0, hourly: ['HRP', 'LATE', 'EARLY', 'BRK', 'UL'].includes(code as string) }));
  s.workflows = [
    { id: 1, name: 'Default – Reporting Manager → HR', scope: 'All employees', steps: [['Reporting Manager'], ['HR Manager']], mode: 'Sequential', notify: ['HR Manager', 'Company Head'] },
    { id: 2, name: 'Site staff – Manager → (Dept Head + HR)', scope: 'Department: Site Execution', steps: [['Reporting Manager'], ['Department Head', 'HR Manager']], mode: 'Sequential + Parallel', notify: ['Senior', 'Company Head'] },
    { id: 3, name: 'Emergency – any one approver', scope: 'Emergency Leave', steps: [['Reporting Manager', 'HR Manager', 'Company Head']], mode: 'Parallel (any one)', notify: ['HR Manager', 'Super Admin'] },
    { id: 4, name: 'Permissions – Manager only', scope: 'Late / Early / Short break / Hourly', steps: [['Reporting Manager']], mode: 'Single level', notify: ['HR Manager'] },
  ];
  s.leaves = [
    { id: 1, empId: 6, type: 'EL', from: addDays(today, -9), to: addDays(today, -8), dur: 'Full day', days: 2, reason: 'Family function at native place', status: 'Approved', workflowId: 2, emergency: false,
      chain: [{ who: 'Vikram Mehta', role: 'Reporting Manager', d: 'Approved', c: 'Site handover to Imran', at: addDays(today, -12) }, { who: 'Anita Desai', role: 'HR Manager', d: 'Approved', c: 'OK', at: addDays(today, -12) }] },
    { id: 2, empId: 8, type: 'EML', from: today, to: today, dur: 'Full day', days: 1, reason: 'Accident in family – going to hospital', status: 'Pending', workflowId: 3, emergency: true,
      chain: [{ who: 'Nilesh Bhatt', role: 'Reporting Manager', d: 'Pending' }, { who: 'Anita Desai', role: 'HR Manager', d: 'Pending' }, { who: 'Rajesh Shah', role: 'Company Head', d: 'Pending' }] },
    { id: 3, empId: 10, type: 'CL', from: addDays(today, 3), to: addDays(today, 3), dur: 'Half day (2nd half)', days: 0.5, reason: 'Bank documentation', status: 'Pending', workflowId: 1, emergency: false,
      chain: [{ who: 'Kiran Rao', role: 'Reporting Manager', d: 'Pending' }, { who: 'Anita Desai', role: 'HR Manager', d: 'Waiting' }] },
    { id: 4, empId: 7, type: 'LATE', from: addDays(today, -3), to: addDays(today, -3), dur: '08:30–10:00', days: 0, reason: 'Father hospital check-up', status: 'Approved', workflowId: 4, emergency: false,
      chain: [{ who: 'Vikram Mehta', role: 'Reporting Manager', d: 'Approved', c: 'Take care', at: addDays(today, -4) }], match: 'Arrived 09:41 – within approved window' },
    { id: 5, empId: 12, type: 'SL', from: addDays(today, -5), to: addDays(today, -5), dur: 'Full day', days: 1, reason: 'Fever', status: 'Rejected', workflowId: 1, emergency: false,
      chain: [{ who: 'Anita Desai', role: 'Reporting Manager', d: 'Rejected', c: 'Month-end closing – please apply for another date', at: addDays(today, -6) }] },
  ];

  // ---- Allowances (Module 15) ----
  s.allowanceTypes = [
    { id: 1, name: 'Petrol / Fuel', method: 'Per km', rate: 4.5, limit: 6000 }, { id: 2, name: 'Mobile', method: 'Fixed monthly', rate: 500, limit: 500 },
    { id: 3, name: 'Site Allowance', method: 'Per day at site', rate: 150, limit: 4000 }, { id: 4, name: 'Food', method: 'Actual claim', rate: 0, limit: 3000 },
    { id: 5, name: 'Accommodation', method: 'Fixed monthly', rate: 3500, limit: 3500 }, { id: 6, name: 'Vehicle Maintenance', method: 'Per trip', rate: 200, limit: 2000 },
  ];
  s.allowances = [
    { id: 1, empId: 6, typeId: 1, value: 4.5, from: '2026-04-01', to: '', status: 'Active' }, { id: 2, empId: 6, typeId: 3, value: 150, from: '2026-04-01', to: '', status: 'Active' },
    { id: 3, empId: 7, typeId: 3, value: 150, from: '2026-04-01', to: '', status: 'Active' }, { id: 4, empId: 8, typeId: 5, value: 3500, from: '2026-01-01', to: '', status: 'Active' },
    { id: 5, empId: 10, typeId: 1, value: 4.5, from: '2026-04-01', to: '', status: 'Active' }, { id: 6, empId: 10, typeId: 2, value: 500, from: '2026-04-01', to: '', status: 'Active' },
    { id: 7, empId: 11, typeId: 6, value: 200, from: '2026-04-01', to: '', status: 'Paused' },
  ];
  s.km = { 6: 410, 10: 780 }; // sample km logged this month for per-km allowance

  // ---- Expenses (Modules 16–18) ----
  s.expenses = [
    { id: 1, no: 'EXP-2611-0001', empId: 6, date: addDays(today, -6), category: 'Petrol', projectId: 1, siteId: 1, amount: 1450, purpose: 'Site visits Vapi ↔ Ayodhya Villa', status: 'Paid', approved: 1450,
      bills: [{ name: 'petrol_bill_HP.jpg', type: 'image', size: 182000 }], payment: { date: addDays(today, -2), method: 'NEFT', ref: 'UTR26113845221', by: 'Mahesh Agarwal' }, history: ['Submitted', 'Approved by Vikram Mehta', 'Verified ₹1,450 by Mahesh Agarwal', 'Paid NEFT UTR26113845221'] },
    { id: 2, no: 'EXP-2611-0002', empId: 7, date: addDays(today, -4), category: 'Material', projectId: 2, siteId: 2, amount: 3820, purpose: 'Urgent binding wire & nails', status: 'Approved', approved: 3600,
      bills: [{ name: 'hardware_invoice.pdf', type: 'pdf', size: 92000 }], payment: null, history: ['Submitted', 'Approved ₹3,600 (₹220 GST not on bill) by Mahesh Agarwal'] },
    { id: 3, no: 'EXP-2611-0003', empId: 10, date: addDays(today, -3), category: 'Travel', projectId: 1, siteId: null, amount: 960, purpose: 'Client meeting at Daman', status: 'Under Review', approved: null,
      bills: [{ name: 'cab_receipt.png', type: 'image', size: 64000 }], payment: null, history: ['Submitted'] },
    { id: 4, no: 'EXP-2611-0004', empId: 11, date: addDays(today, -1), category: 'Diesel', projectId: 3, siteId: 3, amount: 2600, purpose: 'JCB diesel – plot levelling', status: 'Submitted', approved: null,
      bills: [{ name: 'diesel_slip.jpg', type: 'image', size: 141000 }], payment: null, history: ['Submitted'] },
    { id: 5, no: 'EXP-2611-0005', empId: 8, date: addDays(today, -1), category: 'Food', projectId: 3, siteId: 3, amount: 540, purpose: 'Team lunch during survey', status: 'Rejected', approved: 0,
      bills: [], payment: null, history: ['Submitted', 'Rejected – team meals not covered by policy'] },
    { id: 6, no: 'EXP-2611-0006', empId: 6, date: today, category: 'Material', projectId: 1, siteId: 1, amount: 780, purpose: 'Draft – PVC pipes', status: 'Draft', approved: null, bills: [], payment: null, history: [] },
  ];
  s.workLogs = [
    { id: 1, empId: 6, date: addDays(today, -1), kind: 'Site visit', projectId: 1, hours: 6, text: 'Slab casting supervision – Villa 14–16', photos: 2 },
    { id: 2, empId: 10, date: addDays(today, -3), kind: 'Client meeting', projectId: 1, hours: 2, text: 'Booking follow-up with Mr. Desai – unit 23', photos: 0 },
    { id: 3, empId: 11, date: addDays(today, -1), kind: 'Purchase', projectId: 3, hours: 3, text: 'Diesel for JCB, vendor Sarigam Fuels', photos: 1 },
  ];

  // ---- Assets (Modules 13–14) ----
  const A = (id: number, code: string, cat: string, name: string, serial: string, cost: number, status: string, empId: number | null, cond = 'Good', warranty = '2027-03-31') =>
    ({ id, code, cat, name, serial, cost, purchase: '2025-06-15', warranty, status, empId, cond, history: empId ? [{ at: '2025-06-20', text: `Issued to ${people[empId - 1][1]}`, ack: true }] : [] });
  s.assets = [
    A(1, 'AST-LAP-001', 'Laptop', 'Dell Latitude 5440', 'SN 7H2K9Q3', 72000, 'Issued', 2), A(2, 'AST-LAP-002', 'Laptop', 'HP ProBook 440', 'SN 5CD3401', 61000, 'Issued', 3),
    A(3, 'AST-MOB-001', 'Mobile', 'Samsung Galaxy M35', 'IMEI 35881204…', 17000, 'Issued', 6), A(4, 'AST-SIM-001', 'SIM Card', 'Jio Postpaid 98xxxx2210', 'ICCID 8991…', 0, 'Issued', 6),
    A(5, 'AST-TAB-001', 'Tablet', 'Lenovo Tab M10', 'SN HA1K2', 15000, 'In stock', null), A(6, 'AST-VEH-001', 'Vehicle', 'Mahindra Bolero GJ15 AB 4521', 'Chassis MA1…', 920000, 'Issued', 11, 'Good', '2028-01-31'),
    A(7, 'AST-TOOL-001', 'Tools', 'Auto Level Machine', 'SN AL-2231', 38000, 'Under repair', null, 'Repair – lens alignment'), A(8, 'AST-ID-0147', 'ID Card', 'ID Card – Imran Shaikh', 'SDI-0147', 150, 'Issued', 8),
    A(9, 'AST-MOB-002', 'Mobile', 'Redmi Note 13', 'IMEI 86120…', 14000, 'Issued', 7), A(10, 'AST-FUR-001', 'Furniture', 'Site office table', '-', 6500, 'In stock', null),
  ];
  s.assets[2].history.push({ at: addDays(today, -1), text: 'Acknowledgement pending for replacement charger', ack: false });

  // ---- Audio (Modules 19–20) ----
  s.sounds = [
    { id: 1, name: 'Good Morning – Deshik', cat: 'Good Morning', source: 'Built-in tone', tone: [523, 659, 784], licensed: true, active: true, assign: 'All employees' },
    { id: 2, name: 'Good Afternoon', cat: 'Good Afternoon', source: 'Built-in tone', tone: [784, 659], licensed: true, active: true, assign: 'All employees' },
    { id: 3, name: 'Attendance Success Chime', cat: 'Attendance Success', source: 'Built-in tone', tone: [880, 1175], licensed: true, active: true, assign: 'All employees' },
    { id: 4, name: 'Check-out Thank You', cat: 'Check Out Thank You', source: 'Built-in tone', tone: [659, 523, 392], licensed: true, active: true, assign: 'All employees' },
    { id: 5, name: 'Attendance Reminder Bell', cat: 'Attendance Reminder', source: 'Built-in tone', tone: [988, 988, 988], licensed: true, active: true, assign: 'Site Execution' },
    { id: 6, name: 'Late Attendance Alert', cat: 'Late Attendance Alert', source: 'Built-in tone', tone: [440, 330, 440, 330], licensed: true, active: true, assign: 'All employees' },
    { id: 7, name: 'Duty Ending Reminder', cat: 'Duty Ending Reminder', source: 'Built-in tone', tone: [392, 523, 659, 784], licensed: true, active: true, assign: 'All employees' },
  ];
  s.reminders = [
    { id: 1, name: 'Check-in reminder', when: 'Shift start − 15 min', soundId: 5, repeat: 'Every 5 min × 2', escalate: 'Notify manager if not checked in 30 min after start', skipOnLeave: true, active: true },
    { id: 2, name: 'Good morning greeting', when: 'On check-in', soundId: 1, repeat: 'Once', escalate: '—', skipOnLeave: true, active: true },
    { id: 3, name: 'Duty ending', when: 'Shift end − 10 min', soundId: 7, repeat: 'Once', escalate: '—', skipOnLeave: true, active: true },
    { id: 4, name: 'Missed check-out', when: 'Shift end + 60 min', soundId: 6, repeat: 'Every 15 min × 3', escalate: 'Create missed-punch request', skipOnLeave: true, active: true },
  ];
  s.prefs = {}; // employee sound preferences: { [empId]: { 'Attendance Reminder': soundId } }

  // ---- Tasks & performance (22) ----
  s.tasks = [
    { id: 1, title: 'Slab casting – Villa 14 to 16', empId: 6, projectId: 1, due: addDays(today, 2), status: 'In progress', priority: 'High', progress: 60 },
    { id: 2, title: 'Boundary wall survey – Block A', empId: 7, projectId: 2, due: addDays(today, -1), status: 'Overdue', priority: 'High', progress: 80 },
    { id: 3, title: 'Plot 12 levelling with JCB', empId: 11, projectId: 3, due: addDays(today, 5), status: 'To do', priority: 'Medium', progress: 0 },
    { id: 4, title: 'Weekly site photo report', empId: 8, projectId: 3, due: addDays(today, 1), status: 'Submitted for approval', priority: 'Low', progress: 100 },
    { id: 5, title: 'Follow up 6 hot leads – Divine Enclave', empId: 10, projectId: 2, due: addDays(today, 3), status: 'In progress', priority: 'Medium', progress: 40 },
    { id: 6, title: 'Prepare November attendance register', empId: 12, projectId: null, due: addDays(today, 4), status: 'Done', priority: 'Low', progress: 100 },
  ];
  s.appraisals = [{ empId: 6, period: 'FY 2025-26', rating: 4.3, reviewer: 'Vikram Mehta' }, { empId: 7, period: 'FY 2025-26', rating: 3.8, reviewer: 'Vikram Mehta' }, { empId: 10, period: 'FY 2025-26', rating: 4.0, reviewer: 'Kiran Rao' }];

  // ---- HR lifecycle (23) ----
  s.candidates = [
    { id: 1, name: 'Deepak Solanki', position: 'Site Engineer', stage: 'Interview', source: 'Naukri', phone: '98250xxxxx' },
    { id: 2, name: 'Hetal Parmar', position: 'Accountant', stage: 'Offer', source: 'Referral', phone: '97260xxxxx' },
    { id: 3, name: 'Arjun Tandel', position: 'Site Supervisor', stage: 'Applied', source: 'Walk-in', phone: '99090xxxxx' },
    { id: 4, name: 'Sneha Patel', position: 'Sales Executive', stage: 'Screening', source: 'LinkedIn', phone: '96620xxxxx' },
    { id: 5, name: 'Mohit Dubey', position: 'Driver', stage: 'Joined', source: 'Referral', phone: '90990xxxxx' },
  ];
  s.announcements = [
    { id: 1, title: 'Safety helmet compulsory at all sites', body: 'From Monday, entry without helmet & shoes will not be allowed.', at: addDays(today, -2), audience: 'Site Execution' },
    { id: 2, title: 'Diwali bonus credited', body: 'Bonus for FY 2025-26 credited with October salary.', at: addDays(today, -20), audience: 'All' },
  ];
  s.exits = [
    { id: 1, empId: 11, type: 'Resignation', applied: addDays(today, -10), lastDay: addDays(today, 20), status: 'Notice period',
      checklist: { 'Manager approval': true, 'Handover of site documents': false, 'Assets returned': false, 'Expense claims settled': false, 'Full & final settlement': false } },
  ];
  s.docs = [
    { id: 1, empId: 6, name: 'Aadhaar (masked)', kind: 'KYC', verified: true }, { id: 2, empId: 6, name: 'B.E. Civil Degree', kind: 'Education', verified: true },
    { id: 3, empId: 7, name: 'PAN card', kind: 'KYC', verified: false }, { id: 4, empId: 8, name: 'Offer letter', kind: 'HR letter', verified: true },
  ];
  s.payroll = {}; // period -> { status, lines, approvedBy, lockedBy }
  s.audit = [
    { at: addDays(today, -1) + 'T18:22:00', who: 'Anita Desai', action: 'Rule draft created', target: 'Site Execution Rule v3' },
    { at: addDays(today, -2) + 'T11:05:00', who: 'Mahesh Agarwal', action: 'Expense paid', target: 'EXP-2611-0001 · UTR26113845221' },
    { at: addDays(today, -4) + 'T09:12:00', who: 'Vikram Mehta', action: 'Leave approved', target: 'Late permission – Suresh Yadav' },
  ];
  s.notifications = [];
  s.session = { mode: 'admin', adminRole: 'Super Admin', employeeId: 6 };
  return s;
}

let state: Any;
try { state = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { state = null; }
if (!state || state.__day !== todayStr()) { state = seed(); state.__day = todayStr(); }
const subs = new Set<() => void>();
let version = 0;
export function getState() { return state; }
export function update(fn: (s: Any) => void, audit?: { who?: string; action: string; target: string }) {
  fn(state);
  if (audit) state.audit.unshift({ at: new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 19), who: audit.who || currentActor(), action: audit.action, target: audit.target });
  version += 1;
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* preview: memory only */ }
  subs.forEach((f) => f());
}
export function resetAll() { state = seed(); state.__day = todayStr(); update(() => {}); }
export function useStore(): Any {
  useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => version);
  return state;
}
export const nextId = () => { state.seq += 1; return state.seq; };
export const emp = (id: number) => state.employees.find((e: Any) => e.id === id);
export const deptName = (id: number) => (state.departments.find((d: Any) => d.id === id) || {}).name || '—';
export const desigName = (id: number) => (state.designations.find((d: Any) => d.id === id) || {}).name || '—';
export const projName = (id: number | null) => (id ? (state.projects.find((p: Any) => p.id === id) || {}).name : '—');
export const siteName = (id: number | null) => (id ? (state.sites.find((p: Any) => p.id === id) || {}).name : '—');
export function currentActor() {
  const s = state.session;
  if (s.mode === 'employee') return emp(s.employeeId).name;
  return ({ 'Super Admin': 'Rajesh Shah', 'HR Manager': 'Anita Desai', Accountant: 'Mahesh Agarwal', 'Site Manager': 'Nilesh Bhatt', 'Department Head': 'Vikram Mehta', Employee: 'Rahul Patel' } as Any)[s.adminRole];
}
export function notify(empId: number, title: string, body: string) {
  state.notifications.unshift({ id: nextId(), empId, title, body, at: nowIso(), read: false });
}
export const inr = (n: number) => `₹${Math.round(Number(n || 0)).toLocaleString('en-IN')}`;
export const fmtD = (d: string) => (d ? new Date(d.slice(0, 10) + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) : '—');
