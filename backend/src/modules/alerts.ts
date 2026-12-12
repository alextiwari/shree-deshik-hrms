import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Logger, OnModuleDestroy, OnModuleInit, Param, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { istDate } from './calc';
import { checklistScope, isCompany } from './checklists';

/** Everything with an end date, in one list (#8). `hr` = person may see employee papers. */
export async function expiringItems(db: Db, days: number, opts: { hr: boolean; org: boolean; assets: boolean }) {
  const t = istDate(); const p = [t, days];
  const parts: string[] = [];
  if (opts.hr) {
    parts.push(`SELECT 'employee_document' kind, d.id, d.doc_type title, e.first_name || ' ' || COALESCE(e.last_name,'') who, d.expiry_date until, '/employees/' link FROM employee_documents d JOIN employees e ON e.id=d.employee_id WHERE e.status <> 'exited' AND d.expiry_date IS NOT NULL AND d.expiry_date <= $1::date + $2::int`);
    parts.push(`SELECT 'insurance' kind, ip.id, COALESCE(ip.insurer,'Health insurance') || ' ' || COALESCE(ip.policy_no,'') title, e.first_name || ' ' || COALESCE(e.last_name,'') who, ip.end_date until, '/insurance/' link FROM insurance_policies ip JOIN employees e ON e.id=ip.employee_id WHERE e.status <> 'exited' AND ip.end_date IS NOT NULL AND ip.end_date <= $1::date + $2::int`);
  }
  if (opts.org) parts.push(`SELECT 'project_document' kind, d.id, d.title, COALESCE(pr.name,'Company') who, d.expires_on until, '/documents/' link FROM project_documents d LEFT JOIN projects pr ON pr.id=d.project_id WHERE d.expires_on IS NOT NULL AND d.expires_on <= $1::date + $2::int`);
  if (opts.assets) {
    for (const [col, name] of [['insurance_until', 'Vehicle insurance'], ['puc_until', 'Vehicle PUC'], ['fitness_until', 'Vehicle fitness'], ['permit_until', 'Vehicle permit']])
      parts.push(`SELECT 'vehicle' kind, v.id, '${name}' title, v.number who, v.${col} until, '/vehicles/' link FROM vehicles v WHERE v.is_active AND v.${col} IS NOT NULL AND v.${col} <= $1::date + $2::int`);
    parts.push(`SELECT 'asset_warranty' kind, a.id, 'Warranty – ' || a.name title, a.asset_code who, a.warranty_until until, '/assets/' link FROM assets a WHERE a.status NOT IN ('retired','lost') AND a.warranty_until IS NOT NULL AND a.warranty_until <= $1::date + $2::int`);
  }
  if (!parts.length) return [];
  const rows = await db.q(`SELECT x.*, (x.until - $1::date) days_left FROM (${parts.join(' UNION ALL ')}) x WHERE x.until >= $1::date - 60 ORDER BY x.until`, p);
  return rows;
}

