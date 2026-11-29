/**
 * Shree Deshik Infra — Payroll & Attendance Rules Engine (Modules 6, 7, 8, 12, 15)
 *
 * Pure, deterministic functions. No hardcoded working hours or deduction amounts:
 * every number comes from the employee record, the shift, or an admin-configured,
 * versioned policy. Every rupee in the output carries a human-readable reason.
 */

export type DayStatus = 'present' | 'short_hours' | 'half_day' | 'absent' | 'on_leave' | 'holiday' | 'weekly_off' | 'missed_punch';

export interface Threshold { type: 'percent' | 'minutes'; value: number }

export interface AttendancePolicyRules {
  /** Required minutes per day. If omitted, employee.daily_hours, then shift length minus break, is used. */
  required_daily_minutes?: number;
  full_day_threshold: Threshold;        // >= this → full day (present or short_hours)
  half_day_threshold: Threshold;        // >= this → half day, below → absent
  late_grace_minutes?: number;          // overrides shift grace if set
  early_leave_grace_minutes: number;
  missing_punch_treatment: 'absent' | 'half_day' | 'full_day' | 'missed_punch';
  overtime: { enabled: boolean; min_minutes_beyond_required: number; max_minutes_per_day?: number };
}

export type PenaltyMethod =
  | { method: 'none' }
  | { method: 'fixed_per_instance'; amount: number; free_instances: number }
  | { method: 'per_minute'; amount: number; free_minutes: number }
  | { method: 'half_day_after_n'; n: number; free_instances: number };

export interface SalaryPolicyRules {
  days_basis: 'calendar' | 'fixed' | 'working_days';
  fixed_days?: number;
  paid_weekly_offs: boolean;            // relevant for daily-rated staff
  paid_holidays: boolean;
  half_day_pay_fraction: number;        // e.g. 0.5
  short_hours: 'none' | 'prorata';
  late: PenaltyMethod;
  early_departure: PenaltyMethod;
  overtime: { enabled: boolean; rate_multiplier: number };
  prorate_fixed_allowances: boolean;
  basic_percent_of_gross: number;       // for PF wage computation
  statutory: {
    pf: { enabled: boolean; employee_percent: number; wage_ceiling: number | null };
    esi: { enabled: boolean; employee_percent: number; gross_ceiling: number };
    professional_tax: { enabled: boolean; monthly_amount: number };
  };
  max_total_deduction_percent: number;  // Payment of Wages Act s.7(3) style cap → flags for review
  minimum_wage_monthly?: number;        // flags if earned wages fall below
}

export interface ShiftInfo { start_time: string; end_time: string; break_minutes: number; grace_minutes: number }

export interface EmployeeInfo {
  id: number;
  monthly_salary: number;
  salary_basis: 'monthly' | 'daily' | 'hourly';
  daily_rate?: number | null;
  hourly_rate?: number | null;
  daily_hours?: number | null;
  weekly_off_days: number[];
}

export interface Punch { punch_in_at: Date | null; punch_out_at: Date | null; duty_type?: string; /** minutes between multiple punch sessions on the same day (not worked) */ gap_minutes?: number }

export interface Permission { kind: 'late_arrival' | 'early_departure' | 'hourly' | 'short_break'; minutes: number; is_paid: boolean }

