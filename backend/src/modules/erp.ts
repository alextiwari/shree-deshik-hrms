import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Put, Query } from '@nestjs/common';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { istDate } from './calc';
import { AccCore } from './accounts';

/**
 * ERP glue: executive dashboard (real data across HR, sales, loans, construction, purchase, accounts), project archive / restore,
 * sales targets & incentives, booking refunds and a document expiry centre.
 */
const r2 = (n: any) => Math.round(Number(n || 0) * 100) / 100;
const month1 = (m?: string) => { const t = /^\d{4}-\d{2}$/.test(m ?? '') ? m! : istDate().slice(0, 7); return `${t}-01`; };

@Controller()
export class ErpController {
  constructor(private db: Db, private audit: Audit, private notify: Notify, private acc: AccCore) {}

  // ---------------------------------------------------------------- executive dashboard
  @Get('erp/dashboard') async dashboard(@Query() q: any, @User() u: AuthUser) {
    if (!can(u, 'reports.read') && !can(u, 'accounts.read')) throw new ForbiddenException();
    await this.acc.sync().catch(() => null);
    const t = istDate(); const from = /^\d{4}-\d{2}-\d{2}$/.test(q?.from ?? '') ? q.from : `${t.slice(0, 7)}-01`, to = /^\d{4}-\d{2}-\d{2}$/.test(q?.to ?? '') ? q.to : t;
    const pid = Number(q?.project_id) || null; const P = (col: string) => pid ? `AND ${col} = ${pid}` : '';
    const one = (sql: string, p: any[] = []) => this.db.one(sql, p);
    const [projects, units, sales, coll, leads, people, loans, con, purchase, stock, expense, approvals] = await Promise.all([
      one(`SELECT count(*)::int total, count(*) FILTER (WHERE status='active' AND archived_at IS NULL)::int active, count(*) FILTER (WHERE archived_at IS NOT NULL)::int archived FROM projects WHERE true ${P('id')}`),
      one(`SELECT count(*)::int total, count(*) FILTER (WHERE status='available')::int available, count(*) FILTER (WHERE status='hold')::int hold, count(*) FILTER (WHERE status='booked')::int booked,
             count(*) FILTER (WHERE status='sold')::int sold, count(*) FILTER (WHERE status='blocked')::int blocked FROM crm_units x WHERE true ${P('x.project_id')}`),
      one(`SELECT count(*)::int bookings, COALESCE(sum(b.price-b.discount),0)::float value, count(DISTINCT b.phone)::int customers,
             count(*) FILTER (WHERE b.booked_on BETWEEN $1 AND $2)::int period_bookings, COALESCE(sum(b.price-b.discount) FILTER (WHERE b.booked_on BETWEEN $1 AND $2),0)::float period_value
           FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id WHERE b.status='active' ${P('x.project_id')}`, [from, to]),
      one(`SELECT COALESCE(sum(r.amount),0)::float total, COALESCE(sum(r.amount) FILTER (WHERE r.paid_on BETWEEN $1 AND $2),0)::float period FROM crm_receipts r JOIN crm_bookings b ON b.id=r.booking_id JOIN crm_units x ON x.id=b.unit_id WHERE b.status='active' AND r.verified_at IS NOT NULL ${P('x.project_id')}`, [from, to]),
      one(`SELECT count(*)::int total, count(*) FILTER (WHERE (created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $1 AND $2)::int period, count(*) FILTER (WHERE status NOT IN ('booked','lost'))::int open,
             count(*) FILTER (WHERE status NOT IN ('booked','lost') AND next_followup_at < now())::int overdue FROM crm_leads WHERE true ${P('project_id')}`, [from, to]),
      one(`SELECT (SELECT count(*)::int FROM employees WHERE status='active') employees, (SELECT count(DISTINCT employee_id)::int FROM attendance WHERE work_date=$1 AND punch_in_at IS NOT NULL) present_today`, [t]),
      one(`SELECT count(*)::int files, count(*) FILTER (WHERE f.closed_at IS NULL)::int active,
             COALESCE((SELECT sum(a.sanctioned_amount) FROM loan_apps a JOIN loan_files lf ON lf.id=a.file_id WHERE a.status='sanctioned' ${P('lf.project_id')}),0)::float sanctioned,
             COALESCE((SELECT sum(d.disbursed_amount) FROM loan_disbursements d JOIN loan_apps a ON a.id=d.app_id JOIN loan_files lf ON lf.id=a.file_id WHERE true ${P('lf.project_id')}),0)::float disbursed,
             (SELECT count(*)::int FROM loan_apps a JOIN loan_files lf ON lf.id=a.file_id WHERE a.status='sanctioned' ${P('lf.project_id')}) sanctions
           FROM loan_files f WHERE true ${P('f.project_id')}`),
      one(`SELECT COALESCE(round(avg(progress_pct)),0)::int avg_progress, (SELECT count(*)::int FROM con_stages s WHERE s.status <> 'done' AND s.planned_end < CURRENT_DATE ${P('s.project_id')}) delayed_stages,
             (SELECT count(*)::int FROM con_issues i WHERE i.status IN ('open','in_progress') AND i.severity IN ('high','critical') ${P('i.project_id')}) critical_issues FROM projects WHERE archived_at IS NULL ${P('id')}`),
      one(`SELECT COALESCE(sum(amount + gst_amount) FILTER (WHERE bill_date BETWEEN $1 AND $2),0)::float period, COALESCE(sum(amount + gst_amount - tds_amount - paid),0)::float unpaid FROM supplier_bills WHERE true ${P('project_id')}`, [from, to]),
      one(`WITH rate AS (SELECT material_id, sum(amount) / NULLIF(sum(quantity),0) r FROM material_movements WHERE kind='in' AND amount > 0 AND status <> 'cancelled' GROUP BY material_id)
           SELECT COALESCE(sum(GREATEST(ms.qty,0) * COALESCE(rate.r,0)),0)::float value, count(*) FILTER (WHERE ms.qty < m.min_stock)::int low FROM material_stock ms JOIN materials m ON m.id=ms.material_id LEFT JOIN rate ON rate.material_id=ms.material_id
           ${pid ? `JOIN sites s ON s.id=ms.site_id WHERE s.project_id=${pid}` : ''}`),
      one(`SELECT COALESCE(sum(CASE WHEN a.type='expense' THEN l.debit - l.credit END),0)::float expense, COALESCE(sum(CASE WHEN a.type='income' THEN l.credit - l.debit END),0)::float income
           FROM acc_lines l JOIN acc_vouchers v ON v.id=l.voucher_id JOIN acc_accounts a ON a.id=l.account_id WHERE v.vdate BETWEEN $1 AND $2 ${P('l.project_id')}`, [from, to]),
      one(`SELECT count(*)::int pending FROM approval_tasks WHERE status='pending'`),
    ]);
    const outstanding = r2(Number(sales?.value) - Number(coll?.total));
    const profit = await this.db.q(`SELECT p.id, p.name, COALESCE(sum(CASE WHEN a.type='income' THEN l.credit - l.debit END),0)::float income, COALESCE(sum(CASE WHEN a.type='expense' THEN l.debit - l.credit END),0)::float expense
      FROM projects p LEFT JOIN acc_lines l ON l.project_id=p.id LEFT JOIN acc_accounts a ON a.id=l.account_id WHERE p.archived_at IS NULL ${P('p.id')} GROUP BY p.id ORDER BY p.name`);
    for (const r of profit) r.profit = r2(r.income - r.expense);
    const trend = await this.db.q(`SELECT to_char(m, 'Mon YY') label, (SELECT COALESCE(sum(b.price-b.discount),0)::float FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id WHERE b.status='active' AND date_trunc('month', b.booked_on)=m ${P('x.project_id')}) sales,
        (SELECT COALESCE(sum(r.amount),0)::float FROM crm_receipts r JOIN crm_bookings b ON b.id=r.booking_id JOIN crm_units x ON x.id=b.unit_id WHERE r.verified_at IS NOT NULL AND date_trunc('month', r.paid_on)=m ${P('x.project_id')}) collections
      FROM generate_series(date_trunc('month', CURRENT_DATE) - interval '5 months', date_trunc('month', CURRENT_DATE), interval '1 month') m`);
    const alerts: { level: string; text: string; link: string }[] = [];
    const dueCnt = await one(`SELECT count(*)::int n, COALESCE(sum(due - got),0)::float amt FROM (SELECT b.id, (SELECT COALESCE(sum(s.amount),0) FROM crm_booking_schedule s WHERE s.booking_id=b.id AND s.due_date < CURRENT_DATE) due,
        (SELECT COALESCE(sum(r.amount),0) FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NOT NULL) got FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id WHERE b.status='active' ${P('x.project_id')}) z WHERE due > got + 1`).catch(() => null);
    if (dueCnt?.n) alerts.push({ level: 'high', text: `${dueCnt.n} buyers have overdue instalments (₹${Math.round(dueCnt.amt).toLocaleString('en-IN')})`, link: '/crm/dues' });
    if (con?.delayed_stages) alerts.push({ level: 'high', text: `${con.delayed_stages} construction stages are late`, link: '/construction' });
    if (con?.critical_issues) alerts.push({ level: 'high', text: `${con.critical_issues} high / critical site issues open`, link: '/construction' });
    if (stock?.low) alerts.push({ level: 'medium', text: `${stock.low} materials below minimum stock`, link: '/materials' });
    if (leads?.overdue) alerts.push({ level: 'medium', text: `${leads.overdue} lead follow-ups missed`, link: '/crm' });
    if (approvals?.pending) alerts.push({ level: 'medium', text: `${approvals.pending} approvals waiting`, link: '/approvals' });
    const exp = await one(`SELECT count(*)::int n FROM project_documents WHERE expires_on IS NOT NULL AND expires_on <= CURRENT_DATE + 30`).catch(() => null);
    if (exp?.n) alerts.push({ level: 'medium', text: `${exp.n} project documents expire within 30 days`, link: '/documents' });
    return { from, to, project_id: pid, projects, units, sales, collections: coll, outstanding, leads, people, loans, construction: con, purchase, stock, accounts: { ...expense, net: r2(Number(expense?.income) - Number(expense?.expense)) }, approvals, profit, trend, alerts };
  }

