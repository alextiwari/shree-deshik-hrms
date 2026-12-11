import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Param, Patch, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Files } from '../core/files';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { istDate } from './calc';
import { ensureOutsideLogin, loginText } from './crm-lib';
import { config } from '../core/config';

/**
 * Construction management & project cost control.
 *  • Stages per project (weight, planned / actual dates, % done) → weighted project progress (also shown to buyers).
 *  • Work orders to contractors with GST, retention and TDS; RA (running account) bills checked against the work order; payments in Operations.
 *  • Daily progress reports with photos; issues / defects / snags / inspections / pending work with owner and due date.
 *  • Budget lines per project vs actual cost (supplier bills, contractor RA bills, labour, staff expenses, commission, manual expenses) + material consumption value.
 *  • Delay alerts (stages and work orders past their planned end).
 *  • Vendor / contractor portal: own purchase orders, bills, payments, work orders; contractors can submit RA bills.
 */
const CATS = ['land', 'approvals', 'material', 'labour', 'contract', 'overheads', 'marketing', 'finance', 'other'];
const r2 = (n: any) => Math.round(Number(n || 0) * 100) / 100;
const bossIds = (db: Db) => db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND r.key = ANY('{super_admin,admin,founder,director}'::text[])`).then(r => r.map((x: any) => x.id as number));

@Injectable()
export class ConDaily implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Construction'); private timer: any;
  constructor(private db: Db, private notify: Notify) {}
  onModuleInit() { if (process.env.NODE_ENV !== 'test') this.timer = setInterval(() => this.tick().catch(e => this.log.warn(String(e))), 60 * 60000); }
  onModuleDestroy() { clearInterval(this.timer); }
  /** Once a week per late stage: tell the bosses and the project manager. */
  async tick() {
    const late = await this.db.q(`SELECT s.id, s.name, s.planned_end, s.progress_pct, p.name project, p.manager_employee_id FROM con_stages s JOIN projects p ON p.id=s.project_id
      WHERE p.archived_at IS NULL AND s.status <> 'done' AND s.planned_end < CURRENT_DATE AND (s.delay_alerted_on IS NULL OR s.delay_alerted_on <= CURRENT_DATE - 7)`);
    if (!late.length) return 0; const boss = await bossIds(this.db);
    for (const s of late) {
      const pm = s.manager_employee_id ? (await this.db.q('SELECT id FROM users WHERE employee_id=$1 AND is_active', [s.manager_employee_id])).map((x: any) => x.id) : [];
      await this.notify.send([...new Set([...boss, ...pm])], `⏰ Construction delay: ${s.project}`, `${s.name} should have finished on ${String(s.planned_end instanceof Date ? s.planned_end.toISOString() : s.planned_end).slice(0, 10)} – now ${s.progress_pct}% done.`, 'construction', { type: 'con_stage', id: s.id });
      await this.db.q('UPDATE con_stages SET delay_alerted_on=CURRENT_DATE WHERE id=$1', [s.id]);
    }
    return late.length;
  }
}

@Controller()
export class ConstructionController {
  constructor(private db: Db, private audit: Audit, private files: Files, private notify: Notify, private daily: ConDaily) {}
  private view(u: AuthUser) { if (!can(u, 'construction.view') && !can(u, 'construction.manage')) throw new ForbiddenException(); }
  private async project(id: any) { const p = await this.db.one('SELECT * FROM projects WHERE id=$1', [Number(id)]); if (!p) throw new NotFoundException('Project not found'); return p; }
  private async no(prefix: string, table: string, col: string) { const n = (await this.db.one(`SELECT count(*)::int + 1 n FROM ${table}`)).n; for (let i = n; ; i++) { const v = `${prefix}-${String(i).padStart(4, '0')}`; if (!(await this.db.one(`SELECT 1 FROM ${table} WHERE ${col}=$1`, [v]))) return v; } }
  /** Weighted % of all stages → projects.progress_pct (buyers see it in their app). */
  private async rollup(projectId: number) {
    const r = await this.db.one('SELECT CASE WHEN sum(weight) > 0 THEN round(sum(weight * progress_pct) / sum(weight))::int ELSE NULL END pct FROM con_stages WHERE project_id=$1', [projectId]);
    if (r?.pct != null) await this.db.q('UPDATE projects SET progress_pct=$2 WHERE id=$1', [projectId, r.pct]); return r?.pct ?? null;
  }

  @Post('con/files') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 15 << 20 } }))
  upload(@UploadedFile() file: any, @User() u: AuthUser) { if (!can(u, 'construction.manage') && !can(u, 'vendor.portal') && !can(u, 'purchase.manage')) throw new ForbiddenException(); return this.files.save(file, 'construction', null, u); }

  // ---------------------------------------------------------------- overview
  @Get('con/overview') async overview(@User() u: AuthUser) {
    this.view(u); await this.daily.tick().catch(() => 0);
    return this.db.q(`SELECT p.id, p.name, p.code, p.status, p.progress_pct, p.start_date, p.end_date, p.budget::float, p.archived_at, p.location,
        (SELECT count(*)::int FROM con_stages s WHERE s.project_id=p.id) stages, (SELECT count(*)::int FROM con_stages s WHERE s.project_id=p.id AND s.status <> 'done' AND s.planned_end < CURRENT_DATE) delayed,
        (SELECT count(*)::int FROM con_issues i WHERE i.project_id=p.id AND i.status IN ('open','in_progress')) open_issues,
        (SELECT count(*)::int FROM con_work_orders w WHERE w.project_id=p.id AND w.status IN ('approved','in_progress')) active_wos,
        (SELECT max(report_date) FROM con_dpr d WHERE d.project_id=p.id) last_dpr,
        COALESCE((SELECT sum(amount) FROM proj_budget_lines b WHERE b.project_id=p.id),0)::float budget_lines
      FROM projects p WHERE p.archived_at IS NULL ORDER BY p.name`);
  }
  @Get('con/projects/:id') async projectDetail(@Param('id') id: string, @User() u: AuthUser) {
    this.view(u); const p = await this.project(idParam(id));
    const [stages, wos, issues, dpr, cost] = await Promise.all([this.stages(String(p.id), u), this.workOrders({ project_id: p.id }, u), this.issues({ project_id: p.id, open: '1' }, u), this.dprList({ project_id: p.id }, u), this.budget(String(p.id), u)]);
    return { project: p, stages, work_orders: wos, issues, dpr: dpr.slice(0, 30), cost };
  }

  // ---------------------------------------------------------------- stages
  @Get('con/projects/:id/stages') async stages(@Param('id') id: string, @User() u: AuthUser) {
    this.view(u); return this.db.q(`SELECT s.*, s.weight::float, s.budget::float, (s.status <> 'done' AND s.planned_end < CURRENT_DATE) delayed,
      (SELECT count(*)::int FROM con_issues i WHERE i.stage_id=s.id AND i.status IN ('open','in_progress')) open_issues FROM con_stages s WHERE s.project_id=$1 ORDER BY s.seq, s.id`, [idParam(id)]);
  }
  @Perm('construction.manage') @Post('con/projects/:id/stages/seed') async seed(@Param('id') id: string, @User() u: AuthUser) {
    const p = await this.project(idParam(id)); const st = (await this.db.one(`SELECT value->'stages' s FROM system_settings WHERE key='site_checklists'`))?.s ?? [];
    const names: string[] = Array.isArray(st) && st.length ? st : ['Foundation', 'Plinth', 'Structure / slabs', 'Brick work', 'Plaster', 'Plumbing & electrical', 'Flooring', 'Finishing & painting', 'Handover'];
    let added = 0; for (const [i, n] of names.entries()) { const r = await this.db.q('INSERT INTO con_stages(project_id, name, seq) VALUES ($1,$2,$3) ON CONFLICT (project_id, name) DO NOTHING RETURNING id', [p.id, String(n).slice(0, 80), i + 1]); added += r.length; }
    await this.audit.log(u, 'seed', 'con_stages', p.id, null, { added }); return { added };
  }
  @Perm('construction.manage') @Post('con/stages') async addStage(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { project_id: { type: 'int', required: true }, name: { type: 'string', required: true, max: 80 }, seq: { type: 'int', min: 1, max: 500 }, weight: { type: 'number', min: 0.1, max: 100 }, planned_start: 'date', planned_end: 'date', budget: { type: 'money', min: 0 } });
    await this.project(d.project_id); if (d.planned_start && d.planned_end && d.planned_end < d.planned_start) throw new BadRequestException('Planned end is before the start');
    if (await this.db.one('SELECT 1 FROM con_stages WHERE project_id=$1 AND lower(name)=lower($2)', [d.project_id, d.name])) throw new BadRequestException('This stage already exists in the project');
    const seq = d.seq ?? Number((await this.db.one('SELECT COALESCE(max(seq),0)+1 n FROM con_stages WHERE project_id=$1', [d.project_id]))?.n ?? 1);
    const r = await this.db.one('INSERT INTO con_stages(project_id, name, seq, weight, planned_start, planned_end, budget) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [d.project_id, d.name, seq, d.weight ?? 1, d.planned_start ?? null, d.planned_end ?? null, d.budget ?? null]);
    await this.audit.log(u, 'create', 'con_stages', r.id, null, r); return r;
  }
  @Perm('construction.manage') @Patch('con/stages/:id') async editStage(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { name: { type: 'string', max: 80 }, seq: { type: 'int', min: 1, max: 500 }, weight: { type: 'number', min: 0.1, max: 100 }, planned_start: 'date', planned_end: 'date', actual_start: 'date', actual_end: 'date', progress_pct: { type: 'int', min: 0, max: 100 }, status: { type: 'string', enum: ['planned', 'in_progress', 'done', 'on_hold'] }, budget: { type: 'money', min: 0 } }, true);
    const s = await this.db.one('SELECT * FROM con_stages WHERE id=$1', [idParam(id)]); if (!s) throw new NotFoundException('Stage not found');
    if (d.progress_pct === 100 && !d.status) d.status = 'done'; if (d.status === 'done') { d.progress_pct = 100; d.actual_end = d.actual_end ?? istDate(); }
    if (d.progress_pct != null && d.progress_pct > 0 && d.progress_pct < 100 && !d.status && s.status === 'planned') d.status = 'in_progress';
    if (d.status === 'in_progress' && !s.actual_start && !d.actual_start) d.actual_start = istDate();
    const k = Object.keys(d); if (!k.length) return s;
    const r = await this.db.one(`UPDATE con_stages SET ${k.map((x, i) => `${x}=$${i + 2}`).join(',')} WHERE id=$1 RETURNING *`, [s.id, ...k.map(x => d[x])]);
    const pct = await this.rollup(s.project_id);
    if (d.progress_pct != null && d.progress_pct !== s.progress_pct) await this.db.q('INSERT INTO project_progress(project_id, stage, percent, note, updated_by) VALUES ($1,$2,$3,$4,$5)', [s.project_id, r.name, r.progress_pct, `Project now ${pct ?? '–'}%`, u.userId]);
    await this.audit.log(u, 'update', 'con_stages', s.id, s, r); return { ...r, project_progress: pct };
  }

  // ---------------------------------------------------------------- work orders & RA bills
  @Get('con/work-orders') async workOrders(@Query() q: any, @User() u: AuthUser) {
    if (!can(u, 'construction.view') && !can(u, 'construction.manage') && !can(u, 'purchase.manage') && !can(u, 'accounts.read')) throw new ForbiddenException();
    const p: any[] = []; const w: string[] = []; if (Number(q?.project_id)) { p.push(Number(q.project_id)); w.push(`w.project_id=$${p.length}`); } if (q?.status) { p.push(String(q.status)); w.push(`w.status=$${p.length}`); }
    if (Number(q?.contractor_id)) { p.push(Number(q.contractor_id)); w.push(`w.contractor_id=$${p.length}`); }
    return this.db.q(`SELECT w.*, w.amount::float, w.retention_pct::float, w.tds_pct::float, w.gst_pct::float, w.advance::float, c.name contractor, c.phone contractor_phone, p.name project, s.name stage,
        COALESCE((SELECT sum(work_value) FROM con_ra_bills b WHERE b.work_order_id=w.id AND b.status IN ('approved','paid')),0)::float billed,
        COALESCE((SELECT sum(paid_amount) FROM con_ra_bills b WHERE b.work_order_id=w.id),0)::float paid,
        COALESCE((SELECT sum(retention_amount) FROM con_ra_bills b WHERE b.work_order_id=w.id AND b.status IN ('approved','paid')),0)::float retention_held,
        (SELECT count(*)::int FROM con_ra_bills b WHERE b.work_order_id=w.id AND b.status='submitted') pending_bills
      FROM con_work_orders w JOIN contractors c ON c.id=w.contractor_id JOIN projects p ON p.id=w.project_id LEFT JOIN con_stages s ON s.id=w.stage_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY w.id DESC LIMIT 500`, p);
  }
  @Perm('construction.manage') @Post('con/work-orders') async addWo(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { project_id: { type: 'int', required: true }, stage_id: 'int', contractor_id: { type: 'int', required: true }, title: { type: 'string', required: true, max: 160 }, scope: 'text', amount: { type: 'money', required: true, min: 1 },
      gst_pct: { type: 'number', min: 0, max: 28 }, retention_pct: { type: 'number', min: 0, max: 20 }, tds_pct: { type: 'number', min: 0, max: 10 }, advance: { type: 'money', min: 0 }, start_date: 'date', end_date: 'date' });
    await this.project(d.project_id); if (!(await this.db.one('SELECT 1 FROM contractors WHERE id=$1 AND is_active', [d.contractor_id]))) throw new BadRequestException('Choose an active contractor');
    if (d.stage_id && !(await this.db.one('SELECT 1 FROM con_stages WHERE id=$1 AND project_id=$2', [d.stage_id, d.project_id]))) throw new BadRequestException('This stage is not of this project');
    if ((d.advance ?? 0) > d.amount) throw new BadRequestException('Advance cannot be more than the work order'); if (d.start_date && d.end_date && d.end_date < d.start_date) throw new BadRequestException('End date is before the start');
    const r = await this.db.one(`INSERT INTO con_work_orders(wo_no, project_id, stage_id, contractor_id, title, scope, amount, gst_pct, retention_pct, tds_pct, advance, start_date, end_date, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
      [await this.no('WO', 'con_work_orders', 'wo_no'), d.project_id, d.stage_id ?? null, d.contractor_id, d.title, d.scope ?? null, d.amount, d.gst_pct ?? 0, d.retention_pct ?? 5, d.tds_pct ?? 1, d.advance ?? 0, d.start_date ?? null, d.end_date ?? null, u.userId]);
    await this.audit.log(u, 'create', 'con_work_orders', r.id, null, r); return r;
  }
  @Perm('construction.manage') @Post('con/work-orders/:id/status') async woStatus(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { status: { type: 'string', required: true, enum: ['approved', 'in_progress', 'completed', 'closed', 'cancelled'] }, note: 'text' });
    const w = await this.db.one('SELECT * FROM con_work_orders WHERE id=$1', [idParam(id)]); if (!w) throw new NotFoundException('Work order not found');
    const next: Record<string, string[]> = { draft: ['approved', 'cancelled'], approved: ['in_progress', 'cancelled', 'completed'], in_progress: ['completed', 'cancelled'], completed: ['closed', 'in_progress'], closed: [], cancelled: [] };
    if (!next[w.status]?.includes(d.status)) throw new BadRequestException(`A ${w.status} work order cannot become ${d.status}`);
    if (d.status === 'approved' && !(can(u, '*') || can(u, 'accounts.manage') || ['super_admin', 'admin', 'founder', 'director'].includes((await this.db.one('SELECT r.key FROM users us JOIN roles r ON r.id=us.role_id WHERE us.id=$1', [u.userId]))?.key)))
      throw new ForbiddenException('Only the Founder / Director / Admin approves work orders');
    if (d.status === 'cancelled' && (await this.db.one(`SELECT 1 FROM con_ra_bills WHERE work_order_id=$1 AND status IN ('approved','paid')`, [w.id]))) throw new BadRequestException('Bills are already approved on this work order – complete / close it instead');
    if (d.status === 'closed' && (await this.db.one(`SELECT 1 FROM con_ra_bills WHERE work_order_id=$1 AND status IN ('submitted','approved')`, [w.id]))) throw new BadRequestException('Settle all bills before closing');
    const r = await this.db.one(`UPDATE con_work_orders SET status=$2, approved_by=CASE WHEN $2='approved' THEN $3 ELSE approved_by END WHERE id=$1 RETURNING *`, [w.id, d.status, u.userId]);
    await this.audit.log(u, 'status', 'con_work_orders', w.id, w, { ...r, note: d.note }); return r;
  }
  @Get('con/ra-bills') async raBills(@Query() q: any, @User() u: AuthUser) {
    if (!can(u, 'construction.view') && !can(u, 'purchase.manage') && !can(u, 'accounts.read')) throw new ForbiddenException();
    const p: any[] = []; const w: string[] = []; if (Number(q?.work_order_id)) { p.push(Number(q.work_order_id)); w.push(`b.work_order_id=$${p.length}`); } if (q?.status) { p.push(String(q.status)); w.push(`b.status=$${p.length}`); }
    return this.db.q(`SELECT b.*, b.work_value::float, b.gst_amount::float, b.retention_amount::float, b.tds_amount::float, b.advance_recovery::float, b.net_payable::float, b.paid_amount::float, w.wo_no, w.title, c.name contractor, c.id contractor_id, p.name project
      FROM con_ra_bills b JOIN con_work_orders w ON w.id=b.work_order_id JOIN contractors c ON c.id=w.contractor_id JOIN projects p ON p.id=w.project_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY b.id DESC LIMIT 500`, p);
  }
  /** RA bill amounts follow the work order's GST / retention / TDS %. */
  async makeBill(woId: number, b: any, userId: number, contractorId?: number) {
    const d = pick(b, { bill_no: { type: 'string', required: true, max: 40 }, bill_date: 'date', work_value: { type: 'money', required: true, min: 1 }, advance_recovery: { type: 'money', min: 0 }, file_id: 'uuid', note: 'text' });
    const w = await this.db.one('SELECT * FROM con_work_orders WHERE id=$1', [woId]); if (!w) throw new NotFoundException('Work order not found');
    if (contractorId && w.contractor_id !== contractorId) throw new ForbiddenException('Not your work order');
    if (!['approved', 'in_progress', 'completed'].includes(w.status)) throw new BadRequestException('Bills can be raised only on an approved work order');
    const done = Number((await this.db.one(`SELECT COALESCE(sum(work_value),0) s FROM con_ra_bills WHERE work_order_id=$1 AND status <> 'rejected'`, [w.id]))?.s ?? 0);
    if (done + d.work_value > Number(w.amount) + 0.005) throw new BadRequestException(`Work value is more than the work order – only ₹${r2(Number(w.amount) - done)} is left`);
    const recovered = Number((await this.db.one(`SELECT COALESCE(sum(advance_recovery),0) s FROM con_ra_bills WHERE work_order_id=$1 AND status <> 'rejected'`, [w.id]))?.s ?? 0);
    const adv = d.advance_recovery ?? 0; if (recovered + adv > Number(w.advance) + 0.005) throw new BadRequestException('Advance recovery is more than the advance given');
    const gst = r2(d.work_value * Number(w.gst_pct) / 100), ret = r2(d.work_value * Number(w.retention_pct) / 100), tds = r2(d.work_value * Number(w.tds_pct) / 100);
    const net = r2(d.work_value + gst - ret - tds - adv); if (net < 0) throw new BadRequestException('Deductions are more than the bill');
    if (await this.db.one('SELECT 1 FROM con_ra_bills WHERE work_order_id=$1 AND bill_no=$2', [w.id, d.bill_no])) throw new BadRequestException('This bill number is already entered on this work order');
    return this.db.one(`INSERT INTO con_ra_bills(work_order_id, bill_no, bill_date, work_value, gst_amount, retention_amount, tds_amount, advance_recovery, net_payable, file_id, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [w.id, d.bill_no, d.bill_date ?? istDate(), d.work_value, gst, ret, tds, adv, net, d.file_id ?? null, d.note ?? null, userId]);
  }
  @Perm('construction.manage') @Post('con/work-orders/:id/bills') async addBill(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const r = await this.makeBill(idParam(id), b, u.userId); await this.audit.log(u, 'create', 'con_ra_bills', r.id, null, r); return r;
  }
  @Post('con/ra-bills/:id/decide') async decideBill(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    if (!can(u, 'construction.manage') && !can(u, 'accounts.manage')) throw new ForbiddenException();
    const d = pick(b, { action: { type: 'string', required: true, enum: ['approve', 'reject'] }, note: 'text' });
    if (d.action === 'reject' && !d.note) throw new BadRequestException('Write why the bill is rejected');
    const x = await this.db.one('SELECT * FROM con_ra_bills WHERE id=$1', [idParam(id)]); if (!x) throw new NotFoundException('Bill not found');
    if (x.status !== 'submitted') throw new BadRequestException('This bill is already decided');
    const r = await this.db.one(`UPDATE con_ra_bills SET status=$2, decided_by=$3, decided_at=now(), note=COALESCE($4, note) WHERE id=$1 RETURNING *`, [x.id, d.action === 'approve' ? 'approved' : 'rejected', u.userId, d.note ?? null]);
    const vend = (await this.db.q('SELECT us.id FROM users us JOIN con_work_orders w ON w.contractor_id=us.contractor_id WHERE w.id=$1 AND us.is_active', [x.work_order_id])).map((y: any) => y.id);
    if (vend.length) await this.notify.send(vend, d.action === 'approve' ? '✅ RA bill approved' : '❌ RA bill rejected', `Bill ${x.bill_no}: ${d.action === 'approve' ? `₹${r.net_payable} payable` : d.note}`, 'construction', { type: 'con_ra_bill', id: x.id });
    await this.audit.log(u, d.action, 'con_ra_bills', x.id, x, r); return r;
  }

  // ---------------------------------------------------------------- daily progress reports
  @Get('con/dpr') async dprList(@Query() q: any, @User() u: AuthUser) {
    this.view(u); const p: any[] = []; const w: string[] = [];
    if (Number(q?.project_id)) { p.push(Number(q.project_id)); w.push(`d.project_id=$${p.length}`); }
    if (/^\d{4}-\d{2}-\d{2}$/.test(q?.from ?? '')) { p.push(q.from); w.push(`d.report_date >= $${p.length}`); } if (/^\d{4}-\d{2}-\d{2}$/.test(q?.to ?? '')) { p.push(q.to); w.push(`d.report_date <= $${p.length}`); }
    return this.db.q(`SELECT d.*, p.name project, s.name stage, COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), us.email) by_name FROM con_dpr d JOIN projects p ON p.id=d.project_id LEFT JOIN con_stages s ON s.id=d.stage_id
      LEFT JOIN users us ON us.id=d.by_user LEFT JOIN employees e ON e.id=us.employee_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY d.report_date DESC, d.id DESC LIMIT 300`, p);
  }
  @Perm('construction.manage') @Post('con/dpr') async addDpr(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { project_id: { type: 'int', required: true }, stage_id: 'int', report_date: 'date', weather: { type: 'string', max: 40 }, work_done: { type: 'text', required: true }, labour_count: { type: 'int', min: 0, max: 5000 }, progress_pct: { type: 'int', min: 0, max: 100 }, materials: 'text', issues: 'text', photo_ids: 'string[]' });
    await this.project(d.project_id); const date = d.report_date ?? istDate(); if (date > istDate()) throw new BadRequestException('Future date not allowed');
    if (d.stage_id && !(await this.db.one('SELECT 1 FROM con_stages WHERE id=$1 AND project_id=$2', [d.stage_id, d.project_id]))) throw new BadRequestException('This stage is not of this project');
    const photos = (d.photo_ids ?? []).filter((x: string) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 12);
    const r = await this.db.one(`INSERT INTO con_dpr(project_id, stage_id, report_date, weather, work_done, labour_count, progress_pct, materials, issues, photo_ids, by_user) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [d.project_id, d.stage_id ?? null, date, d.weather ?? null, d.work_done, d.labour_count ?? 0, d.progress_pct ?? null, d.materials ?? null, d.issues ?? null, photos, u.userId]);
    if (d.stage_id && d.progress_pct != null) await this.editStage(String(d.stage_id), { progress_pct: d.progress_pct }, u);
    if (d.issues) await this.db.q(`INSERT INTO con_issues(project_id, stage_id, kind, title, detail, raised_by) VALUES ($1,$2,'issue',$3,$4,$5)`, [d.project_id, d.stage_id ?? null, String(d.issues).slice(0, 120), d.issues, u.userId]);
    await this.audit.log(u, 'create', 'con_dpr', r.id, null, r); return r;
  }

  // ---------------------------------------------------------------- issues, defects, snags, inspections
  @Get('con/issues') async issues(@Query() q: any, @User() u: AuthUser) {
    this.view(u); const p: any[] = []; const w: string[] = [];
    if (Number(q?.project_id)) { p.push(Number(q.project_id)); w.push(`i.project_id=$${p.length}`); } if (q?.kind) { p.push(String(q.kind)); w.push(`i.kind=$${p.length}`); }
    if (q?.status) { p.push(String(q.status)); w.push(`i.status=$${p.length}`); } else if (q?.open) w.push(`i.status IN ('open','in_progress')`);
    return this.db.q(`SELECT i.*, p.name project, s.name stage, x.label unit, COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), us.email) assigned_name, (i.status IN ('open','in_progress') AND i.due_date < CURRENT_DATE) overdue
      FROM con_issues i JOIN projects p ON p.id=i.project_id LEFT JOIN con_stages s ON s.id=i.stage_id LEFT JOIN crm_units x ON x.id=i.unit_id LEFT JOIN users us ON us.id=i.assigned_to LEFT JOIN employees e ON e.id=us.employee_id
      ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY (i.status IN ('resolved','closed')), CASE i.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, i.id DESC LIMIT 500`, p);
  }
  @Perm('construction.manage') @Post('con/issues') async addIssue(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { project_id: { type: 'int', required: true }, stage_id: 'int', unit_id: 'int', kind: { type: 'string', required: true, enum: ['issue', 'defect', 'inspection', 'pending_work', 'snag'] }, title: { type: 'string', required: true, max: 160 }, detail: 'text',
      severity: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] }, result: { type: 'string', enum: ['pass', 'fail', 'partial'] }, assigned_to: 'int', due_date: 'date', photo_ids: 'string[]' });
    await this.project(d.project_id); if (d.kind === 'inspection' && !d.result) throw new BadRequestException('Choose the inspection result (pass / fail / partial)');
    const st = d.kind === 'inspection' && d.result === 'pass' ? 'closed' : 'open';
    const r = await this.db.one(`INSERT INTO con_issues(project_id, stage_id, unit_id, kind, title, detail, severity, result, assigned_to, due_date, photo_ids, raised_by, status, resolved_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
      [d.project_id, d.stage_id ?? null, d.unit_id ?? null, d.kind, d.title, d.detail ?? null, d.severity ?? 'medium', d.result ?? null, d.assigned_to ?? null, d.due_date ?? null, (d.photo_ids ?? []).filter((x: string) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 12), u.userId, st, st === 'closed' ? new Date() : null]);
    if (d.assigned_to && d.assigned_to !== u.userId) await this.notify.send([d.assigned_to], `🛠 ${d.kind === 'defect' ? 'Defect' : 'Site issue'} assigned`, `${d.title}${d.due_date ? ' · by ' + d.due_date : ''}`, 'construction', { type: 'con_issue', id: r.id });
    await this.audit.log(u, 'create', 'con_issues', r.id, null, r); return r;
  }
  @Patch('con/issues/:id') async editIssue(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const x = await this.db.one('SELECT * FROM con_issues WHERE id=$1', [idParam(id)]); if (!x) throw new NotFoundException('Not found');
    if (!can(u, 'construction.manage') && x.assigned_to !== u.userId) throw new ForbiddenException();
    const d = pick(b, { status: { type: 'string', enum: ['open', 'in_progress', 'resolved', 'closed'] }, resolution: 'text', assigned_to: 'int', due_date: 'date', severity: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] } }, true);
    if (d.status && ['resolved', 'closed'].includes(d.status) && !d.resolution && !x.resolution) throw new BadRequestException('Write what was done (resolution)');
    if (d.status === 'closed' && !can(u, 'construction.manage')) throw new ForbiddenException('The site manager closes an issue after checking it');
    const k = Object.keys(d); if (!k.length) return x;
    const r = await this.db.one(`UPDATE con_issues SET ${k.map((y, i) => `${y}=$${i + 2}`).join(',')}${d.status && ['resolved', 'closed'].includes(d.status) ? ', resolved_at=COALESCE(resolved_at, now())' : ''} WHERE id=$1 RETURNING *`, [x.id, ...k.map(y => d[y])]);
    await this.audit.log(u, 'update', 'con_issues', x.id, x, r); return r;
  }

  // ---------------------------------------------------------------- budget vs actual
  @Get('con/projects/:id/budget') async budget(@Param('id') id: string, @User() u: AuthUser) {
    if (!can(u, 'construction.view') && !can(u, 'accounts.read')) throw new ForbiddenException(); const p = await this.project(idParam(id));
    const lines = await this.db.q('SELECT *, amount::float FROM proj_budget_lines WHERE project_id=$1 ORDER BY category, head', [p.id]);
    const a = await this.db.one(`SELECT
        COALESCE((SELECT sum(amount) FROM supplier_bills WHERE project_id=$1),0)::float material,
        COALESCE((SELECT sum(b.work_value) FROM con_ra_bills b JOIN con_work_orders w ON w.id=b.work_order_id WHERE w.project_id=$1 AND b.status IN ('approved','paid')),0)::float contract,
        COALESCE((SELECT sum(l.amount) FROM labour_attendance l JOIN sites s ON s.id=l.site_id WHERE s.project_id=$1),0)::float labour,
        COALESCE((SELECT sum(COALESCE(approved_amount, 0)) FROM expense_claims WHERE project_id=$1 AND status IN ('approved','paid','payment_processing')),0)::float overheads,
        COALESCE((SELECT sum(o.amount) FROM crm_partner_payouts o JOIN crm_bookings b ON b.id=o.booking_id JOIN crm_units x ON x.id=b.unit_id WHERE x.project_id=$1),0)::float marketing,
        COALESCE((SELECT sum(l.debit - l.credit) FROM acc_lines l JOIN acc_vouchers v ON v.id=l.voucher_id JOIN acc_accounts ac ON ac.id=l.account_id WHERE v.source IS NULL AND ac.type='expense' AND l.project_id=$1),0)::float other`, [p.id]);
    const used = await this.db.one(`WITH rate AS (SELECT material_id, sum(amount) / NULLIF(sum(quantity),0) r FROM material_movements WHERE kind='in' AND amount > 0 AND status <> 'cancelled' GROUP BY material_id)
      SELECT COALESCE(sum(m.quantity * COALESCE(rate.r,0)),0)::float v FROM material_movements m JOIN sites s ON s.id=m.site_id LEFT JOIN rate ON rate.material_id=m.material_id WHERE m.kind='used' AND m.status <> 'cancelled' AND s.project_id=$1`, [p.id]);
    const budgetBy: Record<string, number> = {}; for (const l of lines) budgetBy[l.category] = r2((budgetBy[l.category] ?? 0) + l.amount);
    const cats = CATS.map(c => ({ category: c, budget: budgetBy[c] ?? 0, actual: r2((a as any)?.[c] ?? 0) })).map(x => ({ ...x, variance: r2(x.budget - x.actual), used_pct: x.budget ? Math.round(x.actual * 100 / x.budget) : null }));
    const tb = r2(lines.reduce((s: number, l: any) => s + l.amount, 0)) || Number(p.budget ?? 0), ta = r2(cats.reduce((s, c) => s + c.actual, 0));
    return { project_id: p.id, lines, categories: cats, total_budget: tb, total_actual: ta, variance: r2(tb - ta), used_pct: tb ? Math.round(ta * 100 / tb) : null, material_consumed_value: r2(used?.v), over_budget: tb > 0 && ta > tb };
  }
  @Perm('construction.manage') @Put('con/projects/:id/budget') async saveBudget(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const p = await this.project(idParam(id)); if (!Array.isArray(b?.lines) || b.lines.length > 200) throw new BadRequestException('Send the budget lines');
    const lines = b.lines.map((l: any) => pick(l, { category: { type: 'string', required: true, enum: CATS }, head: { type: 'string', required: true, max: 120 }, amount: { type: 'money', required: true, min: 0 }, note: 'text' }));
    const heads = new Set<string>(); for (const l of lines) { const k = l.head.toLowerCase(); if (heads.has(k)) throw new BadRequestException(`"${l.head}" is written twice`); heads.add(k); }
    const old = await this.db.q('SELECT * FROM proj_budget_lines WHERE project_id=$1', [p.id]);
    await this.db.tx(async c => { await c.query('DELETE FROM proj_budget_lines WHERE project_id=$1', [p.id]);
      for (const l of lines) await c.query('INSERT INTO proj_budget_lines(project_id, category, head, amount, note, created_by) VALUES ($1,$2,$3,$4,$5,$6)', [p.id, l.category, l.head, l.amount, l.note ?? null, u.userId]);
      await c.query('UPDATE projects SET budget=$2 WHERE id=$1', [p.id, lines.reduce((s: number, l: any) => s + l.amount, 0) || null]); });
    await this.audit.log(u, 'update', 'proj_budget_lines', p.id, old, lines); return this.budget(String(p.id), u);
  }

  // ---------------------------------------------------------------- vendor / contractor logins and portal
  @Perm('purchase.manage') @Post('vendors/:kind/:id/login') async vendorLogin(@Param('kind') kind: string, @Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    if (kind !== 'supplier' && kind !== 'contractor') throw new BadRequestException('Unknown vendor kind');
    const v = await this.db.one(`SELECT id, name, phone FROM ${kind === 'supplier' ? 'suppliers' : 'contractors'} WHERE id=$1`, [idParam(id)]); if (!v) throw new NotFoundException('Not found');
    const d = pick(b ?? {}, { phone: 'string', password: { type: 'string', min: 8, max: 64 }, reset: 'bool' });
    const r = await this.db.tx(c => ensureOutsideLogin(c, { phone: d.phone ?? v.phone ?? '', role: 'vendor', reset: d.reset, password: d.password, mustChange: false, ...(kind === 'supplier' ? { supplierId: v.id } : { contractorId: v.id }) }));
    await this.audit.log(u, 'login', kind === 'supplier' ? 'suppliers' : 'contractors', v.id, null, { login: r.login, created: r.created });
    return { ...r, message: r.temporary_password ? loginText(v.name, r.login, r.temporary_password, config.publicBaseUrl ?? undefined) : null };
  }
  private async vendorOf(u: AuthUser) { const x = await this.db.one('SELECT supplier_id, contractor_id FROM users WHERE id=$1', [u.userId]); if (!x?.supplier_id && !x?.contractor_id) throw new ForbiddenException('This login is not linked to a vendor'); return x; }
  @Perm('vendor.portal') @Get('vendor/me') async vendorMe(@User() u: AuthUser) {
    const x = await this.vendorOf(u); const out: any = {};
    if (x.supplier_id) {
      out.supplier = await this.db.one('SELECT id, name, phone, gstin, address, category FROM suppliers WHERE id=$1', [x.supplier_id]);
      out.purchase_orders = await this.db.q(`SELECT po.id, po.po_no, po.status, po.total::float, po.expected_on, po.items, po.created_at, s.name site FROM purchase_orders po JOIN sites s ON s.id=po.site_id WHERE po.supplier_id=$1 AND po.status <> 'draft' ORDER BY po.id DESC LIMIT 200`, [x.supplier_id]);
      out.bills = await this.db.q('SELECT id, bill_no, bill_date, amount::float, gst_amount::float, tds_amount::float, paid::float, (amount + gst_amount - tds_amount - paid)::float due FROM supplier_bills WHERE supplier_id=$1 ORDER BY bill_date DESC LIMIT 300', [x.supplier_id]);
      out.payments = await this.db.q('SELECT id, amount::float, mode, reference, paid_on FROM supplier_payments WHERE supplier_id=$1 ORDER BY paid_on DESC LIMIT 300', [x.supplier_id]);
      out.outstanding = r2(out.bills.reduce((a: number, b: any) => a + b.amount + b.gst_amount - b.tds_amount, 0) - out.payments.reduce((a: number, p: any) => a + p.amount, 0));
      const names = new Map((await this.db.q('SELECT id, name, unit FROM materials')).map((m: any) => [m.id, m])); for (const po of out.purchase_orders) po.items = (po.items ?? []).map((i: any) => ({ ...i, name: (names.get(i.material_id) as any)?.name, unit: (names.get(i.material_id) as any)?.unit }));
    }
    if (x.contractor_id) {
      out.contractor = await this.db.one('SELECT id, name, phone, trade FROM contractors WHERE id=$1', [x.contractor_id]);
      out.work_orders = (await this.db.q(`SELECT w.id, w.wo_no, w.title, w.scope, w.amount::float, w.gst_pct::float, w.retention_pct::float, w.tds_pct::float, w.status, w.start_date, w.end_date, p.name project,
          COALESCE((SELECT sum(work_value) FROM con_ra_bills b WHERE b.work_order_id=w.id AND b.status <> 'rejected'),0)::float billed FROM con_work_orders w JOIN projects p ON p.id=w.project_id WHERE w.contractor_id=$1 AND w.status <> 'draft' ORDER BY w.id DESC`, [x.contractor_id]));
      out.ra_bills = await this.db.q(`SELECT b.id, b.bill_no, b.bill_date, b.work_value::float, b.net_payable::float, b.paid_amount::float, b.retention_amount::float, b.status, b.note, w.wo_no FROM con_ra_bills b JOIN con_work_orders w ON w.id=b.work_order_id WHERE w.contractor_id=$1 ORDER BY b.id DESC LIMIT 300`, [x.contractor_id]);
      out.contractor_payments = await this.db.q('SELECT id, amount::float, mode, reference, paid_on FROM contractor_payments WHERE contractor_id=$1 ORDER BY paid_on DESC LIMIT 300', [x.contractor_id]);
    }
    return out;
  }
  @Perm('vendor.portal') @Post('vendor/work-orders/:id/bills') async vendorBill(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const x = await this.vendorOf(u); if (!x.contractor_id) throw new ForbiddenException('Only contractors raise RA bills here');
    const r = await this.makeBill(idParam(id), b, u.userId, x.contractor_id);
    await this.notify.send(await bossIds(this.db), '🧾 New RA bill from contractor', `${r.bill_no} – ₹${r.net_payable} net`, 'construction', { type: 'con_ra_bill', id: r.id });
    await this.audit.log(u, 'create', 'con_ra_bills', r.id, null, r); return r;
  }
}
