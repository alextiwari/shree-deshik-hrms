import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Db, Q } from './db';
import { Notify } from './notify';
import { Audit } from './audit';
import { AuthUser } from './auth';

export interface ApprovalHandler {
  title(id: number, c: Q): Promise<{ title: string; employee_id: number; summary: any }>;
  onApproved(id: number, c: Q, by: AuthUser, extra: any): Promise<void>;
  onRejected(id: number, c: Q, by: AuthUser, comment: string | null): Promise<void>;
  /** optional: called when an approver approves an intermediate step, e.g. to capture an approved amount */
  onStepApproved?(id: number, c: Q, by: AuthUser, extra: any): Promise<void>;
}

const ROLE_FALLBACK: Record<string, string> = { hr: 'hr_manager', super_admin: 'super_admin', accountant: 'accountant', company_head: 'super_admin', director: 'director', management: 'founder' };

/** One approval system for every request type (leave, expense, attendance correction, policy change …). */
@Injectable()
export class Approvals {
  private handlers = new Map<string, ApprovalHandler>();
  constructor(private db: Db, private notify: Notify, private audit: Audit) {}
  register(type: string, h: ApprovalHandler) { this.handlers.set(type, h); }

  async resolveApprovers(kind: string, employeeId: number, c: Q): Promise<number[]> {
    if (kind.startsWith('user:')) return [Number(kind.slice(5))];
    const emp = (await c.query(`SELECT e.reporting_manager_id, e.senior_id, d.head_employee_id, s.supervisor_employee_id,
        COALESCE(p.manager_employee_id, sp.manager_employee_id) project_manager_id
      FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN sites s ON s.id=e.site_id
      LEFT JOIN projects p ON p.id=e.project_id LEFT JOIN projects sp ON sp.id=s.project_id WHERE e.id=$1`, [employeeId])).rows[0];
    const userOf = async (eid: number | null) => eid && eid !== employeeId ? (await c.query('SELECT id FROM users WHERE employee_id=$1 AND is_active', [eid])).rows.map(r => r.id) : [];
    if (kind === 'reporting_manager') return userOf(emp?.reporting_manager_id);
    if (kind === 'senior') return userOf(emp?.senior_id);
    if (kind === 'department_head') return userOf(emp?.head_employee_id);
    if (kind === 'project_manager') return userOf(emp?.project_manager_id);
    if (kind === 'site_supervisor') return userOf(emp?.supervisor_employee_id);
    const mapped = (await c.query('SELECT oa.user_id FROM org_approvers oa JOIN users u ON u.id=oa.user_id AND u.is_active WHERE oa.approver_type=$1', [kind])).rows.map(r => r.user_id);
    if (mapped.length) return mapped;
    const role = ROLE_FALLBACK[kind];
    return role ? (await c.query('SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE r.key=$1 AND u.is_active ORDER BY u.id', [role])).rows.map(r => r.id) : [];
  }

  /** Who will approve, level by level (names), without creating anything — shown to the employee before sending. */
  async previewChain(type: string, employeeId: number, c: Q) {
    const emp = (await c.query('SELECT department_id, staff_category FROM employees WHERE id=$1', [employeeId])).rows[0];
    const wf = (await c.query(`SELECT * FROM approval_workflows WHERE request_type=$1 AND is_active AND (scope_department_id=$2 OR scope_department_id IS NULL) AND (scope_staff_category=$3 OR scope_staff_category IS NULL)
      ORDER BY scope_department_id NULLS LAST, scope_staff_category NULLS LAST, id LIMIT 1`, [type, emp?.department_id ?? null, emp?.staff_category ?? null])).rows[0];
    if (!wf) return [];
    const requesterUser = (await c.query('SELECT id FROM users WHERE employee_id=$1', [employeeId])).rows[0]?.id;
    let steps: { approver: string; fallback?: string }[] = wf.steps; if (wf.mode === 'single') steps = steps.slice(0, 1);
    const used = new Set<number>(); const out: { level: number; approver_kind: string; names: string[] }[] = [];
    for (const st of steps) {
      let kind = st.approver; let users = (await this.resolveApprovers(kind, employeeId, c)).filter(u => u !== requesterUser);
      if (!users.length && st.fallback) { kind = st.fallback; users = (await this.resolveApprovers(kind, employeeId, c)).filter(u => u !== requesterUser); }
      users = users.filter(u => !used.has(u)); users.forEach(u => used.add(u));
      if (!users.length) continue;
      const names = (await c.query(`SELECT COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), u.email) n FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.id = ANY($1)`, [users])).rows.map(r => r.n.trim());
      out.push({ level: out.length + 1, approver_kind: kind, names });
    }
    return out;
  }

