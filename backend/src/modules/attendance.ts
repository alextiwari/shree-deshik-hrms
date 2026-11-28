import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Query, UploadedFile, UseInterceptors, ConflictException, OnModuleInit } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Db, Q } from '../core/db';
import { Audit } from '../core/audit';
import { Files } from '../core/files';
import { Live } from '../core/notify';
import { Approvals } from '../core/approvals';
import { AuthUser, Perm, User, requireEmployee, scopeFilter } from '../core/auth';
import { idParam, pick, periodParam } from '../core/validate';
import { Calc, istDate } from './calc';
import { geofenceCheck, nearestSite, haversineMeters, validCoordinate, freshness, routeDistance, detectSiteVisits } from '@sdi/gps-services';
import { greetingFor } from '@sdi/notification-engine';
import { evaluateDay } from '@sdi/payroll-engine';

@Controller()
export class AttendanceController implements OnModuleInit {
  constructor(private db: Db, private audit: Audit, private files: Files, private live: Live, private calc: Calc, private approvals: Approvals) {}

  onModuleInit() {
    this.approvals.register('attendance_correction', {
      title: async (id, c) => { const r = (await c.query(`SELECT ac.*, e.first_name || ' ' || COALESCE(e.last_name,'') name, e.employee_code FROM attendance_corrections ac JOIN employees e ON e.id=ac.employee_id WHERE ac.id=$1`, [id])).rows[0];
        return { title: `Attendance correction ${r.work_date} – ${r.name} (${r.employee_code})`, employee_id: r.employee_id, summary: { work_date: r.work_date, requested_in: r.requested_in, requested_out: r.requested_out, reason: r.reason } }; },
      onApproved: async (id, c, by) => {
        const r = (await c.query('UPDATE attendance_corrections SET status=$2, decided_at=now() WHERE id=$1 RETURNING *', [id, 'approved'])).rows[0];
        const toTs = (t: string | null) => t ? `${r.work_date}T${String(t).slice(0, 5)}:00+05:30` : null;
        const before = (await c.query('SELECT * FROM attendance WHERE employee_id=$1 AND work_date=$2', [r.employee_id, r.work_date])).rows[0];
        const after = (await c.query(`INSERT INTO attendance(employee_id, work_date, punch_in_at, punch_out_at, source) VALUES ($1,$2,$3,$4,'correction')
          ON CONFLICT (employee_id, work_date) DO UPDATE SET punch_in_at=COALESCE(EXCLUDED.punch_in_at, attendance.punch_in_at), punch_out_at=COALESCE(EXCLUDED.punch_out_at, attendance.punch_out_at), source='correction', updated_at=now() RETURNING *`,
          [r.employee_id, r.work_date, toTs(r.requested_in), toTs(r.requested_out)])).rows[0];
        await this.recompute(after.id, c);
        await c.query(`INSERT INTO attendance_history(attendance_id, changed_by, change_type, before, after, reason) VALUES ($1,$2,'correction_approved',$3,$4,$5)`, [after.id, by.userId, before ? JSON.stringify(before) : null, JSON.stringify(after), r.reason]);
      },
      onRejected: async (id, c) => { await c.query(`UPDATE attendance_corrections SET status='rejected', decided_at=now() WHERE id=$1`, [id]); },
    });
  }

  private async settings(key: string) { return (await this.db.one('SELECT value FROM system_settings WHERE key=$1', [key]))?.value ?? {}; }

  /** Recompute stored day metrics for an attendance row from the active policy. */
  async recompute(attendanceId: number, c: Q = this.db.pool) {
    const a = (await c.query('SELECT * FROM attendance WHERE id=$1', [attendanceId])).rows[0];
    const ev = await this.calc.evaluate(a.employee_id, a.work_date, a.work_date, c); const d = ev.days[0];
    const worked = a.punch_in_at && a.punch_out_at ? d.worked_minutes : null;
    await c.query('UPDATE attendance SET worked_minutes=$2, late_minutes=$3, early_minutes=$4, overtime_minutes=$5, day_status=$6, updated_at=now() WHERE id=$1', [attendanceId, worked, d.late_minutes, d.early_minutes, d.overtime_minutes, ev.attendancePolicy ? d.status : (a.punch_out_at ? 'present' : null)]);
    return d;
  }

