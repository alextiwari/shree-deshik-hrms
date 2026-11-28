/**
 * Modules 19–20: sound studio and smart reminders.
 *  • company sound library (licence note required) + personal sounds (private to the employee)
 *  • which sound plays for which event, by company / department / designation / employee; each person can choose their own
 *  • reminders: once / daily / weekly / before-after shift start or end, with “skip when” checks (already punched in, day off, on leave),
 *    repeats and escalation to the reporting manager; every delivery and skip is logged
 *  • the phone also gets a 7-day schedule so reminders work offline – Android may still delay or silence them (battery saver, DND)
 */
import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Global, HttpCode, Injectable, Logger, Module, NotFoundException, OnModuleDestroy, OnModuleInit, Param, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { DbService, Db } from '../../common/db.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser, CurrentUser, Requires, can } from '../../common/auth';
import { FilesService, sendStoredFile } from '../../common/files.service';
import { WorkContextService } from '../../common/work-context.service';
import { config } from '../../common/config';
import { addDays, localDate } from '../../common/time';
import { NotificationsService } from '../notifications/notifications.module';
import { GpsService } from '../gps/gps.module';

export const EVENTS = ['greeting_morning', 'greeting_afternoon', 'greeting_evening', 'check_in_success', 'check_out_thanks', 'late_alert', 'missing_attendance', 'break_alert', 'duty_end', 'leave_update', 'task_assigned', 'approval_request', 'reminder', 'announcement'];
const CATEGORIES = ['greeting', 'check_in', 'check_out', 'late', 'missing_attendance', 'break', 'duty_end', 'leave', 'task', 'approval', 'general', 'ringtone'];
const SKIPS = ['punched_in', 'punched_out', 'not_punched_in', 'off_day', 'on_leave'];
const IST_MS = 5.5 * 3600e3;
const istAt = (date: string, hhmm: string) => new Date(Date.parse(`${date}T${hhmm.slice(0, 5)}:00+05:30`));
const istDow = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

class SoundDto {
  @IsString() @MinLength(2) @MaxLength(80) name: string; @IsIn(CATEGORIES) category: string;
  @IsOptional() @IsString() @MinLength(5) @MaxLength(300) licenseNote?: string; @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(60) durationSec?: number;
}
class SoundEditDto { @IsString() @MinLength(2) @MaxLength(80) name: string; @IsIn(CATEGORIES) category: string; @IsBoolean() isActive: boolean; @IsOptional() @IsString() @MaxLength(300) licenseNote?: string; }
class AssignDto { @IsIn(EVENTS) eventKey: string; @IsInt() soundId: number; @IsIn(['company', 'department', 'designation', 'employee']) scopeType: string; @IsOptional() @IsInt() scopeId?: number; }
class PrefDto { @IsIn(EVENTS) eventKey: string; @IsOptional() @IsInt() soundId?: number | null; }
class ReminderDto {
  @IsString() @MinLength(3) @MaxLength(120) title: string; @IsString() @MinLength(3) @MaxLength(500) message: string; @IsOptional() @IsIn(EVENTS) eventKey?: string;
  @IsOptional() @IsIn(['all', 'department', 'designation', 'employee', 'self']) audience?: string; @IsOptional() @IsInt() audienceId?: number;
  @IsIn(['once', 'daily', 'weekly', 'shift_start', 'shift_end']) scheduleType: string; @IsOptional() @IsDateString() runAt?: string;
  @IsOptional() @Matches(/^\d{2}:\d{2}$/) timeOfDay?: string; @IsOptional() @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) daysOfWeek?: number[];
  @IsOptional() @IsInt() @Min(-240) @Max(240) offsetMin?: number; @IsOptional() @IsArray() @IsIn(SKIPS, { each: true }) skipWhen?: string[];
  @IsOptional() @IsInt() @Min(2) @Max(120) repeatEveryMin?: number | null; @IsOptional() @IsInt() @Min(0) @Max(5) maxRepeats?: number;
  @IsOptional() @IsInt() @Min(5) @Max(480) escalateAfterMin?: number | null; @IsOptional() @IsBoolean() isActive?: boolean;
}
class DeviceLogDto { @IsOptional() @IsInt() deliveryId?: number; @IsOptional() @IsInt() notificationId?: number; @IsIn(['received', 'shown', 'opened', 'dismissed', 'blocked_by_os', 'sound_failed']) event: string; @IsOptional() @IsString() @MaxLength(300) detail?: string; }

