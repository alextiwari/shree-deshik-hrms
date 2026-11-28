import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Module, NotFoundException, Param, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Transform } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsISO8601, IsInt, IsLatitude, IsLongitude, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { DbService } from '../../common/db.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser, CurrentUser, Requires, can } from '../../common/auth';
import { FilesService } from '../../common/files.service';
import { MonthService } from '../../common/month.service';
import { WorkContextService } from '../../common/work-context.service';
import { config } from '../../common/config';
import { isDate, isPeriod, localDate } from '../../common/time';
import { GpsService } from '../gps/gps.module';
import { haversineM, localMinutes } from '../../../../payroll-engine/src';

const num = ({ value }: { value: unknown }) => (value === '' || value == null ? undefined : Number(value));
class PunchDto {
  @Transform(num) @IsLatitude() lat: number; @Transform(num) @IsLongitude() lng: number;
  @Transform(num) @IsInt() @Min(0) @Max(10000) accuracyM: number;
  @IsOptional() @IsIn(['android', 'ios', 'web', 'desktop']) source?: string; @IsOptional() @IsString() @MaxLength(100) deviceId?: string;
}
class EditDto {
  @IsOptional() @IsISO8601() punchInAt?: string | null; @IsOptional() @IsISO8601() punchOutAt?: string | null;
  @IsString() @MinLength(5) @MaxLength(300) reason: string;
}
class CorrectionDto {
  @IsDateString() workDate: string; @IsIn(['missed_punch_in', 'missed_punch_out', 'wrong_time', 'wrong_site']) correctionType: string;
  @IsOptional() @IsISO8601() requestedIn?: string; @IsOptional() @IsISO8601() requestedOut?: string; @IsString() @MinLength(5) @MaxLength(300) reason: string;
}
class DecideDto { @IsBoolean() approve: boolean; @IsOptional() @IsString() @MaxLength(300) comment?: string; }

const LOW_ACCURACY_M = 100;

@Controller('attendance')
export class AttendanceController {
  constructor(private db: DbService, private audit: AuditService, private files: FilesService, private month: MonthService, private ctx: WorkContextService, private gps: GpsService) {}

  private async geofence(employeeId: number, lat: number, lng: number) {
    const e = await this.db.one('SELECT site_id FROM employees WHERE id=$1', [employeeId]);
    const sites = await this.db.query('SELECT id, name, latitude, longitude, radius_m FROM sites WHERE is_active');
    if (!sites.length) return { siteId: null, distance: null, inside: null };
    const scored = sites.map((s: any) => ({ s, d: haversineM({ lat, lng }, { lat: Number(s.latitude), lng: Number(s.longitude) }) }));
    const own = scored.find((x) => x.s.id === e?.site_id);
    const best = own && own.d <= own.s.radius_m ? own : scored.sort((a, b) => a.d - b.d)[0];
    return { siteId: best.s.id, distance: best.d, inside: best.d <= best.s.radius_m };
  }

  /** GPS punch with server timestamp. Location is only used with the employee's recorded consent. */
  @Post('punch-in') @HttpCode(200) @UseInterceptors(FileInterceptor('selfie', { limits: { fileSize: config.maxUploadBytes } }))
  async punchIn(@CurrentUser() u: AuthUser, @Body() d: PunchDto, @UploadedFile() selfie?: any) { return this.punch(u, 'in', d, selfie); }
  @Post('punch-out') @HttpCode(200) @UseInterceptors(FileInterceptor('selfie', { limits: { fileSize: config.maxUploadBytes } }))
  async punchOut(@CurrentUser() u: AuthUser, @Body() d: PunchDto, @UploadedFile() selfie?: any) { return this.punch(u, 'out', d, selfie); }

