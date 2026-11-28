import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { DbService, Db } from '../../common/db.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser } from '../../common/auth';
import { FilesService } from '../../common/files.service';
import { WorkContextService } from '../../common/work-context.service';
import { NotificationsService } from '../notifications/notifications.module';
import { computeDuration } from '../../../../shared/src/duration';
import * as wf from '../../../../shared/src/workflow';
import { localMinutes, round2, toMin } from '../../../../payroll-engine/src';
import { localDate } from '../../common/time';

export interface SubmitInput {
  employeeId?: number; leaveTypeId?: number; durationType?: string; startDate: string; endDate?: string; halfDaySession?: string;
  startTime?: string; endTime?: string; hours?: number; reason?: string; description?: string; isEmergency?: boolean; submittedVia?: string;
}
const LABEL: Record<string, string> = { reporting_manager: 'Reporting Manager', senior: 'Senior', department_head: 'Department Head', hr_manager: 'HR Manager', company_head: 'Company Head', super_admin: 'Super Admin', employee: 'Assigned approver' };

@Injectable()
export class LeaveService {
  constructor(private db: DbService, private audit: AuditService, private files: FilesService, private ctx: WorkContextService, private notify: NotificationsService) {}

  async balance(c: Db, employeeId: number, typeId: number, year: number, lock = false) {
    await c.query(`INSERT INTO leave_balances (employee_id, leave_type_id, year, opening) SELECT $1, id, $3, annual_quota FROM leave_types WHERE id=$2 ON CONFLICT DO NOTHING`, [employeeId, typeId, year]);
    const b = (await c.query(`SELECT *, round(opening + adjusted - used - pending, 2) AS available FROM leave_balances WHERE employee_id=$1 AND leave_type_id=$2 AND year=$3 ${lock ? 'FOR UPDATE' : ''}`, [employeeId, typeId, year])).rows[0];
    return { ...b, available: Number(b.available) };
  }
  private usesBalance(t: any) { return t.category === 'leave' && t.is_paid && t.deducts_balance; }

