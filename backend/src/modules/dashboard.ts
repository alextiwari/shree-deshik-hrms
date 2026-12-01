import { Controller, Get, Param, Query, Res, BadRequestException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { Db } from '../core/db';
import { Files } from '../core/files';
import { AuthUser, Perm, User, scopeFilter, Public } from '../core/auth';
import { Calc, istDate } from './calc';
import { toCsv } from './payroll';
import { periodParam } from '../core/validate';
import jwt from 'jsonwebtoken';
import { config } from '../core/config';

@Controller()
export class DashboardController {
  constructor(private db: Db, private calc: Calc, private files: Files) {}

  /** KPIs (Module 24) — all computed live from the single database. */
  @Perm('attendance.read', 'employees.read') @Get('dashboard') async dash(@User() u: AuthUser, @Query('site_id') siteQ?: string) {
    const today = istDate(); const p: any[] = [];
    let scope = scopeFilter(u, 'e', p);
    // Site filter: employees posted at that site (or its project), e.g. only Ayodhya Villa
    const siteId = siteQ && /^\d+$/.test(siteQ) ? Number(siteQ) : null;
    if (siteId) { p.push(siteId); scope += ` AND (e.site_id=$${p.length} OR e.project_id=(SELECT project_id FROM sites WHERE id=$${p.length}))`; }
    const emps = await this.db.q(`SELECT e.id FROM employees e WHERE e.status IN ('active','on_notice','onboarding') AND NOT e.attendance_exempt AND ${scope}`, p);
    let present = 0, absent = 0, onLeave = 0, late = 0, working = 0, off = 0, half = 0;
    for (const e of emps) {
      const d = (await this.calc.evaluate(e.id, today, today)).days[0];
      if (d.punch_in_at && !d.punch_out_at) working++;
      if (d.status === 'on_leave') onLeave++; else if (['holiday', 'weekly_off'].includes(d.status)) off++;
      else if (d.punch_in_at) { present++; if (d.status === 'half_day') half++; } else absent++;
      if (d.late_minutes > 0 && !d.late_waived) late++;
    }
    const gps = await this.db.one(`SELECT count(*)::int n FROM gps_sessions WHERE status='active'`);
    const pending = await this.db.one(`SELECT count(*) FILTER (WHERE request_type='leave')::int leave, count(*) FILTER (WHERE request_type='expense')::int expense, count(*) FILTER (WHERE request_type='attendance_correction')::int correction, count(*) FILTER (WHERE request_type='policy_change')::int policy, count(*)::int total FROM (SELECT DISTINCT request_type, request_id FROM approval_tasks WHERE status='pending') t`);
    const payroll = await this.db.one(`SELECT period, status, total_net, employee_count FROM payroll_runs ORDER BY period DESC LIMIT 1`);
    const exp = await this.db.one(`SELECT COALESCE(sum(approved_amount - paid_amount) FILTER (WHERE status IN ('approved','payment_processing') AND pay_via='direct'),0) payable, COALESCE(sum(paid_amount) FILTER (WHERE date_trunc('month', created_at)=date_trunc('month', now())),0) paid_month FROM expense_claims`);
    const trend = await this.db.q(`SELECT d::date::text date, (SELECT count(*) FROM attendance a WHERE a.work_date=d::date)::int present FROM generate_series(CURRENT_DATE - 13, CURRENT_DATE, interval '1 day') d ORDER BY d`);
    const byDept = await this.db.q(`SELECT COALESCE(d.name,'Unassigned') department, count(e.id)::int employees, count(a.id)::int present_today FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN attendance a ON a.employee_id=e.id AND a.work_date=$1 WHERE e.status IN ('active','on_notice') GROUP BY d.name ORDER BY employees DESC`, [today]);
    const expCat = await this.db.q(`SELECT c.name category, COALESCE(sum(x.submitted_amount),0) amount FROM expense_categories c LEFT JOIN expense_claims x ON x.category_id=c.id AND x.status<>'draft' AND x.expense_date >= date_trunc('month', CURRENT_DATE) GROUP BY c.name ORDER BY amount DESC`);
    const assets = await this.db.one(`SELECT count(*)::int total, count(*) FILTER (WHERE status='assigned')::int assigned, count(*) FILTER (WHERE status='in_repair')::int in_repair FROM assets`);
    const recent = await this.db.q(`SELECT a.action, a.entity, a.created_at, u.email FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id WHERE a.action NOT IN ('auth.login','gps.view_live') ORDER BY a.id DESC LIMIT 8`);
    return { date: today, total_employees: emps.length, present, absent, on_leave: onLeave, late, half_day: half, currently_working: working, off_today: off, gps_sessions: gps.n, pending_approvals: pending, payroll, expenses: exp, assets, attendance_trend: trend, by_department: byDept, expense_by_category: expCat, recent_activity: recent };
  }

  // Reports & exports (Module 24)
  @Perm('reports.read') @Get('reports/:name') async report(@Param('name') name: string, @Query() q: any, @Res() res: any, @User() u: AuthUser) {
    let rows: any[] = [];
    if (name === 'attendance-monthly') {
      const period = periodParam(q.period); const p: any[] = [];
      const emps = await this.db.q(`SELECT e.id, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name FROM employees e WHERE e.status<>'exited' AND ${scopeFilter(u, 'e', p)} ORDER BY e.id`, p);
      for (const e of emps) { const r = await this.calc.periodDays(e.id, period); const c = (s: string) => r.days.filter(d => d.status === s).length;
        rows.push({ employee_code: e.employee_code, name: e.name, present: c('present'), short_hours: c('short_hours'), half_day: c('half_day'), absent: c('absent'), on_leave: c('on_leave'), holiday: c('holiday'), weekly_off: c('weekly_off'), missed_punch: c('missed_punch'), late: r.days.filter(d => d.late_minutes > 0 && !d.late_waived).length, overtime_hours: Math.round(r.days.reduce((a, d) => a + d.overtime_minutes, 0) / 6) / 10, worked_hours: Math.round(r.days.reduce((a, d) => a + d.worked_minutes, 0) / 6) / 10 }); }
    } else if (name === 'payroll-register') {
      rows = await this.db.q(`SELECT r.period, r.status, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, i.gross, i.total_deductions, i.net FROM payroll_items i JOIN payroll_runs r ON r.id=i.payroll_run_id JOIN employees e ON e.id=i.employee_id WHERE ($1::text IS NULL OR r.period=$1) ORDER BY r.period DESC, e.id`, [q.period || null]);
    } else if (name === 'expenses') {
      rows = await this.db.q(`SELECT x.claim_no, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') employee, c.name category, p.name project, x.expense_date, x.submitted_amount, x.approved_amount, x.paid_amount, x.status FROM expense_claims x JOIN employees e ON e.id=x.employee_id JOIN expense_categories c ON c.id=x.category_id LEFT JOIN projects p ON p.id=x.project_id ORDER BY x.id`);
    } else if (name === 'assets') {
      rows = await this.db.q(`SELECT a.asset_code, a.name, c.name category, a.brand, a.model, a.serial_no, a.status, a.condition, e.employee_code custodian, a.purchase_cost, a.warranty_until FROM assets a JOIN asset_categories c ON c.id=a.category_id LEFT JOIN employees e ON e.id=a.current_employee_id ORDER BY a.id`);
    } else if (name === 'leave') {
      rows = await this.db.q(`SELECT e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, l.request_kind, t.name leave_type, l.from_date, l.to_date, l.days, l.hours, l.status, l.is_paid FROM leave_requests l JOIN employees e ON e.id=l.employee_id LEFT JOIN leave_types t ON t.id=l.leave_type_id ORDER BY l.id DESC`);
    } else if (name === 'gps-daily') {
      rows = await this.db.q(`SELECT e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, gs.started_at, gs.ended_at, gs.distance_m, gs.point_count FROM gps_sessions gs JOIN employees e ON e.id=gs.employee_id WHERE (gs.started_at AT TIME ZONE 'Asia/Kolkata')::date=$1 ORDER BY e.id`, [q.date || istDate()]);
    } else throw new BadRequestException('Unknown report');
    const fmt = q.format || 'json';
    if (fmt === 'csv') { res.setHeader('Content-Type', 'text/csv'); res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`); return res.send(toCsv(rows)); }
    if (fmt === 'xlsx') {
      const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet(name.slice(0, 30));
      if (rows.length) { ws.columns = Object.keys(rows[0]).map(k => ({ header: k, key: k, width: 16 })); rows.forEach(r => ws.addRow(r)); ws.getRow(1).font = { bold: true }; }
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`);
      await wb.xlsx.write(res); return res.end();
    }
    return res.json(rows);
  }

  /** Authorized file download / preview. Logo & favicon are public; everything else checks ownership/permission. */
  @Public() @Get('files/:id') async file(@Param('id') id: string, @Query('access_token') qt: string, @Res() res: any) {
    const req = res.req; let user: AuthUser | null = null;
    const h: string = req.headers.authorization || ''; const token = h.startsWith('Bearer ') ? h.slice(7) : qt;
    if (token) { try { const sub = Number((jwt.verify(token, config.jwtSecret, { issuer: 'sdi-hrms' }) as any).sub);
      const u = await this.db.one(`SELECT u.id, u.email, u.employee_id, r.key role, r.permissions || COALESCE((SELECT array_agg(x) FROM user_extra_roles ur JOIN roles r2 ON r2.id=ur.role_id, unnest(r2.permissions) x WHERE ur.user_id=u.id), '{}') permissions FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=$1 AND u.is_active`, [sub]);
      if (u) user = { userId: u.id, email: u.email, role: u.role, permissions: u.permissions, employeeId: u.employee_id, departmentId: null, siteId: null }; } catch { /* anonymous */ } }
    const { meta, path } = await this.files.open(id, user);
    res.setHeader('Content-Type', meta.mime_type); res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${encodeURIComponent(meta.original_name)}"`);
    res.setHeader('Cache-Control', ['logo', 'favicon'].includes(meta.purpose) ? 'public, max-age=300' : 'private, no-store');
    res.sendFile(path);
  }

  @Public() @Get('health') async health() { await this.db.one('SELECT 1'); return { status: 'ok', time: new Date().toISOString() }; }
}