  private async punch(u: AuthUser, kind: 'in' | 'out', d: PunchDto, selfie?: any) {
    if (!u.employeeId) throw new ForbiddenException('Only employees can punch attendance');
    const emp = await this.db.one('SELECT gps_consent, status FROM employees WHERE id=$1', [u.employeeId]);
    if (!emp || !['Active', 'Notice period'].includes(emp.status)) throw new ForbiddenException('Employee is not active');
    if (!emp.gps_consent) throw new ForbiddenException('GPS consent is required for GPS attendance – enable it in your profile');
    const today = localDate();
    const g = await this.geofence(u.employeeId, d.lat, d.lng);
    const flags: string[] = [];
    if (g.inside === false) flags.push('outside_geofence');
    if (d.accuracyM > LOW_ACCURACY_M) flags.push('low_accuracy');
    return this.db.tx(async (c) => {
      const cur = (await c.query('SELECT * FROM attendance_records WHERE employee_id=$1 AND work_date=$2 FOR UPDATE', [u.employeeId, today])).rows[0];
      const selfieId = selfie ? await this.files.save(c, 'selfie', selfie, u.id) : null;
      let row;
      if (kind === 'in') {
        if (cur?.punch_in_at) throw new BadRequestException('Already punched in today');
        row = (await c.query(`INSERT INTO attendance_records (employee_id, work_date, punch_in_at, in_lat, in_lng, in_accuracy_m, in_site_id, in_distance_m, in_inside_geofence, in_selfie_file_id, source, device_id, flags)
          VALUES ($1,$2,now(),$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
          ON CONFLICT (employee_id, work_date) DO UPDATE SET punch_in_at=now(), in_lat=$3, in_lng=$4, in_accuracy_m=$5, in_site_id=$6, in_distance_m=$7, in_inside_geofence=$8, in_selfie_file_id=$9, updated_at=now()
          RETURNING *`, [u.employeeId, today, d.lat, d.lng, d.accuracyM, g.siteId, g.distance, g.inside, selfieId, d.source ?? 'android', d.deviceId ?? null, flags])).rows[0];
      } else {
        if (!cur?.punch_in_at) throw new BadRequestException('Punch in first');
        if (cur.punch_out_at) throw new BadRequestException('Already punched out today');
        row = (await c.query(`UPDATE attendance_records SET punch_out_at=now(), out_lat=$1, out_lng=$2, out_accuracy_m=$3, out_site_id=$4, out_distance_m=$5, out_inside_geofence=$6,
          out_selfie_file_id=$7, flags=COALESCE((SELECT array_agg(DISTINCT f) FROM unnest(flags || $8::text[]) f), '{}'), updated_at=now() WHERE id=$9 RETURNING *`,
        [d.lat, d.lng, d.accuracyM, g.siteId, g.distance, g.inside, selfieId, flags, cur.id])).rows[0];
      }
      // compare approved advance permissions with the actual punch (Module 12)
      const perms = (await c.query(`SELECT p.* FROM attendance_permissions p JOIN leave_requests r ON r.id=p.request_id WHERE p.employee_id=$1 AND p.permission_date=$2 AND r.status='approved'`, [u.employeeId, today])).rows;
      for (const p of perms) {
        const at = kind === 'in' && p.permission_kind === 'late_coming' ? row.punch_in_at : kind === 'out' && p.permission_kind === 'early_going' ? row.punch_out_at : null;
        if (!at) continue;
        const m = localMinutes(new Date(at).toISOString(), today); const hm = (t: string) => { const [h, mm] = String(t).split(':').map(Number); return h * 60 + mm; };
        const v = p.permission_kind === 'late_coming' ? Math.max(0, m - hm(p.window_end)) : Math.max(0, hm(p.window_start) - m);
        await c.query('UPDATE attendance_permissions SET compliance=$1, variance_minutes=$2 WHERE id=$3', [v ? 'exceeded' : 'within_window', v, p.id]);
      }
      await this.audit.log(c, u, kind === 'in' ? 'punch_in' : 'punch_out', 'attendance', row.id, undefined, { site: g.siteId, distance: g.distance, inside: g.inside, accuracy: d.accuracyM, flags });
      // Module 5: duty tracking session starts at punch-in and ends at punch-out
      if (kind === 'in') await this.gps.startSession(c, u.employeeId!, row.id); else await this.gps.endSession(c, u.employeeId!, 'punch_out');
      const st = await this.gps.settings(c);
      return { ...row, trackingActive: kind === 'in', pingIntervalSec: st.ping_interval_sec };
    });
  }

  /** Employee's own month (same engine as payroll) */
  @Get('me') async mine(@CurrentUser() u: AuthUser, @Query('month') month?: string) {
    if (!u.employeeId) throw new NotFoundException('No employee profile');
    const p = month || localDate().slice(0, 7); if (!isPeriod(p)) throw new BadRequestException('month must be YYYY-MM');
    const m = await this.month.build(u.employeeId, p);
    return { period: p, days: m.days, summary: m.pay?.counts ?? null, rule: m.rule ? { name: m.rule.name, fullDayMin: m.rule.fullDayMin, halfDayMin: m.rule.halfDayMin } : null };
  }

