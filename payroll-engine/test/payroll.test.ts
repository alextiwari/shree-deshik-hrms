import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateDay, computePayroll, daysOfPeriod, weekdayOf, validateSalaryPolicy, validateAttendancePolicy, AttendancePolicyRules, SalaryPolicyRules, EmployeeInfo, ShiftInfo, DayResult } from '../src';

const att: AttendancePolicyRules = {
  full_day_threshold: { type: 'percent', value: 90 }, half_day_threshold: { type: 'percent', value: 50 },
  early_leave_grace_minutes: 10, missing_punch_treatment: 'missed_punch',
  overtime: { enabled: true, min_minutes_beyond_required: 30 },
};
const sal: SalaryPolicyRules = {
  days_basis: 'calendar', paid_weekly_offs: true, paid_holidays: true, half_day_pay_fraction: 0.5, short_hours: 'prorata',
  late: { method: 'half_day_after_n', n: 3, free_instances: 0 }, early_departure: { method: 'none' },
  overtime: { enabled: true, rate_multiplier: 2 }, prorate_fixed_allowances: true, basic_percent_of_gross: 50,
  statutory: { pf: { enabled: false, employee_percent: 12, wage_ceiling: 15000 }, esi: { enabled: false, employee_percent: 0.75, gross_ceiling: 21000 }, professional_tax: { enabled: false, monthly_amount: 200 } },
  max_total_deduction_percent: 50,
};
const shift9to6: ShiftInfo = { start_time: '09:00', end_time: '18:00', break_minutes: 60, grace_minutes: 10 };
const shift10to4: ShiftInfo = { start_time: '10:00', end_time: '16:00', break_minutes: 0, grace_minutes: 5 };
const emp = (o: Partial<EmployeeInfo> = {}): EmployeeInfo => ({ id: 1, monthly_salary: 30000, salary_basis: 'monthly', weekly_off_days: [0], ...o });
// IST helper: '2026-11-02', '09:00' → Date in UTC
const ist = (date: string, hm: string) => new Date(`${date}T${hm}:00+05:30`);

test('no fixed 8-hour rule: requirement comes from shift / employee / policy', () => {
  const a = evaluateDay({ date: '2026-11-02', policy: att, employee: emp(), shift: shift10to4, punch: { punch_in_at: ist('2026-11-02', '10:00'), punch_out_at: ist('2026-11-02', '16:00') } });
  assert.equal(a.required_minutes, 360); assert.equal(a.status, 'present');
  const b = evaluateDay({ date: '2026-11-02', policy: att, employee: emp({ daily_hours: 10 }), shift: shift9to6, punch: { punch_in_at: ist('2026-11-02', '09:00'), punch_out_at: ist('2026-11-02', '18:00') } });
  assert.equal(b.required_minutes, 600); assert.equal(b.status, 'half_day'); // 480 worked < 90% of 600
});

test('half day / absent thresholds and late detection', () => {
  const h = evaluateDay({ date: '2026-11-02', policy: att, employee: emp(), shift: shift9to6, punch: { punch_in_at: ist('2026-11-02', '09:00'), punch_out_at: ist('2026-11-02', '14:00') } });
  assert.equal(h.worked_minutes, 240); assert.equal(h.status, 'half_day');
  const late = evaluateDay({ date: '2026-11-02', policy: att, employee: emp(), shift: shift9to6, punch: { punch_in_at: ist('2026-11-02', '09:25'), punch_out_at: ist('2026-11-02', '18:30') } });
  assert.equal(late.late_minutes, 25); assert.equal(late.status, 'present');
  const waived = evaluateDay({ date: '2026-11-02', policy: att, employee: emp(), shift: shift9to6, permissions: [{ kind: 'late_arrival', minutes: 30, is_paid: true }], punch: { punch_in_at: ist('2026-11-02', '09:25'), punch_out_at: ist('2026-11-02', '18:00') } });
  assert.equal(waived.late_waived, true);
});

test('overtime only beyond required + minimum', () => {
  const r = evaluateDay({ date: '2026-11-02', policy: att, employee: emp(), shift: shift9to6, punch: { punch_in_at: ist('2026-11-02', '09:00'), punch_out_at: ist('2026-11-02', '20:00') } });
  assert.equal(r.overtime_minutes, 120);
});

test('overnight shift', () => {
  const night: ShiftInfo = { start_time: '22:00', end_time: '06:00', break_minutes: 30, grace_minutes: 10 };
  const r = evaluateDay({ date: '2026-11-02', policy: att, employee: emp(), shift: night, punch: { punch_in_at: ist('2026-11-02', '22:05'), punch_out_at: ist('2026-11-03', '06:00') } });
  assert.equal(r.required_minutes, 450); assert.equal(r.worked_minutes, 445); assert.equal(r.late_minutes, 0); assert.equal(r.status, 'short_hours');
});

function monthDays(period: string, build: (date: string, wd: number) => DayResult): DayResult[] { return daysOfPeriod(period).map(d => build(d, weekdayOf(d))); }
const base = (date: string): DayResult => ({ date, status: 'present', required_minutes: 480, worked_minutes: 480, credited_minutes: 480, late_minutes: 0, early_minutes: 0, overtime_minutes: 0, late_waived: false, early_waived: false, notes: [] });