  @Post('me/attendance/punch-in') async punchIn(@Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u);
    const d = pick(b, { latitude: 'number', longitude: 'number', accuracy_m: { type: 'number', min: 0 }, selfie_file_id: 'uuid', duty_type: { type: 'string', enum: ['office', 'site', 'field', 'wfh'] }, device_info: 'string' });
    const emp = await this.db.one('SELECT e.*, e.gps_consent_at IS NOT NULL AND e.gps_consent_revoked_at IS NULL consent FROM employees e WHERE id=$1', [eid]);
    if (!['active', 'on_notice', 'onboarding'].includes(emp.status)) throw new ForbiddenException('Your employment status does not allow attendance marking');
    const gps = await this.settings('gps'); const selfie = await this.settings('selfie');
    const hasLoc = d.latitude != null && d.longitude != null;
    if (hasLoc && !validCoordinate(d.latitude, d.longitude)) throw new BadRequestException('Invalid GPS coordinates');
    if (hasLoc && !emp.consent) throw new ForbiddenException('Location consent is required before your location can be recorded. Enable it in the app.');
    if (selfie.required && !d.selfie_file_id) throw new BadRequestException('Selfie verification is required');
    let geo: any = null; let siteId: number | null = null;
    if (hasLoc) {
      const sites = (await this.db.q(`SELECT id, latitude lat, longitude lng, geofence_radius_m radius_m FROM sites WHERE is_active AND latitude IS NOT NULL`)).map(s => ({ ...s, lat: Number(s.lat), lng: Number(s.lng) }));
      const assigned = sites.find(s => s.id === emp.site_id);
      const target = assigned ?? nearestSite({ lat: d.latitude, lng: d.longitude }, sites)?.site;
      if (target) { geo = geofenceCheck({ lat: d.latitude, lng: d.longitude, accuracy_m: d.accuracy_m }, target, gps.accuracy_tolerance_m ?? 0); siteId = target.id; }
    }
    if (gps.geofence_required_for_punch && d.duty_type !== 'field' && d.duty_type !== 'wfh') {
      if (!hasLoc) throw new BadRequestException('Location is required to mark attendance');
      if (!geo?.within) throw new BadRequestException(`You are ${geo ? geo.distance_m + ' m' : 'far'} from your assigned site. Move inside the site area or request field duty.`);
    }
    const now = new Date(); const workDate = istDate(now);
    return this.db.tx(async c => {
      const exist = (await c.query('SELECT * FROM attendance WHERE employee_id=$1 AND work_date=$2', [eid, workDate])).rows[0];
      if (exist?.punch_in_at) throw new ConflictException('You have already punched in today');
      const a = (await c.query(`INSERT INTO attendance(employee_id, work_date, punch_in_at, in_lat, in_lng, in_accuracy_m, in_within_geofence, in_site_id, in_selfie_file_id, duty_type, device_info, source)
        VALUES ($1,$2,now(),$3,$4,$5,$6,$7,$8,$9,$10,'mobile') ON CONFLICT (employee_id, work_date) DO UPDATE SET punch_in_at=now() RETURNING *`,
        [eid, workDate, d.latitude ?? null, d.longitude ?? null, d.accuracy_m ?? null, geo?.within ?? null, siteId, d.selfie_file_id ?? null, d.duty_type ?? 'office', d.device_info ?? null])).rows[0];
      const day = await this.recompute(a.id, c);
      let session = null;
      if (emp.consent) {
        session = (await c.query(`INSERT INTO gps_sessions(employee_id, attendance_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING id`, [eid, a.id])).rows[0] ?? null;
        if (session && hasLoc) { await c.query(`INSERT INTO gps_points(session_id, employee_id, latitude, longitude, accuracy_m, recorded_at, nearest_site_id) VALUES ($1,$2,$3,$4,$5,now(),$6)`, [session.id, eid, d.latitude, d.longitude, d.accuracy_m ?? null, siteId]); await c.query('UPDATE gps_sessions SET point_count=1 WHERE id=$1', [session.id]); }
      }
      await c.query(`INSERT INTO attendance_history(attendance_id, changed_by, change_type, after) VALUES ($1,$2,'punch_in',$3)`, [a.id, u.userId, JSON.stringify({ at: a.punch_in_at, geo })]);
      this.live.emit('dashboard', 'attendance', { employee_id: eid, type: 'in' });
      if (hasLoc && session) this.live.emit('gps', 'gps:update', { employee_id: eid, lat: d.latitude, lng: d.longitude, accuracy_m: d.accuracy_m, at: new Date() });
      return { attendance_id: a.id, work_date: workDate, punch_in_at: a.punch_in_at, geofence: geo, late_minutes: day.late_minutes, tracking: session ? 'started' : emp.consent ? 'already_active' : 'not_consented', sound_event: greetingFor(now) === 'good_afternoon' ? 'good_afternoon' : 'good_morning', success_sound: 'attendance_success' };
    });
  }

  @Post('me/attendance/punch-out') async punchOut(@Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u);
    const d = pick(b, { latitude: 'number', longitude: 'number', accuracy_m: { type: 'number', min: 0 }, selfie_file_id: 'uuid' });
    const hasLoc = d.latitude != null && d.longitude != null;
    if (hasLoc && !validCoordinate(d.latitude, d.longitude)) throw new BadRequestException('Invalid GPS coordinates');
    return this.db.tx(async c => {
      // open record: today, or yesterday for overnight shifts
      const a = (await c.query(`SELECT * FROM attendance WHERE employee_id=$1 AND punch_in_at IS NOT NULL AND punch_out_at IS NULL AND work_date >= $2::date - 1 ORDER BY work_date DESC LIMIT 1 FOR UPDATE`, [eid, istDate()])).rows[0];
      if (!a) throw new ConflictException('No open punch-in found. Request an attendance correction if needed.');
      const consent = (await c.query('SELECT gps_consent_at IS NOT NULL AND gps_consent_revoked_at IS NULL ok FROM employees WHERE id=$1', [eid])).rows[0].ok;
      let within: boolean | null = null;
      if (hasLoc && consent && a.in_site_id) { const s = (await c.query('SELECT latitude lat, longitude lng, geofence_radius_m radius_m, id FROM sites WHERE id=$1', [a.in_site_id])).rows[0]; if (s?.lat != null) within = geofenceCheck({ lat: d.latitude, lng: d.longitude }, { id: s.id, lat: Number(s.lat), lng: Number(s.lng), radius_m: s.radius_m }).within; }
      const row = (await c.query(`UPDATE attendance SET punch_out_at=now(), out_lat=$2, out_lng=$3, out_accuracy_m=$4, out_within_geofence=$5, out_selfie_file_id=$6, updated_at=now() WHERE id=$1 RETURNING *`,
        [a.id, consent ? d.latitude ?? null : null, consent ? d.longitude ?? null : null, consent ? d.accuracy_m ?? null : null, within, d.selfie_file_id ?? null])).rows[0];
      const day = await this.recompute(a.id, c);
      // Stop work-session tracking after punch-out (Module 5)
      const sess = (await c.query(`UPDATE gps_sessions SET status='ended', ended_at=now() WHERE employee_id=$1 AND status='active' RETURNING id`, [eid])).rows;
      await c.query(`INSERT INTO attendance_history(attendance_id, changed_by, change_type, after) VALUES ($1,$2,'punch_out',$3)`, [a.id, u.userId, JSON.stringify({ at: row.punch_out_at })]);
      this.live.emit('dashboard', 'attendance', { employee_id: eid, type: 'out' }); this.live.emit('gps', 'gps:stopped', { employee_id: eid });
      return { attendance_id: a.id, punch_out_at: row.punch_out_at, worked_minutes: day.worked_minutes, day_status: day.status, overtime_minutes: day.overtime_minutes, tracking: sess.length ? 'stopped' : 'none', sound_event: 'checkout_thanks' };
    });
  }

  @Get('me/attendance/today') async today(@User() u: AuthUser) {
    const eid = requireEmployee(u); const date = istDate();
    const a = await this.db.one('SELECT * FROM attendance WHERE employee_id=$1 AND work_date=$2', [eid, date]);
    const s = await this.db.one(`SELECT gs.*, (SELECT max(recorded_at) FROM gps_points p WHERE p.session_id=gs.id) last_point_at, (SELECT accuracy_m FROM gps_points p WHERE p.session_id=gs.id ORDER BY recorded_at DESC LIMIT 1) last_accuracy FROM gps_sessions gs WHERE employee_id=$1 AND status='active'`, [eid]);
    const e = await this.db.one(`SELECT gps_consent_at IS NOT NULL AND gps_consent_revoked_at IS NULL consent, sh.name shift, sh.start_time, sh.end_time FROM employees e LEFT JOIN shifts sh ON sh.id=e.shift_id WHERE e.id=$1`, [eid]);
    return { date, attendance: a, gps: { consent: e.consent, session_active: !!s, last_update: s?.last_point_at ?? null, accuracy_m: s?.last_accuracy ?? null, freshness: s ? freshness(s.last_point_at ? new Date(s.last_point_at) : null) : 'unavailable' }, shift: { name: e.shift, start: e.start_time, end: e.end_time } };
  }

  @Get('me/attendance') async mine(@Query('period') period: string, @User() u: AuthUser) { const eid = requireEmployee(u); const r = await this.calc.periodDays(eid, periodParam(period)); return this.summarize(r); }

  private summarize(r: any) {
    const count = (s: string) => r.days.filter((d: any) => d.status === s).length;
    return { employee_id: r.employee.id, policy: r.attendancePolicy ? { name: r.attendancePolicy.name, version: r.attendancePolicy.version } : null, required_daily_minutes: r.requiredDailyMinutes,
      summary: { present: count('present'), short_hours: count('short_hours'), half_day: count('half_day'), absent: count('absent'), on_leave: count('on_leave'), holiday: count('holiday'), weekly_off: count('weekly_off'), missed_punch: count('missed_punch'), late: r.days.filter((d: any) => d.late_minutes > 0 && !d.late_waived).length, overtime_minutes: r.days.reduce((a: number, d: any) => a + d.overtime_minutes, 0) },
      days: r.days };
  }

  @Perm('attendance.read') @Get('attendance/monthly') async monthly(@Query('period') period: string, @Query('employee_id') emp: string, @User() u: AuthUser) {
    const eid = idParam(emp); const p: any[] = [eid];
    if (!(await this.db.one(`SELECT 1 FROM employees e WHERE e.id=$1 AND ${scopeFilter(u, 'e', p)}`, p))) throw new ForbiddenException('Outside your scope');
    return this.summarize(await this.calc.periodDays(eid, periodParam(period)));
  }

  /** Daily register: every active employee with status for the date, including absent / on leave / weekly off. */
  @Perm('attendance.read') @Get('attendance/daily') async daily(@Query('date') date: string, @User() u: AuthUser) {
    date = date || istDate(); if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BadRequestException('date must be YYYY-MM-DD');
    const p: any[] = [];
    const emps = await this.db.q(`SELECT e.id, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, d.name department, s.name site FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN sites s ON s.id=e.site_id WHERE e.status IN ('active','on_notice','onboarding') AND ${scopeFilter(u, 'e', p)} ORDER BY e.id`, p);
    const out = [];
    for (const e of emps) {
      const ev = await this.calc.evaluate(e.id, date, date); const d = ev.days[0];
      out.push({ ...e, status: d.status, punch_in_at: d.punch_in_at ?? null, punch_out_at: d.punch_out_at ?? null, worked_minutes: d.worked_minutes, late_minutes: d.late_minutes, overtime_minutes: d.overtime_minutes, in_within_geofence: d.in_within_geofence ?? null, duty_type: d.duty_type ?? null, attendance_id: d.attendance_id ?? null, notes: d.notes, currently_working: !!d.punch_in_at && !d.punch_out_at });
    }
    return out;
  }

  @Perm('attendance.manage') @Patch('attendance/:id') async edit(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { punch_in_at: 'string', punch_out_at: 'string', duty_type: { type: 'string', enum: ['office', 'site', 'field', 'wfh'] }, reason: { type: 'text', required: true } });
    for (const k of ['punch_in_at', 'punch_out_at']) if (d[k] && isNaN(Date.parse(d[k]))) throw new BadRequestException(`${k} must be an ISO timestamp`);
    return this.db.tx(async c => {
      const before = (await c.query('SELECT * FROM attendance WHERE id=$1 FOR UPDATE', [idParam(id)])).rows[0]; if (!before) throw new NotFoundException();
      await this.assertNotLocked(before.work_date, c);
      const after = (await c.query(`UPDATE attendance SET punch_in_at=COALESCE($2,punch_in_at), punch_out_at=COALESCE($3,punch_out_at), duty_type=COALESCE($4,duty_type), source='admin', updated_at=now() WHERE id=$1 RETURNING *`, [before.id, d.punch_in_at ?? null, d.punch_out_at ?? null, d.duty_type ?? null])).rows[0];
      if (after.punch_in_at && after.punch_out_at && new Date(after.punch_out_at) <= new Date(after.punch_in_at)) throw new BadRequestException('Punch-out must be after punch-in');
      await this.recompute(after.id, c);
      await c.query(`INSERT INTO attendance_history(attendance_id, changed_by, change_type, before, after, reason) VALUES ($1,$2,'admin_edit',$3,$4,$5)`, [after.id, u.userId, JSON.stringify(before), JSON.stringify(after), d.reason]);
      await this.audit.log(u, 'update', 'attendance', after.id, before, after, c); return after;
    });
  }
  @Perm('attendance.manage') @Post('attendance/manual') async manual(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { employee_id: { type: 'int', required: true }, work_date: { type: 'date', required: true }, punch_in_at: { type: 'string', required: true }, punch_out_at: 'string', reason: { type: 'text', required: true } });
    return this.db.tx(async c => {
      await this.assertNotLocked(d.work_date, c);
      const a = (await c.query(`INSERT INTO attendance(employee_id, work_date, punch_in_at, punch_out_at, source) VALUES ($1,$2,$3,$4,'admin') RETURNING *`, [d.employee_id, d.work_date, d.punch_in_at, d.punch_out_at ?? null])).rows[0];
      await this.recompute(a.id, c);
      await c.query(`INSERT INTO attendance_history(attendance_id, changed_by, change_type, after, reason) VALUES ($1,$2,'admin_create',$3,$4)`, [a.id, u.userId, JSON.stringify(a), d.reason]);
      await this.audit.log(u, 'create', 'attendance', a.id, null, a, c); return a;
    });
  }
  private async assertNotLocked(date: string, c: Q) {
    const r = (await c.query(`SELECT 1 FROM payroll_runs WHERE status='locked' AND $1::date BETWEEN period_start AND period_end`, [date])).rowCount;
    if (r) throw new ConflictException('Payroll for this period is locked. Changes require an authorized adjustment in a later period.');
  }
  @Perm('attendance.read') @Get('attendance/:id/history') history(@Param('id') id: string) { return this.db.q(`SELECT h.*, u.email FROM attendance_history h LEFT JOIN users u ON u.id=h.changed_by WHERE attendance_id=$1 ORDER BY id`, [idParam(id)]); }

  // Corrections (Module 4)
  @Post('me/attendance/corrections') async correction(@Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u); const d = pick(b, { work_date: { type: 'date', required: true }, requested_in: 'time', requested_out: 'time', reason: { type: 'text', required: true } });
    if (!d.requested_in && !d.requested_out) throw new BadRequestException('Provide the correct punch-in and/or punch-out time');
    if (d.work_date > istDate()) throw new BadRequestException('Cannot correct a future date');
    return this.db.tx(async c => {
      await this.assertNotLocked(d.work_date, c);
      const r = (await c.query('INSERT INTO attendance_corrections(employee_id, work_date, requested_in, requested_out, reason) VALUES ($1,$2,$3,$4,$5) RETURNING *', [eid, d.work_date, d.requested_in ?? null, d.requested_out ?? null, d.reason])).rows[0];
      const wf = await this.approvals.start('attendance_correction', r.id, eid, c); return { ...r, workflow: wf };
    });
  }
  @Get('me/attendance/corrections') myCorr(@User() u: AuthUser) { return this.db.q('SELECT * FROM attendance_corrections WHERE employee_id=$1 ORDER BY id DESC', [requireEmployee(u)]); }
  @Perm('attendance.read') @Get('attendance-corrections') corrections(@User() u: AuthUser) {
    const p: any[] = []; return this.db.q(`SELECT ac.*, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name FROM attendance_corrections ac JOIN employees e ON e.id=ac.employee_id WHERE ${scopeFilter(u, 'e', p)} ORDER BY ac.id DESC LIMIT 500`, p);
  }

  @Post('me/selfie') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 3 << 20 } }))
  async selfie(@UploadedFile() file: any, @User() u: AuthUser) { return this.files.save(file, 'selfie', requireEmployee(u), u); }

  // ---------------- GPS (Module 5)
  @Post('me/gps/points') async points(@Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u);
    if (!Array.isArray(b?.points) || !b.points.length || b.points.length > 500) throw new BadRequestException('points must be a non-empty array (max 500)');
    const e = await this.db.one('SELECT gps_consent_at IS NOT NULL AND gps_consent_revoked_at IS NULL consent FROM employees WHERE id=$1', [eid]);
    if (!e.consent) throw new ForbiddenException('Location consent not granted');
    return this.db.tx(async c => {
      const s = (await c.query(`SELECT * FROM gps_sessions WHERE employee_id=$1 AND status='active' FOR UPDATE`, [eid])).rows[0];
      if (!s) throw new ConflictException('No active work session. Tracking runs only between punch-in and punch-out.');
      let last = (await c.query('SELECT latitude lat, longitude lng FROM gps_points WHERE session_id=$1 ORDER BY recorded_at DESC LIMIT 1', [s.id])).rows[0];
      const sites = (await c.query(`SELECT id, latitude lat, longitude lng, geofence_radius_m radius_m FROM sites WHERE is_active AND latitude IS NOT NULL`)).rows.map(x => ({ ...x, lat: Number(x.lat), lng: Number(x.lng) }));
      let added = 0, dist = 0, rejected = 0; let lastP: any = null;
      const pts = [...b.points].sort((a, z) => Date.parse(a.recorded_at) - Date.parse(z.recorded_at));
      for (const p of pts) {
        const t = Date.parse(p.recorded_at);
        if (!validCoordinate(p.latitude, p.longitude) || isNaN(t) || t > Date.now() + 120000 || t < new Date(s.started_at).getTime() - 60000) { rejected++; continue; }
        const site = sites.find(x => haversineMeters({ lat: p.latitude, lng: p.longitude }, x) <= x.radius_m);
        await c.query('INSERT INTO gps_points(session_id, employee_id, latitude, longitude, accuracy_m, recorded_at, battery_pct, nearest_site_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [s.id, eid, p.latitude, p.longitude, p.accuracy_m ?? null, new Date(t), p.battery_pct ?? null, site?.id ?? null]);
        if (last && (p.accuracy_m == null || p.accuracy_m <= 100)) { const step = haversineMeters({ lat: Number(last.lat), lng: Number(last.lng) }, { lat: p.latitude, lng: p.longitude }); if (step >= 10) dist += step; }
        if (p.accuracy_m == null || p.accuracy_m <= 100) last = { lat: p.latitude, lng: p.longitude };
        added++; lastP = p;
      }
      await c.query('UPDATE gps_sessions SET point_count=point_count+$2, distance_m=distance_m+$3 WHERE id=$1', [s.id, added, Math.round(dist)]);
      if (lastP) this.live.emit('gps', 'gps:update', { employee_id: eid, lat: lastP.latitude, lng: lastP.longitude, accuracy_m: lastP.accuracy_m, at: lastP.recorded_at });
      return { accepted: added, rejected, session_id: s.id };
    });
  }

  @Perm('gps.view') @Get('gps/live') async liveMap(@User() u: AuthUser) {
    const p: any[] = [];
    const rows = await this.db.q(`SELECT e.id employee_id, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, s.name site, gs.id session_id, gs.status session_status, gs.started_at, gs.distance_m,
      lp.latitude, lp.longitude, lp.accuracy_m, lp.recorded_at, lp.battery_pct, e.gps_consent_at IS NOT NULL AND e.gps_consent_revoked_at IS NULL consent
      FROM employees e LEFT JOIN sites s ON s.id=e.site_id
      LEFT JOIN LATERAL (SELECT * FROM gps_sessions x WHERE x.employee_id=e.id ORDER BY x.started_at DESC LIMIT 1) gs ON true
      LEFT JOIN LATERAL (SELECT * FROM gps_points y WHERE y.session_id=gs.id ORDER BY y.recorded_at DESC LIMIT 1) lp ON true
      WHERE e.status IN ('active','on_notice') AND ${scopeFilter(u, 'e', p)} ORDER BY e.id`, p);
    await this.audit.log(u, 'gps.view_live', 'gps', null);
    return rows.map(r => ({ ...r, latitude: r.latitude == null ? null : Number(r.latitude), longitude: r.longitude == null ? null : Number(r.longitude),
      tracking: r.session_status === 'active' ? 'active' : 'off', freshness: r.session_status === 'active' ? freshness(r.recorded_at ? new Date(r.recorded_at) : null) : (r.recorded_at ? 'stale' : 'unavailable') }));
  }

  @Perm('gps.view') @Get('gps/route') async route(@Query('employee_id') emp: string, @Query('date') date: string, @User() u: AuthUser) {
    const eid = idParam(emp); date = date || istDate(); const p: any[] = [eid];
    if (!(await this.db.one(`SELECT 1 FROM employees e WHERE e.id=$1 AND ${scopeFilter(u, 'e', p)}`, p))) throw new ForbiddenException('Outside your scope');
    const pts = await this.db.q(`SELECT latitude, longitude, accuracy_m, recorded_at, nearest_site_id FROM gps_points WHERE employee_id=$1 AND (recorded_at + interval '330 minutes')::date = $2 ORDER BY recorded_at`, [eid, date]);
    const sites = (await this.db.q(`SELECT id, name, latitude lat, longitude lng, geofence_radius_m radius_m FROM sites WHERE latitude IS NOT NULL`)).map(s => ({ ...s, lat: Number(s.lat), lng: Number(s.lng) }));
    const P = pts.map(x => ({ lat: Number(x.latitude), lng: Number(x.longitude), accuracy_m: x.accuracy_m, at: new Date(x.recorded_at) }));
    const visits = detectSiteVisits(P, sites).map(v => ({ ...v, site_name: sites.find(s => s.id === v.site_id)?.name }));
    await this.audit.log(u, 'gps.view_route', 'employees', eid, null, { date });
    return { employee_id: eid, date, points: pts, ...routeDistance(P), site_visits: visits };
  }

  @Perm('gps.view') @Get('gps/report') async report(@Query('date') date: string, @User() u: AuthUser) {
    date = date || istDate(); const p: any[] = [date];
    return this.db.q(`SELECT e.id employee_id, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, count(gs.id) sessions, COALESCE(sum(gs.distance_m),0) distance_m, COALESCE(sum(gs.point_count),0) points, min(gs.started_at) first_start, max(gs.ended_at) last_end
      FROM employees e JOIN gps_sessions gs ON gs.employee_id=e.id AND (gs.started_at + interval '330 minutes')::date=$1 WHERE ${scopeFilter(u, 'e', p)} GROUP BY e.id ORDER BY e.id`, p);
  }
}