  /** Daily register – scoped to the user's team unless HR/Accounts/Super Admin */
  @Get('daily') @Requires('attendance.team') async daily(@CurrentUser() u: AuthUser, @Query('date') date?: string) {
    const d = date || localDate(); if (!isDate(d)) throw new BadRequestException('date must be YYYY-MM-DD');
    const team = await this.ctx.teamIds(u);
    return this.db.query(`SELECT e.id AS employee_id, e.code, e.full_name, a.punch_in_at, a.punch_out_at, a.in_accuracy_m, a.in_inside_geofence, a.in_distance_m, s.name AS site_name,
        a.in_selfie_file_id IS NOT NULL AS selfie, a.flags
      FROM employees e LEFT JOIN attendance_records a ON a.employee_id=e.id AND a.work_date=$1 LEFT JOIN sites s ON s.id=a.in_site_id
      WHERE e.status IN ('Active','Notice period') ${team ? 'AND e.id = ANY($2)' : ''} ORDER BY e.code`, team ? [d, team] : [d]);
  }

  @Get('calendar') @Requires('attendance.team') async calendar(@CurrentUser() u: AuthUser, @Query('employeeId') eid: string, @Query('month') month: string) {
    if (!isPeriod(month)) throw new BadRequestException('month must be YYYY-MM');
    await this.assertTeam(u, Number(eid));
    const m = await this.month.build(Number(eid), month);
    return { employee: m.employee, period: month, rule: m.rule, days: m.days, counts: m.pay?.counts ?? null, warnings: m.warnings };
  }

  /** HR edit with mandatory reason – full before/after history */
  @Put(':employeeId/:date') @Requires('attendance.edit') async edit(@CurrentUser() u: AuthUser, @Param('employeeId') eid: string, @Param('date') date: string, @Body() d: EditDto) {
    if (!isDate(date)) throw new BadRequestException('date must be YYYY-MM-DD');
    await this.assertNotLocked(date);
    return this.db.tx(async (c) => {
      const before = (await c.query('SELECT * FROM attendance_records WHERE employee_id=$1 AND work_date=$2 FOR UPDATE', [eid, date])).rows[0];
      const row = (await c.query(`INSERT INTO attendance_records (employee_id, work_date, punch_in_at, punch_out_at, source, flags) VALUES ($1,$2,$3,$4,'admin','{manual}')
        ON CONFLICT (employee_id, work_date) DO UPDATE SET punch_in_at=COALESCE($3, attendance_records.punch_in_at), punch_out_at=COALESCE($4, attendance_records.punch_out_at),
          flags=(SELECT array_agg(DISTINCT f) FROM unnest(attendance_records.flags || '{manual}'::text[]) f), updated_at=now() RETURNING *`, [eid, date, d.punchInAt ?? null, d.punchOutAt ?? null])).rows[0];
      await c.query('INSERT INTO attendance_changes (attendance_id, changed_by, reason, before_data, after_data) VALUES ($1,$2,$3,$4,$5)', [row.id, u.id, d.reason, before ? JSON.stringify(before) : null, JSON.stringify(row)]);
      await this.audit.log(c, u, 'attendance_edited', 'attendance', row.id, before, row);
      return row;
    }).catch((e) => { if (e.code === '23514') throw new BadRequestException('Punch-out must be after punch-in'); throw e; });
  }
  @Get(':employeeId/:date/history') @Requires('attendance.team') async history(@CurrentUser() u: AuthUser, @Param('employeeId') eid: string, @Param('date') date: string) {
    await this.assertTeam(u, Number(eid));
    return this.db.query(`SELECT ch.*, us.login AS changed_by_login FROM attendance_changes ch JOIN attendance_records a ON a.id=ch.attendance_id LEFT JOIN users us ON us.id=ch.changed_by
      WHERE a.employee_id=$1 AND a.work_date=$2 ORDER BY ch.id`, [eid, date]);
  }