/** 30 / 7 / 1 days before something ends (and on the day): HR gets employee papers, Admin gets company papers, vehicles and warranties. Once a day. */
@Injectable()
export class ExpiryDaily implements OnModuleInit, OnModuleDestroy {
  private timer: any; private log = new Logger('ExpiryDaily');
  constructor(private db: Db, private notify: Notify) {}
  onModuleInit() { if (process.env.NODE_ENV !== 'test') this.timer = setInterval(() => this.tick().catch(e => this.log.warn(String(e))), 15 * 60_000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
  async tick() {
    const now = new Date(Date.now() + 330 * 60000); if (now.getUTCHours() < 9) return; const day = now.toISOString().slice(0, 10);
    const last = await this.db.one(`SELECT value->>'day' d FROM system_settings WHERE key='job_expiry_daily'`); if (last?.d === day) return;
    await this.db.q(`INSERT INTO system_settings(key, value) VALUES ('job_expiry_daily', $1) ON CONFLICT (key) DO UPDATE SET value=$1`, [{ day }]);
    await this.run();
  }
  private async usersWith(perms: string[]) {
    return (await this.db.q(`SELECT DISTINCT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND ('*' = ANY(r.permissions) OR r.permissions && $1::text[]
      OR EXISTS (SELECT 1 FROM user_extra_roles ur JOIN roles r2 ON r2.id=ur.role_id WHERE ur.user_id=u.id AND r2.permissions && $1::text[]))`, [perms])).map((x: any) => x.id);
  }
  async run(day = istDate()) {
    const due = (rows: any[]) => rows.filter((r: any) => [30, 7, 1, 0].includes(Number(r.days_left)));
    const fmt = (rows: any[]) => rows.slice(0, 6).map((r: any) => `${r.title} – ${r.who} (${Number(r.days_left) === 0 ? 'today' : `${r.days_left} days`})`).join('\n') + (rows.length > 6 ? `\n+${rows.length - 6} more` : '');
    void day;
    const hrRows = due(await expiringItems(this.db, 30, { hr: true, org: false, assets: false }));
    const orgRows = due(await expiringItems(this.db, 30, { hr: false, org: true, assets: true }));
    if (hrRows.length) await this.notify.send(await this.usersWith(['hr.lifecycle']), `⏳ ${hrRows.length} employee paper(s) ending soon`, fmt(hrRows), 'hr').catch(() => {});
    if (orgRows.length) await this.notify.send(await this.usersWith(['org.manage', 'assets.manage']), `⏳ ${orgRows.length} document(s) / vehicle paper(s) ending soon`, fmt(orgRows), 'admin').catch(() => {});
    return { hr: hrRows.length, org: orgRows.length };
  }
}

@Controller()
export class AlertsController {
  constructor(private db: Db, private audit: Audit, private notify: Notify, private daily: ExpiryDaily) {}

  /** "Ending soon" list for the dashboard: only what this person may see. */
  @Get('expiring') async expiring(@Query('days') days: string, @User() u: AuthUser) {
    const opts = { hr: can(u, 'hr.lifecycle'), org: can(u, 'org.manage') || can(u, 'construction.view'), assets: can(u, 'assets.manage') || can(u, 'org.manage') };
    if (!opts.hr && !opts.org && !opts.assets) throw new ForbiddenException();
    const d = Math.min(Math.max(Number(days) || 30, 1), 180); return expiringItems(this.db, d, opts);
  }
  @Perm('settings.manage') @Post('jobs/expiry-daily/run') run() { return this.daily.run(); }

  @Get('vehicles/papers') async vehicles(@User() u: AuthUser) {
    if (!can(u, 'assets.manage') && !can(u, 'org.manage') && !can(u, 'materials.read')) throw new ForbiddenException();
    return this.db.q(`SELECT id, number, kind, is_active, insurance_until, puc_until, fitness_until, permit_until FROM vehicles ORDER BY is_active DESC, number`);
  }
  @Put('vehicles/:id/papers') async setVehicle(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    if (!can(u, 'assets.manage') && !can(u, 'org.manage')) throw new ForbiddenException();
    const d = pick(b, { insurance_until: 'date', puc_until: 'date', fitness_until: 'date', permit_until: 'date' }, true); const k = Object.keys(d); if (!k.length) throw new BadRequestException('Nothing to change');
    const before = await this.db.one('SELECT * FROM vehicles WHERE id=$1', [idParam(id)]); if (!before) throw new BadRequestException('Vehicle not found');
    const r = await this.db.one(`UPDATE vehicles SET ${k.map((x, i) => `"${x}"=$${i + 2}`).join(', ')} WHERE id=$1 RETURNING *`, [before.id, ...k.map(x => (b?.[x] === null || b?.[x] === '') ? null : (d as any)[x])]);
    await this.audit.log(u, 'update', 'vehicles', before.id, before, d); return r;
  }

  // ---------------------------------------------------------------- monthly rating (#30)
  private async canRate(u: AuthUser, employeeId: number) {
    if (employeeId === u.employeeId) return false;
    const p: any[] = [employeeId]; return !!(await this.db.one(`SELECT 1 FROM employees e WHERE e.id=$1 AND ${checklistScope(u, 'e', p)}`, p));
  }
  /** Team for this month (manager / department head: own team; HR / Admin: everyone), with rating if given. */
  @Get('ratings') async team(@Query('month') month: string, @Query('department_id') dep: string, @User() u: AuthUser) {
    const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(month ?? '') ? month : istDate().slice(0, 7);
    const p: any[] = [m]; let w = checklistScope(u, 'e', p); if (dep) { p.push(idParam(dep)); w += ` AND e.department_id=$${p.length}`; }
    const rows = await this.db.q(`SELECT e.id, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, d.name department, g.name designation, r.rating, r.note, r.updated_at, ru.email rated_by
      FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN designations g ON g.id=e.designation_id LEFT JOIN employee_ratings r ON r.employee_id=e.id AND r.month=$1 LEFT JOIN users ru ON ru.id=r.rated_by
      WHERE e.status IN ('active','on_notice') AND e.id <> ${Number(u.employeeId ?? -1)} AND ${w} ORDER BY d.name NULLS LAST, name`, p);
    if (!rows.length && !isCompany(u)) throw new ForbiddenException('Only managers, department heads and HR can rate');
    return { month: m, rows, rated: rows.filter((r: any) => r.rating).length };
  }
  @Put('ratings') async rate(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { employee_id: { type: 'int', required: true }, month: { type: 'string', required: true }, rating: { type: 'int', required: true, min: 1, max: 5 }, note: { type: 'text', maxLen: 1000 } });
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(d.month)) throw new BadRequestException('month must be YYYY-MM');
    if (d.month > istDate().slice(0, 7)) throw new BadRequestException('A future month cannot be rated');
    if (!(await this.canRate(u, d.employee_id))) throw new ForbiddenException('You can rate only your own team (not yourself)');
    if (d.rating <= 2 && !d.note?.trim()) throw new BadRequestException('Write a note for a rating of 1 or 2 – it helps the employee improve');
    const before = await this.db.one('SELECT * FROM employee_ratings WHERE employee_id=$1 AND month=$2', [d.employee_id, d.month]);
    const r = await this.db.one(`INSERT INTO employee_ratings(employee_id, month, rating, note, rated_by) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (employee_id, month) DO UPDATE SET rating=$3, note=$4, rated_by=$5, updated_at=now() RETURNING *`, [d.employee_id, d.month, d.rating, d.note ?? null, u.userId]);
    await this.audit.log(u, before ? 'update' : 'create', 'employee_ratings', r.id, before, r);
    if (!before) { const eu = await this.db.one('SELECT id FROM users WHERE employee_id=$1 AND is_active', [d.employee_id]); if (eu) await this.notify.send([eu.id], '⭐ Your monthly rating', `${d.month}: ${'★'.repeat(d.rating)}${'☆'.repeat(5 - d.rating)}${d.note ? ' – ' + d.note : ''}`, 'hr').catch(() => {}); }
    return r;
  }
  @Get('me/ratings') async mine(@User() u: AuthUser) {
    if (!u.employeeId) return [];
    return this.db.q('SELECT month, rating, note, updated_at FROM employee_ratings WHERE employee_id=$1 ORDER BY month DESC LIMIT 24', [u.employeeId]);
  }
  /** Average per person and per department for a period; Excel with format=xlsx. HR / Admin: everyone; managers: own team. */
  @Get('ratings/report') async report(@Query() q: any, @User() u: AuthUser, @Res({ passthrough: true }) res: any) {
    const to = /^\d{4}-\d{2}$/.test(q.to ?? '') ? q.to : istDate().slice(0, 7); const from = /^\d{4}-\d{2}$/.test(q.from ?? '') ? q.from : to;
    const p: any[] = [from, to]; const w = checklistScope(u, 'e', p);
    const rows = await this.db.q(`SELECT e.id, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, d.name department, count(r.id)::int months, round(avg(r.rating)::numeric, 2)::float average,
        min(r.rating) lowest, max(r.rating) highest, (array_agg(r.note ORDER BY r.month DESC) FILTER (WHERE r.note IS NOT NULL))[1] last_note
      FROM employees e LEFT JOIN departments d ON d.id=e.department_id JOIN employee_ratings r ON r.employee_id=e.id AND r.month BETWEEN $1 AND $2 WHERE ${w} GROUP BY e.id, d.name ORDER BY average DESC NULLS LAST, name`, p);
    const byDept = await this.db.q(`SELECT COALESCE(d.name,'—') department, count(r.id)::int ratings, round(avg(r.rating)::numeric, 2)::float average FROM employee_ratings r JOIN employees e ON e.id=r.employee_id LEFT JOIN departments d ON d.id=e.department_id
      WHERE r.month BETWEEN $1 AND $2 AND ${w} GROUP BY 1 ORDER BY 3 DESC`, p);
    if (q.format !== 'xlsx') return { from, to, rows, by_department: byDept };
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Ratings'); ws.addRow([`Monthly ratings ${from} to ${to}`]).font = { bold: true }; ws.addRow([]);
    ws.addRow(['Code', 'Employee', 'Department', 'Months rated', 'Average', 'Lowest', 'Highest', 'Latest note']).font = { bold: true };
    for (const r of rows) ws.addRow([r.employee_code, String(r.name).trim(), r.department ?? '', r.months, r.average, r.lowest, r.highest, r.last_note ?? '']);
    [10, 24, 18, 12, 10, 8, 8, 40].forEach((wd, i) => { ws.getColumn(i + 1).width = wd; });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="ratings-${from}-${to}.xlsx"`);
    return new StreamableFile(Buffer.from(await wb.xlsx.writeBuffer()));
  }
}
