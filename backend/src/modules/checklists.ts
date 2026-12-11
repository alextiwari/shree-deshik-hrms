import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, NotFoundException, OnModuleDestroy, OnModuleInit, Param, Post, Put, Query } from '@nestjs/common';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { Files } from '../core/files';
import { AuthUser, Perm, User, can, requireEmployee } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { istDate } from './calc';
import { MaterialsController } from './materials';

/**
 * Issue #35 — daily work checklists by designation / department.
 * Template → (scheduled day) → one run per employee with the items copied in (history never changes when a template is edited).
 * Employee marks each item Done / Pending / Issue (+ reading, remark, photo) and submits.
 * Routine checklists close by themselves; Issue / missed items (or every item when the template says "review required") go to the manager.
 * Driver readings become a vehicle log; pantry "used" readings reduce the material stock of the employee's site – no second ledger.
 */
const ITEM_SCHEMA: any = { title: { type: 'string', required: true, maxLen: 200 }, instructions: 'text', kind: { type: 'string', enum: ['check', 'number', 'text'] }, unit: { type: 'string', maxLen: 20 },
  min_value: 'number', max_value: 'number', required: 'bool', evidence: { type: 'string', enum: ['none', 'optional', 'required'] },
  link: { type: 'string', enum: ['none', 'vehicle_km_start', 'vehicle_km_end', 'vehicle_fuel_litres', 'vehicle_fuel_amount', 'stock_use'] }, material_id: 'int' };
const TPL_SCHEMA: any = { name: { type: 'string', required: true, maxLen: 150 }, description: 'text', department_id: 'int', designation_id: 'int',
  frequency: { type: 'string', enum: ['daily', 'weekdays', 'weekly', 'monthly'] }, weekdays: 'int[]', month_day: { type: 'int', min: 1, max: 31 }, due_time: 'time',
  review_required: 'bool', skip_off_days: 'bool', is_active: 'bool' };

const dow = (d: string) => new Date(d + 'T00:00:00Z').getUTCDay();

/** Who may look at / review a person's checklists: checklist managers (all), the department head, the reporting manager. */
/** Company-wide view and template editing: Super Admin, Admin, Founder, Director, HR Manager. Department heads / managers see only their team. */
export const isCompany = (u: AuthUser) => u.permissions.includes('*') || ['super_admin', 'admin', 'founder', 'director', 'hr_manager'].includes(u.role);
export function checklistScope(u: AuthUser, alias: string, params: any[]): string {
  if (isCompany(u)) return 'TRUE';
  params.push(u.employeeId ?? -1);
  const me = `$${params.length}`;
  return `(${alias}.reporting_manager_id = ${me} OR EXISTS (SELECT 1 FROM departments dh WHERE dh.id=${alias}.department_id AND dh.head_employee_id = ${me}))`;
}

