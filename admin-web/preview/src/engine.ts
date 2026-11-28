// Configurable attendance + payroll engine (preview of Modules 6, 7, 8, 12, 15, 18).
// Every number comes from the employee's assigned shift + rule version – no fixed 8-hour rule.
import { getState, toMin, addDays, dow, todayStr, emp, Any } from './store';

export function ruleFor(e: Any) { const s = getState(); return s.rules.find((r: Any) => r.id === e.ruleId); }
export function shiftFor(e: Any) { const s = getState(); return s.shifts.find((x: Any) => x.id === e.shiftId); }

export function dayStatus(e: Any, date: string) {
  const s = getState();
  const sh = shiftFor(e); const r = ruleFor(e);
  const hol = s.holidays.find((h: Any) => h.date === date && h.scope === 'Company');
  if (hol) return { status: 'Holiday', pay: 1, note: hol.name };
  if ((e.weeklyOff || sh.weeklyOff).includes(dow(date))) return { status: 'Weekly off', pay: 1 };
  const leave = s.leaves.find((l: Any) => l.empId === e.id && l.status === 'Approved' && l.days > 0 && date >= l.from && date <= l.to);
  if (leave) {
    const t = s.leaveTypes.find((x: Any) => x.code === leave.type);
    const frac = leave.days === 0.5 ? 0.5 : 1;
    if (frac === 1) return { status: t.paid ? 'Leave' : 'Unpaid leave', pay: t.paid ? 1 : 0, note: t.name };
  }
  const pend = s.leaves.find((l: Any) => l.empId === e.id && l.status === 'Pending' && date >= l.from && date <= l.to);
  const a = s.attendance.find((x: Any) => x.empId === e.id && x.date === date);
  if (date > todayStr()) return { status: 'Upcoming', pay: 1 };
  if (!a) {
    if (date === todayStr()) return { status: 'Not marked', pay: 1 };
    if (pend) return { status: 'Leave pending', pay: 1, note: 'Not deducted until decided', warn: true };
    return { status: 'Absent', pay: 0, note: 'No punch, no approved leave', rule: 'Absent without approved leave' };
  }
  if (a.outMin == null) return date === todayStr() ? { status: 'Working', pay: 1, late: a.inMin > toMin(sh.start) + sh.grace }
    : { status: 'Missed punch', pay: 1, note: 'Correction pending – not deducted', warn: true };
  const worked = a.outMin - a.inMin - sh.breakMin;
  const perm = s.leaves.find((l: Any) => l.empId === e.id && l.status === 'Approved' && l.type === 'LATE' && l.from === date);
  const late = a.inMin > toMin(sh.start) + sh.grace && !perm;
  let pay = 1; let status = late ? 'Late' : 'Present'; let rule = '';
  if (worked < r.halfDayMin) { pay = 0; status = 'Short hours'; rule = `Worked ${(worked / 60).toFixed(1)}h < half-day ${(r.halfDayMin / 60).toFixed(1)}h`; }
  else if (worked < r.fullDayMin) { pay = 0.5; status = 'Half day'; rule = `Worked ${(worked / 60).toFixed(1)}h < full-day ${(r.fullDayMin / 60).toFixed(1)}h`; }
  const ot = r.otEligible && worked > r.otAfterMin ? worked - r.otAfterMin : 0;
  return { status, pay, late, ot, worked, rule, permission: !!perm, a };
}

