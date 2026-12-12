import { BadRequestException, Body, Controller, Headers, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Query, UploadedFile, UseInterceptors, ConflictException, OnModuleInit } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Db, Q } from '../core/db';
import { Audit } from '../core/audit';
import { Files } from '../core/files';
import { Live, Notify } from '../core/notify';
import { checkPunchDevice } from './security';
import { managerAlert } from './team';
import { Approvals } from '../core/approvals';
import { AuthUser, Perm, User, requireEmployee, scopeFilter } from '../core/auth';
import { idParam, pick, periodParam } from '../core/validate';
import { Calc, istDate } from './calc';
import { geofenceCheck, nearestSite, haversineMeters, validCoordinate, freshness, routeDistance, detectSiteVisits } from '@sdi/gps-services';
import { greetingFor } from '@sdi/notification-engine';
import { evaluateDay } from '@sdi/payroll-engine';

@Controller()
export class AttendanceController implements OnModuleInit {
  constructor(private db: Db, private audit: Audit, private files: Files, private live: Live, private calc: Calc, private approvals: Approvals, private notify: Notify) {}

  private missedTimer: any;
  onModuleInit() {
    if (process.env.NODE_ENV !== 'test') this.missedTimer = setInterval(() => this.closeMissed().catch(e => console.warn('missed punch-out', e)), 15 * 60000);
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
        if (r.requested_out) { await c.query(`UPDATE attendance SET out_auto=false, out_missed=CASE WHEN out_missed IS NULL THEN NULL ELSE 'resolved' END WHERE id=$1`, [after.id]);
          await c.query('UPDATE attendance_sessions SET out_at=$2 WHERE attendance_id=$1 AND seq=(SELECT max(seq) FROM attendance_sessions WHERE attendance_id=$1)', [after.id, toTs(r.requested_out)]); await this.recompute(after.id, c); }
      },
      onRejected: async (id, c) => { const r = (await c.query(`UPDATE attendance_corrections SET status='rejected', decided_at=now() WHERE id=$1 RETURNING *`, [id])).rows[0];
        if (r?.requested_out) await c.query(`UPDATE attendance SET out_missed='pending' WHERE employee_id=$1 AND work_date=$2 AND out_missed='filled'`, [r.employee_id, r.work_date]); },
    });
  }

  /**
   * Forgot to punch out: a punch still open some hours after the shift end (default 4 h; or from an earlier day) is closed at the shift end,
   * GPS tracking stops, the day is marked "punch-out missed" and the employee is asked for the real time. Runs every 15 minutes and when the app opens.
   */
  async closeMissed(employeeId?: number) {
    const st = await this.settings('missed_out'); const after = Math.max(1, Math.min(12, Number(st.close_after_hours ?? 4)));
    const rows = await this.db.q(`SELECT s.id sid, s.attendance_id, s.employee_id, a.work_date, a.punch_out_at,
        GREATEST(s.in_at, LEAST(now(), end_ts)) close_at
      FROM attendance_sessions s JOIN attendance a ON a.id=s.attendance_id JOIN employees e ON e.id=s.employee_id LEFT JOIN shifts sh ON sh.id=e.shift_id,
        LATERAL (SELECT ((a.work_date + COALESCE(sh.end_time, '19:00'::time) + CASE WHEN sh.end_time IS NOT NULL AND sh.start_time IS NOT NULL AND sh.end_time <= sh.start_time THEN interval '1 day' ELSE interval '0' END)::timestamp AT TIME ZONE 'Asia/Kolkata') end_ts) x
      WHERE s.out_at IS NULL ${employeeId ? 'AND s.employee_id=$2' : ''} AND (now() > GREATEST(end_ts, s.in_at) + make_interval(hours => $1::int) OR a.work_date < (now() AT TIME ZONE 'Asia/Kolkata')::date - 1)`, employeeId ? [after, employeeId] : [after]);
    for (const x of rows) {
      await this.db.tx(async c => {
        await c.query('UPDATE attendance_sessions SET out_at=$2 WHERE id=$1 AND out_at IS NULL', [x.sid, x.close_at]);
        await c.query(`UPDATE attendance SET punch_out_at=COALESCE(punch_out_at, $2), out_auto=true, out_missed='pending', updated_at=now() WHERE id=$1`, [x.attendance_id, x.close_at]);
        await this.recompute(x.attendance_id, c);
        await c.query(`INSERT INTO attendance_history(attendance_id, changed_by, change_type, after, reason) VALUES ($1,NULL,'auto_close',$2,$3)`, [x.attendance_id, JSON.stringify({ at: x.close_at }), 'Punch-out missed – closed at shift end automatically']);
        await c.query(`UPDATE gps_sessions SET status='ended', ended_at=now() WHERE employee_id=$1 AND status='active'`, [x.employee_id]);
      });
      const uid = (await this.db.one('SELECT id FROM users WHERE employee_id=$1 AND is_active', [x.employee_id]))?.id;
      if (uid) await this.notify.send([uid], '⏰ Punch out रह गया', `${String(x.work_date).slice(0, 10)} का punch out नहीं हुआ था – shift end पर बंद किया। App में असली समय भरें, वरना ${st.grace_days ?? 2} दिन बाद ${st.after_grace === 'absent' ? 'absent' : st.after_grace === 'full_day' ? 'पूरा दिन' : 'आधा दिन'} गिना जाएगा।`, 'attendance', { type: 'attendance', id: x.attendance_id });
      this.live.emit('dashboard', 'attendance', { employee_id: x.employee_id, type: 'auto_close' });
    }
    return rows.length;
  }
  @Get('me/attendance/missed-out') async myMissed(@User() u: AuthUser) {
    const eid = requireEmployee(u); const st = await this.settings('missed_out');
    return { grace_days: st.grace_days ?? 2, after_grace: st.after_grace ?? 'half_day', rows: await this.db.q(`SELECT id, work_date, punch_in_at, punch_out_at, out_missed FROM attendance WHERE employee_id=$1 AND out_missed IN ('pending','filled') ORDER BY work_date DESC LIMIT 20`, [eid]) };
  }
  /** Employee gives the real punch-out time → goes for approval like any attendance correction. */
  @Post('me/attendance/missed-out') async fillMissed(@Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u); const d = pick(b, { attendance_id: { type: 'int', required: true }, out_time: { type: 'time', required: true }, reason: { type: 'text', required: true } });
    const a = await this.db.one(`SELECT * FROM attendance WHERE id=$1 AND employee_id=$2`, [d.attendance_id, eid]); if (!a) throw new NotFoundException('Attendance not found');
    if (a.out_missed !== 'pending') throw new BadRequestException(a.out_missed === 'filled' ? 'Time already sent – waiting for approval' : 'Nothing to fill for this day');
    const inT = new Date(a.punch_in_at).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' });
    if (String(d.out_time).slice(0, 5) <= inT) throw new BadRequestException(`Punch-out time must be after punch-in (${inT})`);
    return this.db.tx(async c => {
      const r = (await c.query('INSERT INTO attendance_corrections(employee_id, work_date, requested_in, requested_out, reason) VALUES ($1,$2,NULL,$3,$4) RETURNING *', [eid, a.work_date, d.out_time, `Missed punch-out: ${d.reason}`])).rows[0];
      await c.query(`UPDATE attendance SET out_missed='filled' WHERE id=$1`, [a.id]);
      const wf = await this.approvals.start('attendance_correction', r.id, eid, c); return { ...r, workflow: wf };
    });
  }
  @Perm('attendance.read') @Get('attendance/missed-out') async missedList(@Query('status') st: string, @User() u: AuthUser) {
    await this.closeMissed().catch(() => 0); const p: any[] = []; const w = scopeFilter(u, 'e', p);
    return this.db.q(`SELECT a.id, a.work_date, a.punch_in_at, a.punch_out_at, a.out_missed, a.day_status, e.id employee_id, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, sh.end_time shift_end,
        (SELECT ac.requested_out FROM attendance_corrections ac WHERE ac.employee_id=a.employee_id AND ac.work_date=a.work_date AND ac.status='pending' ORDER BY ac.id DESC LIMIT 1) requested_out
      FROM attendance a JOIN employees e ON e.id=a.employee_id LEFT JOIN shifts sh ON sh.id=e.shift_id WHERE ${w} AND a.out_missed IN (${st === 'all' ? "'pending','filled','resolved'" : "'pending','filled'"}) ORDER BY a.work_date DESC, name LIMIT 500`, p);
  }
  /** HR closes it: accept the shift-end time, or set the real time. */
  @Perm('attendance.manage') @Post('attendance/missed-out/:id/resolve') async resolveMissed(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b ?? {}, { out_time: 'time', note: 'text' }); const a = await this.db.one('SELECT * FROM attendance WHERE id=$1', [idParam(id)]); if (!a || !a.out_missed) throw new NotFoundException('Not a missed punch-out');
    return this.db.tx(async c => {
      if (d.out_time) { const ts = `${String(a.work_date).slice(0, 10)}T${String(d.out_time).slice(0, 5)}:00+05:30`;
        if (new Date(ts) <= new Date(a.punch_in_at)) throw new BadRequestException('Punch-out time must be after punch-in');
        await c.query('UPDATE attendance SET punch_out_at=$2 WHERE id=$1', [a.id, ts]); await c.query('UPDATE attendance_sessions SET out_at=$2 WHERE attendance_id=$1 AND seq=(SELECT max(seq) FROM attendance_sessions WHERE attendance_id=$1)', [a.id, ts]); }
      const r = (await c.query(`UPDATE attendance SET out_auto=false, out_missed='resolved', updated_at=now() WHERE id=$1 RETURNING *`, [a.id])).rows[0]; await this.recompute(a.id, c);
      await c.query(`UPDATE attendance_corrections SET status='rejected', decided_at=now() WHERE employee_id=$1 AND work_date=$2 AND status='pending' AND requested_out IS NOT NULL AND $3::boolean`, [a.employee_id, a.work_date, !!d.out_time]);
      await c.query(`INSERT INTO attendance_history(attendance_id, changed_by, change_type, before, after, reason) VALUES ($1,$2,'missed_out_resolved',$3,$4,$5)`, [a.id, u.userId, JSON.stringify(a), JSON.stringify(r), d.note ?? (d.out_time ? `Punch-out set to ${d.out_time}` : 'Shift-end time accepted')]);
      return r;
    });
  }

  private async settings(key: string) { return (await this.db.one('SELECT value FROM system_settings WHERE key=$1', [key]))?.value ?? {}; }

  /** Recompute stored day metrics for an attendance row from the active policy. */
  /** (2) Offline punch: the phone had no network; it sends the real punch time when the network comes back (same day, max 12 h old). */
  private offlineTime(v?: string): Date | null {
    if (!v) return null; const t = new Date(v); if (isNaN(t.getTime())) throw new BadRequestException('offline_at must be a date-time');
    const now = Date.now(); if (t.getTime() > now + 2 * 60000) throw new BadRequestException('Offline punch time is in the future');
    if (now - t.getTime() > 12 * 3600000 || istDate(t) !== istDate()) throw new BadRequestException('यह offline punch पुराना है (पिछले दिन का)। HR से attendance correction करवाएँ।');
    return now - t.getTime() < 60000 ? null : t;
  }
  private async applyOffline(attendanceId: number, seq: number | null, kind: 'in' | 'out', at: Date, userId: number) {
    await this.db.tx(async c => {
      if (kind === 'in') {
        if (seq === 1) await c.query('UPDATE attendance SET punch_in_at=$2 WHERE id=$1', [attendanceId, at]);
        await c.query('UPDATE attendance_sessions SET in_at=$3 WHERE attendance_id=$1 AND seq=$2', [attendanceId, seq ?? 1, at]);
      } else {
        await c.query('UPDATE attendance SET punch_out_at=$2 WHERE id=$1 AND punch_in_at < $2', [attendanceId, at]);
        await c.query('UPDATE attendance_sessions SET out_at=$2 WHERE id=(SELECT id FROM attendance_sessions WHERE attendance_id=$1 ORDER BY seq DESC LIMIT 1) AND in_at < $2', [attendanceId, at]);
      }
      await this.recompute(attendanceId, c);
      await c.query(`INSERT INTO attendance_history(attendance_id, changed_by, change_type, after, reason) VALUES ($1,$2,'offline_sync',$3,'Punched without network; synced later')`, [attendanceId, userId, JSON.stringify({ kind, at })]);
    });
  }

  async recompute(attendanceId: number, c: Q = this.db.pool) {
    const a = (await c.query('SELECT * FROM attendance WHERE id=$1', [attendanceId])).rows[0];
    const ev = await this.calc.evaluate(a.employee_id, a.work_date, a.work_date, c); const d = ev.days[0];
    const worked = a.punch_in_at && a.punch_out_at ? d.worked_minutes : null;
    await c.query('UPDATE attendance SET worked_minutes=$2, late_minutes=$3, early_minutes=$4, overtime_minutes=$5, day_status=$6, updated_at=now() WHERE id=$1', [attendanceId, worked, d.late_minutes, d.early_minutes, d.overtime_minutes, ev.attendancePolicy ? d.status : (a.punch_out_at ? 'present' : null)]);
    return d;
  }

  /** Location check shared by punch-in and punch-out: punching is allowed from anywhere; the exact point, accuracy and distance from the site are recorded. */
  private async locate(emp: any, d: any, c: Q) {
    const hasLoc = d.latitude != null && d.longitude != null;
    if (hasLoc && !validCoordinate(d.latitude, d.longitude)) throw new BadRequestException('Invalid GPS coordinates');
    if (hasLoc && !emp.consent) throw new ForbiddenException('Location consent is required before your location can be recorded. Enable it in the app.');
    let geo: any = null; let siteId: number | null = null;
    if (hasLoc) {
      const gps = await this.settings('gps');
      const sites = (await c.query(`SELECT id, latitude lat, longitude lng, geofence_radius_m radius_m FROM sites WHERE is_active AND latitude IS NOT NULL`)).rows.map((x: any) => ({ ...x, lat: Number(x.lat), lng: Number(x.lng) }));
      const assigned = sites.find((x: any) => x.id === emp.site_id);
      const target = assigned ?? nearestSite({ lat: d.latitude, lng: d.longitude }, sites)?.site;
      if (target) { geo = geofenceCheck({ lat: d.latitude, lng: d.longitude, accuracy_m: d.accuracy_m }, target, gps.accuracy_tolerance_m ?? 0); siteId = target.id; }
    }
    return { hasLoc, geo, siteId };
  }

  /** (43) Punch selfie rule for one employee: person → designation → department → site → company default. */
  async selfieMode(eid: number, c: Q = this.db.pool): Promise<'required' | 'optional' | 'off'> {
    const r = (await c.query(`SELECT e.selfie_mode,
      (SELECT mode FROM selfie_rules WHERE scope='designation' AND designation_id=e.designation_id ORDER BY id DESC LIMIT 1) d,
      (SELECT mode FROM selfie_rules WHERE scope='department' AND department_id=e.department_id ORDER BY id DESC LIMIT 1) p,
      (SELECT mode FROM selfie_rules WHERE scope='site' AND site_id=e.site_id ORDER BY id DESC LIMIT 1) s FROM employees e WHERE e.id=$1`, [eid])).rows[0];
    const def = (await this.settings('selfie')).required ? 'required' : 'optional';
    return (r?.selfie_mode ?? r?.d ?? r?.p ?? r?.s ?? def) as any;
  }

  /** Minutes already worked in closed sessions today (for the live timer in the app). */
  private async closedMinutes(attendanceId: number, c: Q) {
    return Number((await c.query(`SELECT COALESCE(sum(extract(epoch FROM out_at - in_at)/60),0)::int m FROM attendance_sessions WHERE attendance_id=$1 AND out_at IS NOT NULL`, [attendanceId])).rows[0].m);
  }

  /** Today's (or any date's) working plan for the employee: shift times, grace, and whether it is a working day. */
  async workPlan(eid: number, date: string) {
    const { row, shift: base } = await this.calc.employee(eid);
    // #14 roster for this day (another shift, or an off day)
    const ro = await this.db.one(`SELECT r.is_off, s.start_time::text st, s.end_time::text et, s.break_minutes, s.grace_minutes FROM shift_roster r LEFT JOIN shifts s ON s.id=r.shift_id WHERE r.employee_id=$1 AND r.work_date=$2`, [eid, date]).catch(() => null);
    const shift = ro?.st ? { start_time: ro.st.slice(0, 5), end_time: ro.et.slice(0, 5), break_minutes: ro.break_minutes, grace_minutes: ro.grace_minutes } : base;
    if (!shift) return { date, working: false, why: 'no_shift' as string, start: null as string | null, end: null as string | null, grace: 0 };
    const wd = new Date(date + 'T00:00:00Z').getUTCDay();
    if (ro ? ro.is_off : (row.weekly_off_days as number[] ?? []).includes(wd)) return { date, working: false, why: 'weekly_off', start: shift.start_time, end: shift.end_time, grace: shift.grace_minutes ?? 0 };
    const hol = await this.db.one(`SELECT name FROM holidays WHERE holiday_date=$1 AND (scope='company' OR (scope='department' AND department_id=$2) OR (scope='site' AND site_id=$3) OR (scope='employee' AND employee_id=$4)) LIMIT 1`, [date, row.department_id, row.site_id, eid]);
    if (hol) return { date, working: false, why: 'holiday', start: shift.start_time, end: shift.end_time, grace: shift.grace_minutes ?? 0 };
    const lv = await this.db.one(`SELECT request_kind FROM leave_requests WHERE employee_id=$1 AND status IN ('approved','pending') AND $2::date BETWEEN from_date AND to_date AND request_kind IN ('full_day','emergency') AND half_day_session IS NULL AND COALESCE(hours,0)=0 LIMIT 1`, [eid, date]).catch(() => null);
    if (lv) return { date, working: false, why: 'leave', start: shift.start_time, end: shift.end_time, grace: shift.grace_minutes ?? 0 };
    return { date, working: true, why: null as any, start: shift.start_time, end: shift.end_time, grace: shift.grace_minutes ?? 0 };
  }
  /** Next days' shift times so the phone can ring 10 minutes before, at shift start, and at shift end (no network needed later). */
  @Get('me/attendance/schedule') async schedule(@Query('days') days: string, @User() u: AuthUser) {
    const eid = requireEmployee(u); const n = Math.min(14, Math.max(1, Number(days) || 7)); const rem = await this.settings('punch_out_reminder');
    const out: any[] = []; const t0 = Date.parse(istDate() + 'T00:00:00Z');
    for (let i = 0; i < n; i++) out.push(await this.workPlan(eid, new Date(t0 + i * 86400000).toISOString().slice(0, 10)));
    return { days: out, pre_shift_reminder_minutes: rem.pre_shift_reminder_minutes ?? 10, late_reason_required: rem.late_reason_required !== false, early_reason_required: rem.early_reason_required !== false, overtime_needs_reason: rem.overtime_needs_reason !== false };
  }
  private minsNowIst() { const t = new Date(Date.now() + 330 * 60000); return t.getUTCHours() * 60 + t.getUTCMinutes(); }
  private hm(t: string) { const [h, m] = t.split(':').map(Number); return h * 60 + m; }

  @Post('me/attendance/punch-in') async punchIn(@Body() b: any, @User() u: AuthUser, @Headers() h: any = {}) {
    const eid = requireEmployee(u);
    const d = pick(b, { latitude: 'number', longitude: 'number', accuracy_m: { type: 'number', min: 0 }, selfie_file_id: 'uuid', duty_type: { type: 'string', enum: ['office', 'site', 'field', 'wfh'] }, device_info: 'string', offline_at: 'string', late_reason: { type: 'text', maxLen: 500 } });
    const offlineAt = this.offlineTime(d.offline_at);
    const emp = await this.db.one('SELECT e.*, e.gps_consent_at IS NOT NULL AND e.gps_consent_revoked_at IS NULL consent FROM employees e WHERE id=$1', [eid]);
    if (!['active', 'on_notice', 'onboarding'].includes(emp.status)) throw new ForbiddenException('Your employment status does not allow attendance marking');
    await checkPunchDevice(this.db, this.notify, emp, h);
    const gps = await this.settings('gps'); const rem = await this.settings('punch_out_reminder');
    if ((await this.selfieMode(eid)) === 'required' && !d.selfie_file_id) throw new BadRequestException('Selfie is required to punch in');
    const now = new Date(); const workDate = istDate(now);
    // Late beyond the grace time → the employee must say why before punching in (first punch of the day only)
    let lateMins = 0;
    if (!offlineAt && rem.late_reason_required !== false && !(await this.db.one('SELECT 1 FROM attendance WHERE employee_id=$1 AND work_date=$2 AND punch_in_at IS NOT NULL', [eid, workDate]))) {
      const plan = await this.workPlan(eid, workDate);
      if (plan.working && plan.start && this.hm(plan.end!) > this.hm(plan.start)) { lateMins = this.minsNowIst() - this.hm(plan.start) - (plan.grace ?? 0); }
      if (lateMins > 0 && !(d.late_reason ?? '').trim()) throw new BadRequestException({ message: `LATE_REASON_REQUIRED: आप ${lateMins + (plan.grace ?? 0)} मिनट late हैं – कृपया कारण लिखें / You are late – please give the reason`, code: 'LATE_REASON_REQUIRED', late_minutes: lateMins + (plan.grace ?? 0) });
    }
    // Leave policy §9: WFH is not a leave – it needs prior approval and is recorded separately
    if (d.duty_type === 'wfh') {
      const lp = (await this.db.one(`SELECT value FROM system_settings WHERE key='leave_policy'`))?.value ?? {};
      if (lp.wfh_requires_approval !== false && !(await this.db.one(`SELECT 1 FROM leave_requests WHERE employee_id=$1 AND request_kind='wfh' AND status='approved' AND $2::date BETWEEN from_date AND to_date`, [eid, workDate])))
        throw new ForbiddenException('Work From Home needs prior approval. Apply WFH in Leave and punch in after it is approved.');
    }
    const res = await this.db.tx(async c => {
      const { hasLoc, geo, siteId } = await this.locate(emp, d, c);
      if (gps.geofence_required_for_punch && d.duty_type !== 'field' && d.duty_type !== 'wfh') {
        if (!hasLoc) throw new BadRequestException('Location is required to mark attendance');
        if (!geo?.within) throw new BadRequestException(`You are ${geo ? geo.distance_m + ' m' : 'far'} from your assigned site. Move inside the site area or request field duty.`);
      }
      // A punch-in left open from an earlier day (forgot to punch out) is not shown in the app any more – close it at that day's shift end so the person can punch in today.
      const cur = (await c.query(`SELECT id FROM attendance WHERE employee_id=$1 AND (work_date=$2 OR (work_date=$2::date - 1 AND punch_in_at IS NOT NULL AND punch_out_at IS NULL)) ORDER BY work_date DESC LIMIT 1`, [eid, workDate])).rows[0];
      const stale = (await c.query(`SELECT s.id, s.attendance_id, s.in_at, a.punch_out_at, GREATEST(s.in_at, LEAST(now(), ((a.work_date + COALESCE(sh.end_time, '19:00'::time))::timestamp AT TIME ZONE 'Asia/Kolkata'))) close_at
          FROM attendance_sessions s JOIN attendance a ON a.id=s.attendance_id LEFT JOIN employees e ON e.id=a.employee_id LEFT JOIN shifts sh ON sh.id=e.shift_id
          WHERE s.employee_id=$1 AND s.out_at IS NULL AND (a.id IS DISTINCT FROM $2 OR a.punch_out_at IS NOT NULL)`, [eid, cur?.id ?? null])).rows;
      for (const x of stale) {
        await c.query('UPDATE attendance_sessions SET out_at=$2 WHERE id=$1', [x.id, x.punch_out_at ?? x.close_at]);
        if (!x.punch_out_at) {
          await c.query('UPDATE attendance SET punch_out_at=$2, updated_at=now() WHERE id=$1 AND punch_out_at IS NULL', [x.attendance_id, x.close_at]);
          await this.recompute(x.attendance_id, c);
          await c.query(`INSERT INTO attendance_history(attendance_id, changed_by, change_type, after, reason) VALUES ($1,$2,'auto_close',$3,$4)`, [x.attendance_id, u.userId, JSON.stringify({ at: x.close_at }), 'Forgot to punch out – closed at shift end when punching in next time']);
        }
      }
      if (stale.length) await c.query(`UPDATE gps_sessions SET status='ended', ended_at=now() WHERE employee_id=$1 AND status='active'`, [eid]);
      const open = (await c.query('SELECT 1 FROM attendance_sessions WHERE employee_id=$1 AND out_at IS NULL', [eid])).rowCount;
      if (open) throw new ConflictException('You are already punched in');
      const exist = (await c.query('SELECT * FROM attendance WHERE employee_id=$1 AND work_date=$2 FOR UPDATE', [eid, workDate])).rows[0];
      let a: any; let seq = 1;
      if (exist?.punch_in_at) {
        // Punched out earlier today (e.g. by mistake) → start a new session; the gap is not counted as work
        if (rem.allow_multiple_sessions === false) throw new ConflictException('You have already punched in and out today. Ask HR for a correction.');
        await this.assertNotLocked(workDate, c);
        const gap = exist.punch_out_at ? Math.max(0, Math.round((now.getTime() - new Date(exist.punch_out_at).getTime()) / 60000)) : 0;
        a = (await c.query(`UPDATE attendance SET punch_out_at=NULL, out_lat=NULL, out_lng=NULL, out_accuracy_m=NULL, out_within_geofence=NULL, out_selfie_file_id=NULL, out_distance_m=NULL, gap_minutes=gap_minutes+$2, session_count=session_count+1, updated_at=now() WHERE id=$1 RETURNING *`, [exist.id, gap])).rows[0];
        seq = a.session_count;
      } else {
        a = (await c.query(`INSERT INTO attendance(employee_id, work_date, punch_in_at, in_lat, in_lng, in_accuracy_m, in_within_geofence, in_site_id, in_distance_m, in_selfie_file_id, duty_type, device_info, source, session_count)
          VALUES ($1,$2,now(),$3,$4,$5,$6,$7,$8,$9,$10,$11,'mobile',1) ON CONFLICT (employee_id, work_date) DO UPDATE SET punch_in_at=now(), session_count=1 RETURNING *`,
          [eid, workDate, d.latitude ?? null, d.longitude ?? null, d.accuracy_m ?? null, geo?.within ?? null, siteId, geo?.distance_m ?? null, d.selfie_file_id ?? null, d.duty_type ?? 'office', d.device_info ?? null])).rows[0];
      }
      await c.query(`INSERT INTO attendance_sessions(attendance_id, employee_id, seq, in_at, in_lat, in_lng, in_accuracy_m, in_within_geofence, in_site_id, in_distance_m, in_selfie_file_id) VALUES ($1,$2,$3,now(),$4,$5,$6,$7,$8,$9,$10)`,
        [a.id, eid, seq, d.latitude ?? null, d.longitude ?? null, d.accuracy_m ?? null, geo?.within ?? null, siteId, geo?.distance_m ?? null, d.selfie_file_id ?? null]);
      const day = await this.recompute(a.id, c);
      if (seq === 1 && d.late_reason) await c.query('UPDATE attendance SET late_reason=$2 WHERE id=$1', [a.id, d.late_reason.trim()]);
      let session = null;
      if (emp.consent) {
        session = (await c.query(`INSERT INTO gps_sessions(employee_id, attendance_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING id`, [eid, a.id])).rows[0] ?? null;
        if (session && hasLoc) { await c.query(`INSERT INTO gps_points(session_id, employee_id, latitude, longitude, accuracy_m, recorded_at, nearest_site_id) VALUES ($1,$2,$3,$4,$5,now(),$6)`, [session.id, eid, d.latitude, d.longitude, d.accuracy_m ?? null, siteId]); await c.query('UPDATE gps_sessions SET point_count=1 WHERE id=$1', [session.id]); }
      }
      await c.query(`INSERT INTO attendance_history(attendance_id, changed_by, change_type, after) VALUES ($1,$2,'punch_in',$3)`, [a.id, u.userId, JSON.stringify({ at: now, session: seq, geo, lat: d.latitude, lng: d.longitude, accuracy_m: d.accuracy_m })]);
      this.live.emit('dashboard', 'attendance', { employee_id: eid, type: 'in' });
      if (hasLoc && session) this.live.emit('gps', 'gps:update', { employee_id: eid, lat: d.latitude, lng: d.longitude, accuracy_m: d.accuracy_m, at: now });
      return { attendance_id: a.id, work_date: workDate, punch_in_at: a.punch_in_at, session_seq: seq, session_in_at: now, worked_before_minutes: await this.closedMinutes(a.id, c), geofence: geo, late_minutes: day.late_minutes,
        tracking: session ? 'started' : emp.consent ? 'already_active' : 'not_consented', sound_event: seq > 1 ? 'attendance_success' : greetingFor(now) === 'good_afternoon' ? 'good_afternoon' : 'good_morning', success_sound: 'attendance_success' };
    });
    if (offlineAt) await this.applyOffline(res.attendance_id, res.session_seq, 'in', offlineAt, u.userId);
    // (40) Manager alerts: late arrival / punch outside the site → reporting manager
    if (res.session_seq === 1 && !offlineAt) {
      if (res.late_minutes > 0) {
        const lang = (await this.db.one('SELECT language FROM users WHERE id=$1', [u.userId]).catch(() => null))?.language;
        const sh = await this.db.one(`SELECT COALESCE(rs.start_time, s.start_time)::text st, COALESCE(rs.grace_minutes, s.grace_minutes) g FROM employees e LEFT JOIN shifts s ON s.id=e.shift_id LEFT JOIN shift_roster r ON r.employee_id=e.id AND r.work_date=$2 LEFT JOIN shifts rs ON rs.id=r.shift_id WHERE e.id=$1`, [eid, res.work_date]).catch(() => null);
        const lateMonth = await this.db.one(`SELECT count(*)::int n FROM attendance WHERE employee_id=$1 AND late_minutes > 0 AND work_date >= date_trunc('month', $2::date)`, [eid, res.work_date]).catch(() => ({ n: 1 }));
        const t = sh ? sh.st.slice(0, 5) : ''; const g = sh?.g ? (lang === 'en' ? ` (+${sh.g} min grace)` : ` (+${sh.g} मिनट छूट)`) : (lang === 'en' ? ' (no grace)' : ' (कोई छूट नहीं)');
        await this.notify.send([u.userId], lang === 'en' ? `⚠️ Late warning – ${res.late_minutes} min late` : `⚠️ Late warning – ${res.late_minutes} मिनट late`,
          lang === 'en' ? `Your office time is ${t}${g}. This month you were late ${lateMonth.n} time(s). Please come on time.` : `आपका office समय ${t}${g} है। इस महीने आप ${lateMonth.n} बार late आए। कृपया समय पर आएँ।`, 'late_warning');
      }
      if (res.late_minutes > 0) await managerAlert(this.db, this.notify, eid, 'late', `⏰ ${emp.first_name} ${res.late_minutes} मिनट late आया`, `Punch in ${new Date(res.punch_in_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}${d.late_reason ? ` · कारण: ${d.late_reason}` : ''}`);
      if (res.geofence && res.geofence.within === false && d.duty_type !== 'field' && d.duty_type !== 'wfh') await managerAlert(this.db, this.notify, eid, 'outside_site', `📍 ${emp.first_name} ने site से बाहर punch किया`, `${Math.round(res.geofence.distance_m ?? 0)} m दूर`);
    }
    return res;
  }

  @Post('me/attendance/punch-out') async punchOut(@Body() b: any, @User() u: AuthUser, @Headers() h: any = {}) {
    const eid = requireEmployee(u);
    const d = pick(b, { latitude: 'number', longitude: 'number', accuracy_m: { type: 'number', min: 0 }, selfie_file_id: 'uuid', reason: 'text', early_reason: { type: 'text', maxLen: 500 }, offline_at: 'string' });
    { // Leaving before shift end → reason first
      const rem = await this.settings('punch_out_reminder'); const plan = await this.workPlan(eid, istDate());
      if (!d.offline_at && rem.early_reason_required !== false && plan.working && plan.end && this.hm(plan.end) > this.hm(plan.start!)) {
        const early = this.hm(plan.end) - this.minsNowIst();
        if (early > 0 && !(d.early_reason ?? '').trim()) throw new BadRequestException({ message: `EARLY_REASON_REQUIRED: shift ${plan.end.slice(0, 5)} बजे ख़त्म होती है – जल्दी जाने का कारण लिखें / Shift ends at ${plan.end.slice(0, 5)} – please give the reason for leaving early`, code: 'EARLY_REASON_REQUIRED', early_minutes: early });
      }
    }
    const emp = await this.db.one('SELECT e.*, e.gps_consent_at IS NOT NULL AND e.gps_consent_revoked_at IS NULL consent FROM employees e WHERE id=$1', [eid]);
    await checkPunchDevice(this.db, this.notify, emp, h);
    if ((await this.selfieMode(eid)) === 'required' && !d.selfie_file_id) throw new BadRequestException('Selfie is required to punch out');
    const offlineAt = this.offlineTime(d.offline_at);
    const out = await this.db.tx(async c => {
      // open record: today, or yesterday for overnight shifts
      const a = (await c.query(`SELECT * FROM attendance WHERE employee_id=$1 AND punch_in_at IS NOT NULL AND punch_out_at IS NULL AND work_date >= $2::date - 1 ORDER BY work_date DESC LIMIT 1 FOR UPDATE`, [eid, istDate()])).rows[0];
      if (!a) throw new ConflictException('You are not punched in. Punch in first.');
      const { geo } = await this.locate(emp, d, c);
      const lat = emp.consent ? d.latitude ?? null : null, lng = emp.consent ? d.longitude ?? null : null, acc = emp.consent ? d.accuracy_m ?? null : null;
      const row = (await c.query(`UPDATE attendance SET punch_out_at=now(), out_lat=$2, out_lng=$3, out_accuracy_m=$4, out_within_geofence=$5, out_distance_m=$6, out_selfie_file_id=$7, updated_at=now() WHERE id=$1 RETURNING *`,
        [a.id, lat, lng, acc, geo?.within ?? null, geo?.distance_m ?? null, d.selfie_file_id ?? null])).rows[0];
      await c.query(`UPDATE attendance_sessions SET out_at=now(), out_lat=$2, out_lng=$3, out_accuracy_m=$4, out_within_geofence=$5, out_distance_m=$6, out_selfie_file_id=$7 WHERE employee_id=$1 AND out_at IS NULL`,
        [eid, lat, lng, acc, geo?.within ?? null, geo?.distance_m ?? null, d.selfie_file_id ?? null]);
      if (d.reason) await c.query(`INSERT INTO punch_out_declarations(employee_id, attendance_id, action, reason) VALUES ($1,$2,'reason',$3)`, [eid, a.id, d.reason]);
      if (d.early_reason) await c.query('UPDATE attendance SET early_reason=$2 WHERE id=$1', [a.id, d.early_reason.trim()]);
      if (d.reason && !a.ot_reason && Date.now() > 0) await c.query('UPDATE attendance SET ot_reason=COALESCE(ot_reason,$2), ot_reason_at=COALESCE(ot_reason_at, now()) WHERE id=$1', [a.id, d.reason]);
      const day = await this.recompute(a.id, c);
      const sess = (await c.query(`UPDATE gps_sessions SET status='ended', ended_at=now() WHERE employee_id=$1 AND status='active' RETURNING id`, [eid])).rows;
      await c.query(`INSERT INTO attendance_history(attendance_id, changed_by, change_type, after, reason) VALUES ($1,$2,'punch_out',$3,$4)`, [a.id, u.userId, JSON.stringify({ at: row.punch_out_at, geo, lat, lng, accuracy_m: acc }), d.reason ?? null]);
      this.live.emit('dashboard', 'attendance', { employee_id: eid, type: 'out' }); this.live.emit('gps', 'gps:stopped', { employee_id: eid });
      return { attendance_id: a.id, punch_out_at: row.punch_out_at, worked_minutes: day.worked_minutes, day_status: day.status, overtime_minutes: day.overtime_minutes, geofence: geo, tracking: sess.length ? 'stopped' : 'none', sound_event: 'checkout_thanks', can_punch_in_again: true };
    });
    if (offlineAt && out?.attendance_id) await this.applyOffline(out.attendance_id, null, 'out', offlineAt, u.userId);
    if (d.early_reason) await managerAlert(this.db, this.notify, eid, 'early_out', `🚪 ${emp.first_name} जल्दी गया (punch out)`, `कारण: ${d.early_reason}`).catch(() => {});
    return out;
  }

  /** Punch-out reminder response from the app: "still working" (snooze) or a reason for not punching out after shift end. */
  @Post('me/attendance/punch-out-reminder') async reminder(@Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u);
    const d = pick(b, { action: { type: 'string', required: true, enum: ['still_working', 'reason', 'forgot'] }, reason: 'text' });
    if (d.action === 'reason' && !d.reason) throw new BadRequestException('Please write the reason');
    const a = await this.db.one(`SELECT id FROM attendance WHERE employee_id=$1 AND work_date >= $2::date - 1 ORDER BY work_date DESC LIMIT 1`, [eid, istDate()]);
    // A reason for staying after shift end = overtime is counted (rule: overtime only with a reason)
    if (a && d.reason && (d.action === 'reason' || d.action === 'still_working')) { await this.db.q('UPDATE attendance SET ot_reason=$2, ot_reason_at=now() WHERE id=$1', [a.id, d.reason]); await this.recompute(a.id); }
    const r = (await this.db.q(`INSERT INTO punch_out_declarations(employee_id, attendance_id, action, reason) VALUES ($1,$2,$3,$4) RETURNING *`, [eid, a?.id ?? null, d.action, d.reason ?? null]))[0];
    this.live.emit('dashboard', 'attendance', { employee_id: eid, type: 'declaration' });
    const rem = await this.settings('punch_out_reminder');
    return { ...r, next_reminder_minutes: rem.repeat_every_minutes ?? 60, overtime_counted: !!d.reason || rem.overtime_needs_reason === false };
  }

  @Get('me/attendance/today') async today(@User() u: AuthUser) {
    const eid = requireEmployee(u); const date = istDate(); await this.closeMissed(eid).catch(() => 0);
    // the open record may belong to yesterday (overnight shift)
    const a = await this.db.one(`SELECT * FROM attendance WHERE employee_id=$1 AND (work_date=$2 OR (work_date=$2::date - 1 AND punch_in_at IS NOT NULL AND punch_out_at IS NULL)) ORDER BY work_date DESC LIMIT 1`, [eid, date]);
    const s = await this.db.one(`SELECT gs.*, (SELECT max(recorded_at) FROM gps_points p WHERE p.session_id=gs.id) last_point_at, (SELECT accuracy_m FROM gps_points p WHERE p.session_id=gs.id ORDER BY recorded_at DESC LIMIT 1) last_accuracy FROM gps_sessions gs WHERE employee_id=$1 AND status='active'`, [eid]);
    const e = await this.db.one(`SELECT gps_consent_at IS NOT NULL AND gps_consent_revoked_at IS NULL consent, sh.name shift, sh.start_time, sh.end_time, sh.grace_minutes, si.name site_name FROM employees e LEFT JOIN shifts sh ON sh.id=e.shift_id LEFT JOIN sites si ON si.id=e.site_id WHERE e.id=$1`, [eid]);
    const sessions = a ? await this.db.q(`SELECT id, seq, in_at, out_at, in_accuracy_m, out_accuracy_m, in_within_geofence, out_within_geofence, in_distance_m, out_distance_m FROM attendance_sessions WHERE attendance_id=$1 ORDER BY seq`, [a.id]) : [];
    const open = sessions.find((x: any) => !x.out_at) ?? null;
    const closed = a ? await this.closedMinutes(a.id, this.db.pool) : 0;
    const decl = a ? await this.db.q(`SELECT action, reason, created_at FROM punch_out_declarations WHERE attendance_id=$1 ORDER BY id DESC LIMIT 5`, [a.id]) : [];
    const rem = await this.settings('punch_out_reminder'); const selfieMode = await this.selfieMode(eid); const photo = await this.settings('profile_photo');
    const missed = await this.db.q(`SELECT id, work_date, punch_in_at, punch_out_at, out_missed FROM attendance WHERE employee_id=$1 AND out_missed='pending' ORDER BY work_date DESC LIMIT 5`, [eid]);
    return { date, attendance: a, sessions, open_session: open, worked_closed_minutes: closed, punched_in: !!open, declarations: decl, missed_out: missed,
      reminder: { enabled: rem.enabled !== false, repeat_every_minutes: rem.repeat_every_minutes ?? 60, ask_reason_after_minutes: rem.ask_reason_after_minutes ?? 30, min_accuracy_m: rem.min_accuracy_m ?? 50 },
      selfie_required: selfieMode === 'required', selfie_mode: selfieMode, allow_gallery_photo: photo.allow_gallery !== false, site: e.site_name,
      gps: { consent: e.consent, session_active: !!s, last_update: s?.last_point_at ?? null, accuracy_m: s?.last_accuracy ?? null, freshness: s ? freshness(s.last_point_at ? new Date(s.last_point_at) : null) : 'unavailable' }, shift: { name: e.shift, start: e.start_time, end: e.end_time, grace: e.grace_minutes ?? 0 }, plan: await this.workPlan(eid, date).catch(() => null),
      rules: { late_reason_required: rem.late_reason_required !== false, early_reason_required: rem.early_reason_required !== false, overtime_needs_reason: rem.overtime_needs_reason !== false, pre_shift_reminder_minutes: rem.pre_shift_reminder_minutes ?? 10 } };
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
  @Perm('attendance.read') @Get('attendance/daily') async daily(@Query('date') date: string, @User() u: AuthUser, @Query('site_id') siteQ?: string) {
    date = date || istDate(); if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BadRequestException('date must be YYYY-MM-DD');
    const p: any[] = []; let scope = scopeFilter(u, 'e', p);
    if (siteQ && /^\d+$/.test(siteQ)) { p.push(Number(siteQ)); scope += ` AND (e.site_id=$${p.length} OR e.project_id=(SELECT project_id FROM sites WHERE id=$${p.length}))`; }
    const out = await dailyRegister(this.db, this.calc, date, scope, p);
    return out;
  }

  @Perm('attendance.manage') @Patch('attendance/:id') async edit(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { punch_in_at: 'string', punch_out_at: 'string', duty_type: { type: 'string', enum: ['office', 'site', 'field', 'wfh'] }, reason: { type: 'text', required: true }, ot_reason: { type: 'text', maxLen: 500 } });
    for (const k of ['punch_in_at', 'punch_out_at']) if (d[k] && isNaN(Date.parse(d[k]))) throw new BadRequestException(`${k} must be an ISO timestamp`);
    return this.db.tx(async c => {
      const before = (await c.query('SELECT * FROM attendance WHERE id=$1 FOR UPDATE', [idParam(id)])).rows[0]; if (!before) throw new NotFoundException();
      await this.assertNotLocked(before.work_date, c);
      const after = (await c.query(`UPDATE attendance SET punch_in_at=COALESCE($2,punch_in_at), punch_out_at=COALESCE($3,punch_out_at), duty_type=COALESCE($4,duty_type), source='admin', updated_at=now() WHERE id=$1 RETURNING *`, [before.id, d.punch_in_at ?? null, d.punch_out_at ?? null, d.duty_type ?? null])).rows[0];
      if (after.punch_in_at && after.punch_out_at && new Date(after.punch_out_at) <= new Date(after.punch_in_at)) throw new BadRequestException('Punch-out must be after punch-in');
      if (d.ot_reason) await c.query('UPDATE attendance SET ot_reason=$2, ot_reason_at=now() WHERE id=$1', [after.id, d.ot_reason]);
      await this.recompute(after.id, c);
      await c.query(`INSERT INTO attendance_history(attendance_id, changed_by, change_type, before, after, reason) VALUES ($1,$2,'admin_edit',$3,$4,$5)`, [after.id, u.userId, JSON.stringify(before), JSON.stringify(after), d.reason]);
      await this.audit.log(u, 'update', 'attendance', after.id, before, after, c); return after;
    });
  }
  @Perm('attendance.manage') @Post('attendance/manual') async manual(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { employee_id: { type: 'int', required: true }, work_date: { type: 'date', required: true }, punch_in_at: { type: 'string', required: true }, punch_out_at: 'string', reason: { type: 'text', required: true }, ot_reason: { type: 'text', maxLen: 500 } });
    return this.db.tx(async c => {
      await this.assertNotLocked(d.work_date, c);
      const a = (await c.query(`INSERT INTO attendance(employee_id, work_date, punch_in_at, punch_out_at, source) VALUES ($1,$2,$3,$4,'admin') RETURNING *`, [d.employee_id, d.work_date, d.punch_in_at, d.punch_out_at ?? null])).rows[0];
      if (d.ot_reason) await c.query('UPDATE attendance SET ot_reason=$2, ot_reason_at=now() WHERE id=$1', [a.id, d.ot_reason]); // reason for working late, as told by the employee
      await this.recompute(a.id, c);
      await c.query(`INSERT INTO attendance_history(attendance_id, changed_by, change_type, after, reason) VALUES ($1,$2,'admin_create',$3,$4)`, [a.id, u.userId, JSON.stringify(a), d.reason]);
      await this.audit.log(u, 'create', 'attendance', a.id, null, a, c); return a;
    });
  }
  private async assertNotLocked(date: string, c: Q) {
    const r = (await c.query(`SELECT 1 FROM payroll_runs WHERE status='locked' AND $1::date BETWEEN period_start AND period_end`, [date])).rowCount;
    if (r) throw new ConflictException('Payroll for this period is locked. Changes require an authorized adjustment in a later period.');
  }
  @Perm('attendance.read') @Get('attendance/:id/sessions') sessions(@Param('id') id: string) { return this.db.q(`SELECT * FROM attendance_sessions WHERE attendance_id=$1 ORDER BY seq`, [idParam(id)]); }
  @Perm('attendance.read') @Get('attendance/:id/declarations') declarations(@Param('id') id: string) { return this.db.q(`SELECT * FROM punch_out_declarations WHERE attendance_id=$1 ORDER BY id`, [idParam(id)]); }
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
    const pts = await this.db.q(`SELECT latitude, longitude, accuracy_m, recorded_at, nearest_site_id FROM gps_points WHERE employee_id=$1 AND (recorded_at AT TIME ZONE 'Asia/Kolkata')::date = $2 ORDER BY recorded_at`, [eid, date]);
    const sites = (await this.db.q(`SELECT id, name, latitude lat, longitude lng, geofence_radius_m radius_m FROM sites WHERE latitude IS NOT NULL`)).map(s => ({ ...s, lat: Number(s.lat), lng: Number(s.lng) }));
    const P = pts.map(x => ({ lat: Number(x.latitude), lng: Number(x.longitude), accuracy_m: x.accuracy_m, at: new Date(x.recorded_at) }));
    const visits = detectSiteVisits(P, sites).map(v => ({ ...v, site_name: sites.find(s => s.id === v.site_id)?.name }));
    await this.audit.log(u, 'gps.view_route', 'employees', eid, null, { date });
    const punches = await this.db.q(`SELECT s.seq, s.in_at, s.out_at, s.in_lat::float, s.in_lng::float, s.out_lat::float, s.out_lng::float, s.in_accuracy_m::float, s.out_accuracy_m::float, s.in_within_geofence, s.out_within_geofence
      FROM attendance_sessions s JOIN attendance a ON a.id=s.attendance_id WHERE a.employee_id=$1 AND a.work_date=$2 ORDER BY s.seq`, [eid, date]);
    return { employee_id: eid, date, points: pts, ...routeDistance(P), site_visits: visits, punches };
  }

  @Perm('gps.view') @Get('gps/report') async report(@Query('date') date: string, @User() u: AuthUser) {
    date = date || istDate(); const p: any[] = [date];
    return this.db.q(`SELECT e.id employee_id, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, count(gs.id) sessions, COALESCE(sum(gs.distance_m),0) distance_m, COALESCE(sum(gs.point_count),0) points, min(gs.started_at) first_start, max(gs.ended_at) last_end
      FROM employees e JOIN gps_sessions gs ON gs.employee_id=e.id AND (gs.started_at AT TIME ZONE 'Asia/Kolkata')::date=$1 WHERE ${scopeFilter(u, 'e', p)} GROUP BY e.id ORDER BY e.id`, p);
  }
}