interface Target { userId: number; employeeId: number; managerUserId: number | null; department_id: number | null; designation_id: number | null }

@Injectable()
export class SoundsService {
  constructor(private db: DbService) {}
  /** sound for an event: personal choice → employee → designation → department → company assignment */
  async resolve(employeeId: number | null, eventKey: string, c: Db = this.db.pool): Promise<number | null> {
    if (!employeeId) return (await c.query(`SELECT sound_id FROM sound_assignments a JOIN sound_library s ON s.id=a.sound_id AND s.is_active WHERE event_key=$1 AND scope_type='company'`, [eventKey])).rows[0]?.sound_id ?? null;
    const pref = (await c.query(`SELECT p.sound_id FROM employee_sound_prefs p LEFT JOIN sound_library s ON s.id=p.sound_id WHERE p.employee_id=$1 AND p.event_key=$2 AND (p.sound_id IS NULL OR s.is_active)`, [employeeId, eventKey])).rows[0];
    if (pref) return pref.sound_id;
    const r = (await c.query(`SELECT a.sound_id FROM sound_assignments a JOIN sound_library s ON s.id=a.sound_id AND s.is_active JOIN employees e ON e.id=$1
      WHERE a.event_key=$2 AND (a.scope_type='company' OR (a.scope_type='department' AND a.scope_id=e.department_id) OR (a.scope_type='designation' AND a.scope_id=e.designation_id) OR (a.scope_type='employee' AND a.scope_id=e.id))
      ORDER BY CASE a.scope_type WHEN 'employee' THEN 1 WHEN 'designation' THEN 2 WHEN 'department' THEN 3 ELSE 4 END LIMIT 1`, [employeeId, eventKey])).rows[0];
    return r?.sound_id ?? null;
  }
}

