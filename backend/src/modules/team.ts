import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User, can, scopeFilter } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { Calc, istDate } from './calc';
import { dailyRegister } from './attendance';

/** (40) Tell the employee's reporting manager (and site supervisor) about late arrival / punch outside site / not punched out. */
export async function managerAlert(db: Db, notify: Notify, eid: number, kind: 'late' | 'outside_site' | 'not_punched_out' | 'early_out', title: string, body: string) {
  try {
    const cfg = (await db.one(`SELECT value FROM system_settings WHERE key='manager_alerts'`))?.value ?? {};
    if (cfg[kind] === false) return;
    const e = await db.one('SELECT reporting_manager_id, site_id FROM employees WHERE id=$1', [eid]); if (!e) return;
    const ids = (await db.q(`SELECT u.id FROM users u WHERE u.is_active AND (u.employee_id=$1 OR u.employee_id IN (SELECT e2.id FROM employees e2 JOIN users u2 ON u2.employee_id=e2.id JOIN roles r ON r.id=u2.role_id WHERE r.key='site_manager' AND e2.site_id=$2 AND e2.id<>$3))`,
      [e.reporting_manager_id ?? -1, e.site_id ?? -1, eid])).map((x: any) => x.id);
    if (ids.length) await notify.send(ids, title, body, 'team', { type: 'employee', id: eid });
  } catch { /* alerts never block a punch */ }
}

/** Manager / Supervisor tools: My Team (27), punch reminder (29), mark attendance (30), delegation (33), site daily report (36, 5, 77). */
@Controller()
export class TeamController {
  constructor(private db: Db, private audit: Audit, private notify: Notify, private calc: Calc) {}

  /** My team = people reporting to me; with attendance.read → everyone in my scope. */
  private teamSql(u: AuthUser, p: any[]) {
    if (can(u, '*')) return 'true';
    p.push(u.employeeId ?? -1); const direct = `(e.reporting_manager_id=$${p.length} OR e.senior_id=$${p.length})`;
    if (can(u, 'attendance.read')) return `(${direct} OR ${scopeFilter(u, 'e', p)})`;
    return direct;
  }

  @Get('team/today') async today(@User() u: AuthUser, @Query('date') date?: string) {
    const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : istDate(); const p: any[] = []; const scope = this.teamSql(u, p);
    const rows = await dailyRegister(this.db, this.calc, day, scope, p);
    const tasks = new Map((await this.db.q(`SELECT assigned_to, count(*) FILTER (WHERE status = ANY('{open,in_progress,paused,reopened,submitted}'))::int open,
        count(*) FILTER (WHERE status = ANY('{open,in_progress,paused,reopened}') AND due_date < $1)::int overdue FROM tasks GROUP BY assigned_to`, [day])).map((r: any) => [r.assigned_to, r]));
    const logs = new Map((await this.db.q('SELECT employee_id, count(*)::int n FROM work_logs WHERE log_date=$1 GROUP BY employee_id', [day])).map((r: any) => [r.employee_id, r.n]));
    const out = rows.filter((r: any) => r.id !== u.employeeId).map((r: any) => ({ ...r, open_tasks: tasks.get(r.id)?.open ?? 0, overdue_tasks: tasks.get(r.id)?.overdue ?? 0, work_logs_today: logs.get(r.id) ?? 0 }));
    const c = (f: (r: any) => boolean) => out.filter(f).length;
    return { date: day, summary: { total: out.length, present: c(r => !!r.punch_in_at), not_in: c(r => !r.punch_in_at && !['on_leave', 'holiday', 'weekly_off'].includes(r.status)), on_leave: c(r => r.status === 'on_leave'), late: c(r => r.late_minutes > 0), working: c(r => r.punch_in_at && !r.punch_out_at), overdue_tasks: out.reduce((a, r) => a + r.overdue_tasks, 0) }, rows: out };
  }

