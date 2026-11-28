import { Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from './db.service';
import { WorkContextService } from './work-context.service';
import { applyExtras, classifyDay, computePayroll, daysOfPeriod, DayInput, DayResult, PayResult, Rule } from '../../../payroll-engine/src';
import { localDate } from './time';
import { PayExtrasService } from './pay-extras.service';

export interface MonthResult {
  employee: { id: number; code: string; name: string; gross: number };
  period: string; rule: Rule | null; ruleScope: string | null; shiftMissingDays: string[];
  days: DayResult[]; pay: PayResult | null; warnings: string[];
}

/**
 * ONE place that turns attendance + shifts + rules (+ leave in Phase 2) into
 * day statuses and salary. The attendance calendar, payroll preview, payroll
 * run and the Android app all call this – so every screen shows the same numbers.
 */
@Injectable()
export class MonthService {
  constructor(private db: DbService, private ctx: WorkContextService, private extras: PayExtrasService) {}

  async build(employeeId: number, period: string, opts: { today?: string; ruleOverride?: Rule } = {}): Promise<MonthResult> {
    const e = await this.db.one('SELECT id, code, full_name, gross_salary, joining_date FROM employees WHERE id=$1', [employeeId]);
    if (!e) throw new NotFoundException('Employee not found');
    const dates = daysOfPeriod(period);
    const from = dates[0]; const to = dates[dates.length - 1];
    const today = opts.today || localDate();
    const ruleAt = to < today ? to : today < from ? from : today;
    const resolved = opts.ruleOverride ? { rule: opts.ruleOverride, scope: 'preview' } : await this.ctx.ruleFor(employeeId, ruleAt);
    const warnings: string[] = [];
    if (!resolved) warnings.push('No approved attendance/salary rule is assigned – payroll cannot be calculated for this employee');
    const [att, corr, hol, leaveDays, pendDays, perms] = await Promise.all([
      this.db.query('SELECT work_date, punch_in_at, punch_out_at FROM attendance_records WHERE employee_id=$1 AND work_date BETWEEN $2 AND $3', [employeeId, from, to]),
      this.db.query(`SELECT DISTINCT work_date FROM attendance_corrections WHERE employee_id=$1 AND status='pending' AND work_date BETWEEN $2 AND $3`, [employeeId, from, to]),
      this.ctx.holidays(employeeId, from, to),
      this.db.query(`SELECT ld.leave_date, ld.day_fraction, ld.minutes, ld.is_paid, t.name, t.category FROM leave_request_days ld JOIN leave_requests r ON r.id=ld.request_id
        JOIN leave_types t ON t.id=r.leave_type_id WHERE ld.employee_id=$1 AND ld.leave_date BETWEEN $2 AND $3 AND r.status='approved'`, [employeeId, from, to]),
      this.db.query(`SELECT ld.leave_date, r.request_no FROM leave_request_days ld JOIN leave_requests r ON r.id=ld.request_id
        WHERE ld.employee_id=$1 AND ld.leave_date BETWEEN $2 AND $3 AND r.status IN ('pending','in_review')`, [employeeId, from, to]),
      this.db.query(`SELECT p.permission_date, p.permission_kind, p.window_start, p.window_end FROM attendance_permissions p JOIN leave_requests r ON r.id=p.request_id
        WHERE p.employee_id=$1 AND p.permission_date BETWEEN $2 AND $3 AND r.status='approved'`, [employeeId, from, to]),
    ]);
    const leaveBy = new Map<string, any[]>(); leaveDays.forEach((l: any) => leaveBy.set(l.leave_date, [...(leaveBy.get(l.leave_date) || []), l]));
    const pendBy = new Map<string, string>(pendDays.map((p: any) => [p.leave_date, p.request_no]));
    const permBy = new Map<string, any[]>(); perms.forEach((p: any) => permBy.set(p.permission_date, [...(permBy.get(p.permission_date) || []), p]));
    const hm = (t: string) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
    const attBy = new Map(att.map((a: any) => [a.work_date, a]));
    const pendingCorr = new Set(corr.map((c: any) => c.work_date));
    const days: DayResult[] = []; const shiftMissingDays: string[] = [];
    for (const date of dates) {
      const shift = await this.ctx.shiftFor(employeeId, date);
      if (!shift) {
        if (!(e.joining_date && date < e.joining_date)) shiftMissingDays.push(date);
        days.push({ date, status: e.joining_date && date < e.joining_date ? 'not_joined' : 'upcoming', pay: e.joining_date && date < e.joining_date ? 0 : 1, workedMin: 0, lateMin: 0, earlyMin: 0, overtimeMin: 0, holidayDuty: false,
          reason: e.joining_date && date < e.joining_date ? 'Before date of joining' : undefined, warning: e.joining_date && date < e.joining_date ? undefined : 'No shift assigned' });
        continue;
      }
      const a: any = attBy.get(date);
      const input: DayInput = {
        date, punchIn: a?.punch_in_at ? new Date(a.punch_in_at).toISOString() : null, punchOut: a?.punch_out_at ? new Date(a.punch_out_at).toISOString() : null,
        holiday: hol.get(date) || null, correctionPending: pendingCorr.has(date), pendingLeave: pendBy.get(date) || null,
        approvedLeave: (() => { const l = (leaveBy.get(date) || []).filter((x) => x.category === 'leave'); if (!l.length) return null;
          const frac = Math.min(1, l.reduce((a, x) => a + Number(x.day_fraction), 0)); const paid = l.every((x) => x.is_paid);
          return { fraction: frac, paid, name: l.map((x) => x.name).join(' + '), minutes: l.reduce((a, x) => a + Number(x.minutes), 0) }; })(),
        wfh: (leaveBy.get(date) || []).some((x) => x.category === 'wfh'),
        permissions: (permBy.get(date) || []).map((p) => ({ kind: p.permission_kind, startMin: hm(p.window_start), endMin: hm(p.window_end) })),
      };
      days.push(resolved ? classifyDay(input, shift, resolved.rule, { today, joiningDate: e.joining_date })
        : { date, status: 'upcoming', pay: 1, workedMin: 0, lateMin: 0, earlyMin: 0, overtimeMin: 0, holidayDuty: false });
    }
    if (shiftMissingDays.length) warnings.push(`No shift assigned on ${shiftMissingDays.length} day(s) – assign a shift`);
    const base = resolved ? computePayroll({ gross: Number(e.gross_salary), period, rule: resolved.rule, days }) : null;
    const pay = base ? applyExtras(base, await this.extras.forMonth(employeeId, period, base)) : null;
    return {
      employee: { id: e.id, code: e.code, name: e.full_name, gross: Number(e.gross_salary) }, period, rule: resolved?.rule ?? null, ruleScope: resolved?.scope ?? null,
      shiftMissingDays, days, pay, warnings: [...warnings, ...(pay?.warnings || [])],
    };
  }
}