@Injectable()
export class ReminderService implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Reminders'); private timer?: NodeJS.Timeout;
  constructor(private db: DbService, private ctx: WorkContextService, private notify: NotificationsService, private sounds: SoundsService, private gps: GpsService) {}
  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.DISABLE_SCHEDULER === '1') return;
    this.timer = setInterval(() => this.tick().catch((e) => this.log.error(e.message)), 60_000);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
  /** one scheduler run; a database lock stops two API servers from sending the same reminder */
  async tick(now = new Date()) {
    const c = await this.db.pool.connect();
    try {
      if (!(await c.query('SELECT pg_try_advisory_lock(424242) AS ok')).rows[0].ok) return { skippedLock: true };
      try { const r = await this.run(now); const h = await this.gps.housekeeping(); return { ...r, ...h }; } finally { await c.query('SELECT pg_advisory_unlock(424242)'); }
    } finally { c.release(); }
  }

  private async targets(r: any): Promise<Target[]> {
    const base = `SELECT u.id AS "userId", e.id AS "employeeId", e.department_id, e.designation_id, mu.id AS "managerUserId" FROM users u JOIN employees e ON e.id=u.employee_id
      LEFT JOIN users mu ON mu.employee_id=e.reporting_manager_id AND mu.is_active WHERE u.is_active AND e.status IN ('Active','Notice period')`;
    if (r.owner_employee_id) return this.db.query(`${base} AND e.id=$1`, [r.owner_employee_id]);
    if (r.audience === 'all') return this.db.query(base);
    const col = { department: 'e.department_id', designation: 'e.designation_id', employee: 'e.id' }[r.audience as 'department'];
    return col ? this.db.query(`${base} AND ${col}=$1`, [r.audience_id]) : [];
  }
  /** scheduled times of a reminder for one person on one IST date */
  async slotsFor(r: any, t: { employeeId: number }, date: string): Promise<Date[]> {
    if (r.schedule_type === 'once') { const d = new Date(r.run_at); return localDate(d) === date ? [d] : []; }
    if (r.schedule_type === 'daily') return [istAt(date, String(r.time_of_day))];
    if (r.schedule_type === 'weekly') return (r.days_of_week || []).map(Number).includes(istDow(date)) ? [istAt(date, String(r.time_of_day))] : [];
    const sh = await this.ctx.shiftFor(t.employeeId, date); if (!sh) return [];
    let base = istAt(date, r.schedule_type === 'shift_start' ? sh.start : sh.end);
    if (r.schedule_type === 'shift_end' && sh.end <= sh.start) base = new Date(base.getTime() + 864e5); // night shift ends next morning
    return [new Date(base.getTime() + Number(r.offset_min) * 60e3)];
  }
  /** “check attendance and leave before alert” */
  async dayState(employeeId: number, date: string) {
    const a = await this.db.one('SELECT punch_in_at, punch_out_at FROM attendance_records WHERE employee_id=$1 AND work_date=$2', [employeeId, date]);
    const sh = await this.ctx.shiftFor(employeeId, date);
    const hol = await this.ctx.holidays(employeeId, date, date);
    const leave = await this.db.one(`SELECT COALESCE(sum(d.day_fraction),0)::float AS f FROM leave_request_days d JOIN leave_requests r ON r.id=d.request_id WHERE d.employee_id=$1 AND d.leave_date=$2 AND r.status='approved'`, [employeeId, date]);
    return { punchedIn: !!a?.punch_in_at, punchedOut: !!a?.punch_out_at, offDay: !sh || sh.weeklyOffs.includes(istDow(date)) || hol.has(date), onLeave: Number(leave?.f || 0) >= 1 };
  }
  private skipReason(skip: string[], s: Awaited<ReturnType<ReminderService['dayState']>>) {
    if (skip.includes('off_day') && s.offDay) return 'day off / holiday';
    if (skip.includes('on_leave') && s.onLeave) return 'on approved leave';
    if (skip.includes('punched_in') && s.punchedIn) return 'already punched in';
    if (skip.includes('punched_out') && s.punchedOut) return 'already punched out';
    if (skip.includes('not_punched_in') && !s.punchedIn) return 'not on duty today';
    return null;
  }
  /** process everything due in the last 10 minutes (missed minutes are caught up; duplicates are impossible) */
  async run(now = new Date()) {
    const from = new Date(now.getTime() - 10 * 60e3);
    const dates = [...new Set([localDate(from), localDate(now)])];
    const rems = await this.db.query(`SELECT * FROM reminders WHERE is_active`);
    let sent = 0; let skipped = 0; let escalated = 0;
    for (const r of rems) {
      const targets = await this.targets(r);
      for (const t of targets) for (const date of [...new Set([addDays(dates[0], -1), ...dates])]) for (const slot of await this.slotsFor(r, t, date)) {
        const attempts: [number, Date][] = [[1, slot]];
        for (let k = 1; k <= Number(r.max_repeats || 0) && r.repeat_every_min; k++) attempts.push([k + 1, new Date(slot.getTime() + k * r.repeat_every_min * 60e3)]);
        if (r.escalate_after_min) attempts.push([99, new Date(slot.getTime() + r.escalate_after_min * 60e3)]);
        for (const [attempt, at] of attempts) {
          if (at > now || at <= from) continue;
          const done = await this.db.one('SELECT 1 FROM reminder_deliveries WHERE reminder_id=$1 AND user_id=$2 AND slot=$3 AND attempt=$4', [r.id, t.userId, slot, attempt]);
          if (done) continue;
          if (attempt > 1) { // repeats / escalation only follow a reminder that was actually sent
            const first = await this.db.one(`SELECT status FROM reminder_deliveries WHERE reminder_id=$1 AND user_id=$2 AND slot=$3 AND attempt=1`, [r.id, t.userId, slot]);
            if (first?.status !== 'sent') continue;
          }
          const reason = this.skipReason(r.skip_when || [], await this.dayState(t.employeeId, localDate(slot)));
          await this.db.tx(async (c) => {
            const ins = (status: string, why: string | null, sound: number | null) => c.query(`INSERT INTO reminder_deliveries (reminder_id, user_id, slot, attempt, status, reason, sound_id) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id`, [r.id, t.userId, slot, attempt, status, why, sound]);
            if (reason) { await ins('skipped', reason, null); skipped += 1; return; }
            if (attempt === 99) {
              if (!t.managerUserId) { await ins('skipped', 'no reporting manager', null); return; }
              const who = (await c.query('SELECT full_name FROM employees WHERE id=$1', [t.employeeId])).rows[0];
              const row = (await ins('escalated', null, null)).rows[0]; if (!row) return;
              await this.notify.send(c, [t.managerUserId], { title: `Still pending: ${r.title}`, body: `${who.full_name} – reminded at ${new Date(slot.getTime() + IST_MS).toISOString().slice(11, 16)}, still not done.`, module: 'reminders', refId: r.id, eventKey: 'reminder' });
              escalated += 1; return;
            }
            const sound = await this.sounds.resolve(t.employeeId, r.event_key, c);
            const row = (await ins('sent', null, sound)).rows[0]; if (!row) return;
            await this.notify.send(c, [t.userId], { title: attempt > 1 ? `🔁 ${r.title}` : r.title, body: r.message, module: 'reminders', refId: row.id, soundId: sound, eventKey: r.event_key });
            sent += 1;
          });
        }
      }
    }
    return { sent, skipped, escalated };
  }
}