  // ---------------------------------------------------------------- submit
  async submit(user: AuthUser, d: SubmitInput, files: any[] = []) {
    const employeeId = d.employeeId && user.role !== 'employee' ? d.employeeId : user.employeeId;
    if (!employeeId) throw new ForbiddenException('No employee profile linked');
    if (d.employeeId && d.employeeId !== user.employeeId && !['super_admin', 'hr_manager'].includes(user.role)) throw new ForbiddenException('Only HR can apply on behalf of an employee');
    return this.db.tx(async (c) => {
      const emp = (await c.query(`SELECT e.*, d.head_employee_id, m.reporting_manager_id AS senior_id FROM employees e LEFT JOIN departments d ON d.id=e.department_id
        LEFT JOIN employees m ON m.id=e.reporting_manager_id WHERE e.id=$1`, [employeeId])).rows[0];
      if (!emp || !['Active', 'Notice period'].includes(emp.status)) throw new BadRequestException('Employee is not active');
      const type = d.leaveTypeId ? (await c.query('SELECT * FROM leave_types WHERE id=$1 AND is_active', [d.leaveTypeId])).rows[0]
        : (await c.query(`SELECT * FROM leave_types WHERE is_emergency AND is_active ORDER BY id LIMIT 1`)).rows[0];
      if (!type) throw new BadRequestException('Invalid or inactive leave type');
      const emergency = !!(type.is_emergency || d.isEmergency);
      let durationType = (d.durationType || (type.category === 'permission' ? 'custom_time' : (d.endDate && d.endDate !== d.startDate ? 'multi_day' : 'full_day'))) as any;
      if (type.category === 'permission' && !['hourly', 'custom_time'].includes(durationType)) durationType = 'custom_time';
      if (type.category === 'wfh' && ['hourly', 'custom_time', 'half_day'].includes(durationType)) throw new BadRequestException('Work from home is for full days');
      if (durationType === 'half_day' && !type.allow_half_day) throw new BadRequestException(`${type.name} cannot be taken as half day`);
      if (['hourly', 'custom_time'].includes(durationType) && type.category === 'leave' && !type.allow_hourly) throw new BadRequestException(`${type.name} cannot be taken by the hour`);
      const reason = (d.reason || '').trim() || (emergency ? 'Emergency' : '');
      if (!reason) throw new BadRequestException('Reason is required');
      const end = d.endDate || d.startDate;
      const shiftAt = await this.ctx.shiftFor(employeeId, d.startDate, c);
      const hol = await this.ctx.holidays(employeeId, d.startDate, end, c);
      const offsCache = new Map<string, number[]>();
      const isOff = (date: string) => { if (hol.has(date)) return true; const wd = new Date(`${date}T00:00:00Z`).getUTCDay(); return (offsCache.get(date) || shiftAt?.weeklyOffs || [0]).includes(wd); };
      const rule = await this.ctx.ruleFor(employeeId, d.startDate, c);
      let dur;
      try {
        dur = computeDuration({ durationType, startDate: d.startDate, endDate: end, halfDaySession: d.halfDaySession as any, startTime: d.startTime, endTime: d.endTime, hours: d.hours,
          isOff, fullDayMinutes: rule?.rule.dailyRequiredMin || rule?.rule.fullDayMin || 480, category: type.category });
      } catch (e) { throw new BadRequestException((e as Error).message); }
      if (d.startDate < localDate() && !emergency && type.category === 'permission') throw new BadRequestException('Permissions must be requested in advance (use attendance correction for past days)');
      const locked = (await c.query(`SELECT period FROM payroll_runs WHERE status='locked' AND period BETWEEN $1 AND $2`, [d.startDate.slice(0, 7), end.slice(0, 7)])).rows[0];
      if (locked) throw new BadRequestException(`Payroll ${locked.period} is locked – leave cannot be applied for that month`);
      if (type.category !== 'permission') {
        const taken = (await c.query(`SELECT ld.leave_date, sum(ld.day_fraction) AS f, min(r.request_no) AS no FROM leave_request_days ld JOIN leave_requests r ON r.id=ld.request_id
          WHERE ld.employee_id=$1 AND ld.leave_date = ANY($2::date[]) AND r.status IN ('pending','in_review','approved') GROUP BY ld.leave_date`, [employeeId, dur.days.map((x) => x.date)])).rows;
        for (const x of dur.days) { const t = taken.find((y: any) => y.leave_date === x.date); if (t && Number(t.f) + x.fraction > 1) throw new BadRequestException(`Already applied for ${x.date} (${t.no})`); }
      }
      const year = Number(dur.startDate.slice(0, 4));
      if (this.usesBalance(type)) {
        const b = await this.balance(c, employeeId, type.id, year, true);
        if (b.available < dur.totalDays && !(rule?.row?.lop_when_balance_exhausted ?? true)) throw new BadRequestException(`Insufficient ${type.name} balance (${b.available} available)`);
        await c.query('UPDATE leave_balances SET pending = pending + $1 WHERE id=$2', [dur.totalDays, b.id]);
      }
      const docPending = type.requires_document && !files.length;
      const req = (await c.query(`INSERT INTO leave_requests (employee_id, leave_type_id, duration_type, start_date, end_date, half_day_session, start_time, end_time, total_days, total_minutes,
          reason, description, is_emergency, documentation_pending, submitted_via) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
      [employeeId, type.id, durationType, dur.startDate, dur.endDate, durationType === 'half_day' ? d.halfDaySession : null, dur.startTime ?? null, dur.endTime ?? null,
        dur.totalDays, dur.totalMinutes, reason, d.description ?? null, emergency, docPending, d.submittedVia ?? 'web'])).rows[0];
      const no = `${emergency ? 'EM' : type.category === 'permission' ? 'PR' : 'LV'}-${dur.startDate.slice(2, 7).replace('-', '')}-${String(req.id).padStart(5, '0')}`;
      if (type.category !== 'permission') for (const x of dur.days) await c.query('INSERT INTO leave_request_days (request_id, employee_id, leave_date, day_fraction, minutes) VALUES ($1,$2,$3,$4,$5)', [req.id, employeeId, x.date, x.fraction, x.minutes]);
      for (const f of files) { const fid = await this.files.save(c, 'document', f, user.id); await c.query('INSERT INTO leave_attachments (request_id, file_id) VALUES ($1,$2)', [req.id, fid]); }

      // workflow → approvers
      const flows = (await c.query('SELECT * FROM approval_workflows WHERE is_active')).rows.map((w: any) => ({ ...w, leave_type_ids: w.leave_type_ids?.map(Number) ?? null }));
      const flow = wf.selectWorkflow(flows, emp, Number(type.id), emergency);
      const steps = flow ? (await c.query('SELECT * FROM approval_workflow_steps WHERE workflow_id=$1', [flow.id])).rows : [];
      const users = (await c.query('SELECT id, employee_id, role FROM users WHERE is_active')).rows;
      const byEmp = new Map<number, number>(users.filter((x: any) => x.employee_id).map((x: any) => [x.employee_id, x.id]));
      const usersByRole: Record<string, number[]> = {}; users.forEach((x: any) => { (usersByRole[x.role] = usersByRole[x.role] || []).push(x.id); });
      const company = (await c.query('SELECT head_employee_id FROM company WHERE id=1')).rows[0];
      const requesterUserId = byEmp.get(employeeId);
      const approvers = wf.resolveApprovers(steps, { requesterUserId, userOfEmployee: (id) => (id ? byEmp.get(id) : undefined), reportingManagerId: emp.reporting_manager_id,
        seniorId: emp.senior_id, departmentHeadId: emp.head_employee_id, companyHeadId: company?.head_employee_id ?? null, usersByRole });
      for (const a of approvers) await c.query(`INSERT INTO leave_approvals (request_id, step_order, approver_user_id, approver_type, parallel_rule, is_final_authority) VALUES ($1,$2,$3,$4,$5,$6)`,
        [req.id, a.step_order, a.approver_user_id, a.approver_type, a.parallel_rule, a.is_final_authority]);
      const first = approvers.length ? Math.min(...approvers.map((a) => a.step_order)) : null;
      await c.query('UPDATE leave_requests SET request_no=$1, workflow_id=$2, current_step=$3 WHERE id=$4', [no, flow?.id ?? null, first, req.id]);

      const active = approvers.filter((a) => emergency || a.step_order === first).map((a) => a.approver_user_id);
      const info = [...(flow?.notify_roles || ['hr_manager']).flatMap((r: string) => usersByRole[r] || []), ...((flow?.notify_employee_ids || []) as number[]).map((x) => byEmp.get(Number(x))), byEmp.get(emp.reporting_manager_id)]
        .filter((x) => x && x !== requesterUserId) as number[];
      const when = dur.startDate === dur.endDate ? dur.startDate : `${dur.startDate} → ${dur.endDate}`;
      await this.notify.send(c, [...active, ...info], { title: `${emergency ? '🚨 EMERGENCY – ' : ''}${type.name} · ${no}`, body: `${emp.full_name} (${emp.code}) · ${when} · ${reason.slice(0, 120)}`, module: 'leave', refId: req.id, approvalFor: active });
      await this.audit.log(c, user, emergency ? 'emergency_leave_submitted' : 'leave_submitted', 'leave_request', req.id, undefined, { no, type: type.code, days: dur.totalDays, minutes: dur.totalMinutes, workflow: flow?.name ?? 'fallback: Super Admin', approvers: approvers.length });
      return this.get(c, req.id);
    });
  }

  // ---------------------------------------------------------------- decide
  async decide(user: AuthUser, id: number, decision: 'approved' | 'rejected', comment?: string, override = false) {
    if (decision === 'rejected' && !(comment && comment.trim())) throw new BadRequestException('Please give a reason for rejection');
    return this.db.tx(async (c) => {
      const req = (await c.query('SELECT r.*, w.allow_direct_admin FROM leave_requests r LEFT JOIN approval_workflows w ON w.id=r.workflow_id WHERE r.id=$1 FOR UPDATE OF r', [id])).rows[0];
      if (!req) throw new NotFoundException('Request not found');
      if (!['pending', 'in_review'].includes(req.status)) throw new BadRequestException(`Request is already ${req.status}`);
      if (req.employee_id === user.employeeId) throw new ForbiddenException('You cannot approve your own request');
      const rows = async () => (await c.query('SELECT * FROM leave_approvals WHERE request_id=$1 ORDER BY step_order, id', [id])).rows;
      let acted: any;
      if (override) {
        if (user.role !== 'super_admin' || req.allow_direct_admin === false) throw new ForbiddenException('Direct admin decision is not allowed for this workflow');
        acted = (await c.query(`INSERT INTO leave_approvals (request_id, step_order, approver_user_id, approver_type, parallel_rule, is_final_authority, decision, comment, is_override, decided_at)
          VALUES ($1, 99, $2, 'super_admin', 'any', true, $3, $4, true, now()) ON CONFLICT (request_id, step_order, approver_user_id) DO UPDATE SET decision=$3, comment=$4, decided_at=now() RETURNING *`, [id, user.id, decision, comment ?? null])).rows[0];
      } else {
        const row = wf.actionableRow(await rows(), user.id, req.current_step, req.is_emergency);
        if (!row) throw new ForbiddenException('You are not an approver at the current stage of this request (being notified is not approval authority)');
        acted = (await c.query('UPDATE leave_approvals SET decision=$1, comment=$2, decided_at=now() WHERE id=$3 RETURNING *', [decision, comment ?? null, (row as any).id])).rows[0];
      }
      const result = wf.evaluate(await rows());
      const type = (await c.query('SELECT * FROM leave_types WHERE id=$1', [req.leave_type_id])).rows[0];
      const emp = (await c.query('SELECT e.*, u.id AS user_id FROM employees e LEFT JOIN users u ON u.employee_id=e.id WHERE e.id=$1', [req.employee_id])).rows[0];
      const actor = (await c.query('SELECT e.full_name FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.id=$1', [user.id])).rows[0]?.full_name || 'Administrator';
      if (result.status === 'approved' || result.status === 'rejected') {
        await c.query(`UPDATE leave_approvals SET decision='skipped' WHERE request_id=$1 AND decision='pending'`, [id]);
        let paid = 0;
        const year = Number(String(req.start_date).slice(0, 4));
        if (this.usesBalance(type)) {
          const b = await this.balance(c, req.employee_id, type.id, year, true);
          await c.query('UPDATE leave_balances SET pending = GREATEST(0, pending - $1) WHERE id=$2', [req.total_days, b.id]);
          if (result.status === 'approved') {
            let avail = round2(b.available + Number(req.total_days));
            const days = (await c.query('SELECT * FROM leave_request_days WHERE request_id=$1 ORDER BY leave_date', [id])).rows;
            for (const x of days) { const p = avail >= Number(x.day_fraction) - 1e-9; if (p) { avail = round2(avail - Number(x.day_fraction)); paid = round2(paid + Number(x.day_fraction)); } await c.query('UPDATE leave_request_days SET is_paid=$1 WHERE id=$2', [p, x.id]); }
            await c.query('UPDATE leave_balances SET used = used + $1 WHERE id=$2', [paid, b.id]);
          }
        } else if (result.status === 'approved') {
          await c.query('UPDATE leave_request_days SET is_paid=$1 WHERE request_id=$2', [type.is_paid, id]);
          paid = type.is_paid ? Number(req.total_days) : 0;
        }
        if (result.status === 'rejected') await c.query('DELETE FROM leave_request_days WHERE request_id=$1', [id]);
        if (result.status === 'approved' && type.category === 'permission') await this.createPermission(c, req, type);
        await c.query(`UPDATE leave_requests SET status=$1, current_step=NULL, paid_days=$2, unpaid_days=$3, decided_by=$4, decided_at=now(), decision_comment=$5, updated_at=now() WHERE id=$6`,
          [result.status, result.status === 'approved' ? paid : null, result.status === 'approved' ? round2(Number(req.total_days) - paid) : null, user.id, comment ?? null, id]);
        const stamp = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
        const unpaid = round2(Number(req.total_days) - paid);
        await this.notify.send(c, [emp.user_id], { title: `${type.name} ${req.request_no} ${result.status === 'approved' ? 'APPROVED ✅' : 'REJECTED ❌'}`,
          body: `By ${actor} on ${stamp}${comment ? ` – “${comment}”` : ''}${result.status === 'approved' && unpaid > 0 ? ` · ${unpaid} day(s) unpaid as per policy` : ''}`, module: 'leave', refId: id });
      } else {
        await c.query('UPDATE leave_requests SET status=$1, current_step=$2, updated_at=now() WHERE id=$3', [result.status, result.currentStep, id]);
        if (result.currentStep !== req.current_step) {
          const next = (await rows()).filter((a: any) => a.step_order === result.currentStep && a.decision === 'pending').map((a: any) => a.approver_user_id);
          await this.notify.send(c, next, { title: `Approval needed: ${req.request_no}`, body: `${emp.full_name} · ${type.name} – approved by ${actor}, now waiting for you`, module: 'leave', refId: id, approvalFor: next });
          await this.notify.send(c, [emp.user_id], { title: `${req.request_no}: stage approved`, body: `By ${actor}${comment ? ` – “${comment}”` : ''}. Waiting for the next approver.`, module: 'leave', refId: id });
        }
      }
      await this.audit.log(c, user, override ? `leave_admin_${decision}` : `leave_${decision}`, 'leave_request', id, { status: req.status }, { status: result.status, step: acted.step_order, comment });
      return this.get(c, id);
    });
  }

  private async createPermission(c: PoolClient, req: any, type: any) {
    const date = String(req.start_date);
    const att = (await c.query('SELECT punch_in_at, punch_out_at FROM attendance_records WHERE employee_id=$1 AND work_date=$2', [req.employee_id, date])).rows[0];
    const s = toMin(String(req.start_time).slice(0, 5)); const e = toMin(String(req.end_time).slice(0, 5));
    let compliance = 'pending'; let variance = 0;
    if (att?.punch_in_at && type.permission_kind === 'late_coming') { const m = localMinutes(new Date(att.punch_in_at).toISOString(), date); variance = Math.max(0, m - e); compliance = variance ? 'exceeded' : 'within_window'; }
    if (att?.punch_out_at && type.permission_kind === 'early_going') { const m = localMinutes(new Date(att.punch_out_at).toISOString(), date); variance = Math.max(0, s - m); compliance = variance ? 'exceeded' : 'within_window'; }
    await c.query(`INSERT INTO attendance_permissions (request_id, employee_id, permission_kind, permission_date, window_start, window_end, compliance, variance_minutes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [req.id, req.employee_id, type.permission_kind, date, req.start_time, req.end_time, compliance, variance]);
  }

  async cancel(user: AuthUser, id: number, reason?: string) {
    return this.db.tx(async (c) => {
      const req = (await c.query('SELECT * FROM leave_requests WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!req) throw new NotFoundException('Request not found');
      const own = req.employee_id === user.employeeId; const hr = ['super_admin', 'hr_manager'].includes(user.role);
      if (['pending', 'in_review'].includes(req.status)) { if (!own && !hr) throw new ForbiddenException('Only the employee or HR can cancel'); }
      else if (req.status === 'approved') { if (!hr) throw new ForbiddenException('Approved leave can only be revoked by HR / Super Admin'); }
      else throw new BadRequestException(`Request is already ${req.status}`);
      const locked = (await c.query(`SELECT 1 FROM payroll_runs WHERE status='locked' AND period BETWEEN $1 AND $2`, [String(req.start_date).slice(0, 7), String(req.end_date).slice(0, 7)])).rows[0];
      if (locked) throw new BadRequestException('Payroll for this period is locked – use an authorised adjustment');
      const type = (await c.query('SELECT * FROM leave_types WHERE id=$1', [req.leave_type_id])).rows[0];
      if (this.usesBalance(type)) {
        const b = await this.balance(c, req.employee_id, type.id, Number(String(req.start_date).slice(0, 4)), true);
        if (req.status === 'approved') await c.query('UPDATE leave_balances SET used = GREATEST(0, used - $1) WHERE id=$2', [req.paid_days || 0, b.id]);
        else await c.query('UPDATE leave_balances SET pending = GREATEST(0, pending - $1) WHERE id=$2', [req.total_days, b.id]);
      }
      await c.query('DELETE FROM leave_request_days WHERE request_id=$1', [id]);
      await c.query('DELETE FROM attendance_permissions WHERE request_id=$1', [id]);
      await c.query(`UPDATE leave_approvals SET decision='skipped' WHERE request_id=$1 AND decision='pending'`, [id]);
      await c.query(`UPDATE leave_requests SET status='cancelled', current_step=NULL, decision_comment=COALESCE($2, decision_comment), updated_at=now() WHERE id=$1`, [id, reason ?? null]);
      const notifyIds = (await c.query('SELECT DISTINCT approver_user_id FROM leave_approvals WHERE request_id=$1', [id])).rows.map((r: any) => r.approver_user_id);
      if (!own) notifyIds.push((await c.query('SELECT id FROM users WHERE employee_id=$1', [req.employee_id])).rows[0]?.id);
      await this.notify.send(c, notifyIds.filter((x: number) => x !== user.id), { title: `${req.request_no} ${req.status === 'approved' ? 'revoked' : 'cancelled'}`, body: reason || '', module: 'leave', refId: id });
      await this.audit.log(c, user, req.status === 'approved' ? 'leave_revoked' : 'leave_cancelled', 'leave_request', id, { status: req.status }, { status: 'cancelled', reason });
      return this.get(c, id);
    });
  }

  async get(c: Db, id: number) {
    const r = (await c.query(`SELECT r.*, t.name AS type_name, t.code AS type_code, t.color, t.category, t.permission_kind, e.code AS employee_code, e.full_name AS employee_name,
        d.name AS department, w.name AS workflow_name, de.full_name AS decided_by_name
      FROM leave_requests r JOIN leave_types t ON t.id=r.leave_type_id JOIN employees e ON e.id=r.employee_id LEFT JOIN departments d ON d.id=e.department_id
      LEFT JOIN approval_workflows w ON w.id=r.workflow_id LEFT JOIN users du ON du.id=r.decided_by LEFT JOIN employees de ON de.id=du.employee_id WHERE r.id=$1`, [id])).rows[0];
    if (!r) throw new NotFoundException('Request not found');
    const approvals = (await c.query(`SELECT a.*, e.full_name AS approver_name FROM leave_approvals a JOIN users u ON u.id=a.approver_user_id LEFT JOIN employees e ON e.id=u.employee_id
      WHERE a.request_id=$1 ORDER BY a.step_order, a.id`, [id])).rows.map((a: any) => ({ ...a, approver_label: LABEL[a.approver_type] || a.approver_type }));
    const attachments = (await c.query('SELECT f.id, f.original_name, f.mime_type, f.size_bytes FROM leave_attachments la JOIN files f ON f.id=la.file_id WHERE la.request_id=$1', [id])).rows;
    const permission = (await c.query('SELECT * FROM attendance_permissions WHERE request_id=$1', [id])).rows[0] || null;
    const history = (await c.query(`SELECT a.at, a.action, a.after_data, us.login FROM audit_logs a LEFT JOIN users us ON us.id=a.user_id WHERE a.entity='leave_request' AND a.entity_id=$1 ORDER BY a.id`, [String(id)])).rows;
    return { ...r, approvals, attachments, permission, history };
  }

  async canView(user: AuthUser, r: any) {
    if (['super_admin', 'hr_manager', 'accountant'].includes(user.role) || r.employee_id === user.employeeId || r.approvals.some((a: any) => a.approver_user_id === user.id)) return true;
    const team = await this.ctx.teamIds(user);
    return !team || team.includes(r.employee_id);
  }
}
