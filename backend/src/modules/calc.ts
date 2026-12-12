import { BadRequestException, Injectable } from '@nestjs/common';
import { Db, Q } from '../core/db';
import { AttendancePolicyRules, DayResult, EmployeeInfo, Permission, SalaryPolicyRules, ShiftInfo, daysOfPeriod, evaluateDay, requiredDailyMinutes, weekdayOf } from '@sdi/payroll-engine';

export function istDate(d = new Date()): string { return new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10); }

/** Resolves policies, calendars and evaluates attendance for any employee/period. Single source of truth used by attendance, payroll, reminders and the apps. */
@Injectable()
export class Calc {
  constructor(private db: Db) {}

  async policy(kind: 'attendance' | 'salary', key: string | null, onDate: string, c: Q = this.db.pool): Promise<{ id: number; version: number; name: string; rules: any } | null> {
    const r = await c.query(`SELECT id, version, name, rules FROM policies WHERE kind=$1 AND policy_key=$2 AND status IN ('active','superseded') AND effective_from <= $3 ORDER BY effective_from DESC, version DESC LIMIT 1`, [kind, key || 'default', onDate]);
    return r.rows[0] ?? null;
  }

  async employee(id: number, c: Q = this.db.pool) {
    const e = (await c.query(`SELECT e.*, s.start_time::text shift_start, s.end_time::text shift_end, s.break_minutes, s.grace_minutes FROM employees e LEFT JOIN shifts s ON s.id=e.shift_id WHERE e.id=$1`, [id])).rows[0];
    if (!e) throw new BadRequestException('Employee not found');
    const info: EmployeeInfo = { id: e.id, monthly_salary: Number(e.monthly_salary), salary_basis: e.salary_basis, daily_rate: e.daily_rate, hourly_rate: e.hourly_rate, daily_hours: e.daily_hours, weekly_off_days: e.weekly_off_days };
    const shift: ShiftInfo | null = e.shift_start ? { start_time: e.shift_start.slice(0, 5), end_time: e.shift_end.slice(0, 5), break_minutes: e.break_minutes, grace_minutes: e.grace_minutes } : null;
    return { row: e, info, shift };
  }