export function monthDays(period: string) {
  const [y, m] = period.split('-').map(Number);
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${period}-${String(i + 1).padStart(2, '0')}`);
}

export function payrollFor(e: Any, period: string) {
  const s = getState(); const r = ruleFor(e);
  const days = monthDays(period);
  const perDay = e.salary / days.length;
  const lines: Any[] = []; const warnings: string[] = [];
  let payable = 0; let lateCount = 0; let earlyCount = 0; let otMin = 0;
  const cal = days.map((d) => ({ date: d, ...dayStatus(e, d) }));
  for (const c of cal) {
    payable += c.pay;
    if (c.pay < 1 && c.rule) lines.push({ kind: 'deduction', label: c.status, detail: `${c.date}: ${c.rule}`, amount: -(1 - c.pay) * perDay, rule: r.name });
    if (c.pay === 0 && c.status === 'Unpaid leave') lines.push({ kind: 'deduction', label: 'Unpaid leave', detail: c.date, amount: -perDay, rule: 'Leave policy' });
    if (c.late) lateCount += 1;
    if (c.ot) otMin += c.ot;
    if (c.warn) warnings.push(`${c.date}: ${c.status} – ${c.note}`);
  }
  if (lateCount > r.lateFree && r.latePenalty !== 'none') {
    const extra = lateCount - r.lateFree;
    const amt = r.latePenalty === 'amount' ? extra * (r.latePenaltyAmount || 0) : extra * 0.5 * perDay;
    lines.push({ kind: 'deduction', label: 'Late coming rule', detail: `${lateCount} late marks, ${r.lateFree} free → ${extra} × ${r.latePenalty === 'amount' ? `₹${r.latePenaltyAmount}` : 'half day'}`, amount: -amt, rule: r.name });
  }
  if (otMin > 0) {
    const hourly = e.salary / days.length / (r.dailyMin / 60);
    lines.push({ kind: 'earning', label: 'Overtime', detail: `${(otMin / 60).toFixed(1)}h × ${r.otRate}× hourly rate`, amount: (otMin / 60) * hourly * r.otRate, rule: r.name });
  }
  for (const al of s.allowances.filter((x: Any) => x.empId === e.id && x.status === 'Active')) {
    const t = s.allowanceTypes.find((x: Any) => x.id === al.typeId);
    let amt = 0; let detail = '';
    if (t.method === 'Fixed monthly') { amt = al.value; detail = 'Fixed monthly'; }
    else if (t.method === 'Per km') { const km = s.km[e.id] || 0; amt = km * al.value; detail = `${km} km × ₹${al.value}`; }
    else if (t.method === 'Per day at site') { const n = cal.filter((c) => ['Present', 'Late', 'Half day'].includes(c.status)).length; amt = n * al.value; detail = `${n} site days × ₹${al.value}`; }
    else continue;
    amt = Math.min(amt, t.limit || amt);
    lines.push({ kind: 'earning', label: t.name, detail: `${detail}${t.limit ? ` (limit ₹${t.limit})` : ''}`, amount: amt, rule: 'Allowance assignment' });
  }
  const viaPayroll = s.expenses.filter((x: Any) => x.empId === e.id && x.status === 'Approved' && x.payViaPayroll);
  for (const x of viaPayroll) lines.push({ kind: 'earning', label: 'Reimbursement', detail: x.no, amount: x.approved, rule: 'Expense approved – paid through payroll' });
  const earnings = lines.filter((l) => l.kind === 'earning').reduce((a, l) => a + l.amount, 0);
  const deductions = -lines.filter((l) => l.kind === 'deduction').reduce((a, l) => a + l.amount, 0);
  const gross = e.salary;
  const net = Math.max(0, gross + earnings - deductions);
  if (gross > 0 && deductions / gross > 0.5) warnings.push('Deductions exceed 50% of gross – HR review required');
  return { emp: e, period, rule: r, gross, perDay, payable: Math.round(payable * 100) / 100, days: days.length, lateCount, otMin, earnings, deductions, net, lines, warnings, cal };
}

export function nextPeriod() { return todayStr().slice(0, 7); }
export function prevPeriod() { const t = todayStr(); return addDays(t.slice(0, 7) + '-01', -1).slice(0, 7); }
export const employeeName = (id: number) => (emp(id) || {}).name;

// Role-based permission matrix (Module 24)
export const PERMS: Any = {
  'Super Admin': '*',
  'HR Manager': ['dashboard', 'employees', 'org', 'projects', 'attendance', 'gps', 'shifts', 'rules', 'payroll', 'payslips', 'leave', 'leavecfg', 'assets', 'allowances', 'tasks', 'hr', 'audio', 'reports', 'audit', 'expenses'],
  Accountant: ['dashboard', 'payroll', 'payslips', 'expenses', 'ledger', 'reimburse', 'allowances', 'assets', 'reports'],
  'Site Manager': ['dashboard', 'attendance', 'gps', 'projects', 'leave', 'expenses', 'tasks', 'assets'],
  'Department Head': ['dashboard', 'attendance', 'gps', 'leave', 'expenses', 'tasks', 'employees'],
  Employee: [],
};
export const can = (role: string, key: string) => PERMS[role] === '*' || (PERMS[role] || []).includes(key);