@Injectable()
export class ChecklistCore {
  constructor(private db: Db) {}
  /** Templates that apply to this employee on this date (designation / department match or an explicit include, minus excludes). */
  async templatesFor(eid: number, date: string) {
    const e = await this.db.one('SELECT id, department_id, designation_id, weekly_off_days, site_id, status FROM employees WHERE id=$1', [eid]);
    if (!e || e.status !== 'active') return [];
    const off = (e.weekly_off_days ?? []).map(Number).includes(dow(date)) || !!(await this.db.one(`SELECT 1 FROM holidays WHERE holiday_date=$1 AND (scope='company' OR (scope='department' AND department_id=$2) OR (scope='site' AND site_id=$3) OR (scope='employee' AND employee_id=$4))`, [date, e.department_id, e.site_id, eid]));
    const rows = await this.db.q(`SELECT t.* FROM checklist_templates t WHERE t.is_active AND (
        EXISTS (SELECT 1 FROM checklist_assignments a WHERE a.template_id=t.id AND a.employee_id=$1 AND a.mode='include' AND (a.effective_from IS NULL OR a.effective_from <= $2) AND (a.effective_to IS NULL OR a.effective_to >= $2))
        OR ((t.designation_id IS NOT NULL OR t.department_id IS NOT NULL) AND (t.designation_id IS NULL OR t.designation_id=$3) AND (t.department_id IS NULL OR t.department_id=$4)))
      AND NOT EXISTS (SELECT 1 FROM checklist_assignments x WHERE x.template_id=t.id AND x.employee_id=$1 AND x.mode='exclude')`, [eid, date, e.designation_id ?? -1, e.department_id ?? -1]);
    return rows.filter((t: any) => {
      if (t.skip_off_days && off) return false;
      const wd = dow(date), md = Number(date.slice(8, 10));
      if (t.frequency === 'weekdays' || t.frequency === 'weekly') return (t.weekdays ?? []).map(Number).includes(wd);
      if (t.frequency === 'monthly') { const last = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0)).getUTCDate(); return md === Math.min(t.month_day ?? 1, last); }
      return true;
    });
  }
  /** Creates today's runs (idempotent). */
  async ensure(eid: number, date: string) {
    for (const t of await this.templatesFor(eid, date)) {
      await this.db.tx(async c => {
        const r = (await c.query(`INSERT INTO checklist_runs(template_id, template_version, name, employee_id, run_date, due_time, review_required) VALUES ($1,$2,$3,$4,$5,$6,$7)
          ON CONFLICT (template_id, employee_id, run_date) DO NOTHING RETURNING id`, [t.id, t.version, t.name, eid, date, t.due_time, t.review_required])).rows[0];
        if (r) await c.query(`INSERT INTO checklist_run_items(run_id, template_item_id, position, title, instructions, kind, unit, min_value, max_value, required, evidence, link, material_id)
          SELECT $1, i.id, i.position, i.title, i.instructions, i.kind, i.unit, i.min_value, i.max_value, i.required, i.evidence, i.link, i.material_id FROM checklist_template_items i WHERE i.template_id=$2 AND i.is_active ORDER BY i.position, i.id`, [r.id, t.id]);
      });
    }
  }
  async ensureAll(date: string) {
    const emps = await this.db.q(`SELECT id FROM employees WHERE status='active'`);
    for (const e of emps) await this.ensure(e.id, date);
    return emps.length;
  }
  /** Day summary for the 7 pm report. */
  async daySummary(date: string) {
    return this.db.one(`SELECT count(*)::int total, count(*) FILTER (WHERE status IN ('submitted','approved'))::int done, count(*) FILTER (WHERE status='open')::int open,
      count(*) FILTER (WHERE status='returned')::int returned, COALESCE(sum(issues),0)::int issues FROM checklist_runs WHERE run_date=$1`, [date]);
  }
}

@Injectable()
export class ChecklistDaily implements OnModuleInit, OnModuleDestroy {
  private timer: any;
  constructor(private db: Db, private core: ChecklistCore, private notify: Notify) {}
  onModuleInit() { if (process.env.NODE_ENV !== 'test') this.timer = setInterval(() => this.tick().catch(e => console.warn('checklists tick', e.message)), 10 * 60_000); }
  onModuleDestroy() { clearInterval(this.timer); }
  async tick() {
    const d = istDate(); const now = new Date(Date.now() + 330 * 60000); const hm = `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}`;
    if (now.getUTCHours() >= 6) await this.core.ensureAll(d);
    return this.remind(d, hm);
  }
  /** Due-time reminder once per run, to the employee. */
  async remind(d: string, hm: string) {
    const rows = await this.db.q(`SELECT r.id, r.name, u.id user_id FROM checklist_runs r JOIN users u ON u.employee_id=r.employee_id AND u.is_active
      WHERE r.run_date=$1 AND r.status IN ('open','returned') AND r.reminded_at IS NULL AND r.due_time <= $2::time`, [d, hm]);
    for (const r of rows) {
      await this.notify.send([r.user_id], '⏰ Aaj ki checklist baaki hai', `${r.name} – time ho gaya. App me "Aaj ka kaam" khol kar bhar dein.`, 'checklist', { type: 'checklist_runs', id: r.id });
      await this.db.q('UPDATE checklist_runs SET reminded_at=now() WHERE id=$1', [r.id]);
    }
    return rows.length;
  }
}

@Controller()
export class ChecklistsController {
  private mat: MaterialsController;
  constructor(private db: Db, private audit: Audit, private notify: Notify, private files: Files, private core: ChecklistCore, private daily: ChecklistDaily) { this.mat = new MaterialsController(db, audit, files, notify); }

