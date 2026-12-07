import { BadRequestException, Body, Controller, ConflictException, ForbiddenException, Get, NotFoundException, OnModuleInit, Param, Patch, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Db, Q } from '../core/db';
import { Audit } from '../core/audit';
import { Files, Purpose } from '../core/files';
import { Approvals } from '../core/approvals';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User, can, requireEmployee } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { Calc, istDate } from './calc';
import { LeaveEngine, SETTINGS_SCHEMA, addDays, r2 } from './leave-engine';

const KINDS = ['full_day', 'half_day', 'hourly', 'emergency', 'late_arrival', 'early_departure', 'short_break', 'wfh'] as const;
const APPLY_SCHEMA = { request_kind: { type: 'string', required: true, enum: KINDS }, leave_type_id: 'int', from_date: { type: 'date', required: true }, to_date: 'date', from_time: 'time', to_time: 'time',
  hours: { type: 'number', min: 0.25, max: 12 }, half_day_session: { type: 'string', enum: ['first_half', 'second_half'] }, reason: { type: 'text', required: true, maxLen: 2000 }, attachment_file_id: 'uuid', is_emergency: 'bool' } as const;
const EMP_NAME = `e.first_name || ' ' || COALESCE(e.last_name,'')`;

/**
 * Employees a manager may see: reporting line, departments they head, projects they manage, sites they supervise.
 * HR / Admin (leave.manage, leave.reports) see everyone.
 */
export function teamFilter(u: AuthUser, alias: string, params: any[]): string {
  if (can(u, 'leave.manage') || can(u, 'leave.reports')) return 'TRUE';
  if (!u.employeeId) return 'FALSE';
  params.push(u.employeeId); const me = `$${params.length}`;
  return `(${alias}.reporting_manager_id = ${me} OR ${alias}.senior_id = ${me} OR ${alias}.department_id IN (SELECT id FROM departments WHERE head_employee_id = ${me})
    OR ${alias}.project_id IN (SELECT id FROM projects WHERE manager_employee_id = ${me}) OR ${alias}.site_id IN (SELECT id FROM sites WHERE supervisor_employee_id = ${me})
    OR (${alias}.staff_category IN ('site_engineer','site_supervisor','site_labour') AND ${alias}.site_id IN (SELECT s.id FROM sites s JOIN projects p ON p.id=s.project_id WHERE p.manager_employee_id = ${me})))`;
}

@Controller()
export class LeaveController implements OnModuleInit {
  constructor(private db: Db, private audit: Audit, private approvals: Approvals, private files: Files, private engine: LeaveEngine, private notify: Notify, private calc: Calc) {}

  onModuleInit() {
    this.approvals.register('leave', {
      title: async (id, c) => { const r = (await c.query(`SELECT l.*, ${EMP_NAME} name, e.employee_code, t.name type_name FROM leave_requests l JOIN employees e ON e.id=l.employee_id LEFT JOIN leave_types t ON t.id=l.leave_type_id WHERE l.id=$1`, [id])).rows[0];
        const label = r.request_kind === 'wfh' ? 'Work from home' : r.request_kind.replace(/_/g, ' ');
        return { title: `${r.request_no ? r.request_no + ' · ' : ''}${label} ${r.type_name ? '(' + r.type_name + ') ' : ''}${r.from_date}${r.to_date !== r.from_date ? ' → ' + r.to_date : ''} – ${r.name} (${r.employee_code})`, employee_id: r.employee_id,
          summary: { request_no: r.request_no, kind: r.request_kind, type: r.type_name, from: r.from_date, to: r.to_date, days: r.days, hours: r.hours, session: r.half_day_session, emergency: r.is_emergency, notice_days: r.notice_days, reason: r.reason, attachment_file_id: r.attachment_file_id } }; },
      onApproved: async (id, c, by) => this.engine.onApproved(c, id, by),
      onRejected: async (id, c, _by, comment) => this.engine.onRejected(c, id, comment),
    });
    this.approvals.register('comp_off', {
      title: async (id, c) => { const r = (await c.query(`SELECT x.*, ${EMP_NAME} name, e.employee_code FROM comp_off_earnings x JOIN employees e ON e.id=x.employee_id WHERE x.id=$1`, [id])).rows[0];
        return { title: `Comp-off claim ${r.days} day – worked on ${r.day_kind.replace('_', ' ')} ${r.work_date} – ${r.name} (${r.employee_code})`, employee_id: r.employee_id,
          summary: { work_date: r.work_date, day_kind: r.day_kind, days: r.days, worked_minutes: r.worked_minutes, reason: r.reason } }; },
      onApproved: async (id, c, by) => this.engine.onCompOffApproved(c, id, by),
      onRejected: async (id, c, _by, comment) => { await c.query(`UPDATE comp_off_earnings SET status='rejected', decision_comment=$2, decided_at=now() WHERE id=$1 AND status='pending'`, [id, comment]); },
    });
  }

