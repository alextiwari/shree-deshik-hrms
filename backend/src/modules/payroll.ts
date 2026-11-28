import { BadRequestException, Body, Controller, ConflictException, ForbiddenException, Get, NotFoundException, OnModuleInit, Param, Post, Query, Res } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import fs from 'node:fs';
import path from 'node:path';
import { Db, Q } from '../core/db';
import { Audit } from '../core/audit';
import { Approvals } from '../core/approvals';
import { Notify } from '../core/notify';
import { config } from '../core/config';
import { AuthUser, Perm, User, can, requireEmployee } from '../core/auth';
import { idParam, periodParam, pick } from '../core/validate';
import { Calc, istDate } from './calc';
const nextDay = (d: string) => new Date(Date.parse(d + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
import { computePayroll, daysOfPeriod, validateAttendancePolicy, validateSalaryPolicy, PayrollResult } from '@sdi/payroll-engine';

@Controller()
export class PayrollController implements OnModuleInit {
  constructor(private db: Db, private audit: Audit, private calc: Calc, private approvals: Approvals, private notify: Notify) {}

  onModuleInit() {
    this.approvals.register('policy_change', {
      title: async (id, c) => { const p = (await c.query('SELECT p.*, u.employee_id FROM policies p LEFT JOIN users u ON u.id=p.created_by WHERE p.id=$1', [id])).rows[0];
        return { title: `${p.kind} policy "${p.name}" v${p.version} effective ${p.effective_from}`, employee_id: p.employee_id, summary: { kind: p.kind, policy_key: p.policy_key, version: p.version, reason: p.change_reason, rules: p.rules } }; },
      onApproved: async (id, c, by) => {
        const p = (await c.query('SELECT * FROM policies WHERE id=$1 FOR UPDATE', [id])).rows[0];
        await this.assertNoLockedAfter(p.effective_from, c);
        await c.query(`UPDATE policies SET status='superseded' WHERE policy_key=$1 AND kind=$2 AND status='active' AND effective_from <= $3`, [p.policy_key, p.kind, p.effective_from]);
        await c.query(`UPDATE policies SET status='active', approved_by=$2, approved_at=now() WHERE id=$1`, [id, by.userId]);
      },
      onRejected: async (id, c) => { await c.query(`UPDATE policies SET status='rejected' WHERE id=$1`, [id]); },
    });
  }
  private async assertNoLockedAfter(date: string, c: Q) {
    if ((await c.query(`SELECT 1 FROM payroll_runs WHERE status IN ('locked','approved') AND period_end >= $1`, [date])).rowCount) throw new ConflictException('A finalized payroll exists on/after the effective date. Policies cannot change finalized payroll retroactively — choose a later effective date.');
  }

  // ---------------- Policies (Modules 7, 8, 12) — versioned, previewable, approved
  @Perm('policies.manage', 'policies.approve', 'payroll.run') @Get('policies') policies(@Query('kind') kind: string) {
    return this.db.q(`SELECT p.*, cu.email created_by_email, au.email approved_by_email, (SELECT count(*) FROM employees e WHERE (CASE WHEN p.kind='salary' THEN COALESCE(e.salary_policy_key,'default') ELSE COALESCE(e.attendance_policy_key,'default') END)=p.policy_key AND e.status<>'exited') employees
      FROM policies p LEFT JOIN users cu ON cu.id=p.created_by LEFT JOIN users au ON au.id=p.approved_by ${kind ? 'WHERE p.kind=$1' : ''} ORDER BY p.policy_key, p.version DESC`, kind ? [kind] : []);
  }
  @Perm('policies.manage') @Post('policies') async createPolicy(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { policy_key: { type: 'string', required: true }, kind: { type: 'string', required: true, enum: ['attendance', 'salary'] }, name: { type: 'string', required: true }, rules: { type: 'json', required: true }, effective_from: { type: 'date', required: true }, change_reason: { type: 'text', required: true } });
    if (!/^[a-z0-9-]{2,50}$/.test(d.policy_key)) throw new BadRequestException('policy_key must be lowercase letters, digits, hyphens');
    const rules = JSON.parse(d.rules); const errs = d.kind === 'salary' ? validateSalaryPolicy(rules) : validateAttendancePolicy(rules);
    if (errs.length) throw new BadRequestException({ message: 'Policy rules are invalid', errors: errs });
    const v = (await this.db.one('SELECT COALESCE(max(version),0)+1 v FROM policies WHERE policy_key=$1 AND kind=$2', [d.policy_key, d.kind])).v;
    const p = (await this.db.q(`INSERT INTO policies(policy_key, kind, name, version, rules, effective_from, change_reason, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [d.policy_key, d.kind, d.name, v, d.rules, d.effective_from, d.change_reason, u.userId]))[0];
    await this.audit.log(u, 'create', 'policies', p.id, null, p); return p;
  }
  @Perm('policies.manage') @Post('policies/:id/submit') async submitPolicy(@Param('id') id: string, @User() u: AuthUser) {
    return this.db.tx(async c => {
      const p = (await c.query('SELECT * FROM policies WHERE id=$1 FOR UPDATE', [idParam(id)])).rows[0]; if (!p) throw new NotFoundException();
      if (p.status !== 'draft') throw new BadRequestException(`Policy is ${p.status}`);
      await this.assertNoLockedAfter(p.effective_from, c);
      await c.query(`UPDATE policies SET status='pending_approval' WHERE id=$1`, [p.id]);
      // requester context: approvals resolve against the submitter's employee record
      const emp = u.employeeId ?? (await c.query(`SELECT employee_id FROM users WHERE id=$1`, [u.userId])).rows[0]?.employee_id;
      if (!emp) throw new BadRequestException('Your account must be linked to an employee profile to submit policies');
      return { ...(await this.approvals.start('policy_change', p.id, emp, c)), status: 'pending_approval' };
    });
  }
  /** Calculation preview: run payroll for an employee/period with this policy version vs. the currently applicable one. */
  @Perm('policies.manage', 'policies.approve', 'payroll.run') @Post('policies/:id/preview') async previewPolicy(@Param('id') id: string, @Body() b: any) {
    const d = pick(b, { employee_id: { type: 'int', required: true }, period: { type: 'string', required: true } });
    const p = await this.db.one('SELECT * FROM policies WHERE id=$1', [idParam(id)]); if (!p) throw new NotFoundException();
    const current = await this.computeEmployee(d.employee_id, periodParam(d.period), this.db.pool);
    const proposed = await this.computeEmployee(d.employee_id, d.period, this.db.pool, p.kind === 'salary' ? { salary: p } : { attendance: p });
    return { current: current.result, proposed: proposed.result, difference: { gross: Math.round((proposed.result.gross - current.result.gross) * 100) / 100, net: Math.round((proposed.result.net - current.result.net) * 100) / 100 } };
  }

  // ---------------- Payroll calculation (Module 8)
  async computeEmployee(empId: number, period: string, c: Q, override?: { salary?: any; attendance?: any }, runId?: number) {
    const days = daysOfPeriod(period); const start = days[0], end = days[days.length - 1];
    const ev = await this.calc.evaluate(empId, start, end, c, override?.attendance);
    if (ev.configError) throw new BadRequestException(`${ev.employee.employee_code}: ${ev.configError}`);
    if (!ev.attendancePolicy) throw new BadRequestException(`No active attendance policy for ${ev.employee.employee_code}. Configure one in Salary Rules.`);
    const sal = override?.salary ?? await this.calc.policy('salary', ev.employee.salary_policy_key, end, c);
    if (!sal) throw new BadRequestException(`No active salary policy for ${ev.employee.employee_code}. Configure one in Salary Rules.`);
    const e = ev.employee;
    const allowances = (await c.query(`SELECT ea.id, t.code, t.name, t.calc_method, ea.amount, ea.monthly_limit FROM employee_allowances ea JOIN allowance_types t ON t.id=ea.allowance_type_id
      WHERE ea.status='active' AND t.is_active AND ea.effective_from <= $2 AND (ea.effective_to IS NULL OR ea.effective_to >= $3)
      AND ((ea.scope='employee' AND ea.employee_id=$1) OR (ea.scope='department' AND ea.department_id=$4) OR (ea.scope='designation' AND ea.designation_id=$5) OR (ea.scope='project' AND ea.project_id=$6))`, [empId, end, start, e.department_id, e.designation_id, e.project_id])).rows;
    for (const a of allowances) if (['per_km', 'per_trip'].includes(a.calc_method)) a.quantity = Number((await c.query(`SELECT COALESCE(sum(quantity),0) q FROM allowance_usage WHERE employee_allowance_id=$1 AND employee_id=$2 AND status='approved' AND usage_date BETWEEN $3 AND $4`, [a.id, empId, start, end])).rows[0].q);
    const adjustments = (await c.query(`SELECT kind, label, amount, reason FROM payroll_adjustments WHERE employee_id=$1 AND period=$2`, [empId, period])).rows;
    const advances = (await c.query(`SELECT id, kind, principal - recovered outstanding, monthly_installment FROM salary_advances WHERE employee_id=$1 AND status='active' AND issued_on <= $2`, [empId, end])).rows;
    const reimb = (await c.query(`SELECT id claim_id, claim_no, approved_amount - paid_amount amount FROM expense_claims WHERE employee_id=$1 AND pay_via='payroll' AND status='approved' AND approved_amount > paid_amount AND (payroll_run_id IS NULL OR payroll_run_id=$2)`, [empId, runId ?? null])).rows;
    const result: PayrollResult = computePayroll({ period, employee: ev.info, salaryPolicy: sal.rules, requiredDailyMinutes: ev.requiredDailyMinutes, days: ev.days, allowances, adjustments, advances, reimbursements: reimb });
    (result as any).policies = { attendance: { id: ev.attendancePolicy.id, name: ev.attendancePolicy.name, version: ev.attendancePolicy.version }, salary: { id: sal.id, name: sal.name, version: sal.version } };
    return { result, salaryPolicyId: sal.id, attendancePolicyId: ev.attendancePolicy.id, reimbursements: reimb, advances };
  }

  private async computeRun(runId: number, c: Q) {
    const run = (await c.query('SELECT * FROM payroll_runs WHERE id=$1 FOR UPDATE', [runId])).rows[0];
    if (run.status !== 'draft') throw new BadRequestException(`Run is ${run.status}; only draft runs can be recalculated`);
    await c.query('DELETE FROM payroll_items WHERE payroll_run_id=$1', [runId]);
    const emps = (await c.query(`SELECT id, employee_code FROM employees WHERE joining_date <= $2 AND (exit_date IS NULL OR exit_date >= $1) AND status <> 'suspended' ORDER BY id`, [run.period_start, run.period_end])).rows;
    const errors: any[] = []; let g = 0, dd = 0, n = 0, count = 0;
    for (const e of emps) {
      try {
        const r = await this.computeEmployee(e.id, run.period, c, undefined, runId);
        await c.query('INSERT INTO payroll_items(payroll_run_id, employee_id, salary_policy_id, attendance_policy_id, gross, total_deductions, net, breakdown) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [runId, e.id, r.salaryPolicyId, r.attendancePolicyId, r.result.gross, r.result.total_deductions, r.result.net, JSON.stringify(r.result)]);
        g += r.result.gross; dd += r.result.total_deductions; n += r.result.net; count++;
      } catch (err: any) { errors.push({ employee_id: e.id, employee_code: e.employee_code, error: err?.response?.message || err.message }); }
    }
    await c.query('UPDATE payroll_runs SET total_gross=$2, total_deductions=$3, total_net=$4, employee_count=$5 WHERE id=$1', [runId, Math.round(g * 100) / 100, Math.round(dd * 100) / 100, Math.round(n * 100) / 100, count]);
    return { employees: count, errors };
  }

  @Perm('payroll.run', 'payroll.approve', 'payroll.lock') @Get('payroll/runs') runs() { return this.db.q(`SELECT r.*, cu.email created_by_email, au.email approved_by_email, lu.email locked_by_email FROM payroll_runs r LEFT JOIN users cu ON cu.id=r.created_by LEFT JOIN users au ON au.id=r.approved_by LEFT JOIN users lu ON lu.id=r.locked_by ORDER BY period DESC`); }
  @Perm('payroll.run') @Post('payroll/runs') async create(@Body() b: any, @User() u: AuthUser) {
    const period = periodParam(b?.period); const days = daysOfPeriod(period);
    if (days[days.length - 1] >= istDate()) throw new BadRequestException(`Payroll for ${period} can be run after the period ends (from ${nextDay(days[days.length - 1])}). Use Salary Rules → preview for an interim estimate.`);
    return this.db.tx(async c => {
      const run = (await c.query('INSERT INTO payroll_runs(period, period_start, period_end, created_by) VALUES ($1,$2,$3,$4) RETURNING *', [period, days[0], days[days.length - 1], u.userId])).rows[0];
      const r = await this.computeRun(run.id, c); await this.audit.log(u, 'create', 'payroll_runs', run.id, null, { period, ...r }, c);
      return { id: run.id, period, ...r };
    });
  }
  @Perm('payroll.run') @Post('payroll/runs/:id/recalculate') async recalc(@Param('id') id: string, @User() u: AuthUser) {
    return this.db.tx(async c => { const r = await this.computeRun(idParam(id), c); await this.audit.log(u, 'recalculate', 'payroll_runs', id, null, r, c); return r; });
  }
  @Perm('payroll.run', 'payroll.approve', 'payroll.lock') @Get('payroll/runs/:id') async run(@Param('id') id: string) {
    const run = await this.db.one('SELECT * FROM payroll_runs WHERE id=$1', [idParam(id)]); if (!run) throw new NotFoundException();
    const items = await this.db.q(`SELECT i.id, i.employee_id, i.gross, i.total_deductions, i.net, (i.breakdown->>'requires_review')::boolean requires_review, i.breakdown->'warnings' warnings, i.breakdown->'days' days,
      e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, d.name department FROM payroll_items i JOIN employees e ON e.id=i.employee_id LEFT JOIN departments d ON d.id=e.department_id WHERE i.payroll_run_id=$1 ORDER BY e.id`, [run.id]);
    return { ...run, items };
  }
  @Perm('payroll.run', 'payroll.approve', 'payroll.lock') @Get('payroll/items/:id') async item(@Param('id') id: string) {
    const r = await this.db.one(`SELECT i.*, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, r.period, r.status run_status FROM payroll_items i JOIN employees e ON e.id=i.employee_id JOIN payroll_runs r ON r.id=i.payroll_run_id WHERE i.id=$1`, [idParam(id)]);
    if (!r) throw new NotFoundException(); return r;
  }
  @Perm('payroll.run') @Post('payroll/runs/:id/submit') async submit(@Param('id') id: string, @User() u: AuthUser) {
    const r = await this.db.one(`UPDATE payroll_runs SET status='pending_approval' WHERE id=$1 AND status='draft' AND employee_count > 0 RETURNING *`, [idParam(id)]);
    if (!r) throw new BadRequestException('Only a calculated draft run can be submitted');
    const approvers = await this.db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND ('*' = ANY(r.permissions) OR 'payroll.approve' = ANY(r.permissions)) AND u.id<>$1`, [u.userId]);
    await this.notify.send(approvers.map(a => a.id), `Payroll ${r.period} awaiting approval`, `Net ₹${r.total_net} for ${r.employee_count} employees`, 'approval', { type: 'payroll', id: r.id });
    await this.audit.log(u, 'submit', 'payroll_runs', r.id); return r;
  }
  @Perm('payroll.approve') @Post('payroll/runs/:id/approve') async approve(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    return this.db.tx(async c => {
      const r = (await c.query('SELECT * FROM payroll_runs WHERE id=$1 FOR UPDATE', [idParam(id)])).rows[0]; if (!r) throw new NotFoundException();
      if (r.status !== 'pending_approval') throw new BadRequestException('Run is not awaiting approval');
      if (r.created_by === u.userId && !u.permissions.includes('*')) throw new ForbiddenException('Maker-checker: the person who prepared payroll cannot approve it');
      const review = (await c.query(`SELECT count(*)::int n FROM payroll_items WHERE payroll_run_id=$1 AND (breakdown->>'requires_review')::boolean`, [r.id])).rows[0].n;
      if (review && b?.acknowledge_warnings !== true) throw new BadRequestException({ message: `${review} employee(s) have warnings that need review. Re-submit with acknowledge_warnings=true after checking them.`, review_count: review });
      await c.query(`UPDATE payroll_runs SET status='approved', approved_by=$2, approved_at=now() WHERE id=$1`, [r.id, u.userId]);
      await this.audit.log(u, 'approve', 'payroll_runs', r.id, null, { acknowledged_warnings: review }, c); return { ok: true, status: 'approved' };
    });
  }
  @Perm('payroll.approve') @Post('payroll/runs/:id/reject') async reject(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const r = await this.db.one(`UPDATE payroll_runs SET status='draft' WHERE id=$1 AND status IN ('pending_approval','approved') RETURNING *`, [idParam(id)]);
    if (!r) throw new BadRequestException('Run cannot be sent back'); await this.audit.log(u, 'reject', 'payroll_runs', r.id, null, { comment: b?.comment }); return r;
  }
  /** Lock = finalize: post ledger, recover advances, settle payroll reimbursements, publish payslips. Irreversible. */
  @Perm('payroll.lock') @Post('payroll/runs/:id/lock') async lock(@Param('id') id: string, @User() u: AuthUser) {
    return this.db.tx(async c => {
      const r = (await c.query('SELECT * FROM payroll_runs WHERE id=$1 FOR UPDATE', [idParam(id)])).rows[0]; if (!r) throw new NotFoundException();
      if (r.status !== 'approved') throw new BadRequestException('Only an approved run can be locked');
      const items = (await c.query('SELECT * FROM payroll_items WHERE payroll_run_id=$1', [r.id])).rows;
      for (const it of items) {
        const bd: PayrollResult = it.breakdown; const proj = (await c.query('SELECT project_id FROM employees WHERE id=$1', [it.employee_id])).rows[0]?.project_id ?? null;
        await c.query(`INSERT INTO ledger_entries(employee_id, project_id, entry_date, entry_kind, credit, ref_type, ref_id, narration, created_by) VALUES ($1,$2,$3,'salary_net',$4,'payroll_item',$5,$6,$7)`, [it.employee_id, proj, r.period_end, it.net, it.id, `Net salary ${r.period}`, u.userId]);
        for (const l of bd.deductions.filter(x => x.code.startsWith('ADV_'))) {
          const advId = Number(l.code.slice(4));
          await c.query(`UPDATE salary_advances SET recovered = LEAST(principal, recovered + $2), status = CASE WHEN recovered + $2 >= principal THEN 'closed' ELSE status END WHERE id=$1`, [advId, l.amount]);
          await c.query(`INSERT INTO ledger_entries(employee_id, entry_date, entry_kind, debit, ref_type, ref_id, narration, created_by) VALUES ($1,$2,'advance_recovered',$3,'payroll_item_adv',$4,$5,$6)`, [it.employee_id, r.period_end, l.amount, it.id * 100000 + advId, `${l.label} ${r.period}`, u.userId]);
        }
        for (const l of bd.earnings.filter(x => x.code.startsWith('RMB_'))) {
          const claimId = Number(l.code.slice(4));
          const cl = (await c.query('SELECT * FROM expense_claims WHERE id=$1 FOR UPDATE', [claimId])).rows[0];
          if (!cl || cl.status !== 'approved' || Number(cl.paid_amount) + l.amount > Number(cl.approved_amount) + 0.001) throw new ConflictException(`Claim ${l.label} changed since calculation; recalculate payroll`);
          await c.query(`INSERT INTO reimbursement_payments(claim_id, amount, payment_date, method, reference, paid_by) VALUES ($1,$2,$3,'payroll',$4,$5)`, [claimId, l.amount, r.period_end, `PAYROLL-${r.period}-${claimId}`, u.userId]);
          await c.query(`UPDATE expense_claims SET paid_amount=paid_amount+$2, status=CASE WHEN paid_amount+$2 >= approved_amount THEN 'paid' ELSE status END, payroll_run_id=$3 WHERE id=$1`, [claimId, l.amount, r.id]);
          await c.query(`INSERT INTO ledger_entries(employee_id, project_id, entry_date, entry_kind, debit, ref_type, ref_id, narration, created_by) VALUES ($1,$2,$3,'reimbursement_paid',$4,'expense_claim_payroll',$5,$6,$7)`, [it.employee_id, cl.project_id, r.period_end, l.amount, claimId, `Reimbursement ${cl.claim_no} via payroll ${r.period}`, u.userId]);
        }
      }
      await c.query(`UPDATE payroll_runs SET status='locked', locked_by=$2, locked_at=now(), payslips_published=true WHERE id=$1`, [r.id, u.userId]);
      const users = (await c.query(`SELECT u.id FROM users u JOIN payroll_items i ON i.employee_id=u.employee_id WHERE i.payroll_run_id=$1`, [r.id])).rows.map(x => x.id);
      await this.notify.send(users, `Payslip for ${r.period} is available`, 'Download it from Salary Slips in the app.', 'payslip', { type: 'payroll', id: r.id }, c);
      await this.audit.log(u, 'lock', 'payroll_runs', r.id, null, { items: items.length }, c);
      return { ok: true, status: 'locked', payslips: items.length };
    });
  }
  @Perm('payroll.run', 'payroll.lock', 'reports.read') @Get('payroll/runs/:id/register.csv') async register(@Param('id') id: string, @Res() res: any) {
    const rows = await this.db.q(`SELECT e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, i.gross, i.total_deductions, i.net, i.breakdown->'days'->>'payable' payable_days FROM payroll_items i JOIN employees e ON e.id=i.employee_id WHERE i.payroll_run_id=$1 ORDER BY e.id`, [idParam(id)]);
    res.setHeader('Content-Type', 'text/csv'); res.setHeader('Content-Disposition', `attachment; filename="payroll-register-${id}.csv"`);
    res.send(toCsv(rows));
  }

  // ---------------- Payslips (Module 9)
  @Get('me/payslips') myPayslips(@User() u: AuthUser) {
    return this.db.q(`SELECT i.id, r.period, i.gross, i.total_deductions, i.net, r.locked_at FROM payroll_items i JOIN payroll_runs r ON r.id=i.payroll_run_id WHERE i.employee_id=$1 AND r.status='locked' AND r.payslips_published ORDER BY r.period DESC`, [requireEmployee(u)]);
  }
  @Get('me/payslips/:id') async myPayslip(@Param('id') id: string, @User() u: AuthUser) {
    const r = await this.db.one(`SELECT i.*, r.period FROM payroll_items i JOIN payroll_runs r ON r.id=i.payroll_run_id WHERE i.id=$1 AND i.employee_id=$2 AND r.status='locked' AND r.payslips_published`, [idParam(id), requireEmployee(u)]);
    if (!r) throw new NotFoundException('Payslip not available'); return r;
  }
  @Get('payslips/:id.pdf') async pdf(@Param('id') id: string, @User() u: AuthUser, @Res() res: any) {
    const it = await this.db.one(`SELECT i.*, r.period, r.status run_status, r.payslips_published, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, e.joining_date, d.name department, g.name designation, e.bank_name, e.ifsc
      FROM payroll_items i JOIN payroll_runs r ON r.id=i.payroll_run_id JOIN employees e ON e.id=i.employee_id LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN designations g ON g.id=e.designation_id WHERE i.id=$1`, [idParam(id)]);
    if (!it) throw new NotFoundException();
    const own = it.employee_id === u.employeeId;
    if (own && !(it.run_status === 'locked' && it.payslips_published)) throw new NotFoundException('Payslip not available yet');
    if (!own && !can(u, 'payroll.run') && !can(u, 'payroll.lock')) throw new ForbiddenException();
    const brand = await this.db.one('SELECT b.*, f.stored_name, f.mime_type FROM branding b LEFT JOIN files f ON f.id=b.logo_file_id WHERE b.id=1');
    const footer = (await this.db.one(`SELECT value FROM system_settings WHERE key='payroll'`))?.value?.payslip_footer ?? '';
    const buf = await payslipPdf(it, brand, footer, it.run_status !== 'locked');
    res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `attachment; filename="Payslip-${it.employee_code}-${it.period}.pdf"`); res.send(buf);
  }
}

export function toCsv(rows: any[]) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]); const esc = (v: any) => { const s = v == null ? '' : v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v); return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s; };
  return [cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\n');
}

