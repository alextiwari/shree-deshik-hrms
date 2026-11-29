import { Controller, ForbiddenException, Get, Module, NotFoundException, Param, Query, Res } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import { DbService } from '../../common/db.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser, CurrentUser, Requires, can } from '../../common/auth';
import { WorkContextService } from '../../common/work-context.service';
import { localDate } from '../../common/time';
import { localMinutes } from '../../../../payroll-engine/src';

const money = (n: number) => `Rs. ${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

@Controller()
export class ReportsController {
  constructor(private db: DbService, private audit: AuditService, private ctx: WorkContextService) {}

  /** Module 24 dashboard KPIs (team-scoped for managers) */
  @Get('dashboard/summary') @Requires('attendance.team') async summary(@CurrentUser() u: AuthUser) {
    const today = localDate();
    const team = await this.ctx.teamIds(u);
    const scope = team ? 'AND e.id = ANY($2)' : '';
    const p = team ? [today, team] : [today];
    const active = await this.db.query(`SELECT e.id FROM employees e WHERE e.status IN ('Active','Notice period') ${team ? 'AND e.id = ANY($1)' : ''}`, team ? [team] : []);
    const total = active.length;
    const att = await this.db.query(`SELECT a.employee_id, a.punch_in_at, a.punch_out_at FROM attendance_records a JOIN employees e ON e.id=a.employee_id WHERE a.work_date=$1 AND a.punch_in_at IS NOT NULL ${scope}`, p);
    let late = 0;
    for (const a of att) {
      const s = await this.ctx.shiftFor(a.employee_id, today);
      if (s) { const [h, m] = s.start.split(':').map(Number); if (localMinutes(new Date(a.punch_in_at).toISOString(), today) > h * 60 + m + s.graceMinutes) late += 1; }
    }
    const leaveRows = await this.db.query(`SELECT DISTINCT ld.employee_id FROM leave_request_days ld JOIN leave_requests r ON r.id=ld.request_id JOIN employees e ON e.id=ld.employee_id
      WHERE ld.leave_date=$1 AND r.status='approved' AND ld.day_fraction >= 0.5 ${scope}`, p);
    const onLeave = leaveRows.length;
    // weekly off / holiday today is not "absent" – same rule as the attendance calendar and payroll
    const seen = new Set<number>([...att.map((a: any) => Number(a.employee_id)), ...leaveRows.map((r: any) => Number(r.employee_id))]);
    let offToday = 0;
    for (const e of active) {
      if (seen.has(Number(e.id))) continue;
      const s = await this.ctx.shiftFor(e.id, today);
      const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
      if ((s && s.weeklyOffs.includes(weekday)) || (await this.ctx.holidays(e.id, today, today)).has(today)) offToday += 1;
    }
    const pendingLeave = (await this.db.one(`SELECT count(*)::int n, count(*) FILTER (WHERE r.is_emergency)::int em FROM leave_requests r JOIN employees e ON e.id=r.employee_id WHERE r.status IN ('pending','in_review') ${team ? 'AND e.id = ANY($1)' : ''}`, team ? [team] : []))!;
    const pendingCorr = (await this.db.one(`SELECT count(*)::int n FROM attendance_corrections c JOIN employees e ON e.id=c.employee_id WHERE c.status='pending' ${team ? 'AND e.id = ANY($1)' : ''}`, team ? [team] : []))!.n;
    const projects = await this.db.query(`SELECT p.id, p.name, p.location, count(e.id)::int AS deployed, count(a.id)::int AS present FROM projects p
      LEFT JOIN employees e ON e.project_id=p.id AND e.status IN ('Active','Notice period') ${team ? 'AND e.id = ANY($2)' : ''}
      LEFT JOIN attendance_records a ON a.employee_id=e.id AND a.work_date=$1 AND a.punch_in_at IS NOT NULL GROUP BY p.id ORDER BY p.name`, p);
    const week = await this.db.query(`SELECT d::date AS date, (SELECT count(*)::int FROM attendance_records a JOIN employees e ON e.id=a.employee_id WHERE a.work_date=d::date AND a.punch_in_at IS NOT NULL ${scope})
      AS present FROM generate_series($1::date - 6, $1::date, interval '1 day') d ORDER BY d`, p);
    const payroll = can(u.role, 'payroll.read') ? await this.db.one(`SELECT period, status, totals FROM payroll_runs ORDER BY period DESC LIMIT 1`) : null;
    const working = att.filter((a: any) => !a.punch_out_at).length;
    // Phase 4: live GPS sessions and everything waiting for this person's decision
    const st = await this.db.one('SELECT stale_after_min FROM gps_settings WHERE id=1');
    const gps = await this.db.one(`SELECT count(*)::int AS sessions, count(*) FILTER (WHERE g.last_seen_at > now() - ($1 || ' minutes')::interval)::int AS live FROM gps_sessions g JOIN employees e ON e.id=g.employee_id
      WHERE g.ended_at IS NULL ${team ? 'AND e.id = ANY($2)' : ''}`, team ? [st?.stale_after_min ?? 15, team] : [st?.stale_after_min ?? 15]);
    const n = async (sql: string, params: unknown[] = []) => (await this.db.one(sql, params))!.n as number;
    const approvals = {
      leave: (await n(`SELECT count(DISTINCT a.request_id)::int n FROM leave_approvals a JOIN leave_requests r ON r.id=a.request_id WHERE a.approver_user_id=$1 AND a.decision='pending' AND r.status IN ('pending','in_review') AND (r.is_emergency OR a.step_order=r.current_step)`, [u.id]).catch(() => 0)),
      expenses: can(u.role, 'expenses.review') ? await n(`SELECT count(*)::int n FROM expense_claims WHERE status IN ('submitted','under_review') AND employee_id IS DISTINCT FROM $1`, [u.employeeId]) : 0,
      payments: can(u.role, 'expenses.pay') ? await n(`SELECT count(*)::int n FROM expense_claims WHERE status IN ('approved','payment_processing') AND (pay_via IS NULL OR pay_via='direct')`) : 0,
      allowances: can(u.role, 'allowances.approve') ? await n(`SELECT count(*)::int n FROM allowance_assignments WHERE status='pending_approval' AND created_by<>$1`, [u.id]) + await n(`SELECT count(*)::int n FROM salary_advances WHERE status='pending_approval' AND created_by<>$1`, [u.id]) : 0,
      tasks: await n(`SELECT count(*)::int n FROM tasks WHERE status='submitted' AND assigned_by=$1`, [u.id]),
      recoveries: can(u.role, 'assets.recovery.decide') ? await n(`SELECT count(*)::int n FROM asset_assignments WHERE recovery_status='proposed' AND recovery_proposed_by<>$1`, [u.id]) : 0,
      exits: can(u.role, 'exits.manage') ? await n(`SELECT count(*)::int n FROM employee_exits WHERE status='submitted'`) : 0,
    };
    return { date: today, total, present: att.length, working, late, onLeave, offToday, absent: Math.max(0, total - att.length - onLeave - offToday), pendingLeave: pendingLeave.n, emergencyPending: pendingLeave.em,
      pendingCorrections: pendingCorr, projects, week, payroll, gps, approvals };
  }

  @Get('audit') @Requires('audit.read') auditLog(@Query('entity') entity?: string, @Query('user') user?: string, @Query('limit') limit = '300') {
    return this.db.query(`SELECT a.*, us.login FROM audit_logs a LEFT JOIN users us ON us.id=a.user_id WHERE ($1::text IS NULL OR a.entity=$1) AND ($2::text IS NULL OR us.login=$2)
      ORDER BY a.id DESC LIMIT ${Math.min(2000, Number(limit) || 300)}`, [entity ?? null, user ?? null]);
  }

  // ---- Module 9: payslip PDF (only finalised payroll) ----
  @Get('me/payslips/:period/pdf') async myPdf(@CurrentUser() u: AuthUser, @Param('period') period: string, @Res() res: any) {
    if (!u.employeeId) throw new NotFoundException();
    return this.pdf(u, u.employeeId, period, res);
  }
  @Get('payroll/runs/:period/payslips/:employeeId/pdf') @Requires('payroll.read') async adminPdf(@CurrentUser() u: AuthUser, @Param('period') period: string, @Param('employeeId') eid: string, @Res() res: any) {
    return this.pdf(u, Number(eid), period, res);
  }
  private async pdf(u: AuthUser, employeeId: number, period: string, res: any) {
    const r = await this.db.one(`SELECT l.*, r.status, e.code, e.full_name, e.bank_name, e.bank_account_last4, d.name AS department, g.name AS designation, c.name AS company, c.tagline
      FROM payroll_lines l JOIN payroll_runs r ON r.id=l.run_id JOIN employees e ON e.id=l.employee_id LEFT JOIN departments d ON d.id=e.department_id
      LEFT JOIN designations g ON g.id=e.designation_id CROSS JOIN company c WHERE l.employee_id=$1 AND r.period=$2`, [employeeId, period]);
    if (!r || r.status !== 'locked') throw new NotFoundException('Payslip is available only after payroll for this period is finalised (locked)');
    if (u.employeeId !== employeeId && !can(u.role, 'payroll.read')) throw new ForbiddenException();
    await this.audit.log(null, u, 'payslip_downloaded', 'payslip', `${employeeId}:${period}`);
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `Payslip ${period} ${r.code}` } });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Payslip-${r.code}-${period}.pdf"`);
    doc.pipe(res);
    const orange = '#E06C37'; const navy = '#0F1B2D';
    doc.rect(0, 0, doc.page.width, 90).fill(navy);
    doc.fillColor('#FFFFFF').fontSize(20).font('Helvetica-Bold').text(r.company.toUpperCase(), 48, 28);
    doc.fontSize(9).font('Helvetica').fillColor('#CBD5E1').text((r.tagline || '').toUpperCase(), 48, 54);
    doc.fillColor(orange).fontSize(14).font('Helvetica-Bold').text(`PAYSLIP  ${period}`, 48, 34, { align: 'right' });
    doc.fillColor('#172033').fontSize(10).font('Helvetica');
    const info: [string, string][] = [['Employee', `${r.full_name} (${r.code})`], ['Designation', r.designation || '-'], ['Department', r.department || '-'],
      ['Payable days', `${r.payable_days} of ${r.days_in_period}`], ['Bank', `${r.bank_name || '-'} ${r.bank_account_last4 ? `XXXX${r.bank_account_last4}` : ''}`], ['Rule', r.breakdown.rule]];
    let y = 110;
    info.forEach(([k, v], i) => { const x = i % 2 ? 310 : 48; if (i % 2 === 0 && i) y += 20; doc.fillColor('#667085').text(k, x, y); doc.fillColor('#172033').font('Helvetica-Bold').text(v, x + 85, y, { width: 160 }); doc.font('Helvetica'); });
    y += 40;
    const lines = r.breakdown.lines as any[];
    const table = (title: string, rows: [string, string, number][], x: number) => {
      let yy = y; doc.rect(x, yy, 240, 20).fill('#F3F5F9'); doc.fillColor(navy).font('Helvetica-Bold').text(title, x + 8, yy + 6); yy += 26; doc.font('Helvetica');
      for (const [l, dtl, a] of rows) { doc.fillColor('#172033').fontSize(9.5).text(l, x + 8, yy, { width: 150 }); doc.text(money(a), x + 150, yy, { width: 82, align: 'right' });
        if (dtl) { yy += 12; doc.fillColor('#667085').fontSize(7.5).text(dtl.slice(0, 70), x + 8, yy, { width: 224 }); } yy += 16; doc.fontSize(10); }
      return yy;
    };
    const earn: [string, string, number][] = [['Gross salary', '', Number(r.gross)], ...lines.filter((l) => l.kind === 'earning').map((l) => [l.label, l.detail, l.amount] as [string, string, number])];
    const ded = lines.filter((l) => l.kind === 'deduction').map((l) => [l.label, l.date ? `${l.date}: ${l.detail}` : l.detail, l.amount] as [string, string, number]);
    const y1 = table('Earnings', earn, 48); const y2 = table('Deductions', ded.length ? ded : [['None', '', 0]], 307);
    y = Math.max(y1, y2) + 14;
    doc.rect(48, y, 499, 34).fill(navy); doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(12).text('NET PAY', 60, y + 11); doc.fillColor(orange).text(money(Number(r.net)), 300, y + 11, { width: 235, align: 'right' });
    doc.fillColor('#667085').font('Helvetica').fontSize(8).text('Computer-generated payslip from finalised payroll. Every deduction above is produced by the approved attendance & salary rule shown.', 48, y + 50, { width: 499 });
    doc.end();
  }
}

@Module({ controllers: [ReportsController] })
export class ReportsModule {}