  // ================================================================== EMPLOYEE
  @Post('me/leave') async apply(@Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u);
    const d = pick(b, APPLY_SCHEMA as any) as any;
    return this.submit({ ...d, employee_id: eid }, u, false);
  }
  private async submit(d: any, u: AuthUser, byHr: boolean, directApprove = false, approveComment?: string) {
    const res = await this.db.tx(async c => {
      const { request: r } = await this.engine.createRequest(c, d, u, { byHr });
      if (directApprove) {
        // Exceptional / HR-entered leave approved directly by an authorized HR user (policy §18) – fully audited
        await this.engine.onApproved(c, r.id, u);
        await c.query(`UPDATE leave_requests SET decision_comment=$2 WHERE id=$1`, [r.id, approveComment ?? `Approved directly by ${u.email}`]);
        await this.audit.log(u, 'leave.direct_approve', 'leave_requests', r.id, null, { request_no: r.request_no, comment: approveComment }, c);
        const empUser = await this.notify.userOfEmployee(r.employee_id, c);
        if (empUser) await this.notify.send([empUser], `Leave ${r.request_no} approved`, `${r.from_date}${r.to_date !== r.from_date ? ' → ' + r.to_date : ''} entered and approved by HR`, 'decision', { type: 'leave', id: r.id }, c);
        return { ...r, status: 'approved', workflow: { workflow: 'direct', mode: 'direct', pending_approvers: 0 } };
      }
      const wf = await this.approvals.start('leave', r.id, d.employee_id, c);
      const approvers = (await c.query(`SELECT t.step_index + 1 level, t.approver_kind, t.status, COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), u.email) name FROM approval_tasks t JOIN users u ON u.id=t.approver_user_id
        LEFT JOIN employees e ON e.id=u.employee_id WHERE t.request_type='leave' AND t.request_id=$1 ORDER BY t.step_index, t.id`, [r.id])).rows.map(a => ({ ...a, name: String(a.name).trim() }));
      const empUser = await this.notify.userOfEmployee(d.employee_id, c);
      if (empUser) await this.notify.send([empUser], `Leave request ${r.request_no} submitted`, `Waiting for approval. Leave is not approved until authorized – check the status in the app.`, 'leave', { type: 'leave', id: r.id }, c);
      await this.audit.log(u, byHr ? 'leave.apply_for' : 'leave.apply', 'leave_requests', r.id, null, { request_no: r.request_no, days: r.days }, c);
      return { ...r, workflow: wf, approvers };
    });
    return res;
  }
  /** Check a request before sending: working days, holidays skipped, balance left, who approves. Nothing is saved. */
  @Post('me/leave/preview') async previewApply(@Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u);
    const d = pick({ reason: '-', ...b }, APPLY_SCHEMA as any) as any;
    return this.db.tx(async c => {
      const { preview } = await this.engine.createRequest(c, { ...d, employee_id: eid }, u, { dryRun: true });
      return { ...preview, approvers: await this.approvals.previewChain('leave', eid, c) };
    });
  }
  /** Decisions the employee has not seen yet → app shows "Congratulations, leave approved" / "not approved" once. */
  @Get('me/leave/updates') async updates(@User() u: AuthUser) {
    const eid = requireEmployee(u);
    const leave = await this.db.q(`SELECT l.id, l.request_no, l.request_kind, l.status, l.from_date, l.to_date, l.days, l.half_day_session, l.decision_comment, l.decided_at, t.name type_name, t.code,
        (SELECT COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), us.email) FROM approval_tasks ap JOIN users us ON us.id=ap.approver_user_id LEFT JOIN employees e ON e.id=us.employee_id
          WHERE ap.request_type='leave' AND ap.request_id=l.id AND ap.status IN ('approved','rejected') ORDER BY ap.decided_at DESC NULLS LAST LIMIT 1) decided_by,
        (SELECT ap.comment FROM approval_tasks ap WHERE ap.request_type='leave' AND ap.request_id=l.id AND ap.status='rejected' LIMIT 1) reject_comment
      FROM leave_requests l LEFT JOIN leave_types t ON t.id=l.leave_type_id
      WHERE l.employee_id=$1 AND l.status IN ('approved','rejected') AND l.employee_seen_at IS NULL AND COALESCE(l.decided_at, l.created_at) > now() - interval '30 days' ORDER BY l.decided_at`, [eid]);
    const compOff = await this.db.q(`SELECT id, work_date, days, status, expires_on, decision_comment FROM comp_off_earnings WHERE employee_id=$1 AND status IN ('approved','rejected') AND employee_seen_at IS NULL AND COALESCE(decided_at, created_at) > now() - interval '30 days' ORDER BY decided_at`, [eid]);
    return { leave: leave.map(l => ({ ...l, decision_comment: l.reject_comment ?? l.decision_comment })), comp_off: compOff };
  }
  @Post('me/leave/updates/seen') async seen(@Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u); const d = pick(b ?? {}, { leave_ids: 'int[]', comp_off_ids: 'int[]' });
    if (d.leave_ids?.length) await this.db.q(`UPDATE leave_requests SET employee_seen_at=now() WHERE employee_id=$1 AND id = ANY($2) AND employee_seen_at IS NULL`, [eid, d.leave_ids]);
    if (d.comp_off_ids?.length) await this.db.q(`UPDATE comp_off_earnings SET employee_seen_at=now() WHERE employee_id=$1 AND id = ANY($2) AND employee_seen_at IS NULL`, [eid, d.comp_off_ids]);
    return { ok: true };
  }
  @Get('me/leave') mine(@User() u: AuthUser) {
    return this.db.q(`SELECT l.*, t.name type_name, t.code type_code, t.color FROM leave_requests l LEFT JOIN leave_types t ON t.id=l.leave_type_id WHERE l.employee_id=$1 ORDER BY l.id DESC LIMIT 500`, [requireEmployee(u)]);
  }
  @Get('me/leave/balances') async balances(@User() u: AuthUser, @Query('year') y?: string) {
    const year = y ? Number(y) : Number(istDate().slice(0, 4)); if (!Number.isInteger(year)) throw new BadRequestException('year');
    return this.engine.balances(this.db.pool, requireEmployee(u), year);
  }
  @Get('me/leave/dashboard') myDashboard(@User() u: AuthUser) { return this.dashboardFor(requireEmployee(u)); }
  @Get('me/leave/ledger') myLedger(@User() u: AuthUser, @Query('year') y?: string) { return this.ledgerOf(requireEmployee(u), y ? Number(y) : Number(istDate().slice(0, 4))); }
  @Get('me/leave/:id/trail') async trail(@Param('id') id: string, @User() u: AuthUser) {
    const l = await this.db.one('SELECT employee_id FROM leave_requests WHERE id=$1', [idParam(id)]);
    if (!l || l.employee_id !== u.employeeId) throw new NotFoundException(); return this.approvals.trail('leave', Number(id));
  }
  @Post('me/leave/:id/cancel') async cancel(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u); const d = pick(b ?? {}, { reason: 'text' });
    return this.db.tx(async c => {
      const l = (await c.query('SELECT id FROM leave_requests WHERE id=$1 AND employee_id=$2', [idParam(id), eid])).rows[0]; if (!l) throw new NotFoundException();
      return this.engine.cancel(c, l.id, u, d.reason ?? null, { byHr: false });
    });
  }
  @Get('me/holidays') myHolidays(@User() u: AuthUser, @Query('year') y?: string) {
    const year = y ? Number(y) : Number(istDate().slice(0, 4)); const eid = requireEmployee(u);
    return this.db.q(`SELECT h.holiday_date, h.name, h.holiday_type, h.is_paid, h.is_compulsory FROM holidays h JOIN employees e ON e.id=$1 WHERE extract(year from h.holiday_date)=$2
      AND (h.scope='company' OR (h.scope='department' AND h.department_id=e.department_id) OR (h.scope='site' AND h.site_id=e.site_id) OR (h.scope='employee' AND h.employee_id=e.id)) ORDER BY h.holiday_date`, [eid, year]);
  }

  // ---- compensatory off claims (policy §11)
  @Post('me/comp-off') async claimCompOff(@Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u);
    const d = pick(b, { work_date: { type: 'date', required: true }, days: { type: 'number', enum: undefined, min: 0.5, max: 1 }, reason: { type: 'text', required: true } });
    return this.createCompOff(eid, d, u);
  }
  @Get('me/comp-off') myCompOff(@User() u: AuthUser) {
    return this.db.q(`SELECT x.*, (x.days - x.days_used - x.days_expired) remaining FROM comp_off_earnings x WHERE employee_id=$1 ORDER BY work_date DESC`, [requireEmployee(u)]);
  }
  private async createCompOff(eid: number, d: any, u: AuthUser, byHr = false) {
    const s = await this.engine.settings(); const today = istDate();
    if (d.work_date > today) throw new BadRequestException('Comp-off can be claimed only after working on that day');
    if (!byHr && d.work_date < addDays(today, -s.comp_off_claim_within_days)) throw new BadRequestException(`Comp-off must be claimed within ${s.comp_off_claim_within_days} days of working`);
    if (d.days != null && ![0.5, 1].includes(d.days)) throw new BadRequestException('days must be 0.5 or 1');
    return this.db.tx(async c => {
      const kind = await this.engine.compOffDayKind(c, eid, d.work_date);
      if (!kind) throw new BadRequestException(`${d.work_date} is a normal working day for you – comp-off is only for approved work on a weekly off or holiday`);
      const att = (await c.query(`SELECT id, punch_in_at, punch_out_at, worked_minutes FROM attendance WHERE employee_id=$1 AND work_date=$2`, [eid, d.work_date])).rows[0];
      if (!att?.punch_in_at) throw new BadRequestException('No attendance is recorded for that day. Work must be recorded (punched) to earn comp-off.');
      const minutes = Number(att.worked_minutes ?? (att.punch_out_at ? Math.round((Date.parse(att.punch_out_at) - Date.parse(att.punch_in_at)) / 60000) : 0));
      const earned = minutes >= s.comp_off_full_day_minutes ? 1 : minutes >= s.comp_off_half_day_minutes ? 0.5 : 0;
      if (!earned) throw new BadRequestException(`Worked ${minutes} min – at least ${s.comp_off_half_day_minutes} min are needed for ½ day comp-off`);
      const days = Math.min(d.days ?? earned, earned);
      const ex = (await c.query('SELECT id, status FROM comp_off_earnings WHERE employee_id=$1 AND work_date=$2', [eid, d.work_date])).rows[0];
      if (ex && !['rejected', 'cancelled'].includes(ex.status)) throw new ConflictException('Comp-off for this date is already claimed');
      if (ex) await c.query('DELETE FROM comp_off_earnings WHERE id=$1', [ex.id]);
      const r = (await c.query(`INSERT INTO comp_off_earnings(employee_id, work_date, day_kind, days, reason, attendance_id, worked_minutes) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [eid, d.work_date, kind, days, d.reason, att.id, minutes])).rows[0];
      const wf = await this.approvals.start('comp_off', r.id, eid, c);
      await this.audit.log(u, 'comp_off.claim', 'comp_off_earnings', r.id, null, r, c);
      return { ...r, workflow: wf };
    });
  }

  private async dashboardFor(eid: number) {
    const today = istDate(); const year = Number(today.slice(0, 4)); const period = today.slice(0, 7);
    const [balances, counts, lwp, recent, holidays, co] = await Promise.all([
      this.engine.balances(this.db.pool, eid, year),
      this.db.one(`SELECT count(*) FILTER (WHERE status='pending')::int pending, count(*) FILTER (WHERE status='approved')::int approved, count(*) FILTER (WHERE status='rejected')::int rejected,
        count(*) FILTER (WHERE status='cancelled')::int cancelled, COALESCE(sum(days) FILTER (WHERE status='approved' AND request_kind <> 'wfh'),0) days_availed,
        count(*) FILTER (WHERE status='approved' AND request_kind='wfh')::int wfh_approved FROM leave_requests WHERE employee_id=$1 AND extract(year from from_date)=$2`, [eid, year]),
      this.db.one(`SELECT COALESCE(sum(l.days),0) days FROM leave_requests l JOIN leave_types t ON t.id=l.leave_type_id WHERE l.employee_id=$1 AND l.status='approved' AND NOT t.is_paid AND extract(year from l.from_date)=$2`, [eid, year]),
      this.db.q(`SELECT l.id, l.request_no, l.request_kind, l.from_date, l.to_date, l.days, l.status, l.half_day_session, l.is_emergency, t.code, t.name type_name, t.color FROM leave_requests l LEFT JOIN leave_types t ON t.id=l.leave_type_id WHERE l.employee_id=$1 ORDER BY l.id DESC LIMIT 10`, [eid]),
      this.db.q(`SELECT h.holiday_date, h.name, h.holiday_type FROM holidays h JOIN employees e ON e.id=$1 WHERE h.holiday_date >= $2 AND (h.scope='company' OR (h.scope='department' AND h.department_id=e.department_id) OR (h.scope='site' AND h.site_id=e.site_id) OR (h.scope='employee' AND h.employee_id=e.id)) ORDER BY h.holiday_date LIMIT 6`, [eid, today]),
      this.engine.compOffBalance(this.db.pool, eid, today),
    ]);
    let month: any = null;
    try {
      const ev = await this.calc.periodDays(eid, period); const n = (s: string) => ev.days.filter((d: any) => d.status === s).length;
      month = { period, present: n('present') + n('short_hours'), half_day: n('half_day'), absent: n('absent'), on_leave: n('on_leave'), holiday: n('holiday'), weekly_off: n('weekly_off'), missed_punch: n('missed_punch'),
        wfh: ev.days.filter((d: any) => d.duty_type === 'wfh' || d.notes?.includes?.('Approved work from home')).length,
        paid_leave: r2(ev.days.reduce((a: number, d: any) => a + (d.leave?.is_paid ? d.leave.fraction : 0), 0)), unpaid_leave: r2(ev.days.reduce((a: number, d: any) => a + (d.leave && !d.leave.is_paid ? d.leave.fraction : 0), 0)) };
    } catch { /* attendance policy not configured yet */ }
    const ua = await this.db.one(`SELECT count(*)::int n FROM unauthorized_absences WHERE employee_id=$1 AND status IN ('open','contacted') AND extract(year from absence_date)=$2`, [eid, year]);
    const pick = (code: string) => balances.find(b => b.code === code) ?? null;
    return { year, cl: pick('CL'), sl: pick('SL'), el: pick('EL'), co: pick('CO'), balances, counts, lwp_days: Number(lwp?.days ?? 0), comp_off: co, recent, upcoming_holidays: holidays, month, unauthorized_open: ua?.n ?? 0 };
  }
  private async ledgerOf(eid: number, year: number) {
    if (!Number.isInteger(year)) throw new BadRequestException('year');
    return this.db.q(`SELECT g.id, g.year, g.entry_type, g.days, g.note, g.ref_type, g.ref_id, g.created_at, t.code, t.name type_name, u.email created_by_email,
        sum(g.days) OVER (PARTITION BY g.leave_type_id ORDER BY g.created_at, g.id) running_balance
      FROM leave_ledger g JOIN leave_types t ON t.id=g.leave_type_id LEFT JOIN users u ON u.id=g.created_by WHERE g.employee_id=$1 AND g.year=$2 ORDER BY t.sort_order, g.created_at, g.id`, [eid, year]);
  }

  // ================================================================== MANAGER
  @Perm('leave.team', 'leave.manage', 'approvals.act') @Get('leave/team/dashboard') async teamDashboard(@User() u: AuthUser) {
    const today = istDate(); const year = Number(today.slice(0, 4)); const p: any[] = []; const tf = teamFilter(u, 'e', p);
    const team = await this.db.q(`SELECT e.id, e.employee_code, ${EMP_NAME} name, e.photo_file_id, e.staff_category, g.name designation, s.name site, d.name department,
        (SELECT COALESCE(sum(g2.days),0) FROM leave_ledger g2 JOIN leave_types t ON t.id=g2.leave_type_id WHERE g2.employee_id=e.id AND t.code='CL' AND g2.year=${year}) cl,
        (SELECT COALESCE(sum(g2.days),0) FROM leave_ledger g2 JOIN leave_types t ON t.id=g2.leave_type_id WHERE g2.employee_id=e.id AND t.code='SL' AND g2.year=${year}) sl,
        (SELECT COALESCE(sum(g2.days),0) FROM leave_ledger g2 JOIN leave_types t ON t.id=g2.leave_type_id WHERE g2.employee_id=e.id AND t.code='EL' AND g2.year=${year}) el,
        (SELECT COALESCE(sum(days - days_used - days_expired),0) FROM comp_off_earnings x WHERE x.employee_id=e.id AND x.status='approved' AND x.expires_on >= '${today}') co
      FROM employees e LEFT JOIN designations g ON g.id=e.designation_id LEFT JOIN sites s ON s.id=e.site_id LEFT JOIN departments d ON d.id=e.department_id
      WHERE e.status IN ('active','on_notice','onboarding') AND e.id <> ${u.employeeId ?? 0} AND ${tf} ORDER BY name`, p);
    const ids = team.map(t => t.id);
    const upcoming = ids.length ? await this.db.q(`SELECT l.id, l.request_no, l.employee_id, ${EMP_NAME} name, l.request_kind, l.from_date, l.to_date, l.days, l.status, l.half_day_session, t.code, t.color
      FROM leave_requests l JOIN employees e ON e.id=l.employee_id LEFT JOIN leave_types t ON t.id=l.leave_type_id WHERE l.employee_id = ANY($1) AND l.status IN ('approved','pending') AND l.to_date >= $2 AND l.from_date <= $3 ORDER BY l.from_date`, [ids, today, addDays(today, 30)]) : [];
    const pendingMine = (await this.approvals.inbox(u, 'pending')).filter((t: any) => ['leave', 'comp_off'].includes(t.request_type));
    const ua = ids.length ? await this.db.q(`SELECT a.*, ${EMP_NAME} name, e.employee_code FROM unauthorized_absences a JOIN employees e ON e.id=a.employee_id WHERE a.employee_id = ANY($1) AND a.status IN ('open','contacted') ORDER BY a.absence_date DESC LIMIT 50`, [ids]) : [];
    return { today, team_size: team.length, on_leave_today: upcoming.filter(l => l.status === 'approved' && l.from_date <= today && l.to_date >= today && l.request_kind !== 'wfh'),
      wfh_today: upcoming.filter(l => l.status === 'approved' && l.from_date <= today && l.to_date >= today && l.request_kind === 'wfh'),
      upcoming, pending_approvals: pendingMine, team, unauthorized: ua };
  }

  // ================================================================== HR / ADMIN
  @Perm('leave.manage', 'leave.reports', 'leave.team', 'approvals.act', 'attendance.read') @Get('leave-requests') list(@Query() q: any, @User() u: AuthUser) {
    const p: any[] = []; const w = [teamFilter(u, 'e', p)];
    const add = (sql: string, v: any) => { p.push(v); w.push(sql.replace('?', `$${p.length}`)); };
    if (q.status) add('l.status=?', q.status);
    if (q.employee_id) add('l.employee_id=?', Number(q.employee_id));
    if (q.leave_type_id) add('l.leave_type_id=?', Number(q.leave_type_id));
    if (q.department_id) add('e.department_id=?', Number(q.department_id));
    if (q.site_id) add('e.site_id=?', Number(q.site_id));
    if (q.staff_category) add('e.staff_category=?', q.staff_category);
    if (q.from) add('l.to_date >= ?', q.from); if (q.to) add('l.from_date <= ?', q.to);
    return this.db.q(`SELECT l.*, t.name type_name, t.code type_code, t.color, e.employee_code, ${EMP_NAME} employee_name, e.staff_category, d.name department, s.name site,
        (SELECT string_agg(DISTINCT ap.approver_kind || ':' || ap.status, ', ') FROM approval_tasks ap WHERE ap.request_type='leave' AND ap.request_id=l.id AND ap.status IN ('pending')) pending_level
      FROM leave_requests l JOIN employees e ON e.id=l.employee_id LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN sites s ON s.id=e.site_id LEFT JOIN leave_types t ON t.id=l.leave_type_id WHERE ${w.join(' AND ')} ORDER BY l.id DESC LIMIT 2000`, p);
  }
  @Perm('leave.manage', 'leave.team', 'approvals.act') @Get('leave-requests/:id/trail') adminTrail(@Param('id') id: string) { return this.approvals.trail('leave', idParam(id)); }

  /** HR enters leave for an employee (phone call / emergency / site staff without app). direct_approve = exceptional approval by HR. */
  @Perm('leave.manage') @Post('leave-requests') async applyFor(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { ...APPLY_SCHEMA, employee_id: { type: 'int', required: true }, direct_approve: 'bool', approve_comment: 'text' } as any) as any;
    if (d.direct_approve && !d.approve_comment) throw new BadRequestException('approve_comment is required for a direct (exceptional) approval');
    const { direct_approve, approve_comment, ...rest } = d;
    return this.submit(rest, u, true, !!direct_approve, approve_comment);
  }
  @Perm('leave.manage') @Post('leave-requests/:id/cancel') async hrCancel(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { reason: { type: 'text', required: true } });
    const r = await this.db.tx(c => this.engine.cancel(c, idParam(id), u, d.reason, { byHr: true }));
    const l = await this.db.one('SELECT employee_id, request_no FROM leave_requests WHERE id=$1', [idParam(id)]);
    const uid = await this.notify.userOfEmployee(l?.employee_id); if (uid) await this.notify.send([uid], `Leave ${l.request_no} cancelled by HR`, d.reason, 'decision', { type: 'leave', id: idParam(id) });
    return r;
  }

  @Perm('leave.manage', 'leave.reports') @Get('leave/hr/dashboard') async hrDashboard() {
    const today = istDate(); const year = Number(today.slice(0, 4)); const period = today.slice(0, 7);
    const onLeave = await this.db.q(`SELECT l.id, l.request_no, ${EMP_NAME} name, e.employee_code, e.staff_category, d.name department, s.name site, l.request_kind, l.from_date, l.to_date, l.half_day_session, t.code, t.color
      FROM leave_requests l JOIN employees e ON e.id=l.employee_id LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN sites s ON s.id=e.site_id LEFT JOIN leave_types t ON t.id=l.leave_type_id
      WHERE l.status='approved' AND $1::date BETWEEN l.from_date AND l.to_date ORDER BY d.name, name`, [today]);
    const pending = await this.db.q(`SELECT ap.approver_kind, count(DISTINCT ap.request_id)::int n, min(ap.created_at) oldest FROM approval_tasks ap JOIN leave_requests l ON l.id=ap.request_id WHERE ap.request_type='leave' AND ap.status='pending' AND l.status='pending' GROUP BY 1 ORDER BY 2 DESC`);
    const month = await this.db.one(`SELECT COALESCE(sum(l.days) FILTER (WHERE t.is_paid AND l.request_kind <> 'wfh'),0) paid_days, COALESCE(sum(l.days) FILTER (WHERE NOT t.is_paid),0) lwp_days,
        count(*) FILTER (WHERE l.request_kind='wfh')::int wfh_requests, count(DISTINCT l.employee_id)::int employees
      FROM leave_requests l LEFT JOIN leave_types t ON t.id=l.leave_type_id WHERE l.status='approved' AND to_char(l.from_date,'YYYY-MM')=$1`, [period]);
    const byType = await this.db.q(`SELECT t.code, t.name, t.color, COALESCE(sum(b.allocated),0) allocated, COALESCE(sum(b.used),0) used, COALESCE(sum(b.allocated - b.used - b.lapsed - b.encashed - b.carried_out),0) available
      FROM leave_types t LEFT JOIN leave_balances b ON b.leave_type_id=t.id AND b.year=$1 WHERE t.is_active AND t.deducts_balance GROUP BY t.id ORDER BY t.sort_order`, [year]);
    const ua = await this.db.one(`SELECT count(*) FILTER (WHERE status='open')::int open, count(*) FILTER (WHERE status='contacted')::int contacted, count(*) FILTER (WHERE absence_date >= date_trunc('month', $1::date))::int this_month FROM unauthorized_absences`, [today]);
    const co = await this.db.one(`SELECT count(*) FILTER (WHERE status='pending')::int pending_claims, COALESCE(sum(days - days_used - days_expired) FILTER (WHERE status='approved' AND expires_on >= $1),0) open_days,
      COALESCE(sum(days - days_used - days_expired) FILTER (WHERE status='approved' AND expires_on BETWEEN $1 AND $1::date + 7),0) expiring_7d FROM comp_off_earnings`, [today]);
    const run = await this.db.one('SELECT year, status, summary, auto, created_at FROM leave_year_runs ORDER BY year DESC LIMIT 1');
    const fest = await this.db.one(`SELECT count(*) FILTER (WHERE holiday_type IN ('national','festival') AND is_paid AND scope='company')::int festival, count(*) FILTER (WHERE holiday_type='national' AND scope='company')::int national FROM holidays WHERE extract(year from holiday_date)=$1`, [year]);
    const s = await this.engine.settings();
    // configuration gaps that would send approvals to the wrong person
    const alerts = await this.db.q(`
      SELECT 'Employees without reporting manager' issue, count(*)::int n FROM employees WHERE status='active' AND reporting_manager_id IS NULL AND staff_category <> 'senior_management'
      UNION ALL SELECT 'Departments without head (Office Staff approval)', count(*)::int FROM departments d WHERE d.is_active AND d.head_employee_id IS NULL AND EXISTS (SELECT 1 FROM employees e WHERE e.department_id=d.id AND e.status='active' AND e.staff_category='office_staff')
      UNION ALL SELECT 'Projects without Project Manager (site staff approval)', count(*)::int FROM projects p WHERE p.status='active' AND p.manager_employee_id IS NULL
      UNION ALL SELECT 'Sites without Site Supervisor (labour approval)', count(*)::int FROM sites s WHERE s.is_active AND s.supervisor_employee_id IS NULL AND EXISTS (SELECT 1 FROM employees e WHERE e.site_id=s.id AND e.staff_category='site_labour' AND e.status='active')
      UNION ALL SELECT 'Real Estate Manager not mapped (site engineer final approval)', CASE WHEN EXISTS (SELECT 1 FROM org_approvers WHERE approver_type='real_estate_manager') THEN 0 ELSE 1 END
      UNION ALL SELECT 'Leave requests pending more than 3 days', count(DISTINCT request_id)::int FROM approval_tasks WHERE request_type='leave' AND status='pending' AND created_at < now() - interval '3 days'`);
    return { today, year, on_leave_today: onLeave, on_leave_count: onLeave.filter(l => l.request_kind !== 'wfh').length, wfh_today: onLeave.filter(l => l.request_kind === 'wfh').length,
      pending_by_level: pending, pending_total: pending.reduce((a, r) => a + r.n, 0), month, balances_by_type: byType, unauthorized: ua, comp_off: co, last_year_run: run,
      holidays: { festival_paid: fest?.festival ?? 0, national: fest?.national ?? 0, required: s.festival_holidays_per_year }, alerts: alerts.filter(a => a.n > 0) };
  }

  @Perm('leave.manage', 'leave.reports', 'leave.team') @Get('leave/balances') async allBalances(@Query() q: any, @User() u: AuthUser) {
    const year = Number(q.year || istDate().slice(0, 4)); if (!Number.isInteger(year)) throw new BadRequestException('year');
    const p: any[] = [year]; const w = ["e.status <> 'exited'", teamFilter(u, 'e', p)];
    if (q.employee_id) { p.push(Number(q.employee_id)); w.push(`e.id=$${p.length}`); }
    if (q.department_id) { p.push(Number(q.department_id)); w.push(`e.department_id=$${p.length}`); }
    if (q.site_id) { p.push(Number(q.site_id)); w.push(`e.site_id=$${p.length}`); }
    return this.db.q(`SELECT e.id employee_id, e.employee_code, ${EMP_NAME} employee_name, e.staff_category, d.name department, s.name site, t.id leave_type_id, t.code, t.name leave_type,
        COALESCE(b.allocated,0) allocated, COALESCE(b.carried_forward,0) carried_forward, COALESCE(b.used,0) used, COALESCE(b.lapsed,0) lapsed, COALESCE(b.encashed,0) encashed,
        CASE WHEN t.credit_mode='comp_off' THEN (SELECT COALESCE(sum(days - days_used - days_expired),0) FROM comp_off_earnings x WHERE x.employee_id=e.id AND x.status='approved' AND x.expires_on >= CURRENT_DATE)
             ELSE COALESCE(b.allocated - b.used - b.lapsed - b.encashed - b.carried_out,0) END available,
        (SELECT COALESCE(sum(COALESCE((l.year_split->>($1::int)::text)::numeric, l.days)),0) FROM leave_requests l WHERE l.employee_id=e.id AND l.leave_type_id=t.id AND l.status='pending') pending
      FROM employees e CROSS JOIN leave_types t LEFT JOIN leave_balances b ON b.employee_id=e.id AND b.leave_type_id=t.id AND b.year=$1
      LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN sites s ON s.id=e.site_id
      WHERE t.is_active AND t.deducts_balance AND ${w.join(' AND ')} ORDER BY employee_name, t.sort_order`, p);
  }
  @Perm('leave.manage', 'leave.reports') @Get('leave/ledger') ledger(@Query('employee_id') e: string, @Query('year') y: string) { return this.ledgerOf(idParam(e), Number(y || istDate().slice(0, 4))); }

  /** Manual balance change by HR/Admin – always with a reason, always in the ledger and the audit log (policy §15.9, §18). */
  @Perm('leave.manage') @Post('leave/balances/adjust') async adjust(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { employee_id: { type: 'int', required: true }, leave_type_id: { type: 'int', required: true }, year: { type: 'int', required: true, min: 2000, max: 2100 },
      days: { type: 'number', required: true, min: -400, max: 400 }, entry_type: { type: 'string', enum: ['adjustment', 'grant', 'opening'] }, reason: { type: 'text', required: true } });
    if (d.days === 0) throw new BadRequestException('days cannot be 0');
    return this.db.tx(async c => {
      const t = (await c.query('SELECT * FROM leave_types WHERE id=$1', [d.leave_type_id])).rows[0]; if (!t) throw new NotFoundException('Leave type not found');
      if (t.credit_mode === 'comp_off') throw new BadRequestException('Compensatory off is credited through comp-off claims, not manual adjustment');
      if (!t.deducts_balance) throw new BadRequestException(`${t.name} has no balance`);
      const before = await this.engine.available(c, d.employee_id, t.id, d.year);
      if (before + d.days < 0) throw new BadRequestException(`Balance would become negative (${before} + ${d.days})`);
      const cap = t.max_accumulation != null ? Number(t.max_accumulation) : null;
      if (cap != null && d.days > 0 && before + d.days > cap) throw new BadRequestException(`${t.name} cannot exceed ${cap} days (now ${before})`);
      const entry = d.entry_type === 'opening' ? 'adjustment' : (d.entry_type ?? 'adjustment');
      await c.query(`INSERT INTO leave_ledger(employee_id, leave_type_id, year, entry_type, days, ref_type, note, created_by) VALUES ($1,$2,$3,$4,$5,'manual',$6,$7)`, [d.employee_id, t.id, d.year, entry, d.days, d.reason, u.userId]);
      await this.engine.recalc(c, d.employee_id, t.id, d.year);
      const after = await this.engine.available(c, d.employee_id, t.id, d.year);
      await this.audit.log(u, 'leave.balance_adjust', 'leave_balances', `${d.employee_id}:${t.code}:${d.year}`, { available: before }, { available: after, days: d.days, reason: d.reason }, c);
      const uid = await this.notify.userOfEmployee(d.employee_id, c); if (uid) await this.notify.send([uid], `${t.name} balance ${d.days > 0 ? 'credited' : 'adjusted'}: ${d.days > 0 ? '+' : ''}${d.days}`, d.reason, 'leave', undefined, c);
      return { before, after };
    });
  }

  // ---- policy settings (Admin)
  @Get('leave/settings') async getSettings() { return { values: await this.engine.settings(), schema: SETTINGS_SCHEMA }; }
  @Perm('leave.manage') @Put('leave/settings') async putSettings(@Body() b: any, @User() u: AuthUser) {
    const patch = this.engine.validateSettings(b); const before = await this.engine.settings();
    const next = { ...before, ...patch };
    await this.db.q(`INSERT INTO system_settings(key, value, updated_by) VALUES ('leave_policy', $1, $2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_by=EXCLUDED.updated_by, updated_at=now()`, [JSON.stringify(next), u.userId]);
    await this.audit.log(u, 'leave.settings', 'system_settings', 'leave_policy', before, next);
    return next;
  }

  // ---- year opening (CL/SL credit & lapse, EL accrual & carry forward)
  @Perm('leave.manage') @Get('leave/year-end/runs') runs() { return this.db.q(`SELECT r.*, u.email run_by_email FROM leave_year_runs r LEFT JOIN users u ON u.id=r.run_by ORDER BY year DESC`); }
  @Perm('leave.manage') @Get('leave/year-end/:year/preview') preview(@Param('year') y: string) { return this.engine.yearEnd(this.year(y), { preview: true }); }
  @Perm('leave.manage') @Post('leave/year-end/:year/run') async runYear(@Param('year') y: string, @Body() b: any, @User() u: AuthUser) {
    const year = this.year(y); const d = pick(b ?? {}, { confirm: 'bool', employee_ids: 'int[]' });
    if (!d.confirm) throw new BadRequestException('Send {"confirm": true} after checking the preview');
    if (year > Number(istDate().slice(0, 4)) + 1) throw new BadRequestException('Cannot open a year more than one year ahead');
    if (`${year}-01-01` > istDate() && !d.employee_ids?.length) throw new BadRequestException(`${year} has not started yet – run on or after 1 January ${year}`);
    return this.engine.yearEnd(year, { by: u, employeeIds: d.employee_ids });
  }
  @Perm('leave.manage', 'leave.reports') @Get('leave/el-forecast') async elForecast(@Query('year') y?: string, @Query('employee_id') e?: string) {
    const year = y ? this.year(y) : Number(istDate().slice(0, 4));
    const emps = await this.db.q(`SELECT e.id, e.employee_code, ${EMP_NAME} name FROM employees e WHERE e.status IN ('active','on_notice') AND e.leave_eligible ${e ? 'AND e.id=$1' : ''} ORDER BY e.id`, e ? [idParam(e)] : []);
    const out = []; for (const x of emps) out.push({ ...x, ...(await this.engine.daysWorked(x.id, year).catch(err => ({ error: err.message }))) });
    return out;
  }
  private year(y: string) { const n = Number(y); if (!Number.isInteger(n) || n < 2000 || n > 2100) throw new BadRequestException('Invalid year'); return n; }

  // ---- holidays (policy §5)
  @Perm('leave.manage') @Post('leave/holidays/statutory/:year') async statutory(@Param('year') y: string, @User() u: AuthUser) {
    const year = this.year(y); const added = [];
    for (const [md, name] of [['01-26', 'Republic Day'], ['08-15', 'Independence Day'], ['10-02', 'Gandhi Jayanti']]) {
      const date = `${year}-${md}`;
      const ex = await this.db.one(`SELECT id FROM holidays WHERE holiday_date=$1 AND scope='company'`, [date]);
      if (ex) await this.db.q(`UPDATE holidays SET holiday_type='national', is_compulsory=true, is_paid=true WHERE id=$1`, [ex.id]);
      else { await this.db.q(`INSERT INTO holidays(holiday_date, name, scope, is_paid, holiday_type, is_compulsory) VALUES ($1,$2,'company',true,'national',true)`, [date, name]); added.push(name); }
    }
    await this.audit.log(u, 'leave.statutory_holidays', 'holidays', year, null, { added });
    return { added, check: await this.holidayCheck(String(year)) };
  }
  @Get('leave/holidays/check/:year') async holidayCheck(@Param('year') y: string) {
    const year = this.year(y); const s = await this.engine.settings();
    const rows = await this.db.q(`SELECT holiday_date, name, holiday_type, is_paid, is_compulsory FROM holidays WHERE scope='company' AND extract(year from holiday_date)=$1 ORDER BY holiday_date`, [year]);
    const paidFestival = rows.filter(r => r.is_paid && ['national', 'festival'].includes(r.holiday_type));
    const missing = ['01-26', '08-15', '10-02'].filter(md => !rows.some(r => r.holiday_date.slice(5) === md && r.is_paid));
    return { year, required: s.festival_holidays_per_year, paid_festival_holidays: paidFestival.length, ok: paidFestival.length >= s.festival_holidays_per_year && !missing.length,
      missing_compulsory: missing.map(m => `${year}-${m}`), holidays: rows };
  }

  // ---- compensatory off (HR)
  @Perm('leave.manage', 'leave.team', 'leave.reports') @Get('comp-off') compOffList(@Query('status') st: string, @User() u: AuthUser) {
    const p: any[] = []; const w = [teamFilter(u, 'e', p)]; if (st) { p.push(st); w.push(`x.status=$${p.length}`); }
    return this.db.q(`SELECT x.*, (x.days - x.days_used - x.days_expired) remaining, e.employee_code, ${EMP_NAME} employee_name FROM comp_off_earnings x JOIN employees e ON e.id=x.employee_id WHERE ${w.join(' AND ')} ORDER BY x.work_date DESC LIMIT 1000`, p);
  }
  @Perm('leave.manage') @Post('comp-off') hrCompOff(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { employee_id: { type: 'int', required: true }, work_date: { type: 'date', required: true }, days: { type: 'number', min: 0.5, max: 1 }, reason: { type: 'text', required: true } });
    return this.createCompOff(d.employee_id, d, u, true);
  }

  // ---- unauthorized absence (policy §12)
  @Perm('leave.manage', 'leave.team', 'leave.reports') @Get('leave/unauthorized') uaList(@Query() q: any, @User() u: AuthUser) {
    const p: any[] = []; const w = [teamFilter(u, 'e', p)];
    if (q.status) { p.push(q.status); w.push(`a.status=$${p.length}`); }
    if (q.from) { p.push(q.from); w.push(`a.absence_date >= $${p.length}`); } if (q.to) { p.push(q.to); w.push(`a.absence_date <= $${p.length}`); }
    return this.db.q(`SELECT a.*, e.employee_code, ${EMP_NAME} employee_name, e.phone, d.name department, s.name site, l.request_no FROM unauthorized_absences a JOIN employees e ON e.id=a.employee_id
      LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN sites s ON s.id=e.site_id LEFT JOIN leave_requests l ON l.id=a.leave_request_id WHERE ${w.join(' AND ')} ORDER BY a.absence_date DESC, employee_name LIMIT 2000`, p);
  }
  @Perm('leave.manage') @Patch('leave/unauthorized/:id') async uaUpdate(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { status: { type: 'string', enum: ['open', 'contacted', 'explained', 'disciplinary', 'closed'] }, explanation: 'text', hr_note: 'text' }, true);
    const before = await this.db.one('SELECT * FROM unauthorized_absences WHERE id=$1', [idParam(id)]); if (!before) throw new NotFoundException();
    if (d.status === 'disciplinary' && !before.explanation && !d.explanation) throw new BadRequestException('Record the employee’s explanation first – disciplinary action only after due process');
    const r = (await this.db.q(`UPDATE unauthorized_absences SET status=COALESCE($2,status), explanation=COALESCE($3,explanation), hr_note=COALESCE($4,hr_note),
      contacted_at=CASE WHEN $2='contacted' AND contacted_at IS NULL THEN now() ELSE contacted_at END, contacted_by=CASE WHEN $2='contacted' AND contacted_by IS NULL THEN $5 ELSE contacted_by END, updated_by=$5, updated_at=now() WHERE id=$1 RETURNING *`,
      [before.id, d.status ?? null, d.explanation ?? null, d.hr_note ?? null, u.userId]))[0];
    await this.audit.log(u, 'leave.unauthorized_update', 'unauthorized_absences', before.id, before, r); return r;
  }
  /** Regularise as approved LWP (or another paid type if balance exists) — creates an approved leave and closes the record. */
  @Perm('leave.manage') @Post('leave/unauthorized/:id/convert') async uaConvert(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { leave_type_id: 'int', comment: { type: 'text', required: true } });
    const a = await this.db.one('SELECT * FROM unauthorized_absences WHERE id=$1', [idParam(id)]); if (!a) throw new NotFoundException();
    if (!['open', 'contacted', 'explained'].includes(a.status)) throw new BadRequestException(`Already ${a.status}`);
    const typeId = d.leave_type_id ?? (await this.db.one(`SELECT id FROM leave_types WHERE code='LWP'`))?.id;
    if (!typeId) throw new BadRequestException('No LWP leave type configured');
    const r = await this.submit({ employee_id: a.employee_id, request_kind: 'full_day', leave_type_id: typeId, from_date: a.absence_date, to_date: a.absence_date, reason: `Regularised unauthorized absence: ${d.comment}` }, u, true, true, d.comment);
    const lwp = (await this.db.one('SELECT code FROM leave_types WHERE id=$1', [typeId]))?.code === 'LWP';
    await this.db.q(`UPDATE unauthorized_absences SET status=$2, leave_request_id=$3, updated_by=$4, updated_at=now() WHERE id=$1`, [a.id, lwp ? 'converted_lwp' : 'regularized', r.id, u.userId]);
    return r;
  }
  @Perm('leave.manage') @Post('leave/jobs/:job') async job(@Param('job') job: string, @Body() b: any) {
    const d = pick(b ?? {}, { date: 'date' });
    if (job === 'unauthorized') return this.engine.detectUnauthorized(d.date ?? addDays(istDate(), -1));
    if (job === 'comp-off-expiry') return this.engine.expireCompOff(d.date ?? istDate());
    throw new NotFoundException('Unknown job');
  }

  // ---- full & final settlement (policy §13)
  @Perm('leave.manage', 'hr.lifecycle', 'payroll.run') @Get('leave/encashment/:employeeId') encash(@Param('employeeId') e: string, @Query('as_of') asOf?: string) {
    return this.engine.encashment(this.db.pool, idParam(e), asOf && /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : istDate());
  }

  // ================================================================== shared (uploads, approvals inbox)
  @Post('me/files') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 << 20 } }))
  upload(@UploadedFile() file: any, @Query('purpose') purpose: string, @User() u: AuthUser) {
    if (!['receipt', 'document', 'task', 'audio'].includes(purpose)) throw new BadRequestException('purpose must be receipt, document, task or audio');
    return this.files.save(file, purpose as Purpose, requireEmployee(u), u);
  }
  @Get('approvals/inbox') inbox(@Query('status') s: string, @User() u: AuthUser) { return this.approvals.inbox(u, ['pending', 'approved', 'rejected'].includes(s) ? s : 'pending'); }
  /** One click for many: approve / reject / close (remove) the chosen approvals – or all waiting for me (all=true). No reason needed to approve. */
  @Post('approvals/bulk') async bulk(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { decision: { type: 'string', required: true, enum: ['approve', 'reject', 'close'] }, ids: 'int[]', all: 'bool', comment: 'text' });
    let ids: number[] = d.ids ?? [];
    if (d.all) ids = (await this.approvals.inbox(u, 'pending') as any[]).map((t: any) => t.id);
    if (!ids.length) throw new BadRequestException('Nothing selected'); if (ids.length > 300) throw new BadRequestException('At most 300 at a time');
    const comment = d.decision === 'approve' ? (d.comment ?? null) : (d.comment || (d.decision === 'close' ? `Closed (removed) by ${u.email}` : `Rejected by ${u.email}`));
    const done: number[] = []; const failed: { id: number; error: string }[] = [];
    for (const id of ids) { try { await this.approvals.decide(id, u, d.decision === 'approve' ? 'approve' : 'reject', comment, {}); done.push(id); } catch (e: any) { failed.push({ id, error: e?.message ?? 'failed' }); } }
    return { done: done.length, failed };
  }
  @Post('approvals/:id/decide') decide(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { decision: { type: 'string', required: true, enum: ['approve', 'reject'] }, comment: 'text', approved_amount: { type: 'money', min: 0 } });
    return this.approvals.decide(idParam(id), u, d.decision, d.comment ?? null, { approved_amount: d.approved_amount });
  }
}