@Controller()
export class SoundsController {
  constructor(private db: DbService, private audit: AuditService, private files: FilesService, private sounds: SoundsService, private reminders: ReminderService) {}

  // ---- library ----
  @Get('sounds') list(@CurrentUser() u: AuthUser) {
    const all = can(u.role, 'sounds.manage');
    return this.db.query(`SELECT s.id, s.name, s.category, s.duration_sec, s.owner_employee_id, s.license_note, s.is_active, s.created_at, f.mime_type, f.size_bytes, us.login AS uploaded_by_login
      FROM sound_library s JOIN files f ON f.id=s.file_id LEFT JOIN users us ON us.id=s.uploaded_by
      WHERE (s.owner_employee_id IS NULL AND (s.is_active OR $1)) OR s.owner_employee_id=$2 ORDER BY s.owner_employee_id NULLS FIRST, s.category, s.name`, [all, u.employeeId ?? 0]);
  }
  private async upload(u: AuthUser, d: SoundDto, file: any, personal: boolean) {
    if (!file) throw new BadRequestException('Choose an audio file (MP3, M4A, AAC, OGG, WAV or WEBM)');
    if (!personal && (!d.licenseNote || d.licenseNote.length < 5)) throw new BadRequestException('Company sounds need the source / licence (only licensed audio may be used)');
    return this.db.tx(async (c) => {
      const fid = await this.files.save(c, 'audio', file, u.id);
      const r = (await c.query(`INSERT INTO sound_library (name, category, file_id, duration_sec, owner_employee_id, license_note, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [d.name, personal ? (d.category || 'ringtone') : d.category, fid, d.durationSec ?? null, personal ? u.employeeId : null, d.licenseNote ?? null, u.id])).rows[0];
      await this.audit.log(c, u, personal ? 'personal_sound_uploaded' : 'sound_uploaded', 'sound', r.id, undefined, { name: d.name, category: d.category, licence: d.licenseNote ?? null });
      return r;
    });
  }
  @Post('sounds') @Requires('sounds.manage') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: config.maxUploadBytes } }))
  add(@CurrentUser() u: AuthUser, @Body() d: SoundDto, @UploadedFile() file: any) { return this.upload(u, d, file, false); }
  @Post('me/sounds') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: config.maxUploadBytes } }))
  addMine(@CurrentUser() u: AuthUser, @Body() d: SoundDto, @UploadedFile() file: any) { if (!u.employeeId) throw new ForbiddenException(); return this.upload(u, d, file, true); }
  @Put('sounds/:id') async edit(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: SoundEditDto) {
    const s = await this.db.one('SELECT * FROM sound_library WHERE id=$1', [id]); if (!s) throw new NotFoundException();
    if (s.owner_employee_id ? s.owner_employee_id !== u.employeeId : !can(u.role, 'sounds.manage')) throw new ForbiddenException('Not allowed');
    const r = await this.db.one('UPDATE sound_library SET name=$1, category=$2, is_active=$3, license_note=COALESCE($4, license_note) WHERE id=$5 RETURNING *', [d.name, d.category, d.isActive, d.licenseNote ?? null, id]);
    await this.audit.log(null, u, 'sound_updated', 'sound', id, s, r); return r;
  }
  @Get('sounds/:id/file') async file(@CurrentUser() u: AuthUser, @Param('id') id: string, @Res() res: any) {
    const s = await this.db.one('SELECT s.*, f.storage_path, f.mime_type, f.original_name FROM sound_library s JOIN files f ON f.id=s.file_id WHERE s.id=$1', [id]);
    if (!s) throw new NotFoundException();
    const ok = s.owner_employee_id ? s.owner_employee_id === u.employeeId : s.is_active || can(u.role, 'sounds.manage');
    if (!ok) throw new ForbiddenException('Not allowed');
    res.setHeader('Cache-Control', 'private, max-age=604800'); sendStoredFile(res, s);
  }

  // ---- assignments ----
  @Get('sounds/assignments') @Requires('sounds.manage') assignments() {
    return this.db.query(`SELECT a.*, s.name AS sound_name, CASE a.scope_type WHEN 'department' THEN (SELECT name FROM departments WHERE id=a.scope_id) WHEN 'designation' THEN (SELECT name FROM designations WHERE id=a.scope_id)
      WHEN 'employee' THEN (SELECT full_name FROM employees WHERE id=a.scope_id) ELSE 'Everyone' END AS scope_name FROM sound_assignments a JOIN sound_library s ON s.id=a.sound_id ORDER BY a.event_key, a.scope_type`);
  }
  @Post('sounds/assignments') @Requires('sounds.manage') async assign(@CurrentUser() u: AuthUser, @Body() d: AssignDto) {
    const s = await this.db.one('SELECT * FROM sound_library WHERE id=$1 AND owner_employee_id IS NULL AND is_active', [d.soundId]); if (!s) throw new BadRequestException('Choose an active company sound');
    if (d.scopeType !== 'company' && !d.scopeId) throw new BadRequestException(`Choose the ${d.scopeType}`);
    const r = await this.db.one(`INSERT INTO sound_assignments (event_key, sound_id, scope_type, scope_id, created_by) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (event_key, scope_type, COALESCE(scope_id, 0)) DO UPDATE SET sound_id=$2, created_by=$5, created_at=now() RETURNING *`, [d.eventKey, d.soundId, d.scopeType, d.scopeType === 'company' ? null : d.scopeId, u.id]);
    await this.audit.log(null, u, 'sound_assigned', 'sound', d.soundId, undefined, d); return r;
  }
  @Delete('sounds/assignments/:id') @Requires('sounds.manage') async unassign(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.db.query('DELETE FROM sound_assignments WHERE id=$1', [id]); await this.audit.log(null, u, 'sound_unassigned', 'sound_assignment', id); return { ok: true };
  }
  // ---- my sound choices ----
  @Get('me/sounds/prefs') async prefs(@CurrentUser() u: AuthUser) {
    const mine = new Map((await this.db.query('SELECT event_key, sound_id FROM employee_sound_prefs WHERE employee_id=$1', [u.employeeId ?? 0])).map((r: any) => [r.event_key, r.sound_id]));
    return Promise.all(EVENTS.map(async (e) => ({ eventKey: e, chosen: mine.has(e), soundId: mine.has(e) ? mine.get(e) : await this.sounds.resolve(u.employeeId, e) })));
  }
  @Put('me/sounds/prefs') async setPref(@CurrentUser() u: AuthUser, @Body() d: PrefDto) {
    if (!u.employeeId) throw new ForbiddenException();
    if (d.soundId != null && !(await this.db.one('SELECT 1 FROM sound_library WHERE id=$1 AND is_active AND (owner_employee_id IS NULL OR owner_employee_id=$2)', [d.soundId, u.employeeId]))) throw new BadRequestException('Choose an active company sound or one of your own');
    await this.db.query(`INSERT INTO employee_sound_prefs (employee_id, event_key, sound_id) VALUES ($1,$2,$3) ON CONFLICT (employee_id, event_key) DO UPDATE SET sound_id=$3, updated_at=now()`, [u.employeeId, d.eventKey, d.soundId ?? null]);
    return this.prefs(u);
  }
  @Delete('me/sounds/prefs/:eventKey') async resetPref(@CurrentUser() u: AuthUser, @Param('eventKey') e: string) {
    await this.db.query('DELETE FROM employee_sound_prefs WHERE employee_id=$1 AND event_key=$2', [u.employeeId ?? 0, e]); return this.prefs(u);
  }

  // ---- reminders ----
  @Get('reminders') reminderList(@CurrentUser() u: AuthUser) {
    const all = can(u.role, 'reminders.manage');
    return this.db.query(`SELECT r.*, to_char(r.time_of_day,'HH24:MI') AS time_of_day, (SELECT count(*)::int FROM reminder_deliveries d WHERE d.reminder_id=r.id AND d.status='sent') AS sent,
        (SELECT count(*)::int FROM reminder_deliveries d WHERE d.reminder_id=r.id AND d.status='skipped') AS skipped, us.login AS created_by_login
      FROM reminders r LEFT JOIN users us ON us.id=r.created_by WHERE ($1 AND r.owner_employee_id IS NULL) OR r.owner_employee_id=$2 ORDER BY r.owner_employee_id NULLS FIRST, r.id`, [all, u.employeeId ?? 0]);
  }
  private validate(d: ReminderDto) {
    if (d.scheduleType === 'once' && !d.runAt) throw new BadRequestException('Choose the date and time');
    if (d.scheduleType === 'once' && new Date(d.runAt!) < new Date()) throw new BadRequestException('That time is in the past');
    if (['daily', 'weekly'].includes(d.scheduleType) && !d.timeOfDay) throw new BadRequestException('Choose the time of day');
    if (d.scheduleType === 'weekly' && !d.daysOfWeek?.length) throw new BadRequestException('Choose the days');
    if (d.maxRepeats && !d.repeatEveryMin) throw new BadRequestException('Set how often to repeat');
  }
  @Post('reminders') async addReminder(@CurrentUser() u: AuthUser, @Body() d: ReminderDto) {
    this.validate(d);
    const personal = !can(u.role, 'reminders.manage') || d.audience === 'self';
    if (personal && !u.employeeId) throw new ForbiddenException();
    if (!personal && d.audience && d.audience !== 'all' && !d.audienceId) throw new BadRequestException(`Choose the ${d.audience}`);
    if (personal && d.escalateAfterMin) throw new BadRequestException('Personal reminders cannot escalate to a manager');
    const r = await this.db.one(`INSERT INTO reminders (title, message, event_key, owner_employee_id, audience, audience_id, schedule_type, run_at, time_of_day, days_of_week, offset_min, skip_when, repeat_every_min, max_repeats, escalate_after_min, is_active, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
    [d.title, d.message, d.eventKey ?? 'reminder', personal ? u.employeeId : null, personal ? 'self' : d.audience ?? 'all', personal ? null : d.audienceId ?? null, d.scheduleType, d.runAt ?? null, d.timeOfDay ?? null,
      d.daysOfWeek ?? (d.scheduleType === 'daily' ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6]), d.offsetMin ?? 0, d.skipWhen ?? [], d.repeatEveryMin ?? null, d.maxRepeats ?? 0, personal ? null : d.escalateAfterMin ?? null, d.isActive ?? true, u.id]);
    await this.audit.log(null, u, 'reminder_created', 'reminder', r!.id, undefined, { title: d.title, personal }); return r;
  }
  @Put('reminders/:id') async editReminder(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: ReminderDto) {
    const r = await this.db.one('SELECT * FROM reminders WHERE id=$1', [id]); if (!r) throw new NotFoundException();
    if (r.owner_employee_id ? r.owner_employee_id !== u.employeeId : !can(u.role, 'reminders.manage')) throw new ForbiddenException('Not allowed');
    if (d.scheduleType !== 'once' || r.run_at?.toISOString() !== d.runAt) this.validate({ ...d, runAt: d.scheduleType === 'once' ? d.runAt : undefined });
    const personal = !!r.owner_employee_id;
    const x = await this.db.one(`UPDATE reminders SET title=$1, message=$2, event_key=$3, audience=$4, audience_id=$5, schedule_type=$6, run_at=$7, time_of_day=$8, days_of_week=$9, offset_min=$10, skip_when=$11,
        repeat_every_min=$12, max_repeats=$13, escalate_after_min=$14, is_active=$15 WHERE id=$16 RETURNING *`,
    [d.title, d.message, d.eventKey ?? r.event_key, personal ? 'self' : d.audience ?? r.audience, personal ? null : d.audienceId ?? null, d.scheduleType, d.runAt ?? null, d.timeOfDay ?? null, d.daysOfWeek ?? r.days_of_week,
      d.offsetMin ?? 0, d.skipWhen ?? [], d.repeatEveryMin ?? null, d.maxRepeats ?? 0, personal ? null : d.escalateAfterMin ?? null, d.isActive ?? true, id]);
    await this.audit.log(null, u, 'reminder_updated', 'reminder', id, r, x); return x;
  }
  @Get('reminders/:id/deliveries') async deliveries(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const r = await this.db.one('SELECT * FROM reminders WHERE id=$1', [id]); if (!r) throw new NotFoundException();
    if (r.owner_employee_id ? r.owner_employee_id !== u.employeeId : !can(u.role, 'reminders.manage')) throw new ForbiddenException('Not allowed');
    return this.db.query(`SELECT d.*, us.login, e.full_name, s.name AS sound_name, (SELECT string_agg(l.event, ', ' ORDER BY l.id) FROM device_delivery_log l WHERE l.delivery_id=d.id) AS phone_events
      FROM reminder_deliveries d JOIN users us ON us.id=d.user_id LEFT JOIN employees e ON e.id=us.employee_id LEFT JOIN sound_library s ON s.id=d.sound_id WHERE d.reminder_id=$1 ORDER BY d.id DESC LIMIT 500`, [id]);
  }
  /** what the phone should schedule locally for the next days (offline fallback); server-side checks still decide what is sent */
  @Get('me/reminders/schedule') async schedule(@CurrentUser() u: AuthUser, @Query('days') daysQ?: string) {
    if (!u.employeeId) return [];
    const days = Math.min(Math.max(Number(daysQ) || 7, 1), 14); const out: any[] = []; const now = new Date();
    const rems = await this.db.query(`SELECT r.* FROM reminders r JOIN employees e ON e.id=$1 WHERE r.is_active AND (r.owner_employee_id=e.id OR (r.owner_employee_id IS NULL AND (r.audience='all'
      OR (r.audience='department' AND r.audience_id=e.department_id) OR (r.audience='designation' AND r.audience_id=e.designation_id) OR (r.audience='employee' AND r.audience_id=e.id))))`, [u.employeeId]);
    for (let i = 0; i < days; i++) {
      const date = addDays(localDate(), i);
      for (const r of rems) for (const at of await this.reminders.slotsFor(r, { employeeId: u.employeeId }, date)) {
        if (at < now) continue;
        out.push({ reminderId: r.id, at: at.toISOString(), title: r.title, message: r.message, eventKey: r.event_key, skipWhen: r.skip_when, soundId: await this.sounds.resolve(u.employeeId, r.event_key) });
      }
    }
    return out.sort((a, b) => a.at.localeCompare(b.at));
  }
  @Get('me/today-status') async today(@CurrentUser() u: AuthUser) { return u.employeeId ? { date: localDate(), ...(await this.reminders.dayState(u.employeeId, localDate())) } : null; }
  @Post('me/delivery-log') @HttpCode(200) async deviceLog(@CurrentUser() u: AuthUser, @Body() d: DeviceLogDto) {
    if (d.deliveryId && !(await this.db.one('SELECT 1 FROM reminder_deliveries WHERE id=$1 AND user_id=$2', [d.deliveryId, u.id]))) throw new ForbiddenException('Not your reminder');
    await this.db.query('INSERT INTO device_delivery_log (user_id, delivery_id, notification_id, event, detail) VALUES ($1,$2,$3,$4,$5)', [u.id, d.deliveryId ?? null, d.notificationId ?? null, d.event, d.detail ?? null]);
    return { ok: true };
  }
}

@Global()
@Module({ controllers: [SoundsController], providers: [SoundsService, ReminderService], exports: [SoundsService, ReminderService] })
export class SoundsModule {}