const inr = (n: number) => '₹ ' + Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function payslipPdf(it: any, brand: any, footer: string, draft: boolean): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 }); const chunks: Buffer[] = [];
    doc.on('data', c => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    const font = path.join(__dirname, '../../assets/DejaVuSans.ttf'); const bold = path.join(__dirname, '../../assets/DejaVuSans-Bold.ttf');
    const hasFont = fs.existsSync(font); if (hasFont) { doc.registerFont('R', font); doc.registerFont('B', fs.existsSync(bold) ? bold : font); }
    const R = hasFont ? 'R' : 'Helvetica', B = hasFont ? 'B' : 'Helvetica-Bold'; const money = (n: number) => hasFont ? inr(n) : 'Rs. ' + Number(n).toFixed(2);
    const navy = '#14264B', orange = '#E06A37';
    doc.rect(0, 0, doc.page.width, 90).fill(navy);
    if (brand?.stored_name && /image\/(png|jpeg)/.test(brand.mime_type)) { try { const lp = path.join(config.storageDir, brand.stored_name); doc.save(); doc.roundedRect(40, 15, 60, 60, 6).fill('#FFFFFF'); doc.restore(); doc.image(lp, 44, 19, { fit: [52, 52] }); } catch { /* ignore */ } }
    doc.fillColor('#FFFFFF').font(B).fontSize(18).text(brand?.company_name ?? 'Company', 115, 25);
    doc.font(R).fontSize(9).fillColor('#F2C9B5').text(brand?.tagline ?? '', 115, 50);
    doc.font(B).fontSize(12).fillColor('#FFFFFF').text(`PAYSLIP — ${it.period}`, 380, 35, { width: 175, align: 'right' });
    if (draft) { doc.save(); doc.rotate(-30, { origin: [300, 420] }); doc.font(B).fontSize(70).fillColor('#E06A37').opacity(0.12).text('DRAFT', 130, 380); doc.restore(); doc.opacity(1); }
    doc.fillColor('#16213A'); let y = 110;
    const info: [string, string][] = [['Employee', it.name], ['Employee ID', it.employee_code], ['Department', it.department ?? '-'], ['Designation', it.designation ?? '-'], ['Joining date', it.joining_date ?? '-'], ['Bank', it.bank_name ? `${it.bank_name} ${it.ifsc ?? ''}` : '-']];
    info.forEach(([k, v], i) => { const x = i % 2 ? 310 : 40; if (i % 2 === 0 && i) y += 18; doc.font(R).fontSize(9).fillColor('#5B6680').text(k, x, y); doc.font(B).fillColor('#16213A').text(String(v), x + 80, y, { width: 170 }); });
    y += 30; const bd = it.breakdown; const dd = bd.days;
    doc.roundedRect(40, y, 515, 44, 6).fill('#F4F6FA'); doc.fillColor('#16213A');
    const stats: [string, any][] = [['Calendar days', dd.calendar], ['Payable days', dd.payable], ['Present', dd.present + dd.short_hours], ['Half days', dd.half_day], ['Paid leave', dd.paid_leave], ['Unpaid/absent', dd.absent + dd.unpaid_leave], ['OT hours', Math.round(dd.overtime_minutes / 6) / 10]];
    stats.forEach(([k, v], i) => { const x = 48 + i * 73; doc.font(R).fontSize(7.5).fillColor('#5B6680').text(k, x, y + 8, { width: 70 }); doc.font(B).fontSize(11).fillColor(navy).text(String(v), x, y + 22, { width: 70 }); });
    y += 60;
    const table = (title: string, lines: any[], x: number, color: string) => {
      let yy = y; doc.rect(x, yy, 250, 22).fill(color); doc.fillColor('#FFFFFF').font(B).fontSize(10).text(title, x + 8, yy + 6); yy += 26;
      for (const l of lines) { doc.font(R).fontSize(9).fillColor('#16213A').text(l.label, x + 8, yy, { width: 150 }); doc.font(B).text(money(l.amount), x + 150, yy, { width: 92, align: 'right' }); yy += 14; doc.font(R).fontSize(6.5).fillColor('#5B6680').text(l.reason, x + 8, yy, { width: 234 }); yy += doc.heightOfString(l.reason, { width: 234 }) + 6; }
      return yy;
    };
    const y1 = table('EARNINGS', bd.earnings, 40, navy); const y2 = table('DEDUCTIONS', bd.deductions, 305, orange);
    y = Math.max(y1, y2) + 10;
    doc.moveTo(40, y).lineTo(555, y).strokeColor('#E2E6EE').stroke(); y += 8;
    doc.font(B).fontSize(10).fillColor('#16213A').text(`Gross: ${money(it.gross)}`, 40, y).text(`Deductions: ${money(it.total_deductions)}`, 305, y); y += 22;
    doc.roundedRect(40, y, 515, 36, 6).fill(navy); doc.fillColor('#FFFFFF').font(B).fontSize(14).text(`NET PAY  ${money(it.net)}`, 52, y + 10);
    y += 50; doc.font(R).fontSize(7.5).fillColor('#5B6680').text(`Policies: ${bd.policies?.salary?.name ?? ''} v${bd.policies?.salary?.version ?? ''} / ${bd.policies?.attendance?.name ?? ''} v${bd.policies?.attendance?.version ?? ''}. Day rate ${money(bd.rates.day_rate)}, divisor ${bd.rates.divisor}.`, 40, y, { width: 515 });
    if (bd.warnings?.length) { y += 14; doc.fillColor(orange).text('Reviewed notes: ' + bd.warnings.join(' | '), 40, y, { width: 515 }); }
    doc.fillColor('#5B6680').fontSize(7.5).text(footer, 40, 790, { width: 515, align: 'center' });
    doc.end();
  });
}
