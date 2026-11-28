/**
 * Shree Deshik Infra – Attendance classification & payroll engine.
 * Pure functions, no I/O. Used by the backend (and later by the desktop app
 * for previews) so every client shares ONE salary engine.
 *
 * Nothing here is hard-coded company policy: every threshold comes from the
 * employee's shift and approved rule version. Deductions are produced only by
 * named rules; doubtful situations (missed punch, pending leave/correction,
 * weekly/monthly shortfall) become warnings, never silent deductions.
 */

export interface Shift {
  start: string; end: string;           // 'HH:MM'; end <= start means the shift crosses midnight
  breakMinutes: number; graceMinutes: number;
  weeklyOffs: number[];                 // 0 = Sunday
}

export interface Rule {
  id: number; name: string; version: number;
  dailyRequiredMin: number; weeklyRequiredMin: number; monthlyRequiredMin: number;
  fullDayMin: number; halfDayMin: number;
  lateFreePerMonth: number; latePenaltyType: 'none' | 'half_day' | 'fixed_amount'; latePenaltyAmount: number;
  earlyFreePerMonth: number; earlyPenaltyType: 'none' | 'half_day' | 'fixed_amount'; earlyPenaltyAmount: number;
  overtimeEnabled: boolean; overtimeAfterMin: number; overtimeRate: number;
  holidayDutyRate: number;
  perDayBasis: 'calendar' | 'fixed_26' | 'fixed_30';
  maxDeductionPercent: number;
  /** Module 12 – approved permissions */
  permissionFreeMinMonth?: number; permissionExcessAction?: 'none' | 'deduct_hourly'; permissionWaivesMarks?: boolean;
}

export interface PermissionWindow { kind: 'late_coming' | 'early_going' | 'short_break' | 'hourly' | 'other'; startMin: number; endMin: number }

export interface DayInput {
  date: string;                          // YYYY-MM-DD (company local date)
  punchIn?: string | null;               // ISO timestamp (server time)
  punchOut?: string | null;
  holiday?: string | null;               // holiday name
  approvedLeave?: { fraction: number; paid: boolean; name: string; minutes?: number } | null;
  permissions?: PermissionWindow[];      // approved advance permissions for this date
  wfh?: boolean;                         // approved work-from-home
  pendingLeave?: string | null;
  correctionPending?: boolean;
}

export type DayStatus = 'present' | 'late' | 'half_day' | 'short_hours' | 'absent' | 'leave' | 'unpaid_leave' | 'holiday' | 'weekly_off'
  | 'holiday_duty' | 'working' | 'not_marked' | 'missed_punch' | 'leave_pending' | 'correction_pending' | 'upcoming' | 'not_joined' | 'wfh';

export interface DayResult {
  date: string; status: DayStatus; pay: number; workedMin: number; lateMin: number; earlyMin: number; overtimeMin: number;
  holidayDuty: boolean; reason?: string; warning?: string;
  permissionMin?: number; unpaidHourlyMin?: number; waived?: string[];
}

export const TZ_OFFSET_MIN = 330; // Asia/Kolkata

