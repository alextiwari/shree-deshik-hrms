import { Injectable } from '@nestjs/common';
import { DbService } from './db.service';
import { allowanceAmount, AllowanceMethod, daysOfPeriod, ExtraLine, PayResult, round2 } from '../../../payroll-engine/src';

const SCOPE_RANK: Record<string, number> = { employee: 4, project: 3, designation: 2, department: 1 };

/**
 * Phase 3 money that flows through payroll – one place, used by preview, payroll runs and payslips:
 *  • approved allowance assignments (most specific scope wins: employee > project > designation > department)
 *  • salary advance / loan instalments
 *  • approved expense claims that Accounts chose to pay through this month's payroll
 */
@Injectable()
export class PayExtrasService {
  constructor(private db: DbService) {}

  async forMonth(employeeId: number, period: string, pay: PayResult): Promise<{ earnings: ExtraLine[]; recoveries: ExtraLine[] }> {
    const dates = daysOfPeriod(period); const from = dates[0]; const to = dates[dates.length - 1];
    const e = await this.db.one('SELECT department_id, designation_id, project_id FROM employees WHERE id=$1', [employeeId]);
    const asg = await this.db.query(`SELECT a.*, t.code, t.name, t.calc_method, t.monthly_cap AS type_cap, t.prorate FROM allowance_assignments a JOIN allowance_types t ON t.id=a.allowance_type_id
      WHERE a.status='active' AND t.is_active AND a.effective_from <= $1 AND (a.effective_to IS NULL OR a.effective_to >= $2)
        AND ((a.scope_type='employee' AND a.scope_id=$3) OR (a.scope_type='department' AND a.scope_id=$4) OR (a.scope_type='designation' AND a.scope_id=$5) OR (a.scope_type='project' AND a.scope_id=$6))
        AND t.calc_method IN ('fixed_monthly','per_present_day')`, [to, from, employeeId, e?.department_id ?? 0, e?.designation_id ?? 0, e?.project_id ?? 0]);
    const best = new Map<number, number>();
    for (const a of asg) best.set(a.allowance_type_id, Math.max(best.get(a.allowance_type_id) || 0, SCOPE_RANK[a.scope_type]));
    const earnings: ExtraLine[] = [];
    for (const a of asg.filter((x: any) => SCOPE_RANK[x.scope_type] === best.get(x.allowance_type_id))) {
      const r = allowanceAmount({ method: a.calc_method as AllowanceMethod, rate: Number(a.rate), cap: a.monthly_cap ?? a.type_cap, prorate: a.prorate, from: a.effective_from, to: a.effective_to }, pay);
      if (r.amount > 0) earnings.push({ code: 'allowance', label: `Allowance: ${a.name}`, detail: r.detail, amount: r.amount, rule: `Allowance #${a.id} (${a.scope_type})`, refId: a.id });
    }
    const claims = await this.db.query(`SELECT id, claim_no, approved_amount, paid_amount FROM expense_claims WHERE employee_id=$1 AND pay_via='payroll' AND payroll_period=$2 AND status='payment_processing'`, [employeeId, period]);
    for (const c of claims) {
      const due = round2(Number(c.approved_amount) - Number(c.paid_amount));
      if (due > 0) earnings.push({ code: 'reimbursement', label: `Reimbursement ${c.claim_no}`, detail: 'Approved expense claim paid with salary (not part of wages)', amount: due, rule: 'Expense approval', refId: c.id });
    }
    const adv = await this.db.query(`SELECT a.*, COALESCE((SELECT sum(amount) FROM advance_recoveries r WHERE r.advance_id=a.id), 0) AS recovered
      FROM salary_advances a WHERE a.employee_id=$1 AND a.status='active' AND a.start_period <= $2 ORDER BY a.id`, [employeeId, period]);
    const recoveries: ExtraLine[] = adv.map((a: any) => {
      const left = round2(Number(a.amount) - Number(a.recovered));
      const amt = round2(Math.min(Number(a.monthly_recovery), left));
      return { code: 'advance_recovery', label: `${a.kind === 'loan' ? 'Loan' : 'Advance'} recovery #${a.id}`, detail: `₹${amt} of ₹${left} outstanding (total ₹${a.amount})`, amount: amt, rule: `Approved ${a.kind} #${a.id}`, refId: a.id };
    }).filter((r) => r.amount > 0);
    return { earnings, recoveries };
  }
}