  /** Evaluate every day in [from, to] for one employee. */
  async evaluate(employeeId: number, from: string, to: string, c: Q = this.db.pool, attOverride?: any, opts?: { otApproval?: boolean }) {
    const { row, info, shift } = await this.employee(employeeId, c);
    const att = attOverride ?? await this.policy('attendance', row.attendance_policy_key, to, c);
    // Day runs from the FIRST punch-in to the LAST punch-out. Gaps between sessions are deducted only if the Super Admin turns that on.
    const deductGap = (await c.query(`SELECT value->>'deduct_gap_between_sessions' v FROM system_settings WHERE key='punch_out_reminder'`)).rows[0]?.v === 'true';
    const punches = new Map((await c.query(`SELECT * FROM attendance WHERE employee_id=$1 AND work_date BETWEEN $2 AND $3`, [employeeId, from, to])).rows.map(r => [r.work_date, r]));
    const hol = new Set((await c.query(`SELECT holiday_date FROM holidays WHERE holiday_date BETWEEN $1 AND $2 AND (scope='company' OR (scope='department' AND department_id=$3) OR (scope='site' AND site_id=$4) OR (scope='employee' AND employee_id=$5))`, [from, to, row.department_id, row.site_id, employeeId])).rows.map(r => r.holiday_date));
    // #14 roster: a day can have another shift, or be an off day, than the employee's normal plan
    const roster = new Map((await c.query(`SELECT r.work_date, r.is_off, s.start_time::text st, s.end_time::text et, s.break_minutes, s.grace_minutes FROM shift_roster r LEFT JOIN shifts s ON s.id=r.shift_id WHERE r.employee_id=$1 AND r.work_date BETWEEN $2 AND $3`, [employeeId, from, to]).catch(() => ({ rows: [] as any[] }))).rows
      .map((r: any) => [String(r.work_date instanceof Date ? r.work_date.toISOString() : r.work_date).slice(0, 10), r]));
    const leaves = (await c.query(`SELECT * FROM leave_requests WHERE employee_id=$1 AND status='approved' AND from_date <= $3 AND to_date >= $2`, [employeeId, from, to])).rows;
    const dates: string[] = []; for (let d = new Date(from + 'T00:00:00Z'); d <= new Date(to + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) dates.push(d.toISOString().slice(0, 10));
    let configError: string | null = null; const todayIst = istDate();
    const otCfg = (await c.query(`SELECT value->>'overtime_needs_reason' v, value->>'overtime_needs_approval' a FROM system_settings WHERE key='punch_out_reminder'`)).rows[0];
    const otNeedsReason = otCfg?.v !== 'false'; const otNeedsApproval = otCfg?.a === 'true' && !!opts?.otApproval; // only salary uses it; stored overtime stays the real worked overtime
    const mo = (await c.query(`SELECT value FROM system_settings WHERE key='missed_out'`)).rows[0]?.value ?? {}; const grace = Number(mo.grace_days ?? 2), afterGrace = String(mo.after_grace ?? 'half_day');
    const days: (DayResult & { attendance_id?: number; punch_in_at?: string; punch_out_at?: string; in_within_geofence?: boolean | null; duty_type?: string })[] = [];
    for (const date of dates) {
      const p = punches.get(date);
      const ro: any = roster.get(String(date).slice(0, 10));
      const isHoliday = hol.has(date), isWeeklyOff = ro ? !!ro.is_off : (row.weekly_off_days as number[]).includes(weekdayOf(date));
      const dayShift: ShiftInfo | null = ro?.st ? { start_time: ro.st.slice(0, 5), end_time: ro.et.slice(0, 5), break_minutes: ro.break_minutes, grace_minutes: ro.grace_minutes } : shift;
      let leave: { fraction: number; is_paid: boolean; leave_code?: string } | null = null; const perms: Permission[] = []; let wfh = false;
      for (const l of leaves) {
        if (date < l.from_date || date > l.to_date) continue;
        const paid = l.is_paid ?? true;
        if (l.request_kind === 'full_day' || (l.request_kind === 'emergency' && !l.half_day_session && !l.hours)) { if (!isHoliday && !isWeeklyOff) leave = { fraction: 1, is_paid: paid }; }
        else if (l.request_kind === 'half_day' || (l.request_kind === 'emergency' && l.half_day_session)) leave = { fraction: 0.5, is_paid: paid };
        else if (l.request_kind === 'wfh') wfh = true;
        else { const kind = (l.request_kind === 'emergency' ? 'hourly' : l.request_kind) as Permission['kind']; perms.push({ kind, minutes: Math.round(Number(l.hours || 0) * 60), is_paid: paid }); }
      }
      let cfgErr: string | null = null;
      if (att) { try { requiredDailyMinutes(att.rules, info, dayShift); } catch (e: any) { cfgErr = e.message; configError = cfgErr; } }
      if (!att || cfgErr) {
        days.push({ date, status: isHoliday ? 'holiday' : isWeeklyOff ? 'weekly_off' : leave?.fraction === 1 ? 'on_leave' : p ? 'present' : 'absent', required_minutes: 0, worked_minutes: p?.worked_minutes ?? 0, credited_minutes: 0, late_minutes: p?.late_minutes ?? 0, early_minutes: 0, overtime_minutes: 0, late_waived: false, early_waived: false, leave: leave ?? undefined, notes: [cfgErr ?? 'No attendance policy configured'], attendance_id: p?.id, punch_in_at: p?.punch_in_at, punch_out_at: p?.punch_out_at });
        continue;
      }
      let r = evaluateDay({ date, policy: att.rules as AttendancePolicyRules, employee: info, shift: dayShift, punch: p ? { punch_in_at: p.punch_in_at ? new Date(p.punch_in_at) : null, punch_out_at: p.punch_out_at ? new Date(p.punch_out_at) : null, gap_minutes: deductGap ? p.gap_minutes ?? 0 : 0 } : null, isHoliday, isWeeklyOff, leave, permissions: perms });
      // Overtime counts only when the employee gave a reason for staying after shift end (or HR approved it)
      if (otNeedsReason && p && !p.ot_reason && r.overtime_minutes > 0) r = { ...r, overtime_minutes: 0, notes: [...r.notes, 'Overtime not counted – no reason given'] };
      // #16: only overtime approved by the manager / HR is paid (approved minutes may be less than worked)
      else if (otNeedsApproval && p && r.overtime_minutes > 0) {
        if (p.ot_status === 'approved') { if (p.ot_approved_minutes != null && p.ot_approved_minutes < r.overtime_minutes) r = { ...r, overtime_minutes: p.ot_approved_minutes, notes: [...r.notes, `Overtime approved: ${p.ot_approved_minutes} min`] }; }
        else r = { ...r, overtime_minutes: 0, notes: [...r.notes, p.ot_status === 'rejected' ? 'Overtime not approved' : 'Overtime waiting for approval'] };
      }
      // Punch-out missed and the real time not given within the grace days → counted as set by the admin (half day by default)
      if (p?.out_auto && p.out_missed === 'pending' && r.status !== 'holiday' && r.status !== 'weekly_off') {
        const age = Math.floor((new Date(todayIst + 'T00:00:00Z').getTime() - new Date(String(date) + 'T00:00:00Z').getTime()) / 864e5);
        if (age > grace && afterGrace !== 'full_day') r = { ...r, status: afterGrace === 'absent' ? 'absent' : 'half_day', credited_minutes: afterGrace === 'absent' ? 0 : Math.round(r.required_minutes / 2), notes: [...r.notes, `Punch-out missed – real time not given in ${grace} days`] };
        else r = { ...r, notes: [...r.notes, 'Punch-out missed – closed at shift end, waiting for the real time'] };
      }
      if (wfh && (r.status === 'absent')) r = { ...r, status: 'present', credited_minutes: r.required_minutes, notes: [...r.notes, 'Approved work from home'] };
      // Future dates are not "absent" yet
      if (date > todayIst && !p && r.status === 'absent') r = { ...r, status: 'upcoming' as any, notes: [...r.notes, 'Upcoming day'] };
      days.push({ ...r, attendance_id: p?.id, punch_in_at: p?.punch_in_at, punch_out_at: p?.punch_out_at, in_within_geofence: p?.in_within_geofence ?? null, duty_type: p?.duty_type });
    }
    let required = 0; try { if (att) required = requiredDailyMinutes(att.rules, info, shift); } catch { /* reported by payroll */ }
    return { employee: row, info, shift, attendancePolicy: att, requiredDailyMinutes: required, days, configError };
  }

  async periodDays(employeeId: number, period: string, c: Q = this.db.pool) { const d = daysOfPeriod(period); return this.evaluate(employeeId, d[0], d[d.length - 1], c); }
}
export type { SalaryPolicyRules };
