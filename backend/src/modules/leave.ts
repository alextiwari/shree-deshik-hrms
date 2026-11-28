import { BadRequestException, Body, Controller, ConflictException, ForbiddenException, Get, NotFoundException, OnModuleInit, Param, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Db, Q } from '../core/db';
import { Audit } from '../core/audit';
import { Files, Purpose } from '../core/files';
import { Approvals } from '../core/approvals';
import { AuthUser, Perm, User, requireEmployee, scopeFilter } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { weekdayOf } from '@sdi/payroll-engine';
import { istDate } from './calc';

const KINDS = ['full_day', 'half_day', 'hourly', 'emergency', 'late_arrival', 'early_departure', 'short_break', 'wfh'] as const;
const PERMISSION_KINDS = ['hourly', 'late_arrival', 'early_departure', 'short_break'];

@Controller()
export class LeaveController implements OnModuleInit {
  constructor(private db: Db, private audit: Audit, private approvals: Approvals, private files: Files) {}

  onModuleInit() {
    this.approvals.register('leave', {
      title: async (id, c) => { const r = (await c.query(`SELECT l.*, e.first_name || ' ' || COALESCE(e.last_name,'') name, e.employee_code, t.name type_name FROM leave_requests l JOIN employees e ON e.id=l.employee_id LEFT JOIN leave_types t ON t.id=l.leave_type_id WHERE l.id=$1`, [id])).rows[0];
        const label = r.request_kind.replace(/_/g, ' ');
        return { title: `${label} ${r.type_name ? '(' + r.type_name + ') ' : ''}${r.from_date}${r.to_date !== r.from_date ? ' → ' + r.to_date : ''} – ${r.name} (${r.employee_code})`, employee_id: r.employee_id,
          summary: { kind: r.request_kind, from: r.from_date, to: r.to_date, days: r.days, hours: r.hours, reason: r.reason, attachment_file_id: r.attachment_file_id } }; },
      onApproved: async (id, c) => {
        const l = (await c.query('SELECT l.*, t.is_paid type_paid, t.deducts_balance FROM leave_requests l LEFT JOIN leave_types t ON t.id=l.leave_type_id WHERE l.id=$1 FOR UPDATE OF l', [id])).rows[0];
        if ((await c.query(`SELECT 1 FROM payroll_runs WHERE status='locked' AND period_start <= $2 AND period_end >= $1`, [l.from_date, l.to_date])).rowCount) throw new ConflictException('Payroll is locked for these dates; approve via an authorized adjustment instead');
        // Paid / unpaid treatment follows the assigned leave type (admin-configured), never the notification
        const isPaid = l.request_kind === 'wfh' ? true : (l.type_paid ?? false);
        await c.query(`UPDATE leave_requests SET status='approved', is_paid=$2, decided_at=now() WHERE id=$1`, [id, isPaid]);
        if (l.deducts_balance && Number(l.days) > 0) {
          const year = Number(l.from_date.slice(0, 4));
          await c.query(`INSERT INTO leave_balances(employee_id, leave_type_id, year, allocated, used) VALUES ($1,$2,$3,0,$4) ON CONFLICT (employee_id, leave_type_id, year) DO UPDATE SET used = leave_balances.used + EXCLUDED.used`, [l.employee_id, l.leave_type_id, year, l.days]);
        }
      },
      onRejected: async (id, c, _by, comment) => { await c.query(`UPDATE leave_requests SET status='rejected', decision_comment=$2, decided_at=now() WHERE id=$1`, [id, comment]); },
    });
  }