export interface DayResult {
  date: string;
  status: DayStatus;
  required_minutes: number;
  worked_minutes: number;
  credited_minutes: number;   // worked + paid permission minutes
  late_minutes: number;
  early_minutes: number;
  overtime_minutes: number;
  late_waived: boolean;
  early_waived: boolean;
  leave?: { fraction: number; is_paid: boolean; leave_code?: string };
  notes: string[];
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function timeToMinutes(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + (m || 0);
}

export function shiftLengthMinutes(shift: ShiftInfo): number {
  let s = timeToMinutes(shift.start_time), e = timeToMinutes(shift.end_time);
  if (e <= s) e += 24 * 60; // overnight shift
  return e - s - (shift.break_minutes || 0);
}

export function requiredDailyMinutes(policy: AttendancePolicyRules, emp: EmployeeInfo, shift?: ShiftInfo | null): number {
  if (policy.required_daily_minutes && policy.required_daily_minutes > 0) return policy.required_daily_minutes;
  if (emp.daily_hours && emp.daily_hours > 0) return Math.round(emp.daily_hours * 60);
  if (shift) return shiftLengthMinutes(shift);
  throw new Error(`No working-hour requirement configured for employee ${emp.id}: set policy.required_daily_minutes, employee daily hours, or a shift`);
}

function thresholdMinutes(t: Threshold, required: number) {
  return t.type === 'percent' ? Math.round(required * t.value / 100) : t.value;
}

/** Minutes after local midnight for a timestamp, using an IST (or configured) offset. */
export function localMinutes(d: Date, tzOffsetMinutes = 330): number {
  const m = (d.getUTCHours() * 60 + d.getUTCMinutes() + tzOffsetMinutes) % 1440;
  return m < 0 ? m + 1440 : m;
}

/** Module 7 — classify a single working day. */
export function evaluateDay(args: {
  date: string;
  policy: AttendancePolicyRules;
  employee: EmployeeInfo;
  shift?: ShiftInfo | null;
  punch?: Punch | null;
  isHoliday?: boolean;
  isWeeklyOff?: boolean;
  leave?: { fraction: number; is_paid: boolean; leave_code?: string } | null;   // approved full (1) / half (0.5) leave
  permissions?: Permission[];   // approved permissions for that day
  tzOffsetMinutes?: number;
}): DayResult {
  const { policy, employee, shift, punch } = args;
  const required = requiredDailyMinutes(policy, employee, shift);
  const res: DayResult = {
    date: args.date, status: 'absent', required_minutes: required, worked_minutes: 0, credited_minutes: 0,
    late_minutes: 0, early_minutes: 0, overtime_minutes: 0, late_waived: false, early_waived: false, notes: [],
  };
  const perms = args.permissions ?? [];
  const hasIn = !!punch?.punch_in_at, hasOut = !!punch?.punch_out_at;

  if (args.isHoliday && !hasIn) { res.status = 'holiday'; return res; }
  if (args.isWeeklyOff && !hasIn) { res.status = 'weekly_off'; return res; }
  if (args.leave && args.leave.fraction >= 1) { res.status = 'on_leave'; res.leave = args.leave; return res; }

  // Effective requirement is reduced by a half-day leave
  const leaveFraction = args.leave?.fraction ?? 0;
  const effRequired = Math.round(required * (1 - leaveFraction));
  if (args.leave) res.leave = args.leave;

  if (!hasIn && !hasOut) {
    if (leaveFraction > 0) { res.status = 'half_day'; res.notes.push('Half-day leave, no attendance for remaining half'); return res; }
    res.status = 'absent'; return res;
  }
  if (!hasIn || !hasOut) {
    const t = policy.missing_punch_treatment;
    res.status = t === 'full_day' ? 'present' : t === 'half_day' ? 'half_day' : t === 'absent' ? 'absent' : 'missed_punch';
    res.notes.push(`Missing ${hasIn ? 'punch-out' : 'punch-in'} → ${t}`);
    return res;
  }

  const worked = Math.max(0, Math.round((punch!.punch_out_at!.getTime() - punch!.punch_in_at!.getTime()) / 60000) - (shift?.break_minutes ?? 0) - Math.max(0, punch!.gap_minutes ?? 0));
  res.worked_minutes = worked;
  const paidPermMinutes = perms.filter(p => p.kind === 'hourly' || p.kind === 'short_break').filter(p => p.is_paid).reduce((a, p) => a + p.minutes, 0);
  res.credited_minutes = worked + paidPermMinutes;

  // Late / early against shift times
  if (shift) {
    const tz = args.tzOffsetMinutes ?? 330;
    const start = timeToMinutes(shift.start_time);
    let end = timeToMinutes(shift.end_time);
    const inMin = localMinutes(punch!.punch_in_at!, tz);
    let outMin = localMinutes(punch!.punch_out_at!, tz);
    const overnight = end <= start;
    if (overnight) { end += 1440; if (outMin < start) outMin += 1440; }
    const grace = policy.late_grace_minutes ?? shift.grace_minutes ?? 0;
    const lateBy = inMin - start;
    if (lateBy > grace) res.late_minutes = lateBy;
    const earlyBy = end - outMin;
    if (earlyBy > policy.early_leave_grace_minutes) res.early_minutes = earlyBy;
    // half-day leave in first half means late is expected; second half means early is expected
    if (leaveFraction > 0) { res.late_minutes = 0; res.early_minutes = 0; res.notes.push('Late/early not applied on half-day leave day'); }
    const latePerm = perms.filter(p => p.kind === 'late_arrival').reduce((a, p) => a + p.minutes, 0);
    const earlyPerm = perms.filter(p => p.kind === 'early_departure').reduce((a, p) => a + p.minutes, 0);
    if (res.late_minutes > 0 && latePerm >= res.late_minutes) { res.late_waived = true; res.notes.push('Late arrival covered by approved permission'); }
    if (res.early_minutes > 0 && earlyPerm >= res.early_minutes) { res.early_waived = true; res.notes.push('Early departure covered by approved permission'); }
    // approved late/early permissions also credit time if paid
    res.credited_minutes += perms.filter(p => (p.kind === 'late_arrival' || p.kind === 'early_departure') && p.is_paid).reduce((a, p) => a + p.minutes, 0);
  }

  const full = thresholdMinutes(policy.full_day_threshold, effRequired);
  const half = thresholdMinutes(policy.half_day_threshold, effRequired);
  const credited = res.credited_minutes;
  if (leaveFraction > 0) {
    // remaining portion must meet its own full threshold to count as the other half
    res.status = credited >= half ? 'half_day' : 'absent';
    if (res.status === 'absent') res.notes.push('Worked time below threshold for remaining half');
    else res.notes.push('Half-day leave + half-day worked');
    // Represent as present for the worked half: payroll treats (leave fraction + worked half)
  } else if (credited >= effRequired) res.status = 'present';
  else if (credited >= full) res.status = 'short_hours';
  else if (credited >= half) res.status = 'half_day';
  else res.status = 'absent';

  if (policy.overtime.enabled && worked > effRequired + policy.overtime.min_minutes_beyond_required) {
    res.overtime_minutes = worked - effRequired;
    if (policy.overtime.max_minutes_per_day != null) res.overtime_minutes = Math.min(res.overtime_minutes, policy.overtime.max_minutes_per_day);
  }
  if (args.isHoliday || args.isWeeklyOff) res.notes.push(args.isHoliday ? 'Worked on holiday' : 'Worked on weekly off');
  return res;
}

// ---------------------------------------------------------------- Payroll

export interface AllowanceInput {
  code: string; name: string;
  calc_method: 'fixed_monthly' | 'per_day' | 'per_km' | 'per_trip' | 'actual_claim' | 'custom';
  amount: number; monthly_limit?: number | null; quantity?: number; // km / trips for usage-based
}
export interface AdjustmentInput { kind: 'earning' | 'deduction'; label: string; amount: number; reason: string }
export interface AdvanceInput { id: number; kind: 'advance' | 'loan'; outstanding: number; monthly_installment: number }
export interface ReimbursementInput { claim_id: number; claim_no: string; amount: number }

export interface Line { code: string; label: string; amount: number; reason: string }

export interface PayrollResult {
  employee_id: number;
  period: string;
  rates: { day_rate: number; hourly_rate: number; divisor: number; required_daily_minutes: number };
  days: {
    calendar: number; working: number; present: number; short_hours: number; half_day: number; absent: number;
    paid_leave: number; unpaid_leave: number; holidays: number; weekly_offs: number; missed_punch: number;
    payable: number; late_count: number; early_count: number; late_minutes: number; early_minutes: number; overtime_minutes: number;
  };
  earnings: Line[];
  deductions: Line[];
  gross: number;
  total_deductions: number;
  net: number;
  warnings: string[];
  requires_review: boolean;
}

function penalty(p: PenaltyMethod, count: number, minutes: number, dayRate: number, halfFraction: number, label: string): Line | null {
  switch (p.method) {
    case 'none': return null;
    case 'fixed_per_instance': {
      const n = Math.max(0, count - p.free_instances);
      return n > 0 ? { code: label, label: `${label} penalty`, amount: r2(n * p.amount), reason: `${count} instance(s), ${p.free_instances} free → ${n} × ₹${p.amount}` } : null;
    }
    case 'per_minute': {
      const m = Math.max(0, minutes - p.free_minutes);
      return m > 0 ? { code: label, label: `${label} penalty`, amount: r2(m * p.amount), reason: `${minutes} min, ${p.free_minutes} free → ${m} min × ₹${p.amount}` } : null;
    }
    case 'half_day_after_n': {
      const n = Math.max(0, count - p.free_instances);
      const halves = p.n > 0 ? Math.floor(n / p.n) : 0;
      return halves > 0 ? { code: label, label: `${label} (half-day cut)`, amount: r2(halves * dayRate * (1 - halfFraction)), reason: `${count} instance(s), ${p.free_instances} free; every ${p.n} → half day; ${halves} half-day(s)` } : null;
    }
  }
}

export function computePayroll(args: {
  period: string;                 // YYYY-MM
  employee: EmployeeInfo;
  salaryPolicy: SalaryPolicyRules;
  requiredDailyMinutes: number;
  days: DayResult[];              // one per calendar day of the period
  allowances?: AllowanceInput[];
  adjustments?: AdjustmentInput[];
  advances?: AdvanceInput[];
  reimbursements?: ReimbursementInput[];
}): PayrollResult {
  const { employee: emp, salaryPolicy: sp } = args;
  const warnings: string[] = [];
  const d = {
    calendar: args.days.length, working: 0, present: 0, short_hours: 0, half_day: 0, absent: 0, paid_leave: 0, unpaid_leave: 0,
    holidays: 0, weekly_offs: 0, missed_punch: 0, payable: 0, late_count: 0, early_count: 0, late_minutes: 0, early_minutes: 0, overtime_minutes: 0,
  };
  let shortMinutesDeficit = 0;
  for (const day of args.days) {
    if (day.status === 'holiday') { d.holidays++; continue; }
    if (day.status === 'weekly_off') { d.weekly_offs++; continue; }
    d.working++;
    if (day.leave) { if (day.leave.is_paid) d.paid_leave += day.leave.fraction; else d.unpaid_leave += day.leave.fraction; }
    switch (day.status) {
      case 'present': d.present++; break;
      case 'short_hours': d.short_hours++; shortMinutesDeficit += Math.max(0, day.required_minutes - day.credited_minutes); break;
      case 'half_day': d.half_day++; break;
      case 'absent': d.absent++; break;
      case 'missed_punch': d.missed_punch++; warnings.push(`${day.date}: missed punch not resolved`); break;
      case 'on_leave': break;
    }
    if (day.late_minutes > 0 && !day.late_waived) { d.late_count++; d.late_minutes += day.late_minutes; }
    if (day.early_minutes > 0 && !day.early_waived) { d.early_count++; d.early_minutes += day.early_minutes; }
    d.overtime_minutes += day.overtime_minutes;
  }

  const hf = sp.half_day_pay_fraction;
  // half-day status without a leave: worked half → pay hf; with half-day leave: worked half + leave half
  let halfDayUnpaidFraction = 0;
  for (const day of args.days) {
    if (day.status !== 'half_day') continue;
    if (day.leave && day.leave.fraction > 0) continue; // leave half already counted; worked half is paid
    halfDayUnpaidFraction += (1 - hf);
  }
  // Half-day leave days where the remaining half was not worked
  let leaveDayAbsentHalves = 0;
  for (const day of args.days) if (day.leave && day.leave.fraction < 1 && day.status === 'absent') leaveDayAbsentHalves += (1 - day.leave.fraction);
  const fullAbsent = args.days.filter(x => x.status === 'absent' && !(x.leave && x.leave.fraction < 1)).length;
  const missedAsAbsent = d.missed_punch; // unresolved missed punches are unpaid until corrected

  // Divisor / rates
  let divisor: number;
  if (sp.days_basis === 'calendar') divisor = d.calendar;
  else if (sp.days_basis === 'fixed') { if (!sp.fixed_days) throw new Error('fixed_days required for fixed basis'); divisor = sp.fixed_days; }
  else divisor = d.working;
  if (divisor <= 0) throw new Error('Payroll divisor is zero');

  let dayRate: number;
  if (emp.salary_basis === 'monthly') dayRate = emp.monthly_salary / divisor;
  else if (emp.salary_basis === 'daily') { if (!emp.daily_rate) throw new Error('daily_rate missing'); dayRate = emp.daily_rate; }
  else { if (!emp.hourly_rate) throw new Error('hourly_rate missing'); dayRate = emp.hourly_rate * args.requiredDailyMinutes / 60; }
  const hourlyRate = emp.salary_basis === 'hourly' ? emp.hourly_rate! : dayRate / (args.requiredDailyMinutes / 60);

  const earnings: Line[] = [];
  const deductions: Line[] = [];
  const unpaidDays = r2(fullAbsent + missedAsAbsent + d.unpaid_leave + halfDayUnpaidFraction + leaveDayAbsentHalves);

  if (emp.salary_basis === 'monthly') {
    earnings.push({ code: 'BASE', label: 'Monthly salary', amount: r2(emp.monthly_salary), reason: `Contracted monthly salary` });
    if (unpaidDays > 0) deductions.push({ code: 'LOP', label: 'Loss of pay', amount: r2(Math.min(emp.monthly_salary, unpaidDays * dayRate)),
      reason: `${unpaidDays} unpaid day(s) × ₹${r2(dayRate)} (salary ÷ ${divisor} ${sp.days_basis} days). Absent ${fullAbsent}, unresolved missed punch ${missedAsAbsent}, unpaid leave ${d.unpaid_leave}, half-day shortfall ${r2(halfDayUnpaidFraction + leaveDayAbsentHalves)}` });
  } else {
    const workedDays = d.present + d.short_hours + d.half_day * hf;
    const paidOffs = (sp.paid_holidays ? d.holidays : 0) + (sp.paid_weekly_offs ? d.weekly_offs : 0);
    const payable = workedDays + d.paid_leave + paidOffs;
    if (emp.salary_basis === 'daily') {
      earnings.push({ code: 'WAGES', label: 'Daily wages', amount: r2(payable * dayRate), reason: `${r2(payable)} payable day(s) × ₹${r2(dayRate)}` });
    } else {
      const workedMinutes = args.days.reduce((a, x) => a + Math.min(x.credited_minutes, x.required_minutes || x.credited_minutes), 0);
      const leaveMinutes = (d.paid_leave + paidOffs) * args.requiredDailyMinutes;
      const hours = (workedMinutes + leaveMinutes) / 60;
      earnings.push({ code: 'WAGES', label: 'Hourly wages', amount: r2(hours * hourlyRate), reason: `${r2(hours)} h × ₹${r2(hourlyRate)}` });
    }
  }

  d.payable = r2(emp.salary_basis === 'monthly' ? divisor - unpaidDays : d.present + d.short_hours + d.half_day * hf + d.paid_leave + (sp.paid_holidays ? d.holidays : 0) + (sp.paid_weekly_offs ? d.weekly_offs : 0));
  if (d.payable < 0) d.payable = 0;

  if (sp.short_hours === 'prorata' && shortMinutesDeficit > 0 && emp.salary_basis !== 'hourly') {
    deductions.push({ code: 'SHORT', label: 'Short hours', amount: r2(shortMinutesDeficit / 60 * hourlyRate), reason: `${shortMinutesDeficit} min short across ${d.short_hours} day(s) × ₹${r2(hourlyRate)}/h` });
  }
  const late = penalty(sp.late, d.late_count, d.late_minutes, dayRate, hf, 'Late arrival');
  if (late) deductions.push({ ...late, code: 'LATE' });
  const early = penalty(sp.early_departure, d.early_count, d.early_minutes, dayRate, hf, 'Early departure');
  if (early) deductions.push({ ...early, code: 'EARLY' });

  if (sp.overtime.enabled && d.overtime_minutes > 0) {
    earnings.push({ code: 'OT', label: 'Overtime', amount: r2(d.overtime_minutes / 60 * hourlyRate * sp.overtime.rate_multiplier),
      reason: `${r2(d.overtime_minutes / 60)} h × ₹${r2(hourlyRate)} × ${sp.overtime.rate_multiplier}` });
  }

  // Allowances (Module 15)
  const daysAttended = d.present + d.short_hours + d.half_day * hf;
  const prorate = sp.prorate_fixed_allowances && emp.salary_basis === 'monthly' ? Math.max(0, (divisor - unpaidDays) / divisor) : 1;
  for (const a of args.allowances ?? []) {
    let amt = 0; let reason = '';
    switch (a.calc_method) {
      case 'fixed_monthly': amt = a.amount * prorate; reason = prorate < 1 ? `₹${a.amount} prorated × ${r2(prorate)}` : `Fixed monthly`; break;
      case 'per_day': amt = a.amount * daysAttended; reason = `₹${a.amount} × ${r2(daysAttended)} day(s) attended`; break;
      case 'per_km': case 'per_trip': amt = a.amount * (a.quantity ?? 0); reason = `₹${a.amount} × ${a.quantity ?? 0} ${a.calc_method === 'per_km' ? 'km' : 'trip(s)'}`; break;
      case 'custom': amt = a.amount; reason = 'Custom amount'; break;
      case 'actual_claim': continue; // paid through expense reimbursement, never double-counted here
    }
    if (a.monthly_limit != null && amt > a.monthly_limit) { reason += `; capped at limit ₹${a.monthly_limit}`; amt = a.monthly_limit; }
    if (amt > 0) earnings.push({ code: `ALW_${a.code}`, label: a.name, amount: r2(amt), reason });
  }
  for (const adj of args.adjustments ?? []) {
    (adj.kind === 'earning' ? earnings : deductions).push({ code: adj.kind === 'earning' ? 'ADJ_E' : 'ADJ_D', label: adj.label, amount: r2(adj.amount), reason: adj.reason });
  }

  const grossWages = r2(earnings.reduce((a, l) => a + l.amount, 0) - deductions.filter(l => ['LOP', 'SHORT'].includes(l.code)).reduce((a, l) => a + l.amount, 0));

  // Statutory (only if enabled by admin; rates configurable)
  const st = sp.statutory;
  if (st.pf.enabled) {
    let pfWage = grossWages * sp.basic_percent_of_gross / 100;
    if (st.pf.wage_ceiling != null) pfWage = Math.min(pfWage, st.pf.wage_ceiling);
    const pf = Math.round(pfWage * st.pf.employee_percent / 100);
    if (pf > 0) deductions.push({ code: 'PF', label: 'Provident Fund (employee)', amount: pf, reason: `${st.pf.employee_percent}% of PF wage ₹${r2(pfWage)}` });
  }
  if (st.esi.enabled && grossWages <= st.esi.gross_ceiling) {
    const esi = Math.ceil(grossWages * st.esi.employee_percent / 100);
    if (esi > 0) deductions.push({ code: 'ESI', label: 'ESI (employee)', amount: esi, reason: `${st.esi.employee_percent}% of gross ₹${grossWages} (≤ ₹${st.esi.gross_ceiling})` });
  }
  if (st.professional_tax.enabled && st.professional_tax.monthly_amount > 0) {
    deductions.push({ code: 'PT', label: 'Professional Tax', amount: st.professional_tax.monthly_amount, reason: 'As configured for state' });
  }

  // Advances / loans
  for (const adv of args.advances ?? []) {
    const amt = r2(Math.min(adv.outstanding, adv.monthly_installment));
    if (amt > 0) deductions.push({ code: `ADV_${adv.id}`, label: adv.kind === 'loan' ? 'Loan instalment' : 'Advance recovery', amount: amt, reason: `Outstanding ₹${adv.outstanding}, instalment ₹${adv.monthly_installment}` });
  }

  // Reimbursements via payroll (non-wage, outside deduction cap)
  for (const rb of args.reimbursements ?? []) {
    earnings.push({ code: `RMB_${rb.claim_id}`, label: `Reimbursement ${rb.claim_no}`, amount: r2(rb.amount), reason: 'Approved expense claim settled through payroll' });
  }

  const gross = r2(earnings.reduce((a, l) => a + l.amount, 0));
  let totalDed = r2(deductions.reduce((a, l) => a + l.amount, 0));
  // Deduction cap check: excludes LOP/short-hours (those reduce wages earned, not deductions from wages)
  const capBase = grossWages;
  const capDeductions = deductions.filter(l => !['LOP', 'SHORT'].includes(l.code)).reduce((a, l) => a + l.amount, 0);
  if (capBase > 0 && capDeductions > capBase * sp.max_total_deduction_percent / 100) {
    warnings.push(`Deductions ₹${r2(capDeductions)} exceed ${sp.max_total_deduction_percent}% of wages ₹${capBase}. Authorized review required before finalization.`);
  }
  if (sp.minimum_wage_monthly && emp.salary_basis === 'monthly' && emp.monthly_salary < sp.minimum_wage_monthly) {
    warnings.push(`Contracted salary ₹${emp.monthly_salary} is below configured minimum wage ₹${sp.minimum_wage_monthly}`);
  }
  let net = r2(gross - totalDed);
  if (net < 0) { warnings.push(`Net pay computed negative (₹${net}); clamped to 0 — review deductions`); net = 0; }

  return {
    employee_id: emp.id, period: args.period,
    rates: { day_rate: r2(dayRate), hourly_rate: r2(hourlyRate), divisor, required_daily_minutes: args.requiredDailyMinutes },
    days: d, earnings, deductions, gross, total_deductions: totalDed, net, warnings, requires_review: warnings.length > 0,
  };
}

// ---------------------------------------------------------------- Validation

export function validateAttendancePolicy(r: any): string[] {
  const e: string[] = [];
  const th = (t: any, n: string) => { if (!t || !['percent', 'minutes'].includes(t.type) || typeof t.value !== 'number' || t.value < 0) e.push(`${n} must be {type: percent|minutes, value >= 0}`); else if (t.type === 'percent' && t.value > 100) e.push(`${n} percent cannot exceed 100`); };
  th(r?.full_day_threshold, 'full_day_threshold'); th(r?.half_day_threshold, 'half_day_threshold');
  if (r?.full_day_threshold && r?.half_day_threshold && r.full_day_threshold.type === r.half_day_threshold.type && r.half_day_threshold.value > r.full_day_threshold.value) e.push('half_day_threshold cannot exceed full_day_threshold');
  if (typeof r?.early_leave_grace_minutes !== 'number' || r.early_leave_grace_minutes < 0) e.push('early_leave_grace_minutes must be >= 0');
  if (!['absent', 'half_day', 'full_day', 'missed_punch'].includes(r?.missing_punch_treatment)) e.push('missing_punch_treatment invalid');
  if (!r?.overtime || typeof r.overtime.enabled !== 'boolean') e.push('overtime.enabled required');
  if (r?.required_daily_minutes != null && (typeof r.required_daily_minutes !== 'number' || r.required_daily_minutes <= 0 || r.required_daily_minutes > 1440)) e.push('required_daily_minutes must be 1–1440');
  return e;
}

export function validateSalaryPolicy(r: any): string[] {
  const e: string[] = [];
  if (!['calendar', 'fixed', 'working_days'].includes(r?.days_basis)) e.push('days_basis invalid');
  if (r?.days_basis === 'fixed' && !(r.fixed_days > 0 && r.fixed_days <= 31)) e.push('fixed_days must be 1–31');
  if (!(r?.half_day_pay_fraction >= 0 && r?.half_day_pay_fraction <= 1)) e.push('half_day_pay_fraction must be 0–1');
  if (!['none', 'prorata'].includes(r?.short_hours)) e.push('short_hours invalid');
  for (const k of ['late', 'early_departure']) {
    const p = r?.[k];
    if (!p || !['none', 'fixed_per_instance', 'per_minute', 'half_day_after_n'].includes(p.method)) e.push(`${k}.method invalid`);
    else if (p.method !== 'none' && p.method !== 'half_day_after_n' && !(p.amount >= 0)) e.push(`${k}.amount must be >= 0`);
    else if (p.method === 'half_day_after_n' && !(p.n >= 1)) e.push(`${k}.n must be >= 1`);
  }
  if (!r?.overtime || (r.overtime.enabled && !(r.overtime.rate_multiplier > 0))) e.push('overtime.rate_multiplier must be > 0');
  if (!(r?.basic_percent_of_gross > 0 && r?.basic_percent_of_gross <= 100)) e.push('basic_percent_of_gross must be 1–100');
  if (!(r?.max_total_deduction_percent > 0 && r?.max_total_deduction_percent <= 100)) e.push('max_total_deduction_percent must be 1–100');
  if (!r?.statutory?.pf || !r?.statutory?.esi || !r?.statutory?.professional_tax) e.push('statutory.pf / esi / professional_tax required');
  return e;
}

export function daysOfPeriod(period: string): string[] {
  const [y, m] = period.split('-').map(Number);
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${period}-${String(i + 1).padStart(2, '0')}`);
}
export function weekdayOf(date: string): number { return new Date(date + 'T00:00:00Z').getUTCDay(); }