test('monthly calendar basis: full month = full salary; LOP for absent and unpaid leave', () => {
  const full = monthDays('2026-11', (d, wd) => wd === 0 ? { ...base(d), status: 'weekly_off' } : base(d));
  const p = computePayroll({ period: '2026-11', employee: emp(), salaryPolicy: sal, requiredDailyMinutes: 480, days: full });
  assert.equal(p.gross, 30000); assert.equal(p.net, 30000);
  const withAbsence = full.map((x, i) => i === 2 ? { ...x, status: 'absent' as const } : i === 3 ? { ...x, status: 'on_leave' as const, leave: { fraction: 1, is_paid: false } } : i === 4 ? { ...x, status: 'on_leave' as const, leave: { fraction: 1, is_paid: true } } : x);
  const q = computePayroll({ period: '2026-11', employee: emp(), salaryPolicy: sal, requiredDailyMinutes: 480, days: withAbsence });
  const lop = q.deductions.find(l => l.code === 'LOP')!;
  assert.equal(lop.amount, 2000); // 2 unpaid days × 30000/30
  assert.equal(q.net, 28000);
});

test('late penalty: half-day after every 3 lates', () => {
  const days = monthDays('2026-11', (d, wd) => wd === 0 ? { ...base(d), status: 'weekly_off' } : base(d)).map((x, i) => i < 7 && x.status === 'present' ? { ...x, late_minutes: 20 } : x);
  const p = computePayroll({ period: '2026-11', employee: emp(), salaryPolicy: sal, requiredDailyMinutes: 480, days });
  const late = p.deductions.find(l => l.code === 'LATE')!;
  assert.equal(p.days.late_count, 6); assert.equal(late.amount, 1000); // 2 half-days × 500
});

test('daily wage worker with paid holidays and per-km allowance with limit', () => {
  const days = monthDays('2026-11', (d, wd) => wd === 0 ? { ...base(d), status: 'weekly_off' } : d.endsWith('-14') ? { ...base(d), status: 'holiday' } : base(d));
  const p = computePayroll({ period: '2026-11', employee: emp({ salary_basis: 'daily', daily_rate: 800 }), salaryPolicy: { ...sal, paid_weekly_offs: false }, requiredDailyMinutes: 480, days,
    allowances: [{ code: 'PETROL', name: 'Petrol', calc_method: 'per_km', amount: 3.5, quantity: 1000, monthly_limit: 3000 }] });
  // 30 days: 5 Sundays, 1 holiday → 24 worked + 1 paid holiday = 25 × 800
  assert.equal(p.earnings.find(l => l.code === 'WAGES')!.amount, 20000);
  assert.equal(p.earnings.find(l => l.code === 'ALW_PETROL')!.amount, 3000);
});

test('statutory PF/ESI/PT when enabled, deduction cap warning', () => {
  const days = monthDays('2026-11', (d, wd) => wd === 0 ? { ...base(d), status: 'weekly_off' } : base(d));
  const pol = { ...sal, statutory: { pf: { enabled: true, employee_percent: 12, wage_ceiling: 15000 }, esi: { enabled: true, employee_percent: 0.75, gross_ceiling: 21000 }, professional_tax: { enabled: true, monthly_amount: 200 } } };
  const p = computePayroll({ period: '2026-11', employee: emp({ monthly_salary: 20000 }), salaryPolicy: pol, requiredDailyMinutes: 480, days });
  assert.equal(p.deductions.find(l => l.code === 'PF')!.amount, 1200);   // 12% of 10000 basic
  assert.equal(p.deductions.find(l => l.code === 'ESI')!.amount, 150);
  assert.equal(p.deductions.find(l => l.code === 'PT')!.amount, 200);
  const big = computePayroll({ period: '2026-11', employee: emp({ monthly_salary: 20000 }), salaryPolicy: sal, requiredDailyMinutes: 480, days, advances: [{ id: 9, kind: 'loan', outstanding: 50000, monthly_installment: 15000 }] });
  assert.equal(big.requires_review, true);
});

test('reimbursement through payroll is added once and outside deduction cap', () => {
  const days = monthDays('2026-11', (d, wd) => wd === 0 ? { ...base(d), status: 'weekly_off' } : base(d));
  const p = computePayroll({ period: '2026-11', employee: emp(), salaryPolicy: sal, requiredDailyMinutes: 480, days, reimbursements: [{ claim_id: 5, claim_no: 'EXP-0005', amount: 1250.5 }] });
  assert.equal(p.net, 31250.5);
});

test('policy validators reject bad config', () => {
  assert.deepEqual(validateSalaryPolicy(sal), []);
  assert.deepEqual(validateAttendancePolicy(att), []);
  assert.ok(validateSalaryPolicy({ ...sal, half_day_pay_fraction: 2 }).length > 0);
  assert.ok(validateAttendancePolicy({ ...att, half_day_threshold: { type: 'percent', value: 95 } }).length > 0);
});
