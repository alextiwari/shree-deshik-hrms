/**
 * Approval workflow engine (Module 11) – pure functions, shared by all clients.
 * Same step_order = PARALLEL group ('all' | 'any'); increasing step_order = SEQUENTIAL.
 * A final-authority approval closes the request. Notification recipients are
 * kept separately and NEVER get approval rights.
 */
export type ApproverType = 'reporting_manager' | 'senior' | 'department_head' | 'hr_manager' | 'company_head' | 'super_admin' | 'employee';
export interface Workflow { id: number; scope_type: string; scope_id: number | null; leave_type_ids: number[] | null; is_emergency: boolean; priority: number; is_active: boolean }
export interface Step { step_order: number; approver_type: ApproverType; approver_employee_id: number | null; parallel_rule: 'all' | 'any'; is_final_authority: boolean }
export interface EmpCtx { id: number; reporting_manager_id: number | null; department_id: number | null; designation_id: number | null; project_id: number | null; site_id: number | null }
export interface Approval { step_order: number; approver_user_id: number; approver_type: string; parallel_rule: string; is_final_authority: boolean; decision: string; is_override?: boolean }

const RANK: Record<string, number> = { employee: 7, reporting_manager: 6, site: 5, project: 4, designation: 3, department: 2, default: 1 };
function matches(w: Workflow, e: EmpCtx): boolean {
  switch (w.scope_type) {
    case 'default': return true;
    case 'employee': return w.scope_id === e.id;
    case 'reporting_manager': return w.scope_id === e.reporting_manager_id;
    case 'department': return w.scope_id === e.department_id;
    case 'designation': return w.scope_id === e.designation_id;
    case 'project': return w.scope_id === e.project_id;
    case 'site': return w.scope_id === e.site_id;
    default: return false;
  }
}
/** Type-specific workflows first, then the most specific scope, then priority. Emergency requests prefer emergency workflows. */
export function selectWorkflow<T extends Workflow>(list: T[], e: EmpCtx, leaveTypeId: number, emergency: boolean): T | null {
  const ok = list.filter((w) => w.is_active && (!w.leave_type_ids || !w.leave_type_ids.length || w.leave_type_ids.includes(leaveTypeId)) && matches(w, e));
  const typed = (w: Workflow) => (w.leave_type_ids && w.leave_type_ids.length ? 1 : 0);
  const best = (l: T[]) => [...l].sort((a, b) => typed(b) - typed(a) || RANK[b.scope_type] - RANK[a.scope_type] || b.priority - a.priority || a.id - b.id)[0] || null;
  if (emergency) { const em = best(ok.filter((w) => w.is_emergency)); if (em) return em; }
  return best(ok.filter((w) => !w.is_emergency));
}
/** Turn steps into concrete approver user ids. A person appears once; the requester never approves; empty chain falls back to Super Admin. */
export function resolveApprovers(steps: Step[], c: {
  requesterUserId: number | undefined; userOfEmployee: (id: number | null | undefined) => number | undefined;
  reportingManagerId: number | null; seniorId: number | null; departmentHeadId: number | null; companyHeadId: number | null; usersByRole: Record<string, number[]>;
}) {
  const out: Omit<Approval, 'decision'>[] = []; const seen = new Set<number>();
  for (const s of [...steps].sort((a, b) => a.step_order - b.step_order)) {
    const ids = s.approver_type === 'reporting_manager' ? [c.userOfEmployee(c.reportingManagerId)]
      : s.approver_type === 'senior' ? [c.userOfEmployee(c.seniorId)]
        : s.approver_type === 'department_head' ? [c.userOfEmployee(c.departmentHeadId)]
          : s.approver_type === 'company_head' ? [c.userOfEmployee(c.companyHeadId)]
            : s.approver_type === 'employee' ? [c.userOfEmployee(s.approver_employee_id)]
              : c.usersByRole[s.approver_type] || [];
    for (const id of ids) {
      if (!id || id === c.requesterUserId || seen.has(id)) continue;
      seen.add(id);
      out.push({ step_order: s.step_order, approver_user_id: id, approver_type: s.approver_type, parallel_rule: s.parallel_rule, is_final_authority: s.is_final_authority });
    }
  }
  if (!out.length) for (const id of c.usersByRole.super_admin || []) if (id !== c.requesterUserId) out.push({ step_order: 1, approver_user_id: id, approver_type: 'super_admin', parallel_rule: 'any', is_final_authority: true });
  return out;
}
export function evaluate(approvals: Approval[]): { status: 'pending' | 'in_review' | 'approved' | 'rejected'; currentStep: number | null } {
  const live = approvals.filter((a) => a.decision !== 'skipped');
  if (live.some((a) => a.decision === 'rejected')) return { status: 'rejected', currentStep: null };
  if (live.some((a) => a.decision === 'approved' && (a.is_final_authority || a.is_override))) return { status: 'approved', currentStep: null };
  const orders = [...new Set(live.map((a) => a.step_order))].sort((x, y) => x - y);
  for (const o of orders) {
    const g = live.filter((a) => a.step_order === o);
    const done = g.some((a) => a.parallel_rule === 'any') ? g.some((a) => a.decision === 'approved') : g.every((a) => a.decision === 'approved');
    if (!done) return { status: live.some((a) => a.decision === 'approved') ? 'in_review' : 'pending', currentStep: o };
  }
  return { status: 'approved', currentStep: null };
}
export function actionableRow<T extends Approval>(approvals: T[], userId: number, currentStep: number | null, emergency: boolean): T | null {
  return approvals.find((a) => a.approver_user_id === userId && a.decision === 'pending' && (emergency || a.step_order === currentStep)) || null;
}