/** Daily register for every active employee (status, punches, selfies, location, declarations). Used by the admin screens and the WhatsApp report. */
export async function dailyRegister(db: Db, calc: Calc, date: string, scopeSql = 'true', p: any[] = []) {
    const emps = await db.q(`SELECT e.id, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, e.phone, e.photo_file_id, d.name department, g.name designation, s.name site, sh.start_time shift_start, sh.end_time shift_end
      FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN designations g ON g.id=e.designation_id LEFT JOIN sites s ON s.id=e.site_id LEFT JOIN shifts sh ON sh.id=e.shift_id
      WHERE e.status IN ('active','on_notice','onboarding') AND NOT e.attendance_exempt AND ${scopeSql} ORDER BY e.id`, p);
    const att = new Map((await db.q(`SELECT a.*, si.name in_site_name FROM attendance a LEFT JOIN sites si ON si.id=a.in_site_id WHERE a.work_date=$1`, [date])).map((r: any) => [r.employee_id, r]));
    const decl = new Map((await db.q(`SELECT DISTINCT ON (x.attendance_id) x.attendance_id, x.action, x.reason, x.created_at FROM punch_out_declarations x JOIN attendance a ON a.id=x.attendance_id WHERE a.work_date=$1 ORDER BY x.attendance_id, x.id DESC`, [date])).map((r: any) => [r.attendance_id, r]));
    const out = [];
    for (const e of emps) {
      const ev = await calc.evaluate(e.id, date, date); const d = ev.days[0]; const a: any = att.get(e.id);
      out.push({ ...e, status: d.status, punch_in_at: d.punch_in_at ?? null, punch_out_at: d.punch_out_at ?? null, worked_minutes: d.worked_minutes, late_minutes: d.late_minutes, late_waived: d.late_waived, overtime_minutes: d.overtime_minutes, in_within_geofence: d.in_within_geofence ?? null, duty_type: d.duty_type ?? null, attendance_id: d.attendance_id ?? null, notes: d.notes, currently_working: !!d.punch_in_at && !d.punch_out_at,
        in_lat: a?.in_lat ?? null, in_lng: a?.in_lng ?? null, in_accuracy_m: a?.in_accuracy_m ?? null, in_distance_m: a?.in_distance_m ?? null, in_site_name: a?.in_site_name ?? null, out_lat: a?.out_lat ?? null, out_lng: a?.out_lng ?? null, out_accuracy_m: a?.out_accuracy_m ?? null, out_within_geofence: a?.out_within_geofence ?? null,
        in_selfie_file_id: a?.in_selfie_file_id ?? null, out_selfie_file_id: a?.out_selfie_file_id ?? null, session_count: a?.session_count ?? 0, gap_minutes: a?.gap_minutes ?? 0, declaration: a ? decl.get(a.id) ?? null : null });
    }
    return out;
}
