import { BadRequestException, Controller, Get, NotFoundException, Param, Query, Res } from '@nestjs/common';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { daysOfPeriod, computePayroll } from '@sdi/payroll-engine';
import { Db } from '../core/db';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam, periodParam } from '../core/validate';
import { Calc, istDate } from './calc';
import { LeaveEngine, r2 } from './leave-engine';
import { teamFilter } from './leave';
import { DocLang, docLang, dt, pdfFonts } from '../core/doclang';

type Col = { key: string; label: string; width?: number; num?: boolean };
type Report = { title: string; subtitle: string; cols: Col[]; rows: any[]; totals?: Record<string, any> };
const EMP = `e.first_name || ' ' || COALESCE(e.last_name,'')`;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** PDF standard fonts are Latin-1 only: map common symbols, drop the rest (Hindi text stays in the Excel export). */
const safe = (t: string) => t.replace(/₹/g, 'Rs ').replace(/[–—]/g, '-').replace(/→/g, '->').replace(/[·•]/g, '|').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\x7E\u00A0-\u00FF]/g, '');

export const LEAVE_REPORTS: Record<string, string> = {
  daily: 'Daily Leave Report', monthly: 'Monthly Leave Report', ledger: 'Employee-wise Leave Ledger', department: 'Department-wise Leave Report', site: 'Site-wise Leave Report',
  annual: 'Annual Leave Summary', lwp: 'LWP and Salary Deduction Report', pending: 'Pending Approval Report', el_carry_forward: 'Earned Leave Carry Forward Report',
  unauthorized: 'Unauthorized Absence Report', comp_off: 'Compensatory Off Report', wfh: 'Work From Home Report',
};

/** Leave reports (policy §17) — JSON for screens, .xlsx and .pdf downloads. Managers get only their own team. */
@Controller('leave/reports')
export class LeaveReportsController {
  constructor(private db: Db, private calc: Calc, private engine: LeaveEngine) {}

  @Perm('leave.manage', 'leave.reports', 'leave.team') @Get() list() { return Object.entries(LEAVE_REPORTS).map(([key, title]) => ({ key, title })); }

