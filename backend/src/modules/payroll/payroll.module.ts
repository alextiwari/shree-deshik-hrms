import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Module, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { IsBoolean, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { DbService } from '../../common/db.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser, CurrentUser, Requires } from '../../common/auth';
import { MonthService } from '../../common/month.service';
import { isPeriod, localDate } from '../../common/time';
import { daysOfPeriod, round2 } from '../../../../payroll-engine/src';

class RunDto { @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'period must be YYYY-MM' }) period: string; }
class LockDto { @IsOptional() @IsBoolean() acknowledgeWarnings?: boolean; @IsOptional() @IsString() @MinLength(5) @MaxLength(300) reason?: string; }

@Controller()
export class PayrollController {
  constructor(private db: DbService, private audit: AuditService, private month: MonthService) {}

  @Get('payroll/preview') @Requires('payroll.read') async preview(@Query('employeeId') eid: string, @Query('period') period: string) {
    if (!isPeriod(period)) throw new BadRequestException('period must be YYYY-MM');
    const m = await this.month.build(Number(eid), period);
    return { employee: m.employee, period, rule: m.rule, pay: m.pay && { ...m.pay, days: undefined }, days: m.days, warnings: m.warnings };
  }

  /** Calculate (or recalculate) a period. Locked periods can never be recalculated. */
  @Post('payroll/runs') @HttpCode(200) @Requires('payroll.calculate') async calculate(@CurrentUser() u: AuthUser, @Body() d: RunDto) {
    const existing = await this.db.one('SELECT * FROM payroll_runs WHERE period=$1', [d.period]);
    if (existing?.status === 'locked') throw new BadRequestException(`Payroll ${d.period} is locked`);
    const emps = await this.db.query(`SELECT id FROM employees WHERE joining_date <= $1 AND (status <> 'Exited' OR updated_at >= $2::date) ORDER BY code`, [daysOfPeriod(d.period).slice(-1)[0], `${d.period}-01`]);
    const results: Awaited<ReturnType<MonthService['build']>>[] = [];
    // people whose final month is settled in Full & Final are not paid again in payroll
    const fnf = new Map((await this.db.query(`SELECT x.employee_id, f.status FROM employee_exits x JOIN fnf_settlements f ON f.exit_id=x.id WHERE to_char(x.approved_last_day,'YYYY-MM')=$1`, [d.period])).map((r: any) => [r.employee_id, r.status]));
    const settled: string[] = [];
    for (const e of emps) { if (fnf.has(e.id)) { settled.push(e.id); continue; } results.push(await this.month.build(e.id, d.period)); }
    return this.db.tx(async (c) => {
      const run = (await c.query(`INSERT INTO payroll_runs (period, status, calculated_by, calculated_at) VALUES ($1,'calculated',$2,now())
        ON CONFLICT (period) DO UPDATE SET status='calculated', calculated_by=$2, calculated_at=now(), approved_by=NULL, approved_at=NULL RETURNING *`, [d.period, u.id])).rows[0];
      await c.query('DELETE FROM payroll_lines WHERE run_id=$1', [run.id]);
      const totals = { employees: 0, gross: 0, earnings: 0, deductions: 0, net: 0, withWarnings: 0, skipped: [] as string[] };
      for (const id of settled) { const e = (await c.query('SELECT code FROM employees WHERE id=$1', [id])).rows[0]; totals.skipped.push(`${e.code}: final month paid in Full & Final settlement`); }
      for (const m of results) {
        if (!m.pay || !m.rule) { totals.skipped.push(`${m.employee.code}: ${m.warnings[0]}`); continue; }
        await c.query(`INSERT INTO payroll_lines (run_id, employee_id, rule_id, gross, payable_days, days_in_period, earnings, deductions, net, breakdown, warnings) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [run.id, m.employee.id, m.rule.id, m.pay.gross, m.pay.payableDays, m.pay.daysInPeriod, m.pay.earnings, m.pay.deductions, m.pay.net,
            JSON.stringify({ lines: m.pay.lines, counts: m.pay.counts, perDay: m.pay.perDay, rule: `${m.rule.name} v${m.rule.version}` }), JSON.stringify(m.warnings)]);
        totals.employees += 1; totals.gross += m.pay.gross; totals.earnings += m.pay.earnings; totals.deductions += m.pay.deductions; totals.net += m.pay.net;
        if (m.warnings.length) totals.withWarnings += 1;
      }
      (['gross', 'earnings', 'deductions', 'net'] as const).forEach((k) => { totals[k] = round2(totals[k]); });
      const out = (await c.query('UPDATE payroll_runs SET totals=$1 WHERE id=$2 RETURNING *', [JSON.stringify(totals), run.id])).rows[0];
      await this.audit.log(c, u, 'payroll_calculated', 'payroll_run', d.period, undefined, totals);
      return out;
    });
  }

  /** Approval – maker-checker: the person who calculated cannot approve. */
  @Post('payroll/runs/:period/approve') @HttpCode(200) @Requires('payroll.approve') async approve(@CurrentUser() u: AuthUser, @Param('period') period: string) {
    const run = await this.db.one('SELECT * FROM payroll_runs WHERE period=$1', [period]);
    if (!run) throw new NotFoundException('Calculate payroll first');
    if (run.status !== 'calculated') throw new BadRequestException(`Payroll is ${run.status}`);
    if (run.calculated_by === u.id) throw new ForbiddenException('Maker-checker: the person who calculated payroll cannot approve it');
    const r = await this.db.one(`UPDATE payroll_runs SET status='approved', approved_by=$1, approved_at=now() WHERE id=$2 RETURNING *`, [u.id, run.id]);
    await this.audit.log(null, u, 'payroll_approved', 'payroll_run', period); return r;
  }

  /** Lock = finalise. Only after the month ends; warnings must be acknowledged with a reason. */
  @Post('payroll/runs/:period/lock') @HttpCode(200) @Requires('payroll.lock') async lock(@CurrentUser() u: AuthUser, @Param('period') period: string, @Body() d: LockDto) {
    const run = await this.db.one('SELECT * FROM payroll_runs WHERE period=$1', [period]);
    if (!run) throw new NotFoundException('Calculate payroll first');
    if (run.status !== 'approved') throw new BadRequestException('Payroll must be approved before locking');
    if (daysOfPeriod(period).slice(-1)[0] >= localDate()) throw new BadRequestException('A period can be locked only after it has ended');
    const warn = await this.db.one(`SELECT count(*)::int AS n FROM payroll_lines WHERE run_id=$1 AND jsonb_array_length(warnings) > 0`, [run.id]);
    if (warn!.n > 0 && !(d.acknowledgeWarnings && d.reason)) throw new BadRequestException(`${warn!.n} employee(s) have warnings – resolve them or acknowledge with a reason`);
    return this.db.tx(async (c) => {
      const r = (await c.query(`UPDATE payroll_runs SET status='locked', locked_by=$1, locked_at=now() WHERE id=$2 AND status='approved' RETURNING *`, [u.id, run.id])).rows[0];
      if (!r) throw new BadRequestException('Payroll changed meanwhile – reload');
      // Phase 3: settle what this payroll paid / recovered, exactly once
      const lines = (await c.query('SELECT employee_id, breakdown FROM payroll_lines WHERE run_id=$1', [run.id])).rows;
      let recovered = 0; let reimbursed = 0;
      for (const l of lines) for (const x of l.breakdown.lines as any[]) {
        if (x.code === 'advance_recovery' && x.refId) {
          await c.query(`INSERT INTO advance_recoveries (advance_id, period, source, amount) VALUES ($1,$2,'payroll',$3)`, [x.refId, period, x.amount]);
          await c.query(`UPDATE salary_advances a SET status='closed' WHERE id=$1 AND amount <= (SELECT sum(amount) FROM advance_recoveries WHERE advance_id=a.id)`, [x.refId]);
          recovered += Number(x.amount);
        }
        if (x.code === 'reimbursement' && x.refId) {
          const cl = (await c.query(`SELECT * FROM expense_claims WHERE id=$1 FOR UPDATE`, [x.refId])).rows[0];
          if (!cl || cl.status !== 'payment_processing' || cl.pay_via !== 'payroll') continue;
          await c.query(`INSERT INTO expense_payments (payment_no, claim_id, amount, paid_on, method, reference, paid_by, note) VALUES ('PAY-' || lpad(nextval('payment_no_seq')::text, 5, '0'), $1,$2,$3,'payroll',$4,$5,'Paid with salary')`,
            [cl.id, x.amount, localDate(), `PAYROLL-${period}-${cl.claim_no}`, u.id]);
          await c.query(`UPDATE expense_claims SET paid_amount=paid_amount+$1, status=CASE WHEN paid_amount+$1 >= approved_amount THEN 'paid' ELSE status END, updated_at=now() WHERE id=$2`, [x.amount, cl.id]);
          await c.query(`INSERT INTO expense_events (claim_id, action, from_status, to_status, comment, by_user) VALUES ($1,'paid','payment_processing','paid',$2,$3)`, [cl.id, `Paid with payroll ${period}`, u.id]);
          reimbursed += Number(x.amount);
        }
      }
      await this.audit.log(c, u, 'payroll_locked', 'payroll_run', period, undefined, { acknowledgedWarnings: warn!.n, reason: d.reason ?? null, advanceRecovered: round2(recovered), reimbursementsPaid: round2(reimbursed) });
      return r;
    });
  }

  @Get('payroll/runs') @Requires('payroll.read') runs() { return this.db.query('SELECT * FROM payroll_runs ORDER BY period DESC'); }
  @Get('payroll/runs/:period') @Requires('payroll.read') async run(@Param('period') period: string) {
    const run = await this.db.one('SELECT * FROM payroll_runs WHERE period=$1', [period]);
    if (!run) throw new NotFoundException('No payroll for this period');
    const lines = await this.db.query(`SELECT l.*, e.code, e.full_name FROM payroll_lines l JOIN employees e ON e.id=l.employee_id WHERE l.run_id=$1 ORDER BY e.code`, [run.id]);
    return { run, lines };
  }

  // ---- employee portal: only finalised (locked) payslips (Module 9 builds the PDF on this) ----
  @Get('me/payslips') async myPayslips(@CurrentUser() u: AuthUser) {
    if (!u.employeeId) return [];
    return this.db.query(`SELECT r.period, l.net, l.gross, l.payable_days FROM payroll_lines l JOIN payroll_runs r ON r.id=l.run_id WHERE l.employee_id=$1 AND r.status='locked' ORDER BY r.period DESC`, [u.employeeId]);
  }
  @Get('me/payslips/:period') async myPayslip(@CurrentUser() u: AuthUser, @Param('period') period: string) {
    const r = await this.db.one(`SELECT r.period, l.* FROM payroll_lines l JOIN payroll_runs r ON r.id=l.run_id WHERE l.employee_id=$1 AND r.period=$2 AND r.status='locked'`, [u.employeeId, period]);
    if (!r) throw new NotFoundException('Payslip not available – payroll is not finalised for this period');
    return r;
  }
}

@Module({ controllers: [PayrollController] })
export class PayrollModule {}