  /** (29) Punch reminder to chosen people, or to everyone in my team who has not punched in. */
  @Post('team/remind') async remind(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { employee_ids: 'int[]', message: 'text' });
    const team = (await this.today(u)).rows; const allowed = new Set(team.map((r: any) => r.id));
    const targets = d.employee_ids?.length ? d.employee_ids.filter((x: number) => allowed.has(x)) : team.filter((r: any) => !r.punch_in_at && !['on_leave', 'holiday', 'weekly_off'].includes(r.status)).map((r: any) => r.id);
    if (!targets.length) return { sent: 0 };
    const me = u.employeeId ? await this.db.one(`SELECT first_name FROM employees WHERE id=$1`, [u.employeeId]) : null;
    const users = (await this.db.q('SELECT id FROM users WHERE employee_id = ANY($1::int[]) AND is_active', [targets])).map((x: any) => x.id);
    await this.notify.send(users, '⏰ Punch in करें', d.message ?? `${me?.first_name ?? 'Manager'}: अभी तक आपकी हाज़िरी नहीं लगी है। SDI HRMS app खोलकर punch in करें।`, 'reminder');
    await this.audit.log(u, 'remind', 'employees', 0, null, { targets }); return { sent: users.length };
  }

  /** (30) Supervisor / HR marks attendance for a team member (no phone, network problem…) – reason required, kept in history. */
  @Perm('attendance.manage') @Post('attendance/mark') async mark(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { employee_id: { type: 'int', required: true }, work_date: { type: 'date', required: true }, punch_in_at: { type: 'string', required: true }, punch_out_at: 'string', reason: { type: 'text', required: true }, site_id: 'int' });
    for (const k of ['punch_in_at', 'punch_out_at']) if (d[k] && isNaN(Date.parse(d[k]))) throw new BadRequestException(`${k} must be a date-time`);
    if (d.punch_out_at && Date.parse(d.punch_out_at) <= Date.parse(d.punch_in_at)) throw new BadRequestException('Punch-out must be after punch-in');
    if (d.work_date > istDate()) throw new BadRequestException('Cannot mark a future date');
    const p: any[] = [d.employee_id]; const e = await this.db.one(`SELECT e.id FROM employees e WHERE e.id=$1 AND ${scopeFilter(u, 'e', p)}`, p); if (!e) throw new ForbiddenException('Not in your team');
    const lock = await this.db.one(`SELECT 1 FROM payroll_runs WHERE period=$1 AND status='locked'`, [d.work_date.slice(0, 7)]); if (lock) throw new BadRequestException('Payroll for this month is locked');
    return this.db.tx(async c => {
      const before = (await c.query('SELECT * FROM attendance WHERE employee_id=$1 AND work_date=$2', [d.employee_id, d.work_date])).rows[0] ?? null;
      const a = (await c.query(`INSERT INTO attendance(employee_id, work_date, punch_in_at, punch_out_at, in_site_id, duty_type, source, session_count) VALUES ($1,$2,$3,$4,$5,'site','admin',1)
        ON CONFLICT (employee_id, work_date) DO UPDATE SET punch_in_at=EXCLUDED.punch_in_at, punch_out_at=COALESCE(EXCLUDED.punch_out_at, attendance.punch_out_at), in_site_id=COALESCE(EXCLUDED.in_site_id, attendance.in_site_id), source='admin', updated_at=now() RETURNING *`,
        [d.employee_id, d.work_date, d.punch_in_at, d.punch_out_at ?? null, d.site_id ?? null])).rows[0];
      const day = (await this.calc.evaluate(d.employee_id, d.work_date, d.work_date)).days[0];
      await c.query(`UPDATE attendance SET worked_minutes=$2, late_minutes=$3, early_minutes=$4, overtime_minutes=$5, day_status=$6 WHERE id=$1`, [a.id, day.worked_minutes ?? 0, day.late_minutes ?? 0, day.early_minutes ?? 0, day.overtime_minutes ?? 0, day.status]).catch(() => {});
      await c.query(`INSERT INTO attendance_history(attendance_id, changed_by, change_type, before, after, reason) VALUES ($1,$2,'marked_by_manager',$3,$4,$5)`, [a.id, u.userId, before ? JSON.stringify(before) : null, JSON.stringify(a), d.reason]);
      await this.audit.log(u, 'mark', 'attendance', a.id, before, a, c);
      const eu = await this.notify.userOfEmployee(d.employee_id, c); if (eu) await this.notify.send([eu], 'आपकी हाज़िरी लगाई गई', `${d.work_date} · कारण: ${d.reason}`, 'attendance', undefined, c);
      return a;
    });
  }

  // ---------------- (33) Delegation of approvals while on leave
  @Get('me/delegations') myDelegations(@User() u: AuthUser) {
    return this.db.q(`SELECT d.*, fu.email from_email, tu.email to_email, fe.first_name || ' ' || COALESCE(fe.last_name,'') from_name, te.first_name || ' ' || COALESCE(te.last_name,'') to_name
      FROM approval_delegations d JOIN users fu ON fu.id=d.from_user JOIN users tu ON tu.id=d.to_user LEFT JOIN employees fe ON fe.id=fu.employee_id LEFT JOIN employees te ON te.id=tu.employee_id
      WHERE (d.from_user=$1 OR d.to_user=$1) AND d.revoked_at IS NULL AND d.to_date >= $2 ORDER BY d.from_date`, [u.userId, istDate()]);
  }
  @Perm('approvals.act') @Post('me/delegations') async delegate(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { to_user: { type: 'int', required: true }, from_date: { type: 'date', required: true }, to_date: { type: 'date', required: true }, note: 'text' });
    if (d.to_user === u.userId) throw new BadRequestException('Choose someone else');
    if (d.to_date < d.from_date) throw new BadRequestException('End date must be after start date');
    const to = await this.db.one(`SELECT u.id, r.permissions FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=$1 AND u.is_active`, [d.to_user]); if (!to) throw new BadRequestException('User not found');
    const r = await this.db.one('INSERT INTO approval_delegations(from_user, to_user, from_date, to_date, note) VALUES ($1,$2,$3,$4,$5) RETURNING *', [u.userId, d.to_user, d.from_date, d.to_date, d.note ?? null]);
    await this.notify.send([d.to_user], 'Approvals आपको सौंपे गए', `${d.from_date} से ${d.to_date} तक आप ${u.email} की जगह approve करेंगे`, 'approval');
    await this.audit.log(u, 'create', 'approval_delegations', r.id, null, r); return r;
  }
  @Get('delegation-candidates') candidates(@User() u: AuthUser) {
    return this.db.q(`SELECT u.id, u.email, r.key role, e.first_name || ' ' || COALESCE(e.last_name,'') name FROM users u JOIN roles r ON r.id=u.role_id LEFT JOIN employees e ON e.id=u.employee_id
      WHERE u.is_active AND u.id <> $1 AND (r.permissions && ARRAY['*','approvals.act']::text[]) ORDER BY name`, [u.userId]);
  }
  @Post('me/delegations/:id/revoke') async revoke(@Param('id') id: string, @User() u: AuthUser) {
    const r = await this.db.one('UPDATE approval_delegations SET revoked_at=now() WHERE id=$1 AND (from_user=$2 OR $3) RETURNING *', [idParam(id), u.userId, can(u, '*')]); if (!r) throw new NotFoundException(); return r;
  }

  // ---------------- (36, 5, 77) Site daily report (DPR) with photos, labour, material used, rain / work-stopped day
  @Post('site-reports') async addReport(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { site_id: { type: 'int', required: true }, report_date: 'date', weather: { type: 'string', enum: ['sunny', 'cloudy', 'rain', 'heavy_rain', 'other'] }, work_stopped: 'bool', stop_reason: 'text',
      labour_count: { type: 'int', min: 0, max: 5000 }, work_done: { type: 'text', required: true }, tomorrow_plan: 'text', issues: 'text', photo_ids: 'string[]' });
    if (!u.employeeId && !can(u, '*')) throw new ForbiddenException('Only staff can submit a site report');
    const date = d.report_date ?? istDate(); if (date > istDate()) throw new BadRequestException('Cannot report a future date');
    if (d.work_stopped && !d.stop_reason) throw new BadRequestException('काम क्यों बंद रहा, कारण लिखें');
    const photos = (d.photo_ids ?? []).slice(0, 12);
    const r = await this.db.one(`INSERT INTO site_daily_reports(site_id, report_date, submitted_by, weather, work_stopped, stop_reason, labour_count, work_done, tomorrow_plan, issues, photo_ids) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::uuid[])
      ON CONFLICT (site_id, report_date) DO UPDATE SET weather=EXCLUDED.weather, work_stopped=EXCLUDED.work_stopped, stop_reason=EXCLUDED.stop_reason, labour_count=EXCLUDED.labour_count, work_done=EXCLUDED.work_done,
        tomorrow_plan=EXCLUDED.tomorrow_plan, issues=EXCLUDED.issues, photo_ids=EXCLUDED.photo_ids, submitted_by=EXCLUDED.submitted_by, updated_at=now() RETURNING *`,
      [d.site_id, date, u.userId, d.weather ?? null, d.work_stopped ?? false, d.stop_reason ?? null, d.labour_count ?? null, d.work_done, d.tomorrow_plan ?? null, d.issues ?? null, photos]);
    const site = await this.db.one('SELECT name FROM sites WHERE id=$1', [d.site_id]);
    const bosses = (await this.db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND r.key = ANY('{super_admin,admin,founder,director}')`)).map((x: any) => x.id).filter((x: number) => x !== u.userId);
    await this.notify.send(bosses, `${d.work_stopped ? '⛔ काम बंद' : '📋 Site report'}: ${site?.name ?? ''}`, d.work_stopped ? (d.stop_reason ?? '') : d.work_done.slice(0, 140), 'site_report', { type: 'site_daily_reports', id: r.id });
    return r;
  }
  @Get('site-reports') async reports(@Query() q: any, @User() u: AuthUser) {
    const p: any[] = []; const w: string[] = [];
    if (q.site_id) { p.push(Number(q.site_id)); w.push(`r.site_id=$${p.length}`); }
    if (q.from) { p.push(q.from); w.push(`r.report_date >= $${p.length}`); } if (q.to) { p.push(q.to); w.push(`r.report_date <= $${p.length}`); }
    if (!can(u, 'attendance.read') && !can(u, 'tasks.manage')) { p.push(u.userId); w.push(`r.submitted_by=$${p.length}`); }
    const rows = await this.db.q(`SELECT r.*, s.name site, COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), us.email) submitted_by_name,
        (SELECT count(*) FROM attendance a JOIN employees x ON x.id=a.employee_id WHERE a.work_date=r.report_date AND (a.in_site_id=r.site_id OR x.site_id=r.site_id))::int staff_present,
        (SELECT json_agg(json_build_object('material', m.name, 'unit', m.unit, 'qty', mm.quantity)) FROM material_movements mm JOIN materials m ON m.id=mm.material_id WHERE mm.site_id=r.site_id AND mm.kind='used' AND (mm.created_at AT TIME ZONE 'Asia/Kolkata')::date=r.report_date AND mm.status <> 'cancelled') materials_used
      FROM site_daily_reports r JOIN sites s ON s.id=r.site_id LEFT JOIN users us ON us.id=r.submitted_by LEFT JOIN employees e ON e.id=us.employee_id
      ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY r.report_date DESC, s.name LIMIT 300`, p);
    return rows;
  }
  @Perm('tasks.manage') @Post('site-reports/:id/review') async reviewReport(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b ?? {}, { review_note: 'text' });
    const r = await this.db.one('UPDATE site_daily_reports SET reviewed_by=$2, reviewed_at=now(), review_note=$3 WHERE id=$1 RETURNING *', [idParam(id), u.userId, d.review_note ?? null]); if (!r) throw new NotFoundException();
    if (r.submitted_by && r.submitted_by !== u.userId) await this.notify.send([r.submitted_by], 'Site report देख लिया ✓', d.review_note ?? '', 'site_report'); return r;
  }
  /** Sites list for supervisors (used by the app's site report form). */
  @Get('my-sites') async mySites(@User() u: AuthUser) {
    if (can(u, '*') || can(u, 'tasks.manage') || can(u, 'attendance.read')) return this.db.q('SELECT id, name FROM sites WHERE is_active ORDER BY name');
    return this.db.q('SELECT s.id, s.name FROM sites s JOIN employees e ON e.site_id=s.id WHERE e.id=$1', [u.employeeId ?? -1]);
  }
}