  @Perm('leave.manage', 'leave.reports', 'leave.team') @Get(':key') async report(@Param('key') key: string, @Query() q: any, @User() u: AuthUser, @Res() res: any) {
    if (!LEAVE_REPORTS[key]) throw new NotFoundException('Unknown report');
    if (!can(u, 'leave.manage') && !can(u, 'leave.reports') && ['lwp', 'annual', 'el_carry_forward'].includes(key) && !q.employee_id) { /* managers: team only via filter */ }
    const r = await this.build(key, q, u);
    const lang = docLang(res.req);
    const fmt = q.format ?? 'json';
    const file = `${key}-${(q.date ?? q.period ?? q.year ?? q.from ?? istDate())}`.replace(/[^\w-]/g, '_');
    if (fmt === 'xlsx') { const buf = await this.xlsx(r, lang); res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="${file}.xlsx"`); return res.end(buf); }
    if (fmt === 'pdf') { const buf = await this.pdf(r, lang); res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `attachment; filename="${file}.pdf"`); return res.end(buf); }
    if (fmt !== 'json') throw new BadRequestException('format must be json, xlsx or pdf');
    return res.json(r);
  }

  private scope(u: AuthUser, q: any, p: any[]) {
    const w = [teamFilter(u, 'e', p)];
    if (q.department_id) { p.push(Number(q.department_id)); w.push(`e.department_id=$${p.length}`); }
    if (q.site_id) { p.push(Number(q.site_id)); w.push(`e.site_id=$${p.length}`); }
    if (q.employee_id) { p.push(Number(q.employee_id)); w.push(`e.id=$${p.length}`); }
    if (q.staff_category) { p.push(q.staff_category); w.push(`e.staff_category=$${p.length}`); }
    return w.join(' AND ');
  }
  private range(q: any): [string, string] {
    if (q.period) { const d = daysOfPeriod(periodParam(q.period)); return [d[0], d[d.length - 1]]; }
    const year = Number(q.year || istDate().slice(0, 4));
    const from = DATE.test(q.from ?? '') ? q.from : `${year}-01-01`; const to = DATE.test(q.to ?? '') ? q.to : `${year}-12-31`;
    if (to < from) throw new BadRequestException('to must be after from'); return [from, to];
  }

  async build(key: string, q: any, u: AuthUser): Promise<Report> {
    const title = LEAVE_REPORTS[key]; const p: any[] = [];
    switch (key) {
      case 'daily': {
        const date = DATE.test(q.date ?? '') ? q.date : istDate(); p.push(date); const w = this.scope(u, q, p);
        const rows = await this.db.q(`SELECT e.employee_code, ${EMP} employee, d.name department, s.name site, e.staff_category, l.request_no,
            CASE WHEN l.request_kind='wfh' THEN 'Work From Home' ELSE COALESCE(t.name, l.request_kind) END leave_type, l.request_kind, l.half_day_session, l.from_date, l.to_date, l.days, CASE WHEN l.is_paid THEN 'Paid' ELSE 'Unpaid' END pay, l.reason
          FROM leave_requests l JOIN employees e ON e.id=l.employee_id LEFT JOIN leave_types t ON t.id=l.leave_type_id LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN sites s ON s.id=e.site_id
          WHERE l.status='approved' AND $1::date BETWEEN l.from_date AND l.to_date AND ${w} ORDER BY department, employee`, p);
        const ua = await this.db.q(`SELECT e.employee_code, ${EMP} employee, d.name department, s.name site, e.staff_category, '' request_no, 'UNAUTHORIZED ABSENCE' leave_type, a.status reason, a.absence_date from_date, a.absence_date to_date, 1 days, 'Unpaid' pay
          FROM unauthorized_absences a JOIN employees e ON e.id=a.employee_id LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN sites s ON s.id=e.site_id WHERE a.absence_date=$1 AND ${w}`, p);
        return { title, subtitle: `Date: ${date} · On leave ${rows.filter(r => r.request_kind !== 'wfh').length} · WFH ${rows.filter(r => r.request_kind === 'wfh').length} · Unauthorized ${ua.length}`,
          cols: [{ key: 'employee_code', label: 'Code' }, { key: 'employee', label: 'Employee', width: 22 }, { key: 'department', label: 'Department' }, { key: 'site', label: 'Site' }, { key: 'leave_type', label: 'Leave', width: 18 },
            { key: 'half_day_session', label: 'Half' }, { key: 'from_date', label: 'From' }, { key: 'to_date', label: 'To' }, { key: 'days', label: 'Days', num: true }, { key: 'pay', label: 'Pay' }, { key: 'request_no', label: 'Request' }, { key: 'reason', label: 'Reason / status', width: 26 }],
          rows: [...rows, ...ua] };
      }
      case 'monthly': case 'department': case 'site': {
        const [from, to] = key === 'monthly' ? this.range({ period: q.period ?? istDate().slice(0, 7) }) : this.range(q);
        p.push(from, to); const w = this.scope(u, q, p);
        const types = await this.db.q(`SELECT id, code FROM leave_types WHERE is_active ORDER BY sort_order`);
        // days of each approved request that fall inside [from, to] (working days only, holidays/weekly offs excluded)
        const reqs = await this.db.q(`SELECT l.*, e.employee_code, ${EMP} employee, e.department_id, d.name department, e.site_id, s.name site FROM leave_requests l JOIN employees e ON e.id=l.employee_id
          LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN sites s ON s.id=e.site_id WHERE l.status='approved' AND l.from_date <= $2 AND l.to_date >= $1 AND ${w}`, p);
        const group = key === 'monthly' ? (r: any) => `${r.employee_code}|${r.employee}|${r.department ?? ''}|${r.site ?? ''}` : key === 'department' ? (r: any) => r.department ?? '— No department' : (r: any) => r.site ?? '— Office / no site';
        const agg = new Map<string, any>();
        for (const l of reqs) {
          const g = group(l); const a = agg.get(g) ?? { _emps: new Set<number>(), wfh: 0, paid: 0, unpaid: 0, total: 0 }; a._emps.add(l.employee_id);
          let inRange: number;
          if (l.request_kind === 'wfh' || l.request_kind === 'full_day' || (l.request_kind === 'emergency' && !l.hours && !l.half_day_session)) {
            const cal = await this.engine.calendar(this.db.pool, l.employee_id, l.from_date < from ? from : l.from_date, l.to_date > to ? to : l.to_date); inRange = cal.working.length;
          } else inRange = Number(l.days);
          if (l.request_kind === 'wfh') { a.wfh += inRange; agg.set(g, a); continue; }
          const code = types.find(t => t.id === l.leave_type_id)?.code ?? 'OTHER';
          a[code] = r2((a[code] ?? 0) + inRange); a.total = r2(a.total + inRange); if (l.is_paid) a.paid = r2(a.paid + inRange); else a.unpaid = r2(a.unpaid + inRange);
          agg.set(g, a);
        }
        const typeCols: Col[] = types.filter(t => !['PERM'].includes(t.code)).map(t => ({ key: t.code, label: t.code, num: true }));
        const rows = [...agg.entries()].map(([g, a]) => {
          const base: any = key === 'monthly' ? (() => { const [code, employee, department, site] = g.split('|'); return { employee_code: code, employee, department, site }; })() : { group: g, employees: a._emps.size };
          const { _emps, ...rest } = a; return { ...base, ...rest };
        }).sort((x, y) => String(x.employee ?? x.group).localeCompare(String(y.employee ?? y.group)));
        const head: Col[] = key === 'monthly' ? [{ key: 'employee_code', label: 'Code' }, { key: 'employee', label: 'Employee', width: 22 }, { key: 'department', label: 'Department' }, { key: 'site', label: 'Site' }]
          : [{ key: 'group', label: key === 'department' ? 'Department' : 'Site', width: 26 }, { key: 'employees', label: 'Employees on leave', num: true }];
        const cols = [...head, ...typeCols, { key: 'total', label: 'Total leave days', num: true }, { key: 'paid', label: 'Paid', num: true }, { key: 'unpaid', label: 'Unpaid (LWP)', num: true }, { key: 'wfh', label: 'WFH days', num: true }];
        const totals: any = {}; for (const c of cols.filter(c => c.num)) totals[c.key] = r2(rows.reduce((s, r) => s + Number(r[c.key] ?? 0), 0));
        return { title, subtitle: `${from} to ${to}`, cols, rows, totals };
      }
      case 'ledger': {
        if (!q.employee_id) throw new BadRequestException('employee_id is required');
        const year = Number(q.year || istDate().slice(0, 4)); p.push(year); const w = this.scope(u, q, p);
        const rows = await this.db.q(`SELECT e.employee_code, ${EMP} employee, t.code, g.created_at::date date, g.entry_type, g.days, sum(g.days) OVER (PARTITION BY g.leave_type_id ORDER BY g.created_at, g.id) balance, g.note, us.email by_user
          FROM leave_ledger g JOIN employees e ON e.id=g.employee_id JOIN leave_types t ON t.id=g.leave_type_id LEFT JOIN users us ON us.id=g.created_by WHERE g.year=$1 AND ${w} ORDER BY t.sort_order, g.created_at, g.id`, p);
        return { title, subtitle: `${rows[0]?.employee ?? ''} ${rows[0]?.employee_code ?? ''} · Year ${year}`, cols: [{ key: 'code', label: 'Leave' }, { key: 'date', label: 'Date' }, { key: 'entry_type', label: 'Entry', width: 16 }, { key: 'days', label: 'Days', num: true }, { key: 'balance', label: 'Balance', num: true }, { key: 'note', label: 'Details', width: 40 }, { key: 'by_user', label: 'By' }], rows };
      }
      case 'annual': {
        const year = Number(q.year || istDate().slice(0, 4)); p.push(year); const w = this.scope(u, q, p);
        const rows = await this.db.q(`SELECT e.employee_code, ${EMP} employee, d.name department, s.name site, t.code,
            COALESCE(b.carried_forward,0) carried_forward, COALESCE(b.allocated - b.carried_forward,0) credited, COALESCE(b.used,0) used, COALESCE(b.lapsed,0) lapsed, COALESCE(b.encashed,0) encashed, COALESCE(b.carried_out,0) carried_out,
            COALESCE(b.allocated - b.used - b.lapsed - b.encashed - b.carried_out,0) closing
          FROM employees e CROSS JOIN leave_types t LEFT JOIN leave_balances b ON b.employee_id=e.id AND b.leave_type_id=t.id AND b.year=$1 LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN sites s ON s.id=e.site_id
          WHERE t.is_active AND t.deducts_balance AND e.status <> 'exited' AND ${w} ORDER BY employee, t.sort_order`, p);
        const lwp = await this.db.q(`SELECT e.employee_code, COALESCE(sum(COALESCE((l.year_split->>($1::int)::text)::numeric, l.days)),0) d FROM leave_requests l JOIN employees e ON e.id=l.employee_id JOIN leave_types t ON t.id=l.leave_type_id WHERE l.status='approved' AND NOT t.is_paid AND extract(year from l.from_date)=$1 AND ${w} GROUP BY 1`, p);
        const map = new Map<string, any>();
        for (const r of rows) { const k = r.employee_code; const o = map.get(k) ?? { employee_code: k, employee: r.employee, department: r.department, site: r.site }; o[`${r.code}_credit`] = r2(Number(r.credited) + Number(r.carried_forward)); o[`${r.code}_used`] = Number(r.used); o[`${r.code}_lapsed`] = r2(Number(r.lapsed) + Number(r.encashed)); o[`${r.code}_balance`] = Number(r.closing); map.set(k, o); }
        for (const l of lwp) { const o = map.get(l.employee_code); if (o) o.lwp = Number(l.d); }
        const out = [...map.values()]; const any = (k: string) => out.some(o => Number(o[k] ?? 0) !== 0);
        // only leave types somebody actually has, so the sheet stays readable
        const codes = [...new Set(rows.map(r => r.code))].filter(c => any(`${c}_credit`) || any(`${c}_used`) || any(`${c}_balance`));
        const cols: Col[] = [{ key: 'employee_code', label: 'Code' }, { key: 'employee', label: 'Employee', width: 20 }, { key: 'department', label: 'Department', width: 14 }];
        for (const c of codes) { cols.push({ key: `${c}_credit`, label: `${c} credit`, num: true }, { key: `${c}_used`, label: `${c} used`, num: true }); if (any(`${c}_lapsed`)) cols.push({ key: `${c}_lapsed`, label: `${c} lapsed`, num: true }); cols.push({ key: `${c}_balance`, label: `${c} bal`, num: true }); }
        cols.push({ key: 'lwp', label: 'LWP days', num: true });
        return { title, subtitle: `Year ${year} · credit includes brought-forward · lapsed includes encashed`, cols, rows: out };
      }
      case 'lwp': {
        const period = periodParam(q.period ?? istDate().slice(0, 7)); const [from, to] = this.range({ period }); p.push(from, to); const w = this.scope(u, q, p);
        const emps = await this.db.q(`SELECT DISTINCT e.id, e.employee_code, ${EMP} employee, d.name department, s.name site, e.monthly_salary FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN sites s ON s.id=e.site_id
          WHERE (EXISTS (SELECT 1 FROM leave_requests l JOIN leave_types t ON t.id=l.leave_type_id WHERE l.employee_id=e.id AND l.status='approved' AND NOT t.is_paid AND l.from_date <= $2 AND l.to_date >= $1)
             OR EXISTS (SELECT 1 FROM unauthorized_absences a WHERE a.employee_id=e.id AND a.absence_date BETWEEN $1 AND $2)) AND ${w} ORDER BY employee`, p);
        const run = await this.db.one('SELECT id, status FROM payroll_runs WHERE period=$1', [period]);
        const rows = [];
        for (const e of emps) {
          const lwpReqs = await this.db.q(`SELECT l.request_no, l.from_date, l.to_date FROM leave_requests l JOIN leave_types t ON t.id=l.leave_type_id WHERE l.employee_id=$1 AND l.status='approved' AND NOT t.is_paid AND l.from_date <= $3 AND l.to_date >= $2 ORDER BY l.from_date`, [e.id, from, to]);
          const ua = (await this.db.one(`SELECT count(*)::int n FROM unauthorized_absences WHERE employee_id=$1 AND absence_date BETWEEN $2 AND $3 AND status NOT IN ('regularized','converted_lwp')`, [e.id, from, to]))?.n ?? 0;
          let lwpDays = 0, dayRate = 0, lop = 0, source = 'estimate';
          try {
            const item = run ? await this.db.one('SELECT breakdown FROM payroll_items WHERE payroll_run_id=$1 AND employee_id=$2', [run.id, e.id]) : null;
            if (item) { const b = item.breakdown; lwpDays = Number(b.days?.unpaid_leave ?? 0); dayRate = Number(b.rates?.day_rate ?? 0); lop = Number(b.deductions?.find((x: any) => x.code === 'LOP')?.amount ?? 0); source = `payroll (${run.status})`; }
            else {
              const ev = await this.calc.evaluate(e.id, from, to); const sal = await this.calc.policy('salary', ev.employee.salary_policy_key, to);
              lwpDays = r2(ev.days.reduce((a: number, d: any) => a + (d.leave && !d.leave.is_paid ? d.leave.fraction : 0), 0));
              if (sal && ev.attendancePolicy) { const pr = computePayroll({ period, employee: ev.info, salaryPolicy: sal.rules, requiredDailyMinutes: ev.requiredDailyMinutes, days: ev.days }); dayRate = pr.rates.day_rate; lop = Number(pr.deductions.find(x => x.code === 'LOP')?.amount ?? 0); }
            }
          } catch (err: any) { source = `not calculated: ${err.message}`; }
          rows.push({ employee_code: e.employee_code, employee: e.employee, department: e.department, site: e.site, lwp_days: lwpDays, unauthorized_days: ua, requests: lwpReqs.map(r => r.request_no).join(', '), day_rate: r2(dayRate), lwp_deduction: r2(lwpDays * dayRate), total_lop_in_payroll: lop, source });
        }
        return { title, subtitle: `${period} · LOP shown is the payroll calculation (absences + LWP + unresolved missed punches); approved paid leave is never deducted`,
          cols: [{ key: 'employee_code', label: 'Code' }, { key: 'employee', label: 'Employee', width: 22 }, { key: 'department', label: 'Department' }, { key: 'lwp_days', label: 'LWP days', num: true }, { key: 'unauthorized_days', label: 'Unauthorized days', num: true },
            { key: 'day_rate', label: 'Per-day ₹', num: true }, { key: 'lwp_deduction', label: 'LWP deduction ₹', num: true }, { key: 'total_lop_in_payroll', label: 'Total LOP ₹', num: true }, { key: 'requests', label: 'Requests', width: 24 }, { key: 'source', label: 'Source', width: 18 }],
          rows, totals: { lwp_days: r2(rows.reduce((a, r) => a + r.lwp_days, 0)), lwp_deduction: r2(rows.reduce((a, r) => a + r.lwp_deduction, 0)), total_lop_in_payroll: r2(rows.reduce((a, r) => a + r.total_lop_in_payroll, 0)) } };
      }
      case 'pending': {
        const w = this.scope(u, q, p);
        const rows = await this.db.q(`SELECT l.request_no, e.employee_code, ${EMP} employee, d.name department, s.name site, e.staff_category, COALESCE(t.name, l.request_kind) leave_type, l.from_date, l.to_date, l.days,
            l.created_at::date applied_on, (CURRENT_DATE - l.created_at::date) age_days, (SELECT ap.step_index + 1 FROM approval_tasks ap WHERE ap.request_type='leave' AND ap.request_id=l.id AND ap.status='pending' LIMIT 1) level,
            (SELECT string_agg(ap.approver_kind || ' – ' || us.email, ', ') FROM approval_tasks ap JOIN users us ON us.id=ap.approver_user_id WHERE ap.request_type='leave' AND ap.request_id=l.id AND ap.status='pending') waiting_for
          FROM leave_requests l JOIN employees e ON e.id=l.employee_id LEFT JOIN leave_types t ON t.id=l.leave_type_id LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN sites s ON s.id=e.site_id
          WHERE l.status='pending' AND ${w} ORDER BY l.created_at`, p);
        return { title, subtitle: `As on ${istDate()} · ${rows.length} pending`, cols: [{ key: 'request_no', label: 'Request' }, { key: 'employee_code', label: 'Code' }, { key: 'employee', label: 'Employee', width: 20 }, { key: 'department', label: 'Department' }, { key: 'leave_type', label: 'Leave' },
          { key: 'from_date', label: 'From' }, { key: 'to_date', label: 'To' }, { key: 'days', label: 'Days', num: true }, { key: 'applied_on', label: 'Applied' }, { key: 'age_days', label: 'Age (days)', num: true }, { key: 'level', label: 'Level', num: true }, { key: 'waiting_for', label: 'Waiting for', width: 30 }], rows };
      }
      case 'el_carry_forward': {
        const year = Number(q.year || istDate().slice(0, 4)); const prev = year - 1;
        const el = await this.db.one(`SELECT id FROM leave_types WHERE credit_mode='el_accrual' ORDER BY id LIMIT 1`); if (!el) throw new BadRequestException('No Earned Leave type');
        p.push(year, el.id, prev); const w = this.scope(u, q, p);
        const rows = await this.db.q(`SELECT e.id, e.employee_code, ${EMP} employee, d.name department,
            COALESCE((SELECT sum(days) FROM leave_ledger g WHERE g.employee_id=e.id AND g.leave_type_id=$2 AND g.year=$3 AND g.entry_type IN ('opening','carry_forward','grant','adjustment') AND g.days > 0),0) opening_prev,
            COALESCE((SELECT -sum(days) FROM leave_ledger g WHERE g.employee_id=e.id AND g.leave_type_id=$2 AND g.year=$3 AND g.entry_type IN ('debit','reversal')),0) used_prev,
            COALESCE((SELECT sum(days) FROM leave_ledger g WHERE g.employee_id=e.id AND g.leave_type_id=$2 AND g.year=$3 AND g.entry_type='el_accrual'),0) accrued,
            COALESCE((SELECT -sum(days) FROM leave_ledger g WHERE g.employee_id=e.id AND g.leave_type_id=$2 AND g.year=$3 AND g.entry_type='cap_excess'),0) over_cap_lapsed,
            COALESCE((SELECT -sum(days) FROM leave_ledger g WHERE g.employee_id=e.id AND g.leave_type_id=$2 AND g.year=$3 AND g.entry_type='encashment_due'),0) encashment_due,
            COALESCE((SELECT sum(days) FROM leave_ledger g WHERE g.employee_id=e.id AND g.leave_type_id=$2 AND g.year=$1 AND g.entry_type='carry_forward'),0) carried_forward,
            (SELECT (g.note) FROM leave_ledger g WHERE g.employee_id=e.id AND g.leave_type_id=$2 AND g.year=$3 AND g.entry_type='el_accrual' LIMIT 1) basis
          FROM employees e LEFT JOIN departments d ON d.id=e.department_id WHERE e.status <> 'exited' AND ${w} ORDER BY employee`, p);
        const run = await this.db.one('SELECT created_at FROM leave_year_runs WHERE year=$1', [year]);
        return { title, subtitle: `${prev} → ${year} · ${run ? 'year opened ' + String(run.created_at).slice(0, 10) : 'year not opened yet – figures are what has been posted so far (use Year-end preview)'} · maximum accumulation applies`,
          cols: [{ key: 'employee_code', label: 'Code' }, { key: 'employee', label: 'Employee', width: 22 }, { key: 'department', label: 'Department' }, { key: 'opening_prev', label: `Opening ${prev}`, num: true }, { key: 'used_prev', label: `Used ${prev}`, num: true },
            { key: 'accrued', label: `Earned for ${prev}`, num: true }, { key: 'over_cap_lapsed', label: 'Lapsed over cap', num: true }, { key: 'encashment_due', label: 'Encashment due', num: true }, { key: 'carried_forward', label: `Carried to ${year}`, num: true }, { key: 'basis', label: 'Basis', width: 40 }], rows };
      }
      case 'unauthorized': {
        const [from, to] = this.range(q); p.push(from, to); const w = this.scope(u, q, p);
        const rows = await this.db.q(`SELECT a.absence_date, e.employee_code, ${EMP} employee, d.name department, s.name site, a.status, a.explanation, a.hr_note, a.contacted_at, l.request_no
          FROM unauthorized_absences a JOIN employees e ON e.id=a.employee_id LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN sites s ON s.id=e.site_id LEFT JOIN leave_requests l ON l.id=a.leave_request_id
          WHERE a.absence_date BETWEEN $1 AND $2 AND ${w} ORDER BY a.absence_date DESC, employee`, p);
        return { title, subtitle: `${from} to ${to}`, cols: [{ key: 'absence_date', label: 'Date' }, { key: 'employee_code', label: 'Code' }, { key: 'employee', label: 'Employee', width: 22 }, { key: 'department', label: 'Department' }, { key: 'site', label: 'Site' }, { key: 'status', label: 'Status' }, { key: 'explanation', label: 'Explanation', width: 30 }, { key: 'hr_note', label: 'HR note', width: 24 }, { key: 'request_no', label: 'Regularised by' }], rows };
      }
      case 'comp_off': {
        const [from, to] = this.range(q); p.push(from, to); const w = this.scope(u, q, p);
        const rows = await this.db.q(`SELECT x.work_date, e.employee_code, ${EMP} employee, d.name department, x.day_kind, x.days, x.status, x.expires_on, x.days_used, x.days_expired, (x.days - x.days_used - x.days_expired) remaining, x.double_wages_amount, x.reason
          FROM comp_off_earnings x JOIN employees e ON e.id=x.employee_id LEFT JOIN departments d ON d.id=e.department_id WHERE x.work_date BETWEEN $1 AND $2 AND ${w} ORDER BY x.work_date DESC`, p);
        return { title, subtitle: `${from} to ${to}`, cols: [{ key: 'work_date', label: 'Worked on' }, { key: 'employee_code', label: 'Code' }, { key: 'employee', label: 'Employee', width: 22 }, { key: 'day_kind', label: 'Day' }, { key: 'days', label: 'Earned', num: true }, { key: 'status', label: 'Status' },
          { key: 'expires_on', label: 'Expires' }, { key: 'days_used', label: 'Used', num: true }, { key: 'days_expired', label: 'Expired', num: true }, { key: 'remaining', label: 'Balance', num: true }, { key: 'double_wages_amount', label: 'Double wages ₹', num: true }, { key: 'reason', label: 'Reason', width: 26 }], rows };
      }
      case 'wfh': {
        const [from, to] = this.range(q); p.push(from, to); const w = this.scope(u, q, p);
        const reqs = await this.db.q(`SELECT l.*, e.employee_code, ${EMP} employee, d.name department FROM leave_requests l JOIN employees e ON e.id=l.employee_id LEFT JOIN departments d ON d.id=e.department_id
          WHERE l.request_kind='wfh' AND l.status='approved' AND l.from_date <= $2 AND l.to_date >= $1 AND ${w} ORDER BY l.from_date`, p);
        const rows = [];
        for (const l of reqs) {
          const cal = await this.engine.calendar(this.db.pool, l.employee_id, l.from_date < from ? from : l.from_date, l.to_date > to ? to : l.to_date);
          for (const date of cal.working) {
            const att = await this.db.one(`SELECT punch_in_at, punch_out_at, duty_type FROM attendance WHERE employee_id=$1 AND work_date=$2`, [l.employee_id, date]);
            const logs = await this.db.one(`SELECT count(*)::int n, COALESCE(sum(hours),0) h FROM work_logs WHERE employee_id=$1 AND log_date=$2 AND status <> 'draft'`, [l.employee_id, date]);
            rows.push({ date, employee_code: l.employee_code, employee: l.employee, department: l.department, request_no: l.request_no, punched: att?.punch_in_at ? 'Yes' : 'No', duty_type: att?.duty_type ?? '', work_reports: logs?.n ?? 0, hours_reported: Number(logs?.h ?? 0), compliant: att?.punch_in_at && (logs?.n ?? 0) > 0 ? 'Yes' : 'No' });
          }
        }
        return { title, subtitle: `${from} to ${to} · daily work reporting is compulsory on WFH days`, cols: [{ key: 'date', label: 'Date' }, { key: 'employee_code', label: 'Code' }, { key: 'employee', label: 'Employee', width: 22 }, { key: 'department', label: 'Department' }, { key: 'request_no', label: 'Request' },
          { key: 'punched', label: 'Attendance' }, { key: 'work_reports', label: 'Work reports', num: true }, { key: 'hours_reported', label: 'Hours', num: true }, { key: 'compliant', label: 'Compliant' }], rows };
      }
    }
    throw new NotFoundException();
  }

  // ------------------------------------------------------------------ exporters
  private async xlsx(r: Report, lang: DocLang = 'en') {
    const T = (s: string) => dt(lang, s);
    const brand = await this.db.one(`SELECT value->>'company_name' n FROM system_settings WHERE key='branding'`).catch(() => null);
    const wb = new ExcelJS.Workbook(); wb.creator = 'SDI HRMS'; const ws = wb.addWorksheet(r.title.slice(0, 30));
    ws.addRow([brand?.n || 'Shree Deshik Infra']).font = { bold: true, size: 14 };
    ws.addRow([T(r.title)]).font = { bold: true, size: 12 }; ws.addRow([r.subtitle]).font = { italic: true, color: { argb: 'FF555555' } }; ws.addRow([`${T('Generated')} ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`]).font = { size: 9, color: { argb: 'FF888888' } };
    ws.addRow([]);
    const hr = ws.addRow(r.cols.map(c => T(c.label))); hr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    hr.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3A5F' } }; c.alignment = { vertical: 'middle', wrapText: true }; });
    for (const row of r.rows) ws.addRow(r.cols.map(c => { const v = row[c.key]; return v == null ? '' : c.num ? Number(v) : v instanceof Date ? v.toISOString().slice(0, 10) : String(v); }));
    if (r.totals) { const t = ws.addRow(r.cols.map((c, i) => i === 0 ? T('TOTAL') : r.totals![c.key] ?? '')); t.font = { bold: true }; }
    r.cols.forEach((c, i) => { ws.getColumn(i + 1).width = c.width ?? (c.num ? 11 : 15); if (c.num) ws.getColumn(i + 1).numFmt = '#,##0.##'; });
    ws.views = [{ state: 'frozen', ySplit: 6 }]; ws.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6, column: r.cols.length } };
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
  private pdf(r: Report, lang: DocLang = 'en'): Promise<Buffer> {
    const T = (s: string) => dt(lang, s);
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', layout: r.cols.length > 7 ? 'landscape' : 'portrait', margin: 28 }); const chunks: Buffer[] = [];
      doc.on('data', c => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
      const F = pdfFonts(doc, lang); const S = (t: string) => F.unicode ? t : safe(t);
      const W = doc.page.width - 56; const weights = r.cols.map(c => c.width ?? (c.num ? 8 : 12)); const tw = weights.reduce((a, b) => a + b, 0); const widths = weights.map(w => (w / tw) * W);
      const fs = r.cols.length > 11 ? 6.5 : r.cols.length > 8 ? 7.5 : 8.5;
      const header = () => {
        doc.font(F.B).fontSize(13).fillColor('#1f3a5f').text('Shree Deshik Infra', 28, 28); doc.fontSize(11).fillColor('#000').text(S(T(r.title)));
        doc.font(F.R).fontSize(8).fillColor('#555').text(S(r.subtitle), { width: W }); doc.fontSize(7).fillColor('#888').text(`${T('Generated')} ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} | SDI HRMS`); doc.moveDown(0.4);
        row(r.cols.map(c => S(T(c.label))), true);
      };
      const row = (cells: string[], head = false) => {
        const h = Math.max(14, ...cells.map((t, i) => doc.font(head ? F.B : F.R).fontSize(fs).heightOfString(t, { width: widths[i] - 4 }) + 5));
        if (doc.y + h > doc.page.height - 36) { doc.addPage(); header(); }
        const y = doc.y; let x = 28;
        if (head) doc.rect(28, y, W, h).fill('#1f3a5f'); else doc.rect(28, y, W, h).strokeColor('#e3e6ea').lineWidth(0.5).stroke();
        cells.forEach((t, i) => { doc.font(head ? F.B : F.R).fontSize(fs).fillColor(head ? '#fff' : '#111').text(t, x + 2, y + 3, { width: widths[i] - 4, align: !head && r.cols[i].num ? 'right' : 'left' }); x += widths[i]; });
        doc.x = 28; doc.y = y + h;
      };
      header();
      const fmt = (c: Col, v: any) => v == null || v === '' ? '' : c.num ? String(Math.round(Number(v) * 100) / 100) : v instanceof Date ? v.toISOString().slice(0, 10) : S(String(v));
      if (!r.rows.length) doc.font(F.R).fontSize(9).fillColor('#555').text(T('No records for the selected filters.'), 28, doc.y + 6);
      for (const x of r.rows) row(r.cols.map(c => fmt(c, x[c.key])));
      if (r.totals) row(r.cols.map((c, i) => i === 0 ? T('TOTAL') : r.totals![c.key] != null ? String(r.totals![c.key]) : ''), false);
      doc.end();
    });
  }
}