  private async workingDays(eid: number, from: string, to: string, c: Q) {
    const e = (await c.query('SELECT weekly_off_days, department_id, site_id FROM employees WHERE id=$1', [eid])).rows[0];
    const hol = new Set((await c.query(`SELECT holiday_date FROM holidays WHERE holiday_date BETWEEN $1 AND $2 AND (scope='company' OR (scope='department' AND department_id=$3) OR (scope='site' AND site_id=$4) OR (scope='employee' AND employee_id=$5))`, [from, to, e.department_id, e.site_id, eid])).rows.map(r => r.holiday_date));
    let n = 0; for (let d = new Date(from + 'T00:00:00Z'); d <= new Date(to + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) { const s = d.toISOString().slice(0, 10); if (!hol.has(s) && !e.weekly_off_days.includes(weekdayOf(s))) n++; }
    return n;
  }

  @Post('me/leave') async apply(@Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u);
    const d = pick(b, { request_kind: { type: 'string', required: true, enum: KINDS }, leave_type_id: 'int', from_date: { type: 'date', required: true }, to_date: 'date', from_time: 'time', to_time: 'time', hours: { type: 'number', min: 0.25, max: 12 }, half_day_session: { type: 'string', enum: ['first_half', 'second_half'] }, reason: { type: 'text', required: true }, attachment_file_id: 'uuid' });
    d.to_date ??= d.from_date;
    if (d.to_date < d.from_date) throw new BadRequestException('To date cannot be before from date');
    const isPerm = PERMISSION_KINDS.includes(d.request_kind);
    if (isPerm || d.request_kind === 'half_day') d.to_date = d.from_date;
    if (isPerm) {
      if (!d.hours && d.from_time && d.to_time) { const [a, b2] = [d.from_time, d.to_time].map((t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))); d.hours = Math.round((b2 - a) / 60 * 100) / 100; }
      if (!d.hours || d.hours <= 0) throw new BadRequestException('Specify hours (e.g. 1, 2, 3 or custom) or a from/to time');
    }
    if (d.request_kind === 'emergency' && d.hours && !d.half_day_session) d.to_date = d.from_date; // hourly emergency
    return this.db.tx(async c => {
      let type: any = null;
      if (d.leave_type_id) type = (await c.query('SELECT * FROM leave_types WHERE id=$1 AND is_active', [d.leave_type_id])).rows[0];
      else if (isPerm) type = (await c.query(`SELECT * FROM leave_types WHERE code='PERM' AND is_active`)).rows[0];
      else if (d.request_kind === 'emergency') type = (await c.query(`SELECT * FROM leave_types WHERE code='EMG' AND is_active`)).rows[0];
      if (!type && d.request_kind !== 'wfh') throw new BadRequestException('Select a leave type');
      if (type) {
        if (d.request_kind === 'half_day' && !type.allow_half_day) throw new BadRequestException(`${type.name} cannot be taken as half day`);
        if ((isPerm || (d.request_kind === 'emergency' && d.hours)) && !type.allow_hourly) throw new BadRequestException(`${type.name} cannot be taken hourly`);
        if (type.requires_attachment && !d.attachment_file_id) throw new BadRequestException(`${type.name} requires a supporting document`);
      }
      let days = 0;
      if (d.request_kind === 'half_day' || (d.request_kind === 'emergency' && d.half_day_session)) days = 0.5;
      else if (d.request_kind === 'full_day' || (d.request_kind === 'emergency' && !d.hours)) days = await this.workingDays(eid, d.from_date, d.to_date, c);
      if ((d.request_kind === 'full_day') && days === 0) throw new BadRequestException('Selected dates fall entirely on holidays / weekly offs');
      if (!isPerm && d.request_kind !== 'wfh') {
        const overlap = (await c.query(`SELECT id FROM leave_requests WHERE employee_id=$1 AND status IN ('pending','approved') AND request_kind IN ('full_day','half_day','emergency') AND from_date <= $3 AND to_date >= $2`, [eid, d.from_date, d.to_date])).rowCount;
        if (overlap) throw new ConflictException('You already have a leave request for these dates');
      }
      if (type?.deducts_balance && days > 0) {
        const year = Number(d.from_date.slice(0, 4));
        const bal = (await c.query('SELECT allocated, used FROM leave_balances WHERE employee_id=$1 AND leave_type_id=$2 AND year=$3', [eid, type.id, year])).rows[0];
        const pending = (await c.query(`SELECT COALESCE(sum(days),0) s FROM leave_requests WHERE employee_id=$1 AND leave_type_id=$2 AND status='pending' AND extract(year from from_date)=$3`, [eid, type.id, year])).rows[0].s;
        const avail = (bal ? Number(bal.allocated) - Number(bal.used) : 0) - Number(pending);
        if (days > avail) throw new BadRequestException(`Insufficient ${type.name} balance: ${avail} day(s) available, ${days} requested. Choose Leave Without Pay or another type.`);
      }
      const r = (await c.query(`INSERT INTO leave_requests(employee_id, request_kind, leave_type_id, from_date, to_date, from_time, to_time, hours, half_day_session, days, reason, attachment_file_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
        [eid, d.request_kind, type?.id ?? null, d.from_date, d.to_date, d.from_time ?? null, d.to_time ?? null, d.hours ?? null, d.half_day_session ?? null, days, d.reason, d.attachment_file_id ?? null])).rows[0];
      const wf = await this.approvals.start('leave', r.id, eid, c);
      return { ...r, workflow: wf };
    });
  }

  @Get('me/leave') mine(@User() u: AuthUser) { return this.db.q(`SELECT l.*, t.name type_name FROM leave_requests l LEFT JOIN leave_types t ON t.id=l.leave_type_id WHERE l.employee_id=$1 ORDER BY l.id DESC`, [requireEmployee(u)]); }
  @Get('me/leave/balances') balances(@User() u: AuthUser) {
    const eid = requireEmployee(u); const y = Number(istDate().slice(0, 4));
    return this.db.q(`SELECT t.id leave_type_id, t.code, t.name, t.is_paid, t.allow_half_day, t.allow_hourly, COALESCE(b.allocated,0) allocated, COALESCE(b.used,0) used, COALESCE(b.allocated,0) - COALESCE(b.used,0) available,
      (SELECT COALESCE(sum(days),0) FROM leave_requests l WHERE l.employee_id=$1 AND l.leave_type_id=t.id AND l.status='pending') pending
      FROM leave_types t LEFT JOIN leave_balances b ON b.leave_type_id=t.id AND b.employee_id=$1 AND b.year=$2 WHERE t.is_active ORDER BY t.id`, [eid, y]);
  }
  @Get('me/leave/:id/trail') async trail(@Param('id') id: string, @User() u: AuthUser) {
    const l = await this.db.one('SELECT employee_id FROM leave_requests WHERE id=$1', [idParam(id)]);
    if (!l || l.employee_id !== u.employeeId) throw new NotFoundException(); return this.approvals.trail('leave', Number(id));
  }
  @Post('me/leave/:id/cancel') async cancel(@Param('id') id: string, @User() u: AuthUser) {
    const eid = requireEmployee(u);
    return this.db.tx(async c => {
      const l = (await c.query('SELECT * FROM leave_requests WHERE id=$1 AND employee_id=$2 FOR UPDATE', [idParam(id), eid])).rows[0]; if (!l) throw new NotFoundException();
      if (l.status === 'approved' && l.from_date <= istDate()) throw new BadRequestException('Approved leave that has started cannot be cancelled from the app. Contact HR.');
      if (!['pending', 'approved'].includes(l.status)) throw new BadRequestException(`Request is already ${l.status}`);
      if (l.status === 'approved' && l.leave_type_id && Number(l.days) > 0) await c.query(`UPDATE leave_balances SET used=GREATEST(0, used-$4) WHERE employee_id=$1 AND leave_type_id=$2 AND year=$3`, [eid, l.leave_type_id, Number(l.from_date.slice(0, 4)), l.days]);
      await c.query(`UPDATE leave_requests SET status='cancelled' WHERE id=$1`, [l.id]);
      await c.query(`UPDATE approval_tasks SET status='skipped' WHERE request_type='leave' AND request_id=$1 AND status IN ('pending','waiting')`, [l.id]);
      await this.audit.log(u, 'cancel', 'leave_requests', l.id, l, null, c); return { ok: true };
    });
  }
  @Perm('leave.manage', 'approvals.act', 'attendance.read') @Get('leave-requests') list(@Query() q: any, @User() u: AuthUser) {
    const p: any[] = []; const w = [scopeFilter(u, 'e', p)];
    if (q.status) { p.push(q.status); w.push(`l.status=$${p.length}`); }
    if (q.employee_id) { p.push(Number(q.employee_id)); w.push(`l.employee_id=$${p.length}`); }
    return this.db.q(`SELECT l.*, t.name type_name, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') employee_name, d.name department FROM leave_requests l JOIN employees e ON e.id=l.employee_id LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN leave_types t ON t.id=l.leave_type_id WHERE ${w.join(' AND ')} ORDER BY l.id DESC LIMIT 1000`, p);
  }
  @Perm('leave.manage', 'approvals.act') @Get('leave-requests/:id/trail') adminTrail(@Param('id') id: string) { return this.approvals.trail('leave', idParam(id)); }

  // Generic self-service uploads (bills, leave documents, task photos)
  @Post('me/files') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 << 20 } }))
  upload(@UploadedFile() file: any, @Query('purpose') purpose: string, @User() u: AuthUser) {
    if (!['receipt', 'document', 'task', 'audio'].includes(purpose)) throw new BadRequestException('purpose must be receipt, document, task or audio');
    return this.files.save(file, purpose as Purpose, requireEmployee(u), u);
  }

  // Approvals inbox (Module 11) — one approval system for all request types
  @Get('approvals/inbox') inbox(@Query('status') s: string, @User() u: AuthUser) { return this.approvals.inbox(u, ['pending', 'approved', 'rejected'].includes(s) ? s : 'pending'); }
  @Post('approvals/:id/decide') decide(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { decision: { type: 'string', required: true, enum: ['approve', 'reject'] }, comment: 'text', approved_amount: { type: 'money', min: 0 } });
    return this.approvals.decide(idParam(id), u, d.decision, d.comment ?? null, { approved_amount: d.approved_amount });
  }
}
