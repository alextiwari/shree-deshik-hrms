/**
 * Module 24: report centre – one catalogue, team-scoped data, preview in the browser and export as CSV, Excel or PDF.
 * Every export is audit-logged with its filters. CSV / Excel cells are protected against formula injection.
 */
import { BadRequestException, Controller, ForbiddenException, Get, Module, NotFoundException, Param, Query, Res } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import ExcelJS from 'exceljs';
import { DbService } from '../../common/db.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser, CurrentUser, Requires, can } from '../../common/auth';
import { MonthService } from '../../common/month.service';
import { WorkContextService } from '../../common/work-context.service';
import { isDate, isPeriod, localDate } from '../../common/time';
import type { Permission } from '../../../../shared/src/permissions';

type Col = { key: string; label: string; type?: 'text' | 'number' | 'money' | 'date' | 'datetime' };
type Q = { month?: string; from?: string; to?: string; date?: string; departmentId?: string; projectId?: string };
interface Report { key: string; title: string; group: string; perm: Permission; params: ('month' | 'range' | 'date')[]; columns: Col[]; run: (u: AuthUser, q: Q, team: number[] | null) => Promise<any[]> }

const safe = (v: unknown) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return s; };
const hm = (m: number) => `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, '0')}`;

@Controller()
export class ReportCenterController {
  private reports: Report[];
  constructor(private db: DbService, private audit: AuditService, private month: MonthService, private ctx: WorkContextService) {
    const empFilter = (q: Q, team: number[] | null, p: unknown[], alias = 'e') => {
      const w: string[] = [`${alias}.status <> 'Exited'`];
      if (team) { p.push(team); w.push(`${alias}.id = ANY($${p.length})`); }
      if (q.departmentId) { p.push(Number(q.departmentId)); w.push(`${alias}.department_id = $${p.length}`); }
      if (q.projectId) { p.push(Number(q.projectId)); w.push(`${alias}.project_id = $${p.length}`); }
      return w.join(' AND ');
    };
    const scoped = (q: Q, team: number[] | null, p: unknown[], alias = 'e') => {
      const w: string[] = [];
      if (team) { p.push(team); w.push(`${alias}.id = ANY($${p.length})`); }
      if (q.departmentId) { p.push(Number(q.departmentId)); w.push(`${alias}.department_id = $${p.length}`); }
      if (q.projectId) { p.push(Number(q.projectId)); w.push(`${alias}.project_id = $${p.length}`); }
      return w.length ? ` AND ${w.join(' AND ')}` : '';
    };
    this.reports = [
      { key: 'attendance_summary', title: 'Monthly attendance summary', group: 'Attendance', perm: 'attendance.team', params: ['month'],
        columns: [{ key: 'code', label: 'Code' }, { key: 'full_name', label: 'Employee' }, { key: 'department', label: 'Department' }, { key: 'present', label: 'Present', type: 'number' }, { key: 'late', label: 'Late', type: 'number' },
          { key: 'half_day', label: 'Half day', type: 'number' }, { key: 'absent', label: 'Absent', type: 'number' }, { key: 'leave', label: 'Leave', type: 'number' }, { key: 'wfh', label: 'WFH', type: 'number' },
          { key: 'holidays_offs', label: 'Holidays / offs', type: 'number' }, { key: 'missed_punch', label: 'Missed punch', type: 'number' }, { key: 'worked', label: 'Worked (h:mm)' }, { key: 'overtime', label: 'Overtime (h:mm)' }, { key: 'payable_days', label: 'Payable days', type: 'number' }],
        run: async (_u, q, team) => {
          const p: unknown[] = []; const emps = await this.db.query(`SELECT e.id, e.code, e.full_name, d.name AS department FROM employees e LEFT JOIN departments d ON d.id=e.department_id WHERE ${empFilter(q, team, p)} ORDER BY e.code`, p);
          const out = [];
          for (const e of emps) {
            const m = await this.month.build(e.id, q.month!); const c = (s: string[]) => m.days.filter((x) => s.includes(x.status)).length;
            out.push({ ...e, present: c(['present', 'late', 'short_hours', 'holiday_duty', 'working']), late: c(['late']), half_day: c(['half_day']), absent: c(['absent']), leave: c(['leave', 'unpaid_leave']), wfh: c(['wfh']),
              holidays_offs: c(['holiday', 'weekly_off']), missed_punch: c(['missed_punch']), worked: hm(m.days.reduce((s, x) => s + x.workedMin, 0)), overtime: hm(m.days.reduce((s, x) => s + x.overtimeMin, 0)), payable_days: m.pay?.payableDays ?? null });
          }
          return out;
        } },
      { key: 'late_early', title: 'Late coming & early going', group: 'Attendance', perm: 'attendance.team', params: ['month'],
        columns: [{ key: 'date', label: 'Date', type: 'date' }, { key: 'code', label: 'Code' }, { key: 'full_name', label: 'Employee' }, { key: 'status', label: 'Status' }, { key: 'late_min', label: 'Late (min)', type: 'number' }, { key: 'early_min', label: 'Early (min)', type: 'number' }, { key: 'note', label: 'Note' }],
        run: async (_u, q, team) => {
          const p: unknown[] = []; const emps = await this.db.query(`SELECT e.id, e.code, e.full_name FROM employees e WHERE ${empFilter(q, team, p)} ORDER BY e.code`, p);
          const out: any[] = [];
          for (const e of emps) for (const d of (await this.month.build(e.id, q.month!)).days) if (d.lateMin > 0 || d.earlyMin > 0) out.push({ date: d.date, code: e.code, full_name: e.full_name, status: d.status, late_min: d.lateMin, early_min: d.earlyMin, note: (d.waived || []).length ? `waived: ${d.waived!.join(', ')}` : d.reason || '' });
          return out.sort((a, b) => a.date.localeCompare(b.date));
        } },
      { key: 'leave_register', title: 'Leave register', group: 'Leave', perm: 'attendance.team', params: ['range'],
        columns: [{ key: 'request_no', label: 'Request' }, { key: 'code', label: 'Code' }, { key: 'full_name', label: 'Employee' }, { key: 'type', label: 'Type' }, { key: 'start_date', label: 'From', type: 'date' }, { key: 'end_date', label: 'To', type: 'date' },
          { key: 'days', label: 'Days', type: 'number' }, { key: 'paid_days', label: 'Paid days', type: 'number' }, { key: 'status', label: 'Status' }, { key: 'emergency', label: 'Emergency' }, { key: 'decided_by', label: 'Decided by' }, { key: 'reason', label: 'Reason' }],
        run: (_u, q, team) => { const p: unknown[] = [q.from, q.to]; return this.db.query(`SELECT r.request_no, e.code, e.full_name, t.name AS type, r.start_date, r.end_date, r.total_days AS days, r.paid_days, r.status,
            CASE WHEN r.is_emergency THEN 'yes' ELSE '' END AS emergency, du.login AS decided_by, r.reason FROM leave_requests r JOIN employees e ON e.id=r.employee_id JOIN leave_types t ON t.id=r.leave_type_id LEFT JOIN users du ON du.id=r.decided_by
            WHERE r.start_date <= $2 AND r.end_date >= $1 ${scoped(q, team, p)} ORDER BY r.start_date, e.code`, p); } },
      { key: 'payroll_register', title: 'Payroll / salary register', group: 'Payroll', perm: 'payroll.read', params: ['month'],
        columns: [{ key: 'code', label: 'Code' }, { key: 'full_name', label: 'Employee' }, { key: 'department', label: 'Department' }, { key: 'payable_days', label: 'Payable days', type: 'number' }, { key: 'gross', label: 'Gross', type: 'money' },
          { key: 'allowances', label: 'Allowances', type: 'money' }, { key: 'other_earnings', label: 'OT / holiday duty', type: 'money' }, { key: 'reimbursements', label: 'Reimbursements', type: 'money' }, { key: 'recoveries', label: 'Advance recovery', type: 'money' },
          { key: 'deductions', label: 'Total deductions', type: 'money' }, { key: 'net', label: 'Net pay', type: 'money' }, { key: 'run_status', label: 'Run status' }],
        run: async (_u, q, team) => {
          const p: unknown[] = [q.month]; const rows = await this.db.query(`SELECT e.code, e.full_name, d.name AS department, l.payable_days, l.gross, l.deductions, l.net, l.breakdown, r.status AS run_status FROM payroll_lines l JOIN payroll_runs r ON r.id=l.run_id
            JOIN employees e ON e.id=l.employee_id LEFT JOIN departments d ON d.id=e.department_id WHERE r.period=$1 ${scoped(q, team, p)} ORDER BY e.code`, p);
          const sum = (b: any, k: string, codes: string[]) => (b.lines || []).filter((x: any) => x.kind === k && codes.includes(x.code)).reduce((s: number, x: any) => s + Number(x.amount), 0);
          return rows.map((r: any) => ({ ...r, breakdown: undefined, allowances: sum(r.breakdown, 'earning', ['allowance']), reimbursements: sum(r.breakdown, 'earning', ['reimbursement']), recoveries: sum(r.breakdown, 'deduction', ['advance_recovery']),
            other_earnings: (r.breakdown.lines || []).filter((x: any) => x.kind === 'earning' && !['allowance', 'reimbursement'].includes(x.code)).reduce((s: number, x: any) => s + Number(x.amount), 0) }));
        } },
      { key: 'expense_report', title: 'Expense claims', group: 'Money', perm: 'ledgers.read', params: ['range'],
        columns: [{ key: 'claim_no', label: 'Claim' }, { key: 'code', label: 'Code' }, { key: 'full_name', label: 'Employee' }, { key: 'project', label: 'Project' }, { key: 'expense_date', label: 'Date', type: 'date' }, { key: 'category', label: 'Category' },
          { key: 'description', label: 'Description' }, { key: 'amount', label: 'Claimed', type: 'money' }, { key: 'approved_amount', label: 'Approved', type: 'money' }, { key: 'status', label: 'Claim status' }],
        run: (_u, q, team) => { const p: unknown[] = [q.from, q.to]; return this.db.query(`SELECT cl.claim_no, e.code, e.full_name, pr.name AS project, i.expense_date, c.name AS category, i.description, i.amount, i.approved_amount, cl.status
            FROM expense_items i JOIN expense_claims cl ON cl.id=i.claim_id JOIN employees e ON e.id=cl.employee_id JOIN expense_categories c ON c.id=i.category_id LEFT JOIN projects pr ON pr.id=i.project_id
            WHERE cl.status <> 'draft' AND i.expense_date BETWEEN $1 AND $2 ${scoped(q, team, p)} ORDER BY i.expense_date, cl.claim_no`, p); } },
      { key: 'asset_register', title: 'Asset register', group: 'Operations', perm: 'assets.read', params: [],
        columns: [{ key: 'asset_code', label: 'Asset' }, { key: 'name', label: 'Name' }, { key: 'category', label: 'Category' }, { key: 'serial', label: 'Serial / IMEI' }, { key: 'status', label: 'Status' }, { key: 'condition', label: 'Condition' },
          { key: 'holder', label: 'With' }, { key: 'project', label: 'Project' }, { key: 'purchase_date', label: 'Purchased', type: 'date' }, { key: 'purchase_cost', label: 'Cost', type: 'money' }, { key: 'warranty_until', label: 'Warranty', type: 'date' }],
        run: () => this.db.query(`SELECT a.asset_code, a.name, c.name AS category, COALESCE(a.serial_no, a.imei) AS serial, a.status, a.condition, e.full_name AS holder, pr.name AS project, a.purchase_date, a.purchase_cost, a.warranty_until
            FROM assets a JOIN asset_categories c ON c.id=a.category_id LEFT JOIN employees e ON e.id=a.current_employee_id LEFT JOIN projects pr ON pr.id=a.project_id ORDER BY a.asset_code`) },
      { key: 'headcount', title: 'Headcount, joiners & exits', group: 'People', perm: 'employees.read', params: ['range'],
        columns: [{ key: 'department', label: 'Department' }, { key: 'active', label: 'Active now', type: 'number' }, { key: 'notice', label: 'On notice', type: 'number' }, { key: 'joined', label: 'Joined in period', type: 'number' }, { key: 'exited', label: 'Exited in period', type: 'number' }],
        run: (_u, q) => this.db.query(`SELECT COALESCE(d.name, 'No department') AS department, count(*) FILTER (WHERE e.status='Active')::int AS active, count(*) FILTER (WHERE e.status='Notice period')::int AS notice,
            count(*) FILTER (WHERE e.joining_date BETWEEN $1 AND $2)::int AS joined,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM employee_exits x WHERE x.employee_id=e.id AND x.status='closed' AND x.approved_last_day BETWEEN $1 AND $2))::int AS exited
            FROM employees e LEFT JOIN departments d ON d.id=e.department_id GROUP BY d.name ORDER BY 1`, [q.from, q.to]) },
      { key: 'gps_daily', title: 'GPS daily tracking', group: 'Attendance', perm: 'gps.view', params: ['date'],
        columns: [{ key: 'code', label: 'Code' }, { key: 'full_name', label: 'Employee' }, { key: 'started_at', label: 'Tracking from', type: 'datetime' }, { key: 'ended_at', label: 'Until', type: 'datetime' }, { key: 'end_reason', label: 'Stopped because' },
          { key: 'points', label: 'Points', type: 'number' }, { key: 'km', label: 'Distance km', type: 'number' }, { key: 'site_visits', label: 'Site visits', type: 'number' }, { key: 'mocked_points', label: 'Mock-location points', type: 'number' }, { key: 'punch_outside', label: 'Punch outside site' }],
        run: (_u, q, team) => { const p: unknown[] = [q.date]; return this.db.query(`SELECT e.code, e.full_name, g.started_at, g.ended_at, g.end_reason, g.points, round(g.distance_m/1000, 2)::float AS km,
            (SELECT count(*)::int FROM gps_site_visits v WHERE v.session_id=g.id) AS site_visits, (SELECT count(*)::int FROM gps_points x WHERE x.session_id=g.id AND x.quality='mocked') AS mocked_points,
            CASE WHEN a.in_inside_geofence = false OR a.out_inside_geofence = false THEN 'yes' ELSE '' END AS punch_outside
            FROM gps_sessions g JOIN attendance_records a ON a.id=g.attendance_id JOIN employees e ON e.id=g.employee_id WHERE a.work_date=$1 ${scoped(q, team, p)} ORDER BY e.code`, p); } },
      { key: 'allowance_register', title: 'Allowance register', group: 'Money', perm: 'allowances.read', params: [],
        columns: [{ key: 'allowance', label: 'Allowance' }, { key: 'method', label: 'Method' }, { key: 'scope', label: 'Applies to' }, { key: 'rate', label: 'Rate', type: 'money' }, { key: 'cap', label: 'Monthly cap', type: 'money' },
          { key: 'effective_from', label: 'From', type: 'date' }, { key: 'effective_to', label: 'To', type: 'date' }, { key: 'status', label: 'Status' }, { key: 'approved_by', label: 'Approved by' }],
        run: () => this.db.query(`SELECT t.name AS allowance, t.calc_method AS method, a.scope_type || ': ' || COALESCE(CASE a.scope_type WHEN 'employee' THEN (SELECT full_name FROM employees WHERE id=a.scope_id) WHEN 'department' THEN (SELECT name FROM departments WHERE id=a.scope_id)
            WHEN 'designation' THEN (SELECT name FROM designations WHERE id=a.scope_id) ELSE (SELECT name FROM projects WHERE id=a.scope_id) END, '') AS scope, a.rate, COALESCE(a.monthly_cap, t.monthly_cap) AS cap, a.effective_from, a.effective_to, a.status, u.login AS approved_by
            FROM allowance_assignments a JOIN allowance_types t ON t.id=a.allowance_type_id LEFT JOIN users u ON u.id=a.approved_by ORDER BY t.name, a.id`) },
      { key: 'audit_trail', title: 'Audit trail', group: 'Security', perm: 'audit.read', params: ['range'],
        columns: [{ key: 'at', label: 'Time', type: 'datetime' }, { key: 'login', label: 'User' }, { key: 'role', label: 'Role' }, { key: 'action', label: 'Action' }, { key: 'entity', label: 'Record' }, { key: 'entity_id', label: 'Id' }, { key: 'ip', label: 'IP' }],
        run: (_u, q) => this.db.query(`SELECT a.at, us.login, a.role, a.action, a.entity, a.entity_id, a.ip_address AS ip FROM audit_logs a LEFT JOIN users us ON us.id=a.user_id WHERE a.at >= $1::date AND a.at < $2::date + 1 ORDER BY a.id LIMIT 20000`, [q.from, q.to]) },
    ];
  }