  async start(type: string, requestId: number, employeeId: number, c: Q) {
    const emp = (await c.query('SELECT department_id, staff_category FROM employees WHERE id=$1', [employeeId])).rows[0];
    // Most specific workflow wins: department + staff category → department → staff category (policy §7) → company default
    const wf = (await c.query(`SELECT * FROM approval_workflows WHERE request_type=$1 AND is_active AND (scope_department_id=$2 OR scope_department_id IS NULL) AND (scope_staff_category=$3 OR scope_staff_category IS NULL)
      ORDER BY scope_department_id NULLS LAST, scope_staff_category NULLS LAST, id LIMIT 1`, [type, emp?.department_id ?? null, emp?.staff_category ?? null])).rows[0];
    if (!wf) throw new BadRequestException(`No active approval workflow configured for ${type}`);
    const requesterUser = (await c.query('SELECT id FROM users WHERE employee_id=$1', [employeeId])).rows[0]?.id;
    let steps: { approver: string; fallback?: string }[] = wf.steps;
    if (wf.mode === 'single') steps = steps.slice(0, 1);
    let created = 0; let firstPending: number[] = []; const usedApprovers = new Set<number>();
    for (let i = 0; i < steps.length; i++) {
      let users = (await this.resolveApprovers(steps[i].approver, employeeId, c)).filter(u => u !== requesterUser);
      let kind = steps[i].approver;
      if (!users.length && steps[i].fallback) { kind = steps[i].fallback!; users = (await this.resolveApprovers(kind, employeeId, c)).filter(u => u !== requesterUser); }
      // the same person never approves twice in a chain (e.g. reporting manager is also the department head)
      users = users.filter(u => !usedApprovers.has(u)); users.forEach(u => usedApprovers.add(u));
      for (const u of users) {
        const status = wf.mode === 'parallel' || created === 0 || (wf.mode !== 'parallel' && firstPending.length === 0) ? 'pending' : 'waiting';
        await c.query('INSERT INTO approval_tasks(request_type, request_id, workflow_id, step_index, approver_kind, approver_user_id, status) VALUES ($1,$2,$3,$4,$5,$6,$7)', [type, requestId, wf.id, i, kind, u, status]);
        if (status === 'pending') firstPending.push(u);
      }
      if (users.length) created++;
      if (wf.mode !== 'parallel' && firstPending.length && i >= 0) { /* later steps become 'waiting' */ }
    }
    // Fix statuses for sequential: only the lowest step with tasks is pending
    if (wf.mode !== 'parallel') {
      const minStep = (await c.query(`SELECT min(step_index) s FROM approval_tasks WHERE request_type=$1 AND request_id=$2`, [type, requestId])).rows[0]?.s;
      await c.query(`UPDATE approval_tasks SET status = CASE WHEN step_index=$3 THEN 'pending' ELSE 'waiting' END WHERE request_type=$1 AND request_id=$2`, [type, requestId, minStep]);
    }
    if (!created) {
      // Nobody resolvable: escalate to Super Admin so requests are never auto-approved
      let kind = 'super_admin';
      let admins = (await c.query(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE r.key='super_admin' AND u.is_active`)).rows.map(r => r.id).filter(u => u !== requesterUser);
      // the requester is the only Super Admin (e.g. MD's own leave): HR records the approval
      if (!admins.length) { kind = 'hr'; admins = (await this.resolveApprovers('hr', employeeId, c)).filter(u => u !== requesterUser); }
      if (!admins.length) throw new BadRequestException('No approver could be resolved for this request');
      for (const u of admins) await c.query(`INSERT INTO approval_tasks(request_type, request_id, workflow_id, step_index, approver_kind, approver_user_id, status) VALUES ($1,$2,$3,0,$4,$5,'pending')`, [type, requestId, wf.id, kind, u]);
    }
    const h = this.handlers.get(type)!; const info = await h.title(requestId, c);
    const pending = (await c.query(`SELECT approver_user_id FROM approval_tasks WHERE request_type=$1 AND request_id=$2 AND status='pending'`, [type, requestId])).rows.map(r => r.approver_user_id);
    await this.notify.send(pending, `Approval needed: ${info.title}`, 'A new request is waiting for your decision.', 'approval', { type, id: requestId }, c);
    // notify-only recipients (notification is not approval)
    for (const kind of (wf.notify as string[]) ?? []) {
      const ids = (await this.resolveApprovers(kind, employeeId, c)).filter(u => !pending.includes(u) && u !== requesterUser);
      await this.notify.send(ids, `FYI: ${info.title}`, 'Submitted for approval (for your information).', 'info', { type, id: requestId }, c);
    }
    return { workflow: wf.name, mode: wf.mode, pending_approvers: pending.length };
  }

  async decide(taskId: number, user: AuthUser, decision: 'approve' | 'reject', comment: string | null, extra: any) {
    return this.db.tx(async c => {
      const t = (await c.query('SELECT * FROM approval_tasks WHERE id=$1 FOR UPDATE', [taskId])).rows[0];
      if (!t) throw new NotFoundException('Approval task not found');
      // (33) a delegate approves for someone on leave
      const delegate = t.approver_user_id !== user.userId && !!(await c.query(`SELECT 1 FROM approval_delegations WHERE from_user=$1 AND to_user=$2 AND revoked_at IS NULL AND (now() AT TIME ZONE 'Asia/Kolkata')::date BETWEEN from_date AND to_date`, [t.approver_user_id, user.userId])).rows[0];
      const override = user.permissions.includes('*') && t.approver_user_id !== user.userId && !delegate;
      if (t.approver_user_id !== user.userId && !override && !delegate) throw new ForbiddenException('This approval is assigned to someone else');
      if (t.status !== 'pending') throw new BadRequestException(`This approval is already ${t.status}`);
      if (decision === 'reject' && !comment) throw new BadRequestException('A comment is required when rejecting');
      const h = this.handlers.get(t.request_type); if (!h) throw new BadRequestException('Unknown request type');
      // lock all tasks of the request to serialize parallel decisions
      await c.query('SELECT id FROM approval_tasks WHERE request_type=$1 AND request_id=$2 FOR UPDATE', [t.request_type, t.request_id]);
      await c.query(`UPDATE approval_tasks SET status=$2, comment=$3, decided_at=now() WHERE id=$1`, [taskId, decision === 'approve' ? 'approved' : 'rejected', (override ? '[Super Admin override] ' : delegate ? `[Delegate: ${user.email}] ` : '') + (comment ?? '')]);
      const info = await h.title(t.request_id, c);
      const empUser = await this.notify.userOfEmployee(info.employee_id, c);
      let final: 'approved' | 'rejected' | null = null;
      if (decision === 'reject') {
        await c.query(`UPDATE approval_tasks SET status='skipped' WHERE request_type=$1 AND request_id=$2 AND status IN ('pending','waiting')`, [t.request_type, t.request_id]);
        await h.onRejected(t.request_id, c, user, comment); final = 'rejected';
      } else {
        await c.query(`UPDATE approval_tasks SET status='skipped' WHERE request_type=$1 AND request_id=$2 AND step_index=$3 AND status='pending' AND id<>$4 AND (SELECT mode FROM approval_workflows WHERE id=$5) <> 'parallel'`, [t.request_type, t.request_id, t.step_index, taskId, t.workflow_id]);
        if (h.onStepApproved) await h.onStepApproved(t.request_id, c, user, extra);
        const open = (await c.query(`SELECT * FROM approval_tasks WHERE request_type=$1 AND request_id=$2 AND status IN ('pending','waiting') ORDER BY step_index`, [t.request_type, t.request_id])).rows;
        if (!open.some(o => o.status === 'pending')) {
          if (open.length) {
            const next = open[0].step_index;
            const nextIds = open.filter(o => o.step_index === next).map(o => o.id);
            await c.query(`UPDATE approval_tasks SET status='pending' WHERE id = ANY($1)`, [nextIds]);
            await this.notify.send(open.filter(o => o.step_index === next).map(o => o.approver_user_id), `Approval needed: ${info.title}`, `Approved at previous level by ${user.email}. Your decision is needed.`, 'approval', { type: t.request_type, id: t.request_id }, c);
            if (empUser) await this.notify.send([empUser], `${info.title}: moved to next approval level`, comment || 'Approved at one level', 'decision', { type: t.request_type, id: t.request_id }, c);
          } else { await h.onApproved(t.request_id, c, user, extra); final = 'approved'; }
        }
      }
      if (final && empUser) await this.notify.send([empUser], `${info.title}: ${final.toUpperCase()}`, comment ? `Comment: ${comment}` : `Your request was ${final}.`, 'decision', { type: t.request_type, id: t.request_id }, c);
      await this.audit.log(user, `approval.${decision}`, t.request_type, t.request_id, null, { task: taskId, comment, final, override }, c);
      return { task_id: taskId, decision, final_status: final ?? 'in_progress' };
    });
  }

  async inbox(user: AuthUser, status = 'pending') {
    // own approvals + those of people who delegated to me (33)
    const tasks = await this.db.q(`SELECT t.*, (t.approver_user_id <> $1) delegated, du.email delegated_from FROM approval_tasks t LEFT JOIN users du ON du.id=t.approver_user_id AND t.approver_user_id <> $1
      WHERE t.status=$2 AND (t.approver_user_id=$1 OR t.approver_user_id IN (SELECT from_user FROM approval_delegations WHERE to_user=$1 AND revoked_at IS NULL AND (now() AT TIME ZONE 'Asia/Kolkata')::date BETWEEN from_date AND to_date))
      ORDER BY t.created_at DESC LIMIT 200`, [user.userId, status]);
    const out = [];
    for (const t of tasks) {
      const h = this.handlers.get(t.request_type); if (!h) continue; const info: any = await h.title(t.request_id, this.db.pool);
      // (32) full picture while approving: who, photo, designation, site, this month's leave / late count
      const e = info.employee_id ? await this.db.one(`SELECT e.first_name || ' ' || COALESCE(e.last_name,'') name, e.employee_code, e.photo_file_id, e.phone, g.name designation, s.name site,
          (SELECT COALESCE(sum(days),0) FROM leave_requests l WHERE l.employee_id=e.id AND l.status='approved' AND l.from_date >= date_trunc('year', now())) leave_days_year,
          (SELECT count(*) FROM attendance a WHERE a.employee_id=e.id AND a.late_minutes > 0 AND a.work_date >= date_trunc('month', now()))::int late_this_month,
          (SELECT count(*) FROM attendance a WHERE a.employee_id=e.id AND a.work_date >= date_trunc('month', now()))::int present_this_month
        FROM employees e LEFT JOIN designations g ON g.id=e.designation_id LEFT JOIN sites s ON s.id=e.site_id WHERE e.id=$1`, [info.employee_id]).catch(() => null) : null;
      out.push({ ...t, ...info, employee: e });
    }
    return out;
  }
  async trail(type: string, id: number) {
    return this.db.q(`SELECT t.id, t.step_index, t.approver_kind, t.status, t.comment, t.decided_at, u.email approver_email FROM approval_tasks t JOIN users u ON u.id=t.approver_user_id WHERE request_type=$1 AND request_id=$2 ORDER BY step_index, id`, [type, id]);
  }
}
