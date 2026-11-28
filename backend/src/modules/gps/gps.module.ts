/**
 * Module 5: GPS tracking during duty only.
 *  • a session starts at punch-in (consent required) and ends at punch-out, consent withdrawal or the maximum duty length
 *  • the phone sends batches of points; without an open session points are refused and the app is told to stop
 *  • stale / missing data is reported as such – the system never invents a position
 *  • distance uses only good-quality points (accuracy limit, no mock location, no impossible jumps)
 *  • points are deleted after the retention period; every view of a route is audit-logged
 */
import { BadRequestException, Body, Controller, ForbiddenException, Get, Global, HttpCode, Injectable, Module, NotFoundException, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsInt, IsLatitude, IsLongitude, IsNumber, IsOptional, Max, Min, ValidateNested } from 'class-validator';
import { DbService, Db } from '../../common/db.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser, CurrentUser, Requires, can } from '../../common/auth';
import { WorkContextService } from '../../common/work-context.service';
import { LiveGateway } from '../../common/live.gateway';
import { localDate } from '../../common/time';
import { haversineM } from '../../../../payroll-engine/src';

const MAX_SPEED_MPS = 55; // ~200 km/h – faster means a bad fix
class PointDto {
  @IsDateString() recordedAt: string; @IsLatitude() lat: number; @IsLongitude() lng: number; @IsInt() @Min(0) @Max(100000) accuracyM: number;
  @IsOptional() @IsNumber() @Min(0) @Max(200) speedMps?: number; @IsOptional() @IsInt() @Min(0) @Max(100) batteryPct?: number; @IsOptional() @IsBoolean() isMocked?: boolean;
}
class BatchDto { @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => PointDto) points: PointDto[]; }
class SettingsDto {
  @IsInt() @Min(30) @Max(3600) pingIntervalSec: number; @IsInt() @Min(2) @Max(240) staleAfterMin: number; @IsInt() @Min(5) @Max(2000) minAccuracyM: number;
  @IsInt() @Min(7) @Max(730) retentionDays: number; @IsInt() @Min(4) @Max(24) maxSessionHours: number;
}

@Injectable()
export class GpsService {
  constructor(private db: DbService, private live: LiveGateway) {}
  settings(c: Db = this.db.pool) { return c.query('SELECT * FROM gps_settings WHERE id=1').then((r) => r.rows[0]); }
  /** called inside the punch-in transaction */
  async startSession(c: Db, employeeId: number, attendanceId: number) {
    await this.endSession(c, employeeId, 'max_duration'); // close anything left from an earlier day
    return (await c.query(`INSERT INTO gps_sessions (employee_id, attendance_id) VALUES ($1,$2) ON CONFLICT (attendance_id) DO NOTHING RETURNING *`, [employeeId, attendanceId])).rows[0];
  }
  async endSession(c: Db, employeeId: number, reason: 'punch_out' | 'consent_withdrawn' | 'max_duration' | 'admin') {
    const r = (await c.query(`UPDATE gps_sessions SET ended_at=now(), end_reason=$1 WHERE employee_id=$2 AND ended_at IS NULL RETURNING id`, [reason, employeeId])).rows;
    if (r.length) { await c.query(`UPDATE gps_site_visits SET left_at=COALESCE(left_at, now()) WHERE session_id = ANY($1) AND left_at IS NULL`, [r.map((x: any) => x.id)]); this.live.gps(employeeId, { employeeId, ended: true, reason }); }
    return r.length;
  }
  /** housekeeping – run by the scheduler */
  async housekeeping() {
    const s = await this.settings();
    const long = await this.db.query(`UPDATE gps_sessions SET ended_at=now(), end_reason='max_duration' WHERE ended_at IS NULL AND started_at < now() - ($1 || ' hours')::interval RETURNING employee_id`, [s.max_session_hours]);
    const del = await this.db.query(`DELETE FROM gps_points WHERE recorded_at < now() - ($1 || ' days')::interval RETURNING id`, [s.retention_days]);
    return { endedSessions: long.length, deletedPoints: del.length };
  }
}

