import { Injectable } from '@nestjs/common';
import { DbService, Db } from './db.service';
import { Rule, Shift } from '../../../payroll-engine/src';

export const toRule = (r: any): Rule => ({
  id: r.id, name: r.name, version: r.version, dailyRequiredMin: r.daily_required_min, weeklyRequiredMin: r.weekly_required_min, monthlyRequiredMin: r.monthly_required_min,
  fullDayMin: r.full_day_min, halfDayMin: r.half_day_min, lateFreePerMonth: r.late_free_per_month, latePenaltyType: r.late_penalty_type, latePenaltyAmount: Number(r.late_penalty_amount),
  earlyFreePerMonth: r.early_free_per_month, earlyPenaltyType: r.early_penalty_type, earlyPenaltyAmount: Number(r.early_penalty_amount), overtimeEnabled: r.overtime_enabled,
  overtimeAfterMin: r.overtime_after_min, overtimeRate: Number(r.overtime_rate), holidayDutyRate: Number(r.holiday_duty_rate), perDayBasis: r.per_day_basis, maxDeductionPercent: Number(r.max_deduction_percent),
  permissionFreeMinMonth: r.permission_free_min_month ?? 0, permissionExcessAction: r.permission_excess_action ?? 'none', permissionWaivesMarks: r.permission_waives_marks ?? true,
});
const hhmm = (t: string) => String(t).slice(0, 5);

/**
 * Resolves, for an employee on a date: the shift (with individual weekly offs),
 * the approved rule version (employee → site → project → designation →
 * department → company), and applicable holidays. Shared by attendance and payroll.
 */
@Injectable()
export class WorkContextService {
  constructor(private db: DbService) {}

  async shiftFor(employeeId: number, date: string, c: Db = this.db.pool): Promise<(Shift & { id: number; name: string }) | null> {
    const r = (await c.query(`SELECT s.*, es.weekly_offs AS own_offs FROM employee_shifts es JOIN shifts s ON s.id=es.shift_id
      WHERE es.employee_id=$1 AND es.effective_from <= $2 AND (es.effective_to IS NULL OR es.effective_to >= $2) ORDER BY es.effective_from DESC LIMIT 1`, [employeeId, date])).rows[0];
    if (!r) return null;
    return { id: r.id, name: r.name, start: hhmm(r.start_time), end: hhmm(r.end_time), breakMinutes: r.break_minutes, graceMinutes: r.grace_minutes, weeklyOffs: (r.own_offs || r.weekly_offs).map(Number) };
  }

  async ruleFor(employeeId: number, date: string, c: Db = this.db.pool): Promise<{ rule: Rule; row: any; scope: string } | null> {
    const e = (await c.query('SELECT * FROM employees WHERE id=$1', [employeeId])).rows[0];
    if (!e) return null;
    const a = (await c.query(`SELECT * FROM rule_assignments WHERE effective_from <= $1 AND (effective_to IS NULL OR effective_to >= $1) AND (
        scope_type='company' OR (scope_type='employee' AND scope_id=$2) OR (scope_type='site' AND scope_id=$3) OR (scope_type='project' AND scope_id=$4)
        OR (scope_type='designation' AND scope_id=$5) OR (scope_type='department' AND scope_id=$6))
      ORDER BY CASE scope_type WHEN 'employee' THEN 6 WHEN 'site' THEN 5 WHEN 'project' THEN 4 WHEN 'designation' THEN 3 WHEN 'department' THEN 2 ELSE 1 END DESC, id DESC`,
    [date, e.id, e.site_id, e.project_id, e.designation_id, e.department_id])).rows;
    for (const as of a) {
      const r = (await c.query(`SELECT * FROM attendance_rules WHERE rule_key=$1 AND status='approved' AND effective_from <= $2 ORDER BY effective_from DESC, version DESC LIMIT 1`, [as.rule_key, date])).rows[0];
      if (r) return { rule: toRule(r), row: r, scope: as.scope_type };
    }
    return null;
  }

  async holidays(employeeId: number, from: string, to: string, c: Db = this.db.pool): Promise<Map<string, string>> {
    const rows = (await c.query(`SELECT h.holiday_date, h.name FROM holidays h, employees e WHERE e.id=$1 AND h.holiday_date BETWEEN $2 AND $3 AND NOT h.is_optional AND (
        h.scope_type='company' OR (h.scope_type='department' AND h.scope_id=e.department_id) OR (h.scope_type='project' AND h.scope_id=e.project_id) OR (h.scope_type='site' AND h.scope_id=e.site_id))`,
    [employeeId, from, to])).rows;
    return new Map(rows.map((r: any) => [r.holiday_date, r.name]));
  }

  /** Employees whose attendance this user may see (null = everyone) */
  async teamIds(user: { role: string; employeeId: number | null }): Promise<number[] | null> {
    if (['super_admin', 'hr_manager', 'accountant'].includes(user.role)) return null;
    if (!user.employeeId) return [];
    const rows = await this.db.query(`WITH RECURSIVE team AS (
        SELECT id FROM employees WHERE reporting_manager_id=$1
        UNION SELECT e.id FROM employees e JOIN team t ON e.reporting_manager_id=t.id)
      SELECT id FROM team
      UNION SELECT e.id FROM employees e JOIN departments d ON d.id=e.department_id WHERE d.head_employee_id=$1
      UNION SELECT e.id FROM employees e JOIN projects p ON p.id=e.project_id WHERE p.manager_employee_id=$1`, [user.employeeId]);
    return rows.map((r) => r.id).filter((id) => id !== user.employeeId);
  }
}