  private async run(id: number) {
    const r = await this.db.one(`SELECT r.*, e.first_name || ' ' || COALESCE(e.last_name,'') employee, e.employee_code, e.department_id, e.reporting_manager_id, e.site_id, d.name department, g.name designation
      FROM checklist_runs r JOIN employees e ON e.id=r.employee_id LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN designations g ON g.id=e.designation_id WHERE r.id=$1`, [id]);
    if (!r) throw new NotFoundException('Checklist not found');
    r.items = await this.db.q('SELECT * FROM checklist_run_items WHERE run_id=$1 ORDER BY position, id', [id]);
    return r;
  }
  private async canSee(u: AuthUser, r: any) {
    if (r.employee_id === u.employeeId) return true;
    const p: any[] = [r.employee_id]; return !!(await this.db.one(`SELECT 1 FROM employees e WHERE e.id=$1 AND ${checklistScope(u, 'e', p)}`, p));
  }
  /** Manager(s) who get Issue / review items: reporting manager, else department head, else checklist managers. */
  private async reviewers(r: any) {
    const ids = (await this.db.q(`SELECT u.id FROM users u WHERE u.is_active AND u.employee_id IN (SELECT reporting_manager_id FROM employees WHERE id=$1 UNION SELECT d.head_employee_id FROM employees e JOIN departments d ON d.id=e.department_id WHERE e.id=$1)`, [r.employee_id])).map((x: any) => x.id);
    if (ids.length) return ids;
    return (await this.db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND (r.key='super_admin' OR 'tasks.manage' = ANY(r.permissions))`)).map((x: any) => x.id);
  }

  // ---------------- employee
  @Get('me/checklists') async mine(@Query('date') date: string, @User() u: AuthUser) {
    const eid = requireEmployee(u); const d = /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') ? date : istDate();
    if (d === istDate()) await this.core.ensure(eid, d);
    const runs = await this.db.q(`SELECT r.*, (SELECT count(*)::int FROM checklist_run_items i WHERE i.run_id=r.id) total,
        (SELECT count(*)::int FROM checklist_run_items i WHERE i.run_id=r.id AND i.status <> 'not_started') answered
      FROM checklist_runs r WHERE r.employee_id=$1 AND (r.run_date=$2 OR (r.status='returned' AND r.run_date >= $2::date - 7)) ORDER BY r.run_date DESC, r.due_time`, [eid, d]);
    return runs;
  }
  @Get('me/checklists/history') async history(@User() u: AuthUser) {
    return this.db.q(`SELECT id, name, run_date, status, issues, submitted_at, review_comment FROM checklist_runs WHERE employee_id=$1 ORDER BY run_date DESC, id DESC LIMIT 60`, [requireEmployee(u)]);
  }
  @Get('checklists/runs/:id') async getRun(@Param('id') id: string, @User() u: AuthUser) {
    const r = await this.run(idParam(id)); if (!(await this.canSee(u, r))) throw new ForbiddenException('Not your team'); return r;
  }
  @Post('me/checklists/:id/items/:item') async answer(@Param('id') id: string, @Param('item') item: string, @Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u); const r = await this.db.one('SELECT * FROM checklist_runs WHERE id=$1 AND employee_id=$2', [idParam(id), eid]);
    if (!r) throw new NotFoundException('Checklist not found');
    if (!['open', 'returned'].includes(r.status)) throw new BadRequestException('This checklist is already submitted');
    const it = await this.db.one('SELECT * FROM checklist_run_items WHERE id=$1 AND run_id=$2', [idParam(item), r.id]); if (!it) throw new NotFoundException('Item not found');
    const d = pick(b, { status: { type: 'string', required: true, enum: ['done', 'pending', 'issue', 'na'] }, value_num: 'number', value_text: { type: 'text', maxLen: 2000 }, file_id: 'uuid', remark: { type: 'text', maxLen: 1000 } });
    if (d.status === 'na' && it.required) throw new BadRequestException('This item is required – mark Done, Pending or Issue');
    if (['pending', 'issue'].includes(d.status) && !String(d.remark ?? '').trim()) throw new BadRequestException('Write the reason for Pending / Issue');
    if (d.file_id) { const f = await this.db.one('SELECT owner_employee_id FROM files WHERE id=$1', [d.file_id]); if (!f || f.owner_employee_id !== eid) throw new BadRequestException('Upload the photo from this app first'); }
    await this.db.q(`UPDATE checklist_run_items SET status=$2, value_num=$3, value_text=$4, file_id=COALESCE($5, file_id), remark=$6, updated_at=now(), updated_by=$7 WHERE id=$1`,
      [it.id, d.status, d.value_num ?? null, d.value_text ?? null, d.file_id ?? null, d.remark ?? null, u.userId]);
    return this.run(r.id);
  }
  @Post('me/checklists/:id/submit') async submit(@Param('id') id: string, @User() u: AuthUser) {
    const eid = requireEmployee(u); const r = await this.run(idParam(id));
    if (r.employee_id !== eid) throw new NotFoundException('Checklist not found');
    if (!['open', 'returned'].includes(r.status)) throw new BadRequestException('Already submitted');
    const problems: string[] = [];
    for (const i of r.items) {
      if (i.required && i.status === 'not_started') problems.push(`${i.title}: not filled`);
      if (i.status === 'done' && i.kind === 'number' && i.value_num == null) problems.push(`${i.title}: enter the reading`);
      if (i.status === 'done' && i.kind === 'text' && i.required && !String(i.value_text ?? '').trim()) problems.push(`${i.title}: write the details`);
      if (i.status === 'done' && i.evidence === 'required' && !i.file_id) problems.push(`${i.title}: photo required`);
    }
    if (problems.length) throw new BadRequestException(`Complete these first – ${problems.slice(0, 5).join('; ')}`);
    // readings outside the allowed range are raised as issues, never silently OK
    for (const i of r.items) if (i.kind === 'number' && i.value_num != null && ((i.min_value != null && Number(i.value_num) < Number(i.min_value)) || (i.max_value != null && Number(i.value_num) > Number(i.max_value))) && i.status === 'done') {
      await this.db.q(`UPDATE checklist_run_items SET status='issue', remark=COALESCE(remark,'') || $2 WHERE id=$1`, [i.id, ` (reading ${i.value_num} outside ${i.min_value ?? '…'}–${i.max_value ?? '…'})`]); i.status = 'issue';
    }
    const posts = await this.postReadings(r, u);
    const issues = r.items.filter((i: any) => ['issue', 'pending'].includes(i.status)).length + posts.errors;
    const needsReview = r.review_required || issues > 0;
    await this.db.q(`UPDATE checklist_runs SET status=$2, issues=$3, submitted_at=now(), reviewed_by=CASE WHEN $2='approved' THEN NULL ELSE reviewed_by END WHERE id=$1`, [r.id, needsReview ? 'submitted' : 'approved', issues]);
    await this.audit.log(u, 'checklist.submit', 'checklist_runs', r.id, null, { issues, posted: posts.done });
    if (needsReview) {
      const what = r.items.filter((i: any) => ['issue', 'pending'].includes(i.status)).map((i: any) => `${i.title}${i.remark ? ' – ' + i.remark : ''}`).slice(0, 4).join('; ');
      await this.notify.send(await this.reviewers(r), issues ? `⚠️ Checklist issue: ${r.employee}` : `📋 Checklist review: ${r.employee}`, `${r.name} (${r.run_date})${what ? ': ' + what : ''}`, 'checklist', { type: 'checklist_runs', id: r.id });
    }
    return { ...(await this.run(r.id)), posted: posts.done };
  }
  /** Vehicle log from driver readings; stock "used" from pantry readings. Errors become issues, the checklist is still saved. */
  private async postReadings(r: any, u: AuthUser) {
    let done = 0, errors = 0; const it = (l: string) => r.items.find((i: any) => i.link === l && i.status === 'done' && i.value_num != null);
    const ks = it('vehicle_km_start'), ke = it('vehicle_km_end'), fl = it('vehicle_fuel_litres'), fa = it('vehicle_fuel_amount');
    if (ks || ke || (fl && Number(fl.value_num) > 0) || (fa && Number(fa.value_num) > 0)) {
      const v = await this.db.one(`SELECT id, number FROM vehicles WHERE driver_employee_id=$1 AND is_active ORDER BY id LIMIT 1`, [r.employee_id]);
      const mark = async (msg: string) => { errors++; for (const x of [ks, ke, fl, fa].filter(Boolean)) await this.db.q(`UPDATE checklist_run_items SET status='issue', remark=COALESCE(remark,'') || $2 WHERE id=$1`, [x.id, ` (${msg})`]); };
      if (!v) await mark('no vehicle is linked to this driver – Admin: Vehicles → set driver');
      else if (ks && ke && Number(ke.value_num) < Number(ks.value_num)) await mark('end km is less than start km');
      else {
        const log = await this.db.one(`INSERT INTO vehicle_logs(vehicle_id, log_date, start_km, end_km, fuel_litres, fuel_amount, purpose, site_id, driver_employee_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
          [v.id, r.run_date, ks?.value_num ?? null, ke?.value_num ?? null, fl && Number(fl.value_num) > 0 ? fl.value_num : null, fa && Number(fa.value_num) > 0 ? fa.value_num : null, `Daily checklist #${r.id}`, r.site_id ?? null, r.employee_id, u.userId]);
        for (const x of [ks, ke, fl, fa].filter(Boolean)) await this.db.q(`UPDATE checklist_run_items SET posted_ref=$2 WHERE id=$1`, [x.id, `vehicle_log:${log.id}`]);
        done++;
      }
    }
    for (const i of r.items.filter((x: any) => x.link === 'stock_use' && x.status === 'done' && Number(x.value_num) > 0 && x.material_id)) {
      try {
        if (!r.site_id) throw new Error('employee has no site');
        const m: any = await this.mat.create({ kind: 'used', material_id: i.material_id, site_id: r.site_id, quantity: Number(i.value_num), note: `Daily checklist #${r.id} – ${i.title}` }, u);
        await this.db.q(`UPDATE checklist_run_items SET posted_ref=$2 WHERE id=$1`, [i.id, `material:${m?.movement_no ?? m?.id ?? 'ok'}`]); done++;
      } catch (e: any) {
        errors++; await this.db.q(`UPDATE checklist_run_items SET status='issue', remark=COALESCE(remark,'') || $2 WHERE id=$1`, [i.id, ` (stock not updated: ${String(e?.message ?? e).slice(0, 120)})`]);
      }
    }
    return { done, errors };
  }

  // ---------------- manager / department head / admin
  @Get('checklists/board') async board(@Query('date') date: string, @Query('department_id') dep: string, @User() u: AuthUser) {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') ? date : istDate();
    if (d === istDate() && isCompany(u)) await this.core.ensureAll(d);
    const p: any[] = [d]; let w = checklistScope(u, 'e', p);
    if (dep) { p.push(Number(dep)); w += ` AND e.department_id=$${p.length}`; }
    const isAll = w.startsWith('TRUE');
    if (!isAll) { const pp: any[] = []; const team = await this.db.one(`SELECT 1 FROM employees e WHERE e.id <> ${Number(u.employeeId ?? -1)} AND ${checklistScope(u, 'e', pp)} LIMIT 1`, pp);
      if (!team) throw new ForbiddenException('Only managers, department heads and Admin can see team checklists'); }
    const runs = await this.db.q(`SELECT r.id, r.name, r.run_date, r.due_time, r.status, r.issues, r.review_required, r.submitted_at, r.employee_id, e.first_name || ' ' || COALESCE(e.last_name,'') employee, e.employee_code,
        d.id department_id, d.name department, g.name designation,
        (SELECT count(*)::int FROM checklist_run_items i WHERE i.run_id=r.id) total, (SELECT count(*)::int FROM checklist_run_items i WHERE i.run_id=r.id AND i.status <> 'not_started') answered
      FROM checklist_runs r JOIN employees e ON e.id=r.employee_id LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN designations g ON g.id=e.designation_id
      WHERE r.run_date=$1 AND ${w} ORDER BY (r.status='submitted') DESC, r.issues DESC, d.name NULLS LAST, employee`, p);
    const depts: Record<string, any> = {};
    for (const r of runs) { const k = r.department ?? '—'; depts[k] ??= { department: k, total: 0, done: 0, open: 0, issues: 0, waiting: 0 }; const x = depts[k]; x.total++; if (['approved', 'submitted'].includes(r.status)) x.done++; if (['open', 'returned'].includes(r.status)) x.open++; x.issues += r.issues; if (r.status === 'submitted') x.waiting++; }
    const late = runs.filter((r: any) => ['open', 'returned'].includes(r.status) && (d < istDate() || String(r.due_time).slice(0, 5) < new Date(Date.now() + 330 * 60000).toISOString().slice(11, 16))).length;
    return { date: d, company_view: isAll, runs, departments: Object.values(depts).map((x: any) => ({ ...x, percent: x.total ? Math.round(100 * x.done / x.total) : 0 })),
      totals: { total: runs.length, done: runs.filter((r: any) => ['approved', 'submitted'].includes(r.status)).length, waiting: runs.filter((r: any) => r.status === 'submitted').length, issues: runs.reduce((s: number, r: any) => s + r.issues, 0), late } };
  }
  @Post('checklists/runs/:id/review') async review(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const r = await this.run(idParam(id));
    if (r.employee_id === u.employeeId) throw new ForbiddenException('You cannot review your own checklist');
    if (!(await this.canSee(u, r))) throw new ForbiddenException('Not your team');
    const d = pick(b, { decision: { type: 'string', required: true, enum: ['approve', 'return'] }, comment: { type: 'text', maxLen: 1000 } });
    if (r.status !== 'submitted') throw new BadRequestException('Only a submitted checklist can be reviewed');
    if (d.decision === 'return' && !String(d.comment ?? '').trim()) throw new BadRequestException('Write why it is returned');
    await this.db.q(`UPDATE checklist_runs SET status=$2, reviewed_by=$3, reviewed_at=now(), review_comment=$4 WHERE id=$1`, [r.id, d.decision === 'approve' ? 'approved' : 'returned', u.userId, d.comment ?? null]);
    if (d.decision === 'return') await this.db.q(`UPDATE checklist_run_items SET status='not_started' WHERE run_id=$1 AND status IN ('issue','pending')`, [r.id]);
    await this.audit.log(u, `checklist.${d.decision}`, 'checklist_runs', r.id, null, { comment: d.comment ?? null });
    const emp = (await this.db.q('SELECT id FROM users WHERE employee_id=$1 AND is_active', [r.employee_id])).map((x: any) => x.id);
    await this.notify.send(emp, d.decision === 'approve' ? `✅ Checklist OK: ${r.name}` : `↩️ Checklist wapas: ${r.name}`, d.comment ?? (d.decision === 'approve' ? 'Approved' : ''), 'checklist', { type: 'checklist_runs', id: r.id });
    return this.run(r.id);
  }
  @Get('checklists/report') async report(@Query('from') from: string, @Query('to') to: string, @User() u: AuthUser) {
    const t = /^\d{4}-\d{2}-\d{2}$/.test(to ?? '') ? to : istDate(); const f = /^\d{4}-\d{2}-\d{2}$/.test(from ?? '') ? from : t.slice(0, 8) + '01';
    const p: any[] = [f, t]; const w = checklistScope(u, 'e', p);
    const byDept = await this.db.q(`SELECT COALESCE(d.name,'—') department, count(*)::int total, count(*) FILTER (WHERE r.status IN ('approved','submitted'))::int done,
        count(*) FILTER (WHERE r.status IN ('open','returned'))::int missed, COALESCE(sum(r.issues),0)::int issues
      FROM checklist_runs r JOIN employees e ON e.id=r.employee_id LEFT JOIN departments d ON d.id=e.department_id WHERE r.run_date BETWEEN $1 AND $2 AND ${w} GROUP BY 1 ORDER BY 1`, p);
    const p2: any[] = [f, t]; const w2 = checklistScope(u, 'e', p2);
    const byPerson = await this.db.q(`SELECT e.id, e.first_name || ' ' || COALESCE(e.last_name,'') employee, e.employee_code, COALESCE(d.name,'—') department, count(*)::int total,
        count(*) FILTER (WHERE r.status IN ('approved','submitted'))::int done, COALESCE(sum(r.issues),0)::int issues
      FROM checklist_runs r JOIN employees e ON e.id=r.employee_id LEFT JOIN departments d ON d.id=e.department_id WHERE r.run_date BETWEEN $1 AND $2 AND ${w2} GROUP BY e.id, d.name ORDER BY 6, 2`, p2);
    const p3: any[] = [f, t]; const w3 = checklistScope(u, 'e', p3);
    const stock = await this.db.q(`SELECT i.title, i.unit, sum(i.value_num)::float qty, count(*)::int days FROM checklist_run_items i JOIN checklist_runs r ON r.id=i.run_id JOIN employees e ON e.id=r.employee_id
      WHERE r.run_date BETWEEN $1 AND $2 AND i.link='stock_use' AND i.status='done' AND ${w3} GROUP BY 1,2 ORDER BY 1`, p3);
    const pct = (x: any) => ({ ...x, percent: x.total ? Math.round(100 * x.done / x.total) : 0 });
    return { from: f, to: t, departments: byDept.map(pct), people: byPerson.map(pct), consumption: stock };
  }

  // ---------------- templates (Super Admin / Admin / HR)
  private admin(u: AuthUser) { if (!isCompany(u)) throw new ForbiddenException('Only Super Admin, Admin or HR can change checklist templates'); }
  @Get('checklists/templates') async templates(@Query('all') all: string) {
    const t = await this.db.q(`SELECT t.*, d.name department, g.name designation,
        (SELECT count(*)::int FROM checklist_assignments a WHERE a.template_id=t.id AND a.mode='include') extra_people
      FROM checklist_templates t LEFT JOIN departments d ON d.id=t.department_id LEFT JOIN designations g ON g.id=t.designation_id ${all === '1' ? '' : 'WHERE t.is_active'} ORDER BY t.is_active DESC, t.name`);
    const items = t.length ? await this.db.q(`SELECT * FROM checklist_template_items WHERE template_id = ANY($1) AND is_active ORDER BY position, id`, [t.map((x: any) => x.id)]) : [];
    const people = t.length ? await this.db.q(`SELECT a.*, e.first_name || ' ' || COALESCE(e.last_name,'') employee, e.employee_code FROM checklist_assignments a JOIN employees e ON e.id=a.employee_id WHERE a.template_id = ANY($1)`, [t.map((x: any) => x.id)]) : [];
    return t.map((x: any) => ({ ...x, items: items.filter((i: any) => i.template_id === x.id), people: people.filter((a: any) => a.template_id === x.id) }));
  }
  private async saveItems(c: any, tid: number, items: any[]) {
    await c.query('UPDATE checklist_template_items SET is_active=false WHERE template_id=$1', [tid]);
    let pos = 0;
    for (const raw of items) {
      const i = pick(raw, ITEM_SCHEMA); pos++;
      if (i.link === 'stock_use' && i.kind && i.kind !== 'number') throw new BadRequestException(`${i.title}: stock items must be a number`);
      if (i.link?.startsWith('vehicle_') && i.kind && i.kind !== 'number') throw new BadRequestException(`${i.title}: vehicle readings must be a number`);
      await c.query(`INSERT INTO checklist_template_items(template_id, position, title, instructions, kind, unit, min_value, max_value, required, evidence, link, material_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [tid, pos, i.title.trim(), i.instructions ?? null, i.kind ?? 'check', i.unit ?? null, i.min_value ?? null, i.max_value ?? null, i.required ?? true, i.evidence ?? 'none', i.link ?? 'none', i.material_id ?? null]);
    }
    if (!pos) throw new BadRequestException('Add at least one checklist item');
  }
  @Perm('tasks.manage') @Post('checklists/templates') async create(@Body() b: any, @User() u: AuthUser) {
    this.admin(u);
    const d = pick(b, TPL_SCHEMA); const items = Array.isArray(b?.items) ? b.items : [];
    if (['weekdays', 'weekly'].includes(d.frequency) && !(d.weekdays ?? []).length) throw new BadRequestException('Choose the days');
    const id = await this.db.tx(async c => {
      const t = (await c.query(`INSERT INTO checklist_templates(name, description, department_id, designation_id, frequency, weekdays, month_day, due_time, review_required, skip_off_days, is_active, created_by)
        VALUES ($1,$2,$3,$4,COALESCE($5,'daily'),COALESCE($6::int[],'{}'),$7,COALESCE($8::time,'18:00'),COALESCE($9,false),COALESCE($10,true),COALESCE($11,true),$12) RETURNING id`,
        [d.name.trim(), d.description ?? null, d.department_id ?? null, d.designation_id ?? null, d.frequency ?? null, d.weekdays ?? null, d.month_day ?? null, d.due_time ?? null, d.review_required ?? null, d.skip_off_days ?? null, d.is_active ?? null, u.userId])).rows[0];
      await this.saveItems(c, t.id, items); return t.id;
    });
    await this.audit.log(u, 'create', 'checklist_templates', id, null, { name: d.name }); return { id };
  }
  /** Edit = new version. Runs already created keep their own copy of the items. */
  @Perm('tasks.manage') @Put('checklists/templates/:id') async update(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    this.admin(u);
    const tid = idParam(id); const before = await this.db.one('SELECT * FROM checklist_templates WHERE id=$1', [tid]); if (!before) throw new NotFoundException();
    const d = pick(b, { ...TPL_SCHEMA, name: { type: 'string', maxLen: 150 } }, true);
    await this.db.tx(async c => {
      const keys = Object.keys(d).filter(k => d[k] !== undefined);
      if (keys.length) await c.query(`UPDATE checklist_templates SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')}, updated_at=now() WHERE id=$1`, [tid, ...keys.map(k => d[k])]);
      if (Array.isArray(b?.items)) await this.saveItems(c, tid, b.items);
      await c.query('UPDATE checklist_templates SET version=version+1, updated_at=now() WHERE id=$1', [tid]);
    });
    await this.audit.log(u, 'update', 'checklist_templates', tid, { version: before.version }, d); return { id: tid };
  }
  @Perm('tasks.manage') @Post('checklists/templates/:id/duplicate') async duplicate(@Param('id') id: string, @User() u: AuthUser) {
    const t = (await this.templates('1')).find((x: any) => x.id === idParam(id)); if (!t) throw new NotFoundException();
    return this.create({ name: `${t.name} (copy)`, description: t.description, frequency: t.frequency, weekdays: t.weekdays, month_day: t.month_day, due_time: String(t.due_time).slice(0, 5), review_required: t.review_required, skip_off_days: t.skip_off_days, is_active: false,
      items: t.items.map((i: any) => ({ ...i, min_value: i.min_value != null ? Number(i.min_value) : undefined, max_value: i.max_value != null ? Number(i.max_value) : undefined, id: undefined, template_id: undefined, position: undefined, is_active: undefined, unit: i.unit ?? undefined, instructions: i.instructions ?? undefined, material_id: i.material_id ?? undefined })) }, u);
  }
  @Perm('tasks.manage') @Post('checklists/templates/:id/people') async people(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    this.admin(u);
    const tid = idParam(id); const d = pick(b, { employee_id: { type: 'int', required: true }, mode: { type: 'string', enum: ['include', 'exclude', 'remove'] }, effective_from: 'date', effective_to: 'date' });
    if (d.mode === 'remove') await this.db.q('DELETE FROM checklist_assignments WHERE template_id=$1 AND employee_id=$2', [tid, d.employee_id]);
    else await this.db.q(`INSERT INTO checklist_assignments(template_id, employee_id, mode, effective_from, effective_to, created_by) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (template_id, employee_id) DO UPDATE SET mode=EXCLUDED.mode, effective_from=EXCLUDED.effective_from, effective_to=EXCLUDED.effective_to`, [tid, d.employee_id, d.mode ?? 'include', d.effective_from ?? null, d.effective_to ?? null, u.userId]);
    await this.audit.log(u, 'checklist.people', 'checklist_templates', tid, null, d); return { ok: true };
  }
  @Perm('tasks.manage') @Get('checklists/masters') async masters(@User() u: AuthUser) {
    this.admin(u);
    return { departments: await this.db.q('SELECT id, name FROM departments WHERE is_active ORDER BY name'), designations: await this.db.q('SELECT id, name FROM designations WHERE is_active ORDER BY name'),
      materials: await this.db.q('SELECT id, name, unit FROM materials WHERE is_active ORDER BY name') };
  }
  @Perm('tasks.manage') @Get('checklists/masters/employees') async emps(@User() u: AuthUser) {
    this.admin(u); return this.db.q(`SELECT id, first_name || ' ' || COALESCE(last_name,'') name, employee_code FROM employees WHERE status='active' ORDER BY first_name`);
  }
  /** Who would get this template today (preview for Admin). */
  @Perm('tasks.manage') @Get('checklists/templates/:id/preview') async preview(@Param('id') id: string, @Query('date') date: string) {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') ? date : istDate(); const tid = idParam(id);
    const emps = await this.db.q(`SELECT id, first_name || ' ' || COALESCE(last_name,'') name, employee_code FROM employees WHERE status='active' ORDER BY first_name`);
    const out: any[] = []; for (const e of emps) if ((await this.core.templatesFor(e.id, d)).some((t: any) => t.id === tid)) out.push(e);
    return { date: d, employees: out };
  }
  @Perm('settings.manage') @Post('checklists/jobs/run') async runJob(@Body() b: any) { const d = pick(b, { date: 'date', time: 'string' }); const date = d.date ?? istDate(); await this.core.ensureAll(date); return { reminded: await this.daily.remind(date, d.time ?? '23:59') }; }
}