  // ---------------------------------------------------------------- project archive / restore (never deleted)
  @Get('erp/projects') async projects(@Query('archived') a: string, @User() u: AuthUser) {
    if (!can(u, 'org.manage') && !can(u, 'crm.inventory') && !can(u, 'construction.view') && !can(u, 'reports.read')) throw new ForbiddenException();
    return this.db.q(`SELECT p.id, p.name, p.code, p.status, p.crm_type, p.location, p.rera_no, p.start_date, p.end_date, p.budget::float, p.progress_pct, p.archived_at, p.for_sale, p.total_units_planned, p.logo_file_id,
        (SELECT count(*)::int FROM crm_units x WHERE x.project_id=p.id) units, (SELECT count(*)::int FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id WHERE x.project_id=p.id AND b.status='active') bookings,
        COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), '') manager FROM projects p LEFT JOIN employees e ON e.id=p.manager_employee_id WHERE ${a === '1' ? 'p.archived_at IS NOT NULL' : a === 'all' ? 'true' : 'p.archived_at IS NULL'} ORDER BY p.name`);
  }
  @Perm('org.manage') @Post('erp/projects/:id/archive') async archive(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b ?? {}, { reason: 'text' }); const p = await this.db.one('SELECT * FROM projects WHERE id=$1', [idParam(id)]); if (!p) throw new NotFoundException('Project not found');
    if (p.archived_at) throw new BadRequestException('Already archived');
    const open = await this.db.one(`SELECT (SELECT count(*)::int FROM crm_units WHERE project_id=$1 AND status='hold') holds, (SELECT count(*)::int FROM con_work_orders WHERE project_id=$1 AND status IN ('approved','in_progress')) wos`, [p.id]);
    if (open?.holds) throw new BadRequestException(`${open.holds} units are on hold – release or book them first`);
    if (open?.wos) throw new BadRequestException(`${open.wos} work orders are still running – complete or cancel them first`);
    const r = await this.db.one(`UPDATE projects SET archived_at=now(), for_sale=false WHERE id=$1 RETURNING *`, [p.id]);
    await this.audit.log(u, 'archive', 'projects', p.id, p, { ...r, reason: d.reason }); return r;
  }
  @Perm('org.manage') @Post('erp/projects/:id/restore') async restore(@Param('id') id: string, @User() u: AuthUser) {
    const p = await this.db.one('SELECT * FROM projects WHERE id=$1', [idParam(id)]); if (!p) throw new NotFoundException('Project not found'); if (!p.archived_at) throw new BadRequestException('This project is not archived');
    const r = await this.db.one('UPDATE projects SET archived_at=NULL WHERE id=$1 RETURNING *', [p.id]); await this.audit.log(u, 'restore', 'projects', p.id, p, r); return r;
  }

  // ---------------------------------------------------------------- sales targets & incentives
  private async achieved(m: string, userId: number | null, projectId: number | null) {
    const p: any[] = [m]; let uw = '', pw = '';
    if (userId) { p.push(userId); uw = `$${p.length}`; } if (projectId) { p.push(projectId); pw = `$${p.length}`; }
    return this.db.one(`SELECT
      (SELECT count(*)::int FROM crm_leads l WHERE date_trunc('month', l.created_at AT TIME ZONE 'Asia/Kolkata') = $1::date ${uw ? `AND l.owner_user_id=${uw}` : ''} ${pw ? `AND l.project_id=${pw}` : ''}) leads,
      (SELECT count(*)::int FROM crm_visits v WHERE v.status <> 'scheduled' AND date_trunc('month', v.visit_at AT TIME ZONE 'Asia/Kolkata') = $1::date ${uw ? `AND v.by_user=${uw}` : ''} ${pw ? `AND v.project_id=${pw}` : ''}) visits,
      (SELECT count(*)::int FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id WHERE b.status='active' AND date_trunc('month', b.booked_on) = $1::date ${uw ? `AND b.owner_user_id=${uw}` : ''} ${pw ? `AND x.project_id=${pw}` : ''}) bookings,
      (SELECT COALESCE(sum(b.price-b.discount),0)::float FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id WHERE b.status='active' AND date_trunc('month', b.booked_on) = $1::date ${uw ? `AND b.owner_user_id=${uw}` : ''} ${pw ? `AND x.project_id=${pw}` : ''}) value`, p);
  }
  @Get('sales/targets') async targets(@Query('month') mo: string, @User() u: AuthUser) {
    const all = can(u, 'sales.targets') || can(u, 'crm.leads.all') || can(u, 'reports.read'); if (!all && !can(u, 'crm.leads.own')) throw new ForbiddenException();
    const m = month1(mo);
    const rows = await this.db.q(`SELECT t.*, t.value::float, t.incentive_pct::float, p.name project, COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), us.email) person FROM crm_targets t LEFT JOIN projects p ON p.id=t.project_id
      LEFT JOIN users us ON us.id=t.user_id LEFT JOIN employees e ON e.id=us.employee_id WHERE t.month=$1 ${all ? '' : 'AND t.user_id=$2'} ORDER BY t.user_id NULLS FIRST, p.name NULLS FIRST`, all ? [m] : [m, u.userId]);
    for (const t of rows) {
      const a = await this.achieved(m, t.user_id, t.project_id); t.achieved = a;
      const pct = (x: number, y: number) => y > 0 ? Math.round(x * 100 / y) : null;
      t.progress = { leads: pct(a.leads, t.leads), visits: pct(a.visits, t.visits), bookings: pct(a.bookings, t.bookings), value: pct(a.value, t.value) };
      // incentive earned only when the value (or, without a value target, the booking count) target is reached
      const hit = t.value > 0 ? a.value >= t.value : t.bookings > 0 ? a.bookings >= t.bookings : a.value > 0;
      t.target_met = hit; t.incentive = hit ? r2(a.value * t.incentive_pct / 100) : 0;
    }
    return { month: m.slice(0, 7), rows };
  }
  @Perm('sales.targets') @Put('sales/targets') async saveTargets(@Body() b: any, @User() u: AuthUser) {
    const m = month1(b?.month); if (!Array.isArray(b?.rows) || b.rows.length > 300) throw new BadRequestException('Send the target rows');
    const rows = b.rows.map((r: any) => pick(r, { user_id: 'int', project_id: 'int', leads: { type: 'int', min: 0, max: 100000 }, visits: { type: 'int', min: 0, max: 100000 }, bookings: { type: 'int', min: 0, max: 10000 }, value: { type: 'money', min: 0 }, incentive_pct: { type: 'number', min: 0, max: 10 } }));
    const keys = new Set<string>(); for (const r of rows) { const k = `${r.user_id ?? 0}-${r.project_id ?? 0}`; if (keys.has(k)) throw new BadRequestException('The same person / project is written twice'); keys.add(k); }
    const old = await this.db.q('SELECT * FROM crm_targets WHERE month=$1', [m]);
    await this.db.tx(async c => { await c.query('DELETE FROM crm_targets WHERE month=$1', [m]);
      for (const r of rows) await c.query('INSERT INTO crm_targets(month, user_id, project_id, leads, visits, bookings, value, incentive_pct, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [m, r.user_id ?? null, r.project_id ?? null, r.leads ?? 0, r.visits ?? 0, r.bookings ?? 0, r.value ?? 0, r.incentive_pct ?? 0, u.userId]); });
    await this.audit.log(u, 'update', 'crm_targets', null, old, rows); return this.targets(m.slice(0, 7), u);
  }

  // ---------------------------------------------------------------- refunds on cancelled bookings
  @Perm('crm.receipts') @Get('crm/bookings/:id/refunds') refunds(@Param('id') id: string) { return this.db.q('SELECT f.*, f.amount::float FROM crm_refunds f WHERE booking_id=$1 ORDER BY paid_on', [idParam(id)]); }
  @Perm('crm.receipts') @Post('crm/bookings/:id/refunds') async refund(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { amount: { type: 'money', required: true, min: 1 }, paid_on: 'date', mode: { type: 'string', required: true, enum: ['RTGS', 'NEFT', 'UPI', 'Cheque', 'Cash', 'DD'] }, reference: 'string', reason: { type: 'text', required: true } });
    const bk = await this.db.one(`SELECT b.*, COALESCE((SELECT sum(amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NOT NULL),0)::float received, COALESCE((SELECT sum(amount) FROM crm_refunds f WHERE f.booking_id=b.id),0)::float refunded FROM crm_bookings b WHERE b.id=$1`, [idParam(id)]);
    if (!bk) throw new NotFoundException('Booking not found'); if (bk.status !== 'cancelled') throw new BadRequestException('Cancel the booking first – refunds are only for cancelled bookings');
    if (d.amount > bk.received - bk.refunded + 0.005) throw new BadRequestException(`Only ₹${r2(bk.received - bk.refunded)} was received and not yet refunded`);
    if (d.mode !== 'Cash' && !d.reference) throw new BadRequestException('Write the UTR / cheque number');
    const r = await this.db.one('INSERT INTO crm_refunds(booking_id, amount, paid_on, mode, reference, reason, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [bk.id, d.amount, d.paid_on ?? istDate(), d.mode, d.reference ?? null, d.reason, u.userId]);
    await this.db.q(`INSERT INTO crm_activities(lead_id, kind, text, by_user) SELECT lead_id, 'note', $2, $3 FROM crm_bookings WHERE id=$1 AND lead_id IS NOT NULL`, [bk.id, `Refund ₹${d.amount} (${d.mode}) – ${d.reason}`, u.userId]).catch(() => null);
    await this.audit.log(u, 'create', 'crm_refunds', r.id, null, r); return r;
  }

  // ---------------------------------------------------------------- document centre with expiry
  @Get('erp/documents') async documents(@Query() q: any, @User() u: AuthUser) {
    if (!can(u, 'construction.view') && !can(u, 'org.manage') && !can(u, 'hr.lifecycle') && !can(u, 'reports.read')) throw new ForbiddenException();
    const p: any[] = []; const w: string[] = [];
    if (Number(q?.project_id)) { p.push(Number(q.project_id)); w.push(`d.project_id=$${p.length}`); }
    if (q?.q) { p.push(`%${String(q.q).slice(0, 60)}%`); w.push(`d.title ILIKE $${p.length}`); }
    if (q?.expiring) w.push('d.expires_on IS NOT NULL AND d.expires_on <= CURRENT_DATE + 30');
    const project = await this.db.q(`SELECT 'project' area, d.id, d.title, d.category, d.version, d.expires_on, d.file_id, d.created_at, p.name project,
        (SELECT count(*)::int FROM project_documents o WHERE o.project_id IS NOT DISTINCT FROM d.project_id AND lower(o.title)=lower(d.title)) versions
      FROM project_documents d LEFT JOIN projects p ON p.id=d.project_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY d.expires_on NULLS LAST, d.created_at DESC LIMIT 500`, p);
    const employee = can(u, 'hr.lifecycle') ? await this.db.q(`SELECT 'employee' area, d.id, d.doc_type title, d.expiry_date expires_on, e.first_name || ' ' || COALESCE(e.last_name,'') person FROM employee_documents d JOIN employees e ON e.id=d.employee_id
        WHERE d.expiry_date IS NOT NULL ${q?.expiring ? 'AND d.expiry_date <= CURRENT_DATE + 30' : ''} ORDER BY d.expiry_date LIMIT 300`).catch(() => []) : [];
    return { project, employee };
  }
  @Perm('org.manage') @Post('erp/documents/:id/expiry') async setExpiry(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { expires_on: 'date' }); const r = await this.db.one('UPDATE project_documents SET expires_on=$2 WHERE id=$1 RETURNING *', [idParam(id), b?.expires_on === null ? null : d.expires_on ?? null]);
    if (!r) throw new NotFoundException('Document not found'); await this.audit.log(u, 'update', 'project_documents', r.id, null, { expires_on: r.expires_on }); return r;
  }
}