  // ---- correction requests ----
  @Post('corrections') async requestCorrection(@CurrentUser() u: AuthUser, @Body() d: CorrectionDto) {
    if (!u.employeeId) throw new ForbiddenException('Only employees can request corrections');
    if (d.workDate > localDate()) throw new BadRequestException('Cannot correct a future date');
    if (d.correctionType === 'missed_punch_out' && !d.requestedOut) throw new BadRequestException('requestedOut is required');
    if (d.correctionType === 'missed_punch_in' && !d.requestedIn) throw new BadRequestException('requestedIn is required');
    await this.assertNotLocked(d.workDate);
    const r = await this.db.one(`INSERT INTO attendance_corrections (employee_id, work_date, correction_type, requested_in, requested_out, reason) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [u.employeeId, d.workDate, d.correctionType, d.requestedIn ?? null, d.requestedOut ?? null, d.reason]);
    await this.audit.log(null, u, 'correction_requested', 'attendance_correction', r!.id, undefined, r); return r;
  }
  @Get('corrections') async corrections(@CurrentUser() u: AuthUser, @Query('status') status?: string) {
    const mine = !can(u.role, 'attendance.team');
    const team = mine ? null : await this.ctx.teamIds(u);
    const p: unknown[] = [status ?? null]; let scope = '';
    if (mine) { p.push(u.employeeId); scope = 'AND c.employee_id = $2'; } else if (team) { p.push(team); scope = 'AND c.employee_id = ANY($2)'; }
    return this.db.query(`SELECT c.*, e.code, e.full_name FROM attendance_corrections c JOIN employees e ON e.id=c.employee_id WHERE ($1::text IS NULL OR c.status=$1) ${scope} ORDER BY c.id DESC`, p);
  }
  @Post('corrections/:id/decide') @HttpCode(200) @Requires('attendance.corrections.decide') async decide(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: DecideDto) {
    return this.db.tx(async (c) => {
      const r = (await c.query('SELECT * FROM attendance_corrections WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!r) throw new NotFoundException();
      if (r.status !== 'pending') throw new BadRequestException(`Already ${r.status}`);
      if (r.employee_id === u.employeeId) throw new ForbiddenException('You cannot decide your own correction');
      await this.assertTeam(u, r.employee_id);
      if (!d.approve && !d.comment) throw new BadRequestException('Give a reason for rejection');
      if (d.approve) {
        await this.assertNotLocked(r.work_date);
        const before = (await c.query('SELECT * FROM attendance_records WHERE employee_id=$1 AND work_date=$2', [r.employee_id, r.work_date])).rows[0];
        const row = (await c.query(`INSERT INTO attendance_records (employee_id, work_date, punch_in_at, punch_out_at, source, flags) VALUES ($1,$2,$3,$4,'admin','{corrected}')
          ON CONFLICT (employee_id, work_date) DO UPDATE SET punch_in_at=COALESCE($3, attendance_records.punch_in_at), punch_out_at=COALESCE($4, attendance_records.punch_out_at),
            flags=(SELECT array_agg(DISTINCT f) FROM unnest(attendance_records.flags || '{corrected}'::text[]) f), updated_at=now() RETURNING *`, [r.employee_id, r.work_date, r.requested_in, r.requested_out])).rows[0];
        await c.query('INSERT INTO attendance_changes (attendance_id, changed_by, reason, before_data, after_data) VALUES ($1,$2,$3,$4,$5)', [row.id, u.id, `Correction #${id}: ${r.reason}`, before ? JSON.stringify(before) : null, JSON.stringify(row)]);
      }
      const out = (await c.query(`UPDATE attendance_corrections SET status=$1, decided_by=$2, decided_at=now(), decision_comment=$3 WHERE id=$4 RETURNING *`, [d.approve ? 'approved' : 'rejected', u.id, d.comment ?? null, id])).rows[0];
      await this.audit.log(c, u, d.approve ? 'correction_approved' : 'correction_rejected', 'attendance_correction', id, { status: 'pending' }, out);
      return out;
    }).catch((e) => { if (e.code === '23514') throw new BadRequestException('Requested punch-out must be after punch-in'); throw e; });
  }

  private async assertTeam(u: AuthUser, employeeId: number) {
    const team = await this.ctx.teamIds(u);
    if (team && !team.includes(employeeId)) throw new ForbiddenException('This employee is not in your team');
  }
  private async assertNotLocked(date: string) {
    const r = await this.db.one(`SELECT 1 FROM payroll_runs WHERE period=$1 AND status='locked'`, [date.slice(0, 7)]);
    if (r) throw new BadRequestException(`Payroll for ${date.slice(0, 7)} is locked – attendance cannot be changed`);
  }
}

@Module({ controllers: [AttendanceController] })
export class AttendanceModule {}