  @Get('reports') @Requires('reports.view') catalogue(@CurrentUser() u: AuthUser) {
    return this.reports.filter((r) => can(u.role, r.perm)).map(({ key, title, group, params, columns }) => ({ key, title, group, params, columns }));
  }

  @Get('reports/:key') @Requires('reports.view') async run(@CurrentUser() u: AuthUser, @Param('key') key: string, @Query() q: Q & { format?: string }, @Res() res: any) {
    const r = this.reports.find((x) => x.key === key); if (!r) throw new NotFoundException('Unknown report');
    if (!can(u.role, r.perm)) throw new ForbiddenException('You do not have access to this report');
    if (r.params.includes('month') && !isPeriod(q.month || '')) throw new BadRequestException('Choose the month');
    if (r.params.includes('range')) { if (!isDate(q.from || '') || !isDate(q.to || '') || q.to! < q.from!) throw new BadRequestException('Choose a valid from / to date'); if (Date.parse(q.to!) - Date.parse(q.from!) > 400 * 864e5) throw new BadRequestException('Choose at most about 13 months'); }
    if (r.params.includes('date') && !isDate(q.date || '')) q.date = localDate();
    const team = await this.ctx.teamIds(u);
    const rows = await r.run(u, q, team);
    const format = (q.format || 'json').toLowerCase();
    const filters = { month: q.month, from: q.from, to: q.to, date: q.date, departmentId: q.departmentId, projectId: q.projectId };
    if (format === 'json') return res.json({ key, title: r.title, columns: r.columns, rows: rows.slice(0, 2000), total: rows.length, filters });
    await this.audit.log(null, u, 'report_exported', 'report', key, undefined, { format, rows: rows.length, ...filters });
    const co = await this.db.one('SELECT name FROM company WHERE id=1');
    const subtitle = [q.month && `Month ${q.month}`, q.from && `${q.from} to ${q.to}`, q.date && `Date ${q.date}`].filter(Boolean).join(' · ');
    const stamp = `Generated ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} by ${u.login}`;
    const name = `${key}-${q.month || q.date || q.from || localDate()}`;
    const fmt = (c: Col, v: any) => v == null ? '' : c.type === 'date' ? String(v).slice(0, 10) : c.type === 'datetime' ? new Date(v).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : c.type === 'money' ? Number(v).toFixed(2) : v;
    if (format === 'csv') {
      const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
      const body = [r.columns.map((c) => esc(c.label)).join(','), ...rows.map((row) => r.columns.map((c) => esc(safe(fmt(c, row[c.key])))).join(','))].join('\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`); return res.send(`﻿${body}`);
    }
    if (format === 'xlsx') {
      const wb = new ExcelJS.Workbook(); wb.creator = co?.name || 'HRMS'; const ws = wb.addWorksheet(r.title.replace(/[*?:\\/[\]]/g, '-').slice(0, 31));
      ws.addRow([`${co?.name || ''} – ${r.title}`]).font = { bold: true, size: 14 }; ws.addRow([subtitle]); ws.addRow([stamp]).font = { italic: true, color: { argb: 'FF64748B' } }; ws.addRow([]);
      const head = ws.addRow(r.columns.map((c) => c.label)); head.font = { bold: true, color: { argb: 'FFFFFFFF' } }; head.eachCell((cell) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } }; });
      for (const row of rows) ws.addRow(r.columns.map((c) => { const v = row[c.key]; if (v == null) return null; if (c.type === 'number' || c.type === 'money') return Number(v); if (c.type === 'date') return String(v).slice(0, 10); if (c.type === 'datetime') return new Date(v); return safe(v); }));
      r.columns.forEach((c, i) => { const col = ws.getColumn(i + 1); col.width = Math.min(40, Math.max(10, c.label.length + 4)); if (c.type === 'money') col.numFmt = '#,##0.00'; if (c.type === 'datetime') col.numFmt = 'dd-mm-yyyy hh:mm'; });
      ws.views = [{ state: 'frozen', ySplit: 5 }]; ws.autoFilter = { from: { row: 5, column: 1 }, to: { row: 5, column: r.columns.length } };
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`);
      return res.send(Buffer.from(await wb.xlsx.writeBuffer()));
    }
    if (format === 'pdf') {
      if (rows.length > 3000) throw new BadRequestException('Too many rows for PDF – use Excel');
      const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 30, info: { Title: r.title } });
      res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `attachment; filename="${name}.pdf"`); doc.pipe(res);
      const W = doc.page.width - 60; const colW = W / r.columns.length; const fs = r.columns.length > 10 ? 6.5 : 8;
      const header = () => { doc.font('Helvetica-Bold').fontSize(fs); r.columns.forEach((c, i) => doc.text(c.label, 30 + i * colW, doc.y, { width: colW - 4, continued: false, lineBreak: false, height: 12 })); doc.moveDown(0.8); doc.moveTo(30, doc.y).lineTo(30 + W, doc.y).stroke('#CBD5E1'); doc.moveDown(0.3); };
      doc.font('Helvetica-Bold').fontSize(14).text(`${co?.name || ''} – ${r.title}`, 30, 30); doc.font('Helvetica').fontSize(9).fillColor('#475569').text(`${subtitle}   ${stamp}`); doc.fillColor('#000').moveDown(0.8);
      header();
      doc.font('Helvetica').fontSize(fs);
      for (const row of rows) {
        if (doc.y > doc.page.height - 50) { doc.addPage(); header(); doc.font('Helvetica').fontSize(fs); }
        const y = doc.y;
        r.columns.forEach((c, i) => doc.text(String(fmt(c, row[c.key])).slice(0, 60), 30 + i * colW, y, { width: colW - 4, lineBreak: false, height: 10, align: c.type === 'money' || c.type === 'number' ? 'right' : 'left' }));
        doc.y = y + fs + 5;
      }
      doc.moveDown().fontSize(8).fillColor('#475569').text(`${rows.length} row(s)`); doc.end(); return;
    }
    throw new BadRequestException('format must be json, csv, xlsx or pdf');
  }
}

@Module({ controllers: [ReportCenterController] })
export class ReportCenterModule {}