@Controller()
export class GpsController {
  constructor(private db: DbService, private audit: AuditService, private ctx: WorkContextService, private gps: GpsService, private live: LiveGateway) {}

  private async canSee(u: AuthUser, employeeId: number) {
    if (employeeId === u.employeeId) return;
    const team = await this.ctx.teamIds(u);
    if (team && !team.includes(employeeId)) throw new ForbiddenException('This employee is not in your team');
  }

  @Get('gps/config') async config() { const s = await this.gps.settings(); return { pingIntervalSec: s.ping_interval_sec, minAccuracyM: s.min_accuracy_m, staleAfterMin: s.stale_after_min }; }

  /** The phone uploads points while on duty (batched; works after being offline) */
  @Post('gps/points') @HttpCode(200) async points(@CurrentUser() u: AuthUser, @Body() d: BatchDto) {
    if (!u.employeeId) throw new ForbiddenException('Only employees send location');
    const s = await this.gps.settings();
    return this.db.tx(async (c) => {
      const sess = (await c.query(`SELECT g.*, e.gps_consent FROM gps_sessions g JOIN employees e ON e.id=g.employee_id WHERE g.employee_id=$1 AND g.ended_at IS NULL FOR UPDATE OF g`, [u.employeeId])).rows[0];
      if (!sess || !sess.gps_consent) return { trackingActive: false, accepted: 0, rejected: d.points.length, message: 'No active duty session – tracking must stop' };
      const sites = (await c.query('SELECT id, name, latitude, longitude, radius_m FROM sites WHERE is_active')).rows;
      const last = sess.last_point_id ? (await c.query(`SELECT * FROM gps_points WHERE id=$1`, [sess.last_point_id])).rows[0] : null;
      let prev = last && last.quality === 'ok' ? last : (await c.query(`SELECT * FROM gps_points WHERE session_id=$1 AND quality='ok' ORDER BY recorded_at DESC LIMIT 1`, [sess.id])).rows[0];
      const openVisit = (await c.query(`SELECT * FROM gps_site_visits WHERE session_id=$1 AND left_at IS NULL`, [sess.id])).rows[0];
      let visit = openVisit; let accepted = 0; let rejected = 0; let dist = 0; let lastRow: any = null;
      const start = new Date(sess.started_at).getTime() - 120e3; const maxT = Date.now() + 120e3;
      for (const p of [...d.points].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt))) {
        const t = new Date(p.recordedAt).getTime();
        if (t < start || t > maxT) { rejected += 1; continue; }
        let quality = 'ok';
        if (p.isMocked) quality = 'mocked'; else if (p.accuracyM > s.min_accuracy_m) quality = 'low_accuracy';
        let step = 0;
        if (quality === 'ok' && prev) {
          step = haversineM({ lat: Number(prev.lat), lng: Number(prev.lng) }, { lat: p.lat, lng: p.lng });
          const dt = Math.max(1, (t - new Date(prev.recorded_at).getTime()) / 1000);
          if (step / dt > MAX_SPEED_MPS && step > 500) { quality = 'jump'; step = 0; }
        }
        const site = quality === 'ok' ? sites.map((x: any) => ({ x, d: haversineM({ lat: p.lat, lng: p.lng }, { lat: Number(x.latitude), lng: Number(x.longitude) }) })).filter((y: any) => y.d <= y.x.radius_m).sort((a: any, b: any) => a.d - b.d)[0]?.x : null;
        const row = (await c.query(`INSERT INTO gps_points (session_id, employee_id, recorded_at, lat, lng, accuracy_m, speed_mps, battery_pct, is_mocked, site_id, quality) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
          ON CONFLICT (session_id, recorded_at) DO NOTHING RETURNING *`, [sess.id, u.employeeId, p.recordedAt, p.lat, p.lng, p.accuracyM, p.speedMps ?? null, p.batteryPct ?? null, !!p.isMocked, site?.id ?? null, quality])).rows[0];
        if (!row) { rejected += 1; continue; }
        accepted += 1; dist += step; lastRow = row;
        if (quality === 'ok') {
          prev = row;
          if ((visit?.site_id ?? null) !== (site?.id ?? null)) {
            if (visit) await c.query('UPDATE gps_site_visits SET left_at=$1 WHERE id=$2', [p.recordedAt, visit.id]);
            visit = site ? (await c.query('INSERT INTO gps_site_visits (session_id, employee_id, site_id, entered_at) VALUES ($1,$2,$3,$4) RETURNING *', [sess.id, u.employeeId, site.id, p.recordedAt])).rows[0] : null;
          }
        }
      }
      if (lastRow) {
        await c.query(`UPDATE gps_sessions SET points=points+$1, distance_m=distance_m+$2, last_point_id=CASE WHEN last_seen_at IS NULL OR $3 > last_seen_at THEN $4 ELSE last_point_id END,
          last_seen_at=GREATEST(COALESCE(last_seen_at, $3), $3) WHERE id=$5`, [accepted, Math.round(dist * 10) / 10, lastRow.recorded_at, lastRow.id, sess.id]);
        this.live.gps(u.employeeId!, { employeeId: u.employeeId, lat: Number(lastRow.lat), lng: Number(lastRow.lng), accuracyM: lastRow.accuracy_m, at: lastRow.recorded_at, quality: lastRow.quality, siteId: lastRow.site_id });
      }
      return { trackingActive: true, accepted, rejected, intervalSec: s.ping_interval_sec };
    });
  }

  /** Who is on duty now and where they were last seen – stale or missing data is shown as such */
  @Get('gps/live') @Requires('gps.view') async liveView(@CurrentUser() u: AuthUser) {
    const s = await this.gps.settings(); const team = await this.ctx.teamIds(u);
    const rows = await this.db.query(`SELECT e.id AS employee_id, e.code, e.full_name, e.gps_consent, d.name AS department, a.punch_in_at, a.punch_out_at, g.id AS session_id, g.started_at, g.points, g.distance_m, g.last_seen_at,
        p.lat, p.lng, p.accuracy_m, p.quality, p.battery_pct, st.name AS site_name
      FROM attendance_records a JOIN employees e ON e.id=a.employee_id LEFT JOIN departments d ON d.id=e.department_id
      LEFT JOIN gps_sessions g ON g.attendance_id=a.id AND g.ended_at IS NULL LEFT JOIN gps_points p ON p.id=g.last_point_id LEFT JOIN sites st ON st.id=p.site_id
      WHERE a.work_date=$1 AND a.punch_in_at IS NOT NULL AND a.punch_out_at IS NULL ${team ? 'AND e.id = ANY($2)' : ''} ORDER BY e.full_name`, team ? [localDate(), team] : [localDate()]);
    const now = Date.now();
    return {
      staleAfterMin: s.stale_after_min, generatedAt: new Date().toISOString(),
      people: rows.map((r: any) => {
        const ageMin = r.last_seen_at ? Math.round((now - new Date(r.last_seen_at).getTime()) / 60000) : null;
        const status = !r.session_id ? 'not_tracking' : ageMin == null ? 'no_signal_yet' : ageMin > s.stale_after_min ? 'stale' : 'live';
        return { ...r, ageMin, status, lat: r.lat == null ? null : Number(r.lat), lng: r.lng == null ? null : Number(r.lng), distance_m: Number(r.distance_m || 0) };
      }),
    };
  }

  /** Route playback for one person and day (audit-logged) */
  @Get('gps/route') async route(@CurrentUser() u: AuthUser, @Query('employeeId') eid: string, @Query('date') date: string) {
    const employeeId = Number(eid || u.employeeId); if (!employeeId) throw new BadRequestException('employeeId required');
    if (employeeId !== u.employeeId && !can(u.role, 'gps.view')) throw new ForbiddenException('Not allowed');
    await this.canSee(u, employeeId); const day = date || localDate();
    const sessions = await this.db.query(`SELECT g.* FROM gps_sessions g JOIN attendance_records a ON a.id=g.attendance_id WHERE g.employee_id=$1 AND a.work_date=$2 ORDER BY g.id`, [employeeId, day]);
    const ids = sessions.map((x: any) => x.id);
    const points = ids.length ? await this.db.query(`SELECT recorded_at, lat::float, lng::float, accuracy_m, speed_mps, battery_pct, quality, site_id FROM gps_points WHERE session_id = ANY($1) ORDER BY recorded_at`, [ids]) : [];
    const visits = ids.length ? await this.db.query(`SELECT v.*, s.name AS site_name FROM gps_site_visits v JOIN sites s ON s.id=v.site_id WHERE v.session_id = ANY($1) ORDER BY v.entered_at`, [ids]) : [];
    const s = await this.gps.settings();
    const gaps: { from: string; to: string; minutes: number }[] = [];
    for (let i = 1; i < points.length; i++) {
      const m = (new Date(points[i].recorded_at).getTime() - new Date(points[i - 1].recorded_at).getTime()) / 60000;
      if (m > s.stale_after_min) gaps.push({ from: points[i - 1].recorded_at, to: points[i].recorded_at, minutes: Math.round(m) });
    }
    const emp = await this.db.one('SELECT id, code, full_name FROM employees WHERE id=$1', [employeeId]); if (!emp) throw new NotFoundException();
    if (employeeId !== u.employeeId) await this.audit.log(null, u, 'gps_route_viewed', 'employee', employeeId, undefined, { date: day });
    return { employee: emp, date: day, sessions, points, visits, gaps, distanceM: sessions.reduce((t: number, x: any) => t + Number(x.distance_m), 0),
      quality: { total: points.length, ok: points.filter((p: any) => p.quality === 'ok').length, lowAccuracy: points.filter((p: any) => p.quality === 'low_accuracy').length, mocked: points.filter((p: any) => p.quality === 'mocked').length, jumps: points.filter((p: any) => p.quality === 'jump').length } };
  }

  /** Daily tracking report */
  @Get('gps/report') @Requires('gps.view') async report(@CurrentUser() u: AuthUser, @Query('date') date?: string) {
    const day = date || localDate(); const team = await this.ctx.teamIds(u);
    return this.db.query(`SELECT e.id AS employee_id, e.code, e.full_name, g.started_at, g.ended_at, g.end_reason, g.points, g.distance_m, g.last_seen_at,
        (SELECT count(*)::int FROM gps_site_visits v WHERE v.session_id=g.id) AS site_visits,
        (SELECT count(*)::int FROM gps_points p WHERE p.session_id=g.id AND p.quality='mocked') AS mocked_points,
        (SELECT count(*)::int FROM gps_points p WHERE p.session_id=g.id AND p.quality='low_accuracy') AS low_accuracy_points,
        a.in_inside_geofence, a.out_inside_geofence, a.flags
      FROM gps_sessions g JOIN attendance_records a ON a.id=g.attendance_id JOIN employees e ON e.id=g.employee_id
      WHERE a.work_date=$1 ${team ? 'AND e.id = ANY($2)' : ''} ORDER BY e.full_name`, team ? [day, team] : [day]);
  }

  @Get('me/gps/today') async mine(@CurrentUser() u: AuthUser) { return u.employeeId ? this.route(u, String(u.employeeId), localDate()) : null; }

  @Get('gps/settings') @Requires('gps.view') async getSettings() { return this.gps.settings(); }
  @Put('gps/settings') @Requires('gps.settings') async putSettings(@CurrentUser() u: AuthUser, @Body() d: SettingsDto) {
    const before = await this.gps.settings();
    const r = await this.db.one(`UPDATE gps_settings SET ping_interval_sec=$1, stale_after_min=$2, min_accuracy_m=$3, retention_days=$4, max_session_hours=$5, updated_by=$6, updated_at=now() WHERE id=1 RETURNING *`,
      [d.pingIntervalSec, d.staleAfterMin, d.minAccuracyM, d.retentionDays, d.maxSessionHours, u.id]);
    await this.audit.log(null, u, 'gps_settings_changed', 'gps_settings', 1, before, r); return r;
  }
}

@Global()
@Module({ controllers: [GpsController], providers: [GpsService], exports: [GpsService] })
export class GpsModule {}