export const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
export function daysOfPeriod(period: string): string[] {
  const [y, m] = period.split('-').map(Number);
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${period}-${String(i + 1).padStart(2, '0')}`);
}
/** minutes after local midnight of `date` (can exceed 1440 for night shifts) */
export function localMinutes(iso: string, date: string, offsetMin = TZ_OFFSET_MIN): number {
  const midnightUtc = Date.parse(`${date}T00:00:00Z`) - offsetMin * 60000;
  return Math.round((Date.parse(iso) - midnightUtc) / 60000);
}
export function haversineM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(x)));
}

export function validateRule(r: Partial<Rule>): string[] {
  const e: string[] = [];
  if (r.fullDayMin == null || r.fullDayMin <= 0) e.push('Full-day minutes must be greater than 0');
  if (r.halfDayMin == null || r.halfDayMin < 0) e.push('Half-day minutes cannot be negative');
  if (r.fullDayMin != null && r.halfDayMin != null && r.halfDayMin > r.fullDayMin) e.push('Half-day minutes cannot exceed full-day minutes');
  if (r.overtimeEnabled && (r.overtimeRate == null || r.overtimeRate < 1)) e.push('Overtime rate must be at least 1×');
  if (r.maxDeductionPercent != null && (r.maxDeductionPercent < 0 || r.maxDeductionPercent > 100)) e.push('Deduction review threshold must be 0–100%');
  return e;
}

export function classifyDay(d: DayInput, shift: Shift, rule: Rule, ctx: { today: string; joiningDate?: string }): DayResult {
  const base: DayResult = { date: d.date, status: 'present', pay: 1, workedMin: 0, lateMin: 0, earlyMin: 0, overtimeMin: 0, holidayDuty: false };
  if (ctx.joiningDate && d.date < ctx.joiningDate) return { ...base, status: 'not_joined', pay: 0, reason: 'Before date of joining' };
  const off = d.holiday || shift.weeklyOffs.includes(weekday(d.date));
  const hourlyLeave = d.approvedLeave && d.approvedLeave.fraction < 0.5 ? d.approvedLeave : null;
  const leaveFrac = d.approvedLeave && !hourlyLeave ? Math.min(1, d.approvedLeave.fraction) : 0;
  const leavePay = d.approvedLeave && !hourlyLeave ? (d.approvedLeave.paid ? leaveFrac : 0) : 0;
  const perms = d.permissions || [];
  const permissionMin = perms.reduce((a, p) => a + Math.max(0, p.endMin - p.startMin), 0);
  const hourlyMin = hourlyLeave ? (hourlyLeave.minutes || 0) : 0;
  const unpaidHourlyMin = hourlyLeave && !hourlyLeave.paid ? hourlyMin : 0;
  if (d.wfh && !off) return { ...base, status: 'wfh', pay: 1, reason: 'Approved work from home' };

  if (!off && leaveFrac >= 1) {
    return d.approvedLeave!.paid ? { ...base, status: 'leave', pay: 1, reason: d.approvedLeave!.name }
      : { ...base, status: 'unpaid_leave', pay: 0, reason: `${d.approvedLeave!.name} (unpaid)` };
  }
  if (d.date > ctx.today) return { ...base, status: off ? (d.holiday ? 'holiday' : 'weekly_off') : 'upcoming', pay: 1 };

  if (!d.punchIn) {
    if (off) return { ...base, status: d.holiday ? 'holiday' : 'weekly_off', pay: 1, reason: d.holiday || undefined };
    if (d.date === ctx.today) return { ...base, status: 'not_marked', pay: 1 };
    if (d.correctionPending) return { ...base, status: 'correction_pending', pay: 1, warning: 'Attendance correction pending – not deducted' };
    if (d.pendingLeave) return { ...base, status: 'leave_pending', pay: 1, warning: `Leave ${d.pendingLeave} pending – not deducted` };
    return { ...base, status: leaveFrac ? 'half_day' : 'absent', pay: leavePay, reason: leaveFrac ? 'Approved half leave; other half absent' : 'Absent without approved leave' };
  }

  const start = toMin(shift.start);
  let end = toMin(shift.end); if (end <= start) end += 1440;
  const inMin = localMinutes(d.punchIn, d.date);
  if (!d.punchOut) {
    if (d.date === ctx.today) return { ...base, status: 'working', pay: 1, lateMin: inMin > start + shift.graceMinutes ? inMin - start : 0 };
    return { ...base, status: 'missed_punch', pay: 1, warning: 'Punch-out missing – correction needed, not deducted' };
  }
  const outMin = localMinutes(d.punchOut, d.date);
  const span = Math.max(0, outMin - inMin);
  const actual = Math.max(0, span - (span > shift.breakMinutes ? shift.breakMinutes : 0));
  const worked = actual + permissionMin + hourlyMin;   // approved permission / hourly leave time is credited
  const waives = rule.permissionWaivesMarks !== false;
  const waived: string[] = [];
  let lateMin = inMin > start + shift.graceMinutes ? inMin - start : 0;
  let earlyMin = outMin < end ? end - outMin : 0;
  if (lateMin && waives && perms.some((p) => p.kind === 'late_coming' && inMin <= p.endMin)) { lateMin = 0; waived.push('late covered by approved permission'); }
  if (earlyMin && waives && perms.some((p) => p.kind === 'early_going' && outMin >= p.startMin)) { earlyMin = 0; waived.push('early exit covered by approved permission'); }
  const overtimeMin = rule.overtimeEnabled && actual > rule.overtimeAfterMin ? actual - rule.overtimeAfterMin : 0;
  const r: DayResult = { ...base, workedMin: actual, lateMin, earlyMin, overtimeMin, permissionMin, unpaidHourlyMin, waived };

  if (off) return { ...r, status: 'holiday_duty', pay: 1, holidayDuty: worked >= rule.halfDayMin, lateMin: 0, earlyMin: 0, reason: d.holiday || 'Weekly off duty' };
  const h = (m: number) => `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`;
  if (leaveFrac > 0) { // half leave + half work
    const workPay = worked >= rule.halfDayMin ? 1 - leaveFrac : 0;
    return { ...r, status: workPay ? 'present' : 'half_day', pay: leavePay + workPay, lateMin: 0, earlyMin: 0,
      reason: workPay ? undefined : `Worked ${h(worked)} on half-leave day (< ${h(rule.halfDayMin)})` };
  }
  if (worked >= rule.fullDayMin) return { ...r, status: lateMin ? 'late' : 'present', pay: 1 };
  if (worked >= rule.halfDayMin) return { ...r, status: 'half_day', pay: 0.5, reason: `Worked ${h(worked)} (full day needs ${h(rule.fullDayMin)})` };
  return { ...r, status: 'short_hours', pay: 0, reason: `Worked ${h(worked)} (half day needs ${h(rule.halfDayMin)})` };
}

export interface PayLine { kind: 'earning' | 'deduction'; code: string; label: string; detail: string; amount: number; rule: string; date?: string; refId?: number }
export interface PayResult {
  gross: number; perDay: number; daysInPeriod: number; payableDays: number;
  earnings: number; deductions: number; net: number; lines: PayLine[]; warnings: string[];
  counts: { late: number; early: number; overtimeMin: number; absent: number; halfDay: number; shortHours: number; workedMin: number };
  days: DayResult[];
}

export function computePayroll(input: { gross: number; period: string; rule: Rule; days: DayResult[] }): PayResult {
  const { gross, rule, days } = input;
  const n = days.length;
  const perDay = rule.perDayBasis === 'fixed_26' ? gross / 26 : rule.perDayBasis === 'fixed_30' ? gross / 30 : gross / n;
  const ruleName = `${rule.name} v${rule.version}`;
  const lines: PayLine[] = [];
  const warnings: string[] = [];
  for (const d of days) {
    if (d.pay < 1) {
      lines.push({ kind: 'deduction', code: d.status, label: LABEL[d.status] || d.status, detail: d.reason || '', amount: round2((1 - d.pay) * perDay), rule: d.status === 'not_joined' ? 'Proration' : ruleName, date: d.date });
    }
    if (d.warning) warnings.push(`${d.date}: ${d.warning}`);
    if (d.holidayDuty && rule.holidayDutyRate > 1) {
      lines.push({ kind: 'earning', code: 'holiday_duty', label: 'Holiday / weekly-off duty', detail: `${d.date} × ${rule.holidayDutyRate - 1} extra day`, amount: round2(perDay * (rule.holidayDutyRate - 1)), rule: ruleName, date: d.date });
    }
  }
  const late = days.filter((d) => d.lateMin > 0 && ['present', 'late', 'half_day', 'short_hours', 'working'].includes(d.status)).length;
  const early = days.filter((d) => d.earlyMin > 0 && ['present', 'late', 'half_day', 'short_hours'].includes(d.status)).length;
  const penalty = (count: number, free: number, type: string, amount: number, code: string, label: string) => {
    const extra = Math.max(0, count - free);
    if (!extra || type === 'none') return;
    const amt = type === 'fixed_amount' ? extra * amount : extra * 0.5 * perDay;
    lines.push({ kind: 'deduction', code, label, detail: `${count} marks, ${free} free → ${extra} × ${type === 'fixed_amount' ? `₹${amount}` : 'half day'}`, amount: round2(amt), rule: ruleName });
  };
  penalty(late, rule.lateFreePerMonth, rule.latePenaltyType, rule.latePenaltyAmount, 'late_rule', 'Late arrival rule');
  penalty(early, rule.earlyFreePerMonth, rule.earlyPenaltyType, rule.earlyPenaltyAmount, 'early_rule', 'Early departure rule');

  const hourlyRate = rule.dailyRequiredMin > 0 ? perDay / (rule.dailyRequiredMin / 60) : 0;
  const permMin = days.reduce((a, d) => a + (d.permissionMin || 0), 0);
  const excess = Math.max(0, permMin - (rule.permissionFreeMinMonth || 0));
  if (excess > 0 && rule.permissionExcessAction === 'deduct_hourly' && hourlyRate > 0) {
    lines.push({ kind: 'deduction', code: 'permission_rule', label: 'Permission hours beyond free limit', detail: `${permMin} min used, ${rule.permissionFreeMinMonth || 0} free → ${excess} min × ₹${round2(hourlyRate)}/h`, amount: round2((excess / 60) * hourlyRate), rule: ruleName });
  }
  const unpaidHourly = days.reduce((a, d) => a + (d.unpaidHourlyMin || 0), 0);
  if (unpaidHourly > 0 && hourlyRate > 0) {
    lines.push({ kind: 'deduction', code: 'unpaid_hourly_leave', label: 'Unpaid hourly leave', detail: `${unpaidHourly} min × ₹${round2(hourlyRate)}/h`, amount: round2((unpaidHourly / 60) * hourlyRate), rule: 'Leave policy' });
  }
  const otMin = days.reduce((a, d) => a + d.overtimeMin, 0);
  if (rule.overtimeEnabled && otMin > 0 && rule.dailyRequiredMin > 0) {
    lines.push({ kind: 'earning', code: 'overtime', label: 'Overtime', detail: `${round2(otMin / 60)} h × ${rule.overtimeRate}× hourly ₹${round2(hourlyRate)}`, amount: round2((otMin / 60) * hourlyRate * rule.overtimeRate), rule: ruleName });
  }
  const workedMin = days.reduce((a, d) => a + d.workedMin, 0);
  if (rule.monthlyRequiredMin > 0 && workedMin < rule.monthlyRequiredMin && days.every((d) => d.status !== 'upcoming')) {
    warnings.push(`Monthly requirement ${round2(rule.monthlyRequiredMin / 60)} h, worked ${round2(workedMin / 60)} h – review (no automatic deduction)`);
  }
  if (rule.weeklyRequiredMin > 0) {
    for (let i = 0; i < days.length; i += 7) {
      const wk = days.slice(i, i + 7);
      if (wk.length === 7 && wk.every((d) => d.status !== 'upcoming')) {
        const w = wk.reduce((a, d) => a + d.workedMin, 0);
        if (w < rule.weeklyRequiredMin) warnings.push(`Week of ${wk[0].date}: worked ${round2(w / 60)} h of ${round2(rule.weeklyRequiredMin / 60)} h – review`);
      }
    }
  }
  const earnings = round2(lines.filter((l) => l.kind === 'earning').reduce((a, l) => a + l.amount, 0));
  let deductions = round2(lines.filter((l) => l.kind === 'deduction').reduce((a, l) => a + l.amount, 0));
  if (deductions > gross) { warnings.push('Deductions exceed gross – capped at gross, HR review required'); deductions = gross; }
  if (gross > 0 && (deductions / gross) * 100 > rule.maxDeductionPercent) warnings.push(`Deductions are ${round2((deductions / gross) * 100)}% of gross (review threshold ${rule.maxDeductionPercent}%)`);
  const payableDays = round2(n - lines.filter((l) => l.kind === 'deduction').reduce((a, l) => a + l.amount, 0) / (perDay || 1));
  return {
    gross, perDay: round2(perDay), daysInPeriod: n, payableDays: Math.max(0, payableDays), earnings, deductions, net: round2(gross + earnings - deductions), lines, warnings,
    counts: { late, early, overtimeMin: otMin, absent: days.filter((d) => d.status === 'absent').length, halfDay: days.filter((d) => d.status === 'half_day').length,
      shortHours: days.filter((d) => d.status === 'short_hours').length, workedMin }, days,
  };
}

const LABEL: Record<string, string> = {
  absent: 'Absent', half_day: 'Half day', leave_pending: 'Leave pending', short_hours: 'Short hours (loss of pay)', unpaid_leave: 'Unpaid leave', not_joined: 'Before joining date',
};

// ======================= Phase 3: allowances, advance recovery, reimbursements =======================
export type AllowanceMethod = 'fixed_monthly' | 'per_present_day' | 'per_km' | 'per_trip' | 'actual_claim';
const WORKED: Record<string, number> = { present: 1, late: 1, wfh: 1, holiday_duty: 1, working: 1, short_hours: 1, half_day: 0.5 };

/** Payroll amount of one allowance for a month. per_km / per_trip / actual_claim are paid through expense claims, so they return 0 here. */
export function allowanceAmount(a: { method: AllowanceMethod; rate: number; cap?: number | null; prorate: boolean; from: string; to?: string | null }, pay: { days: DayResult[]; payableDays: number; daysInPeriod: number }): { amount: number; detail: string } {
  const inWindow = pay.days.filter((d) => d.date >= a.from && (!a.to || d.date <= a.to));
  if (!inWindow.length) return { amount: 0, detail: 'not effective in this month' };
  let amount = 0; let detail = '';
  if (a.method === 'fixed_monthly') {
    if (a.prorate) {
      const paidInWindow = inWindow.reduce((s, d) => s + Math.max(0, Math.min(1, d.pay)), 0);
      amount = (a.rate * paidInWindow) / pay.daysInPeriod; detail = `₹${a.rate}/month × ${round2(paidInWindow)}/${pay.daysInPeriod} payable days`;
    } else { amount = a.rate; detail = `₹${a.rate}/month (fixed)`; }
  } else if (a.method === 'per_present_day') {
    const n = inWindow.reduce((s, d) => s + (WORKED[d.status] || 0), 0);
    amount = a.rate * n; detail = `₹${a.rate} × ${n} day(s) worked`;
  } else return { amount: 0, detail: 'paid through expense claims' };
  if (a.cap != null && amount > a.cap) { detail += ` – capped at ₹${a.cap}`; amount = a.cap; }
  return { amount: round2(amount), detail };
}

export interface ExtraLine { label: string; detail: string; amount: number; rule: string; refId?: number; code: string }
/** Adds allowances & reimbursements (earnings) and advance recoveries (deductions) to a computed month. Recoveries never push net pay below zero. */
export function applyExtras(pay: PayResult, extras: { earnings: ExtraLine[]; recoveries: ExtraLine[] }): PayResult {
  const lines = [...pay.lines]; const warnings = [...pay.warnings];
  let earnings = pay.earnings; let deductions = pay.deductions;
  for (const e of extras.earnings) if (e.amount > 0) { lines.push({ kind: 'earning', code: e.code, label: e.label, detail: e.detail, amount: round2(e.amount), rule: e.rule, ...(e.refId ? { refId: e.refId } : {}) } as PayLine); earnings += e.amount; }
  for (const r of extras.recoveries) {
    const room = round2(pay.gross + earnings - deductions);
    const amt = round2(Math.min(r.amount, Math.max(0, room)));
    if (amt < r.amount) warnings.push(`${r.label}: only ₹${amt} of ₹${r.amount} could be recovered this month (net pay cannot go below zero)`);
    if (amt > 0) { lines.push({ kind: 'deduction', code: r.code, label: r.label, detail: r.detail, amount: amt, rule: r.rule, ...(r.refId ? { refId: r.refId } : {}) } as PayLine); deductions += amt; }
  }
  return { ...pay, lines, warnings, earnings: round2(earnings), deductions: round2(deductions), net: round2(pay.gross + earnings - deductions) };
}
