/**
 * Phase 4 end-to-end on a REAL PostgreSQL database and a real listening server:
 * Module 5 (GPS during duty), 19–20 (sound studio, smart reminders), 21 (branding & themes), 24 (report centre, dashboard, WebSockets).
 */
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://hrms:hrms@localhost:5432/sdi_hrms_test';
process.env.UPLOAD_DIR = '/tmp/sdi-test-storage';

import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { Client } from 'pg';
import { hash } from '@node-rs/argon2';
import ExcelJS from 'exceljs';
import { io, Socket } from 'socket.io-client';
import { migrate } from '../backend/scripts/migrate';
import { AppModule } from '../backend/src/app.module';
import { configure } from '../backend/src/bootstrap';
import { addDays, localDate } from '../backend/src/common/time';
import { ReminderService } from '../backend/src/modules/sounds/sounds.module';
import { GpsService } from '../backend/src/modules/gps/gps.module';
import { contrast } from '../backend/src/modules/branding/branding.module';

let app: INestApplication; let pg: Client; let port = 0;
const api = () => request(app.getHttpServer());
const T: Record<string, string> = {}; const E: Record<string, number> = {}; const U: Record<string, number> = {}; const X: Record<string, any> = {};
const as = (k: string) => ({ Authorization: `Bearer ${T[k]}` });
const today = localDate();
const ist = (d: string, t: string) => new Date(`${d}T${t}:00+05:30`);
const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(200, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
// a past Wednesday (a normal working day for the reminder tests)
const D = (() => { let d = addDays(today, -7); while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 3) d = addDays(d, -1); return d; })();
const SITE = { lat: 21.1702, lng: 72.8311 };
const off = (m: number) => ({ lat: SITE.lat + m / 111320, lng: SITE.lng }); // m metres north
const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();

async function person(key: string, name: string, role: string, dept: number | null, mgr: number | null) {
  const e = (await pg.query(`INSERT INTO employees (code, full_name, mobile, joining_date, department_id, reporting_manager_id, gross_salary, gps_consent)
    VALUES ('SDI-' || lpad(nextval('employee_code_seq')::text,4,'0'), $1, '98' || lpad((random()*1e8)::int::text, 8, '0'), '2024-01-01', $2, $3, 30000, true) RETURNING id`, [name, dept, mgr])).rows[0];
  const u = (await pg.query(`INSERT INTO users (employee_id, login, password_hash, role, must_change_password) VALUES ($1,$2,$3,$4,false) RETURNING id`, [e.id, key, await hash(`${key}#Pass2026`), role])).rows[0];
  E[key] = e.id; U[key] = u.id;
}
const deliveries = async (reminderId: number) => (await pg.query(`SELECT d.*, u.login FROM reminder_deliveries d JOIN users u ON u.id=d.user_id WHERE reminder_id=$1 ORDER BY d.id`, [reminderId])).rows;

beforeAll(async () => {
  pg = new Client({ connectionString: process.env.DATABASE_URL }); await pg.connect();
  await pg.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(process.env.DATABASE_URL, `${__dirname}/../database/migrations`);
  await pg.query(`INSERT INTO company (id, name, tagline) VALUES (1,'Shree Deshik Infra','Your Future, Our Foundation')`);
  X.dSite = (await pg.query(`INSERT INTO departments (name) VALUES ('Site Execution') RETURNING id`)).rows[0].id;
  X.dSales = (await pg.query(`INSERT INTO departments (name) VALUES ('Sales') RETURNING id`)).rows[0].id;
  X.project = (await pg.query(`INSERT INTO projects (code, name) VALUES ('AYV','Ayodhya Villa') RETURNING id`)).rows[0].id;
  X.site = (await pg.query(`INSERT INTO sites (project_id, name, latitude, longitude, radius_m) VALUES ($1,'Main gate',$2,$3,150) RETURNING id`, [X.project, SITE.lat, SITE.lng])).rows[0].id;
  await person('owner', 'Rajesh Shah', 'super_admin', null, null);
  await person('hr', 'Anita Desai', 'hr_manager', null, E.owner);
  await person('acc', 'Mahesh Agarwal', 'accountant', null, E.owner);
  await person('vikram', 'Vikram Mehta', 'site_manager', X.dSite, E.owner);
  await person('rahul', 'Rahul Patel', 'employee', X.dSite, E.vikram);
  await person('suresh', 'Suresh Chauhan', 'employee', X.dSite, E.vikram);
  await person('amit', 'Amit Vasava', 'employee', X.dSite, E.vikram);
  await person('kiran', 'Kiran Rao', 'department_head', X.dSales, E.owner);
  await person('priya', 'Priya Joshi', 'employee', X.dSales, E.kiran);
  await pg.query('UPDATE departments SET head_employee_id=$1 WHERE id=$2', [E.kiran, X.dSales]);
  const sh = (await pg.query(`INSERT INTO shifts (name, start_time, end_time, break_minutes, grace_minutes, weekly_offs) VALUES ('Office','09:00','18:00',60,15,'{0}') RETURNING id`)).rows[0].id;
  for (const k of Object.keys(E)) await pg.query(`INSERT INTO employee_shifts (employee_id, shift_id, effective_from) VALUES ($1,$2,'2024-01-01')`, [E[k], sh]);
  await pg.query(`INSERT INTO attendance_rules (rule_key, version, name, status, effective_from, daily_required_min, full_day_min, half_day_min, created_by, approved_by, approved_at)
    VALUES ('office',1,'Office Rule','approved','2024-01-01',480,480,240,$1,$2,now())`, [U.hr, U.owner]);
  await pg.query(`INSERT INTO rule_assignments (rule_key, scope_type, effective_from) VALUES ('office','company','2024-01-01')`);
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = configure(mod.createNestApplication()); await app.listen(0);
  port = (app.getHttpServer().address() as any).port;
  for (const k of Object.keys(E)) T[k] = (await api().post('/api/v1/auth/login').send({ login: k, password: `${k}#Pass2026` }).expect(200)).body.accessToken;
});
let openSockets: Socket[] = [];
afterAll(async () => { openSockets.forEach((x) => x.close()); await app?.close(); await pg?.end(); });

// ===================================================================== Module 5
describe('Module 5 – GPS only during duty, honest about missing data', () => {
  let sock: Socket; const seen: any[] = [];
  test('punch-in starts a tracking session and tells the phone the interval', async () => {
    const r = (await api().post('/api/v1/attendance/punch-in').set(as('rahul')).send({ ...SITE, accuracyM: 8 }).expect(200)).body;
    expect(r).toMatchObject({ trackingActive: true, pingIntervalSec: 120 });
    expect((await pg.query('SELECT * FROM gps_sessions WHERE employee_id=$1 AND ended_at IS NULL', [E.rahul])).rows).toHaveLength(1);
  });
  test('site manager watches live over WebSocket – only own team', async () => {
    sock = io(`http://127.0.0.1:${port}`, { path: '/api/v1/live', auth: { token: T.vikram }, transports: ['websocket'] }); openSockets.push(sock);
    await new Promise<void>((ok, bad) => { sock.on('connect', () => ok()); sock.on('connect_error', bad); });
    sock.on('gps', (d) => seen.push(d));
    expect(await sock.emitWithAck('watch', [E.rahul, E.priya])).toEqual({ ok: true, watching: 1 }); // Priya is not in Vikram's team
    const bad = io(`http://127.0.0.1:${port}`, { path: '/api/v1/live', auth: { token: 'nonsense' }, transports: ['websocket'], reconnection: false }); openSockets.push(bad);
    expect((await new Promise<Error>((ok) => bad.on('connect_error', ok))).message).toBe('unauthorised'); bad.close();
  });
  test('points: quality checks, duplicates, time window, distance, site visit', async () => {
    await pg.query(`UPDATE gps_sessions SET started_at = now() - interval '10 minutes' WHERE employee_id=$1`, [E.rahul]); // duty began 10 minutes ago
    const pts = [
      { recordedAt: iso(240e3), ...off(0), accuracyM: 10 },
      { recordedAt: iso(180e3), ...off(100), accuracyM: 12, batteryPct: 80 },
      { recordedAt: iso(150e3), ...off(120), accuracyM: 400 },              // low accuracy – kept, not used for distance
      { recordedAt: iso(140e3), ...off(130), accuracyM: 9, isMocked: true }, // mock location
      { recordedAt: iso(120e3), ...off(10000), accuracyM: 10 },              // 10 km in 60 s – impossible jump
      { recordedAt: iso(60e3), ...off(200), accuracyM: 10 },
      { recordedAt: iso(60e3), ...off(200), accuracyM: 10 },                 // duplicate
      { recordedAt: iso(30 * 60e3), ...off(0), accuracyM: 10 },              // before duty started
      { recordedAt: new Date(Date.now() + 3600e3).toISOString(), ...off(0), accuracyM: 10 }, // future
    ];
    const r = (await api().post('/api/v1/gps/points').set(as('rahul')).send({ points: pts }).expect(200)).body;
    expect(r).toMatchObject({ trackingActive: true, accepted: 6, rejected: 3 });
    const s = (await pg.query('SELECT * FROM gps_sessions WHERE employee_id=$1', [E.rahul])).rows[0];
    expect(Number(s.distance_m)).toBeGreaterThan(190); expect(Number(s.distance_m)).toBeLessThan(210); expect(s.points).toBe(6);
    const q = (await pg.query('SELECT quality, count(*)::int n FROM gps_points GROUP BY quality ORDER BY quality')).rows;
    expect(q).toEqual([{ quality: 'jump', n: 1 }, { quality: 'low_accuracy', n: 1 }, { quality: 'mocked', n: 1 }, { quality: 'ok', n: 3 }]);
    const v = (await pg.query('SELECT * FROM gps_site_visits WHERE employee_id=$1', [E.rahul])).rows; // inside at 0 m and 100 m, left the 150 m geofence at 200 m
    expect(v).toHaveLength(1); expect(v[0].site_id).toBe(X.site); expect(new Date(v[0].left_at).toISOString()).toBe(pts[5].recordedAt);
    await new Promise((ok) => setTimeout(ok, 300));
    expect(seen.at(-1)).toMatchObject({ employeeId: E.rahul, quality: 'ok' });
    expect((await api().post('/api/v1/gps/points').set(as('hr')).send({ points: [pts[0]] }).expect(200)).body).toMatchObject({ trackingActive: false, accepted: 0 }); // not on duty → nothing stored
  });
  test('live view: team-scoped, stale data shown as stale', async () => {
    let l = (await api().get('/api/v1/gps/live').set(as('vikram')).expect(200)).body;
    expect(l.people.map((p: any) => [p.full_name, p.status])).toEqual([['Rahul Patel', 'live']]);
    expect((await api().get('/api/v1/gps/live').set(as('kiran')).expect(200)).body.people).toHaveLength(0);
    await api().get('/api/v1/gps/live').set(as('rahul')).expect(403);
    await pg.query(`UPDATE gps_sessions SET last_seen_at = now() - interval '40 minutes' WHERE employee_id=$1`, [E.rahul]);
    l = (await api().get('/api/v1/gps/live').set(as('hr')).expect(200)).body;
    expect(l.people[0]).toMatchObject({ status: 'stale', ageMin: 40 });
    await api().post('/api/v1/attendance/punch-in').set(as('suresh')).send({ ...SITE, accuracyM: 8 }).expect(200);
    l = (await api().get('/api/v1/gps/live').set(as('vikram')).expect(200)).body;
    expect(l.people.find((p: any) => p.full_name === 'Suresh Chauhan')).toMatchObject({ status: 'no_signal_yet', lat: null, lng: null });
  });
  test('route playback is team-scoped and logged', async () => {
    const r = (await api().get(`/api/v1/gps/route?employeeId=${E.rahul}&date=${today}`).set(as('vikram')).expect(200)).body;
    expect(r.points).toHaveLength(6); expect(r.quality).toMatchObject({ ok: 3, lowAccuracy: 1, mocked: 1, jumps: 1 }); expect(r.visits[0].site_name).toBe('Main gate');
    await api().get(`/api/v1/gps/route?employeeId=${E.rahul}&date=${today}`).set(as('kiran')).expect(403);
    await api().get(`/api/v1/gps/route?employeeId=${E.suresh}&date=${today}`).set(as('rahul')).expect(403);
    expect((await api().get('/api/v1/me/gps/today').set(as('rahul')).expect(200)).body.points).toHaveLength(6);
    expect((await pg.query(`SELECT count(*)::int n FROM audit_logs WHERE action='gps_route_viewed'`)).rows[0].n).toBe(1);
  });
  test('withdrawing consent stops tracking at once', async () => {
    const r = (await api().post('/api/v1/me/gps-consent').set(as('rahul')).send({ consent: false }).expect(201)).body;
    expect(r.trackingActive).toBe(false);
    expect((await pg.query('SELECT end_reason FROM gps_sessions WHERE employee_id=$1', [E.rahul])).rows[0].end_reason).toBe('consent_withdrawn');
    expect((await api().post('/api/v1/gps/points').set(as('rahul')).send({ points: [{ recordedAt: iso(1000), ...off(0), accuracyM: 5 }] }).expect(200)).body).toMatchObject({ trackingActive: false, accepted: 0 });
    await api().post('/api/v1/me/gps-consent').set(as('rahul')).send({ consent: true }).expect(201);
  });
  test('punch-out with no flags at all works (regression: flag merge returned NULL)', async () => {
    expect((await pg.query('SELECT flags FROM attendance_records WHERE employee_id=$1', [E.suresh])).rows[0].flags).toEqual([]);
  });
  test('punch-out ends tracking; later points are refused', async () => {
    await api().post('/api/v1/gps/points').set(as('suresh')).send({ points: [{ recordedAt: iso(5000), ...off(20), accuracyM: 6 }] }).expect(200);
    const r = (await api().post('/api/v1/attendance/punch-out').set(as('suresh')).send({ ...SITE, accuracyM: 8 }).expect(200)).body;
    expect(r.trackingActive).toBe(false);
    expect((await pg.query('SELECT end_reason FROM gps_sessions WHERE employee_id=$1', [E.suresh])).rows[0].end_reason).toBe('punch_out');
    expect((await api().post('/api/v1/gps/points').set(as('suresh')).send({ points: [{ recordedAt: iso(1000), ...off(0), accuracyM: 5 }] }).expect(200)).body.trackingActive).toBe(false);
    await new Promise((ok) => setTimeout(ok, 200)); sock.close();
  });
  test('housekeeping: retention deletes old points; forgotten punch-out ends after the maximum duty length', async () => {
    await api().post('/api/v1/attendance/punch-in').set(as('amit')).send({ ...SITE, accuracyM: 8 }).expect(200);
    const sid = (await pg.query('SELECT id FROM gps_sessions WHERE employee_id=$1', [E.amit])).rows[0].id;
    await pg.query(`INSERT INTO gps_points (session_id, employee_id, recorded_at, lat, lng, accuracy_m) VALUES ($1,$2, now() - interval '100 days', 21.17, 72.83, 5)`, [sid, E.amit]);
    await pg.query(`UPDATE gps_sessions SET started_at = now() - interval '20 hours' WHERE id=$1`, [sid]);
    const h = await app.get(GpsService).housekeeping();
    expect(h).toEqual({ endedSessions: 1, deletedPoints: 1 });
    expect((await pg.query('SELECT end_reason FROM gps_sessions WHERE id=$1', [sid])).rows[0].end_reason).toBe('max_duration');
  });
  test('settings: only Super Admin; changes audited; daily report', async () => {
    const body = { pingIntervalSec: 60, staleAfterMin: 10, minAccuracyM: 80, retentionDays: 60, maxSessionHours: 14 };
    await api().put('/api/v1/gps/settings').set(as('hr')).send(body).expect(403);
    await api().put('/api/v1/gps/settings').set(as('owner')).send({ ...body, retentionDays: 3 }).expect(400);
    expect((await api().put('/api/v1/gps/settings').set(as('owner')).send(body).expect(200)).body.ping_interval_sec).toBe(60);
    expect((await api().get('/api/v1/gps/config').set(as('rahul')).expect(200)).body).toEqual({ pingIntervalSec: 60, minAccuracyM: 80, staleAfterMin: 10 });
    const rep = (await api().get(`/api/v1/gps/report?date=${today}`).set(as('vikram')).expect(200)).body;
    expect(rep.map((x: any) => x.full_name).sort()).toEqual(['Amit Vasava', 'Rahul Patel', 'Suresh Chauhan']);
  });
});

// ===================================================================== Modules 19–20
describe('Modules 19–20 – sound studio', () => {
  test('company sounds need a licence and real audio; employees keep personal sounds private', async () => {
    const up = (who: string, path: string, name: string, buf: Buffer, extra: Record<string, string> = {}) => {
      let r = api().post(path).set(as(who)).field('name', name); for (const [k, v] of Object.entries(extra)) r = r.field(k, v);
      return r.attach('file', buf, { filename: 'a.mp3', contentType: 'audio/mpeg' });
    };
    await up('hr', '/api/v1/sounds', 'Good morning', MP3, { category: 'greeting' }).expect(400);
    await up('hr', '/api/v1/sounds', 'Good morning', Buffer.from('not audio at all'), { category: 'greeting', licenseNote: 'Recorded in-house by HR team' }).expect(400);
    X.sA = (await up('hr', '/api/v1/sounds', 'Good morning (company)', MP3, { category: 'greeting', licenseNote: 'Recorded in-house by HR team', durationSec: '4' }).expect(201)).body.id;
    X.sB = (await up('hr', '/api/v1/sounds', 'Site siren', MP3, { category: 'general', licenseNote: 'Pixabay licence – free for commercial use' }).expect(201)).body.id;
    await up('rahul', '/api/v1/sounds', 'Mine', MP3, { category: 'ringtone', licenseNote: 'xxxxxxx' }).expect(403);
    X.sP = (await up('rahul', '/api/v1/me/sounds', 'My bhajan ringtone', MP3, { category: 'ringtone' }).expect(201)).body.id;
    await api().get(`/api/v1/sounds/${X.sP}/file`).set(as('priya')).expect(403);
    await api().get(`/api/v1/sounds/${X.sP}/file`).set(as('rahul')).expect(200);
    expect((await api().get(`/api/v1/sounds/${X.sA}/file`).set(as('priya')).expect(200)).headers['content-type']).toContain('audio/mpeg');
    expect((await api().get('/api/v1/sounds').set(as('priya')).expect(200)).body.map((s: any) => s.id)).toEqual(expect.not.arrayContaining([X.sP]));
  });
  test('assignment: company → department override → personal choice', async () => {
    await api().post('/api/v1/sounds/assignments').set(as('hr')).send({ eventKey: 'reminder', soundId: X.sA, scopeType: 'company' }).expect(201);
    await api().post('/api/v1/sounds/assignments').set(as('hr')).send({ eventKey: 'reminder', soundId: X.sB, scopeType: 'department', scopeId: X.dSite }).expect(201);
    await api().post('/api/v1/sounds/assignments').set(as('hr')).send({ eventKey: 'reminder', soundId: X.sP, scopeType: 'company' }).expect(400); // personal sound
    const pref = (who: string) => api().get('/api/v1/me/sounds/prefs').set(as(who)).expect(200).then((r) => r.body.find((p: any) => p.eventKey === 'reminder'));
    expect((await pref('priya')).soundId).toBe(X.sA);
    expect((await pref('suresh')).soundId).toBe(X.sB);
    await api().put('/api/v1/me/sounds/prefs').set(as('priya')).send({ eventKey: 'reminder', soundId: X.sP }).expect(400); // not hers
    await api().put('/api/v1/me/sounds/prefs').set(as('rahul')).send({ eventKey: 'reminder', soundId: X.sP }).expect(200);
    expect(await pref('rahul')).toMatchObject({ chosen: true, soundId: X.sP });
  });
});

describe('Module 20 – smart reminders', () => {
  test('built-in attendance reminders exist', async () => {
    const r = (await api().get('/api/v1/reminders').set(as('hr')).expect(200)).body;
    X.rPunch = r.find((x: any) => x.title === 'Time to punch in').id; X.rMissing = r.find((x: any) => x.title === 'Attendance not marked').id;
    expect(r.filter((x: any) => !x.owner_employee_id)).toHaveLength(3);
  });
  test('“time to punch in”: sent only to those not yet punched in, with their sound; never twice', async () => {
    await pg.query(`INSERT INTO attendance_records (employee_id, work_date, punch_in_at) VALUES ($1,$2,$3)`, [E.priya, D, ist(D, '08:45')]);
    const svc = app.get(ReminderService);
    await svc.run(ist(D, '08:52'));
    const d = await deliveries(X.rPunch);
    expect(d.find((x: any) => x.login === 'priya')).toMatchObject({ status: 'skipped', reason: 'already punched in' });
    expect(d.find((x: any) => x.login === 'rahul')).toMatchObject({ status: 'sent', sound_id: null }); // no sound set for greeting_morning
    const before = d.length; await svc.run(ist(D, '08:55'));
    expect((await deliveries(X.rPunch)).length).toBe(before);
    expect((await api().get('/api/v1/notifications').set(as('rahul')).expect(200)).body.some((n: any) => n.title === 'Time to punch in')).toBe(true);
  });
  test('“attendance not marked”: repeats stop once the person punches in; escalates to the manager', async () => {
    const svc = app.get(ReminderService);
    await svc.run(ist(D, '09:31'));
    await pg.query(`INSERT INTO attendance_records (employee_id, work_date, punch_in_at) VALUES ($1,$2,$3)`, [E.suresh, D, ist(D, '09:40')]);
    await svc.run(ist(D, '09:46')); await svc.run(ist(D, '10:01')); await svc.run(ist(D, '10:31'));
    const d = await deliveries(X.rMissing);
    const of = (login: string) => d.filter((x: any) => x.login === login).map((x: any) => [x.attempt, x.status]);
    expect(of('rahul')).toEqual([[1, 'sent'], [2, 'sent'], [3, 'sent'], [99, 'escalated']]);   // never punched in → manager told
    expect(of('suresh')).toEqual([[1, 'sent'], [2, 'skipped'], [3, 'skipped'], [99, 'skipped']]); // punched in at 09:40 → no more nagging
    expect(of('priya')).toEqual([[1, 'skipped']]);                                               // was already in
    expect((await api().get('/api/v1/notifications').set(as('vikram')).expect(200)).body.some((n: any) => n.title === 'Still pending: Attendance not marked' && /Rahul Patel/.test(n.body))).toBe(true);
  });
  test('holidays and weekly offs are respected', async () => {
    const H = addDays(D, 1); await pg.query(`INSERT INTO holidays (holiday_date, name) VALUES ($1,'Test holiday')`, [H]);
    await app.get(ReminderService).run(ist(H, '08:52'));
    const d = (await deliveries(X.rPunch)).filter((x: any) => localDate(new Date(x.slot)) === H);
    expect(d.length).toBeGreaterThan(0); expect(d.every((x: any) => x.status === 'skipped' && x.reason === 'day off / holiday')).toBe(true);
  });
  test('company reminder by department with the department sound', async () => {
    const r = (await api().post('/api/v1/reminders').set(as('hr')).send({ title: 'Toolbox talk', message: 'Safety briefing at the site office', audience: 'department', audienceId: X.dSite, scheduleType: 'weekly', timeOfDay: '10:00', daysOfWeek: [3], skipWhen: ['off_day', 'on_leave'] }).expect(201)).body;
    await app.get(ReminderService).run(ist(D, '10:02'));
    const d = await deliveries(r.id);
    expect(d.map((x: any) => x.login).sort()).toEqual(['amit', 'rahul', 'suresh', 'vikram']);
    expect(d.find((x: any) => x.login === 'suresh').sound_id).toBe(X.sB);
    expect(d.find((x: any) => x.login === 'rahul').sound_id).toBe(X.sP); // personal choice wins
    await api().put(`/api/v1/reminders/${r.id}`).set(as('rahul')).send({ title: 'Changed', message: 'Changed by an employee', scheduleType: 'daily', timeOfDay: '10:00' }).expect(403);
  });
  test('personal reminders: private, future-only, no escalation; offline schedule; phone delivery log', async () => {
    await api().post('/api/v1/reminders').set(as('rahul')).send({ title: 'Call supplier', message: 'Ask about the cement delivery', scheduleType: 'once', runAt: new Date(Date.now() - 60e3).toISOString() }).expect(400);
    await api().post('/api/v1/reminders').set(as('rahul')).send({ title: 'Call supplier', message: 'Ask about the cement delivery', scheduleType: 'once', runAt: new Date(Date.now() + 86400e3).toISOString(), escalateAfterMin: 30 }).expect(400);
    const r = (await api().post('/api/v1/reminders').set(as('rahul')).send({ title: 'Call supplier', message: 'Ask about the cement delivery', scheduleType: 'once', runAt: new Date(Date.now() + 86400e3).toISOString() }).expect(201)).body;
    expect(r).toMatchObject({ owner_employee_id: E.rahul, audience: 'self' });
    expect((await api().get('/api/v1/reminders').set(as('priya')).expect(200)).body.map((x: any) => x.id)).not.toContain(r.id);
    const sch = (await api().get('/api/v1/me/reminders/schedule?days=3').set(as('rahul')).expect(200)).body;
    expect(sch.find((x: any) => x.reminderId === r.id)).toMatchObject({ title: 'Call supplier', soundId: X.sP });
    expect(sch.some((x: any) => x.title === 'Time to punch in')).toBe(true);
    const st = (await api().get('/api/v1/me/today-status').set(as('rahul')).expect(200)).body;
    expect(st).toMatchObject({ punchedIn: true, punchedOut: false, onLeave: false });
    const del = (await deliveries(X.rPunch)).find((x: any) => x.login === 'rahul');
    await api().post('/api/v1/me/delivery-log').set(as('priya')).send({ deliveryId: del.id, event: 'shown' }).expect(403);
    await api().post('/api/v1/me/delivery-log').set(as('rahul')).send({ deliveryId: del.id, event: 'blocked_by_os', detail: 'Battery saver' }).expect(200);
    const log = (await api().get(`/api/v1/reminders/${X.rPunch}/deliveries`).set(as('hr')).expect(200)).body;
    expect(log.find((x: any) => x.id === del.id).phone_events).toBe('blocked_by_os');
  });
  test('scheduler lock prevents two servers sending at once', async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
    await c.query('SELECT pg_advisory_lock(424242)');
    expect(await app.get(ReminderService).tick()).toEqual({ skippedLock: true });
    await c.query('SELECT pg_advisory_unlock(424242)'); await c.end();
  });
});

// ===================================================================== Module 21
describe('Module 21 – branding & theme builder', () => {
  const tokens = { primary: '#E06C37', secondary: '#0F172A', accent: '#F59E0B', background: '#F6F7FB', surface: '#FFFFFF', text: '#0F172A', muted: '#64748B', success: '#15803D', warning: '#B45309', danger: '#B91C1C', radius: 12, font: 'Poppins' };
  test('public branding works before login', async () => {
    const b = (await api().get('/api/v1/branding?target=employee').expect(200)).body;
    expect(b.company.name).toBe('Shree Deshik Infra'); expect(b.theme.tokens.primary).toBe('#E06C37');
  });
  test('only Super Admin; raster images only (no SVG)', async () => {
    await api().post('/api/v1/themes').set(as('hr')).send({ name: 'x', target: 'admin', mode: 'light', tokens }).expect(403);
    await api().post('/api/v1/branding/assets').set(as('owner')).field('kind', 'logo').attach('file', SVG, { filename: 'logo.svg', contentType: 'image/svg+xml' }).expect(400);
    X.logo = (await api().post('/api/v1/branding/assets').set(as('owner')).field('kind', 'logo').attach('file', PNG, { filename: 'logo.png', contentType: 'image/png' }).expect(201)).body;
    expect(X.logo.url).toMatch(/\/api\/v1\/branding\/assets\/\d+/);
  });
  test('contrast check blocks unreadable themes; publish archives the old one; history kept', async () => {
    expect(contrast('#FFFFFF', '#000000')).toBe(21);
    const bad = (await api().post('/api/v1/themes').set(as('owner')).send({ name: 'Monsoon', target: 'employee', mode: 'light', tokens: { ...tokens, text: '#EEEEEE' } }).expect(201)).body;
    expect(bad.checks.find((c: any) => c.label === 'Text on background').level).toBe('fail');
    await api().post(`/api/v1/themes/${bad.id}/publish`).set(as('owner')).expect(400);
    await api().put(`/api/v1/themes/${bad.id}`).set(as('owner')).send({ name: 'Monsoon', target: 'employee', mode: 'dark', tokens: { ...tokens, primary: '#1D4ED8', background: '#0B1220', surface: '#111827', text: '#F8FAFC', muted: '#94A3B8' }, logoAssetId: X.logo.id }).expect(200);
    await api().put(`/api/v1/themes/${bad.id}`).set(as('owner')).send({ name: 'Monsoon', target: 'employee', mode: 'dark', tokens, faviconAssetId: X.logo.id }).expect(400); // a logo is not a favicon
    await api().post(`/api/v1/themes/${bad.id}/publish`).set(as('owner')).expect(200);
    const b = (await api().get('/api/v1/branding?target=employee').expect(200)).body;
    expect(b.theme).toMatchObject({ name: 'Monsoon', mode: 'dark', logo: X.logo.url }); expect(b.theme.tokens.primary).toBe('#1D4ED8');
    expect((await api().get('/api/v1/branding?target=admin').expect(200)).body.theme.name).toBe('Shree Deshik – default'); // admin app unchanged
    expect((await api().get(b.theme.logo).expect(200)).headers['content-type']).toBe('image/png');
    const all = (await api().get('/api/v1/themes?target=employee').set(as('owner')).expect(200)).body;
    expect(all.map((t: any) => t.status).sort()).toEqual(['archived', 'published']);
    await api().put(`/api/v1/themes/${bad.id}`).set(as('owner')).send({ name: 'Edit live', target: 'employee', mode: 'light', tokens }).expect(400);
    const copy = (await api().post(`/api/v1/themes/${bad.id}/duplicate`).set(as('owner')).expect(201)).body; expect(copy.status).toBe('draft');
    const old = all.find((t: any) => t.status === 'archived');
    await api().post(`/api/v1/themes/${old.id}/publish`).set(as('owner')).expect(200); // roll back
    expect((await api().get('/api/v1/branding?target=employee').expect(200)).body.theme.name).toBe('Shree Deshik – default');
    expect((await api().get(`/api/v1/themes/${bad.id}/history`).set(as('owner')).expect(200)).body.map((h: any) => h.action.replace(/ \(.*\)$/, ''))).toEqual(['published', 'edited', 'created']);
  });
  test('company name & app name', async () => {
    await api().put('/api/v1/branding/company').set(as('owner')).send({ name: 'Shree Deshik Infra Pvt Ltd', tagline: 'Your Future, Our Foundation', appName: 'SDI Workforce', supportPhone: '+91 98765 43210' }).expect(200);
    expect((await api().get('/api/v1/branding').expect(200)).body.company).toMatchObject({ name: 'Shree Deshik Infra Pvt Ltd', appName: 'SDI Workforce' });
  });
});

// ===================================================================== Module 24
describe('Module 24 – reports, exports, dashboard', () => {
  test('catalogue depends on role', async () => {
    await api().get('/api/v1/reports').set(as('rahul')).expect(403);
    const acc = (await api().get('/api/v1/reports').set(as('acc')).expect(200)).body.map((r: any) => r.key);
    expect(acc).toEqual(expect.arrayContaining(['payroll_register', 'expense_report'])); expect(acc).not.toContain('gps_daily');
    const sm = (await api().get('/api/v1/reports').set(as('vikram')).expect(200)).body.map((r: any) => r.key);
    expect(sm).toEqual(expect.arrayContaining(['attendance_summary', 'gps_daily'])); expect(sm).not.toContain('payroll_register');
    await api().get(`/api/v1/reports/payroll_register?month=${today.slice(0, 7)}`).set(as('vikram')).expect(403);
  });
  test('attendance summary is team-scoped; bad parameters rejected', async () => {
    await api().get('/api/v1/reports/attendance_summary').set(as('vikram')).expect(400);
    const r = (await api().get(`/api/v1/reports/attendance_summary?month=${D.slice(0, 7)}`).set(as('vikram')).expect(200)).body;
    expect(r.rows.map((x: any) => x.full_name).sort()).toEqual(['Amit Vasava', 'Rahul Patel', 'Suresh Chauhan']);
    expect(r.columns[0]).toEqual({ key: 'code', label: 'Code' });
    await api().get(`/api/v1/reports/leave_register?from=${today}&to=${D}`).set(as('hr')).expect(400);
  });
  test('CSV is formula-safe; Excel opens with a header row; PDF is a PDF; exports are audited', async () => {
    await pg.query(`UPDATE employees SET full_name='=HYPERLINK("http://x","click")' WHERE id=$1`, [E.amit]);
    const csv = (await api().get(`/api/v1/reports/attendance_summary?month=${D.slice(0, 7)}&format=csv`).set(as('hr')).expect(200)).text;
    expect(csv).toContain(`"'=HYPERLINK(""http://x"",""click"")"`); expect(csv).not.toMatch(/,=HYPERLINK/);
    const x = await api().get(`/api/v1/reports/gps_daily?date=${today}&format=xlsx`).set(as('hr')).buffer(true).parse((res, cb) => { const b: Buffer[] = []; res.on('data', (c: Buffer) => b.push(c)); res.on('end', () => cb(null, Buffer.concat(b))); }).expect(200);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.body);
    expect(wb.worksheets[0].getRow(5).getCell(2).value).toBe('Employee'); expect(wb.worksheets[0].rowCount).toBe(8);
    const p = await api().get(`/api/v1/reports/asset_register?format=pdf`).set(as('hr')).buffer(true).parse((res, cb) => { const b: Buffer[] = []; res.on('data', (c: Buffer) => b.push(c)); res.on('end', () => cb(null, Buffer.concat(b))); }).expect(200);
    expect(p.body.subarray(0, 4).toString()).toBe('%PDF');
    const a = (await pg.query(`SELECT after_data FROM audit_logs WHERE action='report_exported' ORDER BY id`)).rows.map((r: any) => r.after_data.format);
    expect(a).toEqual(['csv', 'xlsx', 'pdf']);
  });
  test('every report exports in every format (Super Admin)', async () => {
    const cat = (await api().get('/api/v1/reports').set(as('owner')).expect(200)).body;
    expect(cat.length).toBe(10);
    const bin = (res: any, cb: any) => { const b: Buffer[] = []; res.on('data', (c: Buffer) => b.push(c)); res.on('end', () => cb(null, Buffer.concat(b))); };
    for (const r of cat) for (const f of ['csv', 'xlsx', 'pdf']) {
      const q = `month=${D.slice(0, 7)}&from=${addDays(today, -30)}&to=${today}&date=${today}&format=${f}`;
      const res = await api().get(`/api/v1/reports/${r.key}?${q}`).set(as('owner')).buffer(true).parse(bin);
      expect([r.key, f, res.status]).toEqual([r.key, f, 200]);
      if (f === 'xlsx') expect(res.body.subarray(0, 2).toString()).toBe('PK');
      if (f === 'pdf') expect(res.body.subarray(0, 4).toString()).toBe('%PDF');
    }
  });
  test('dashboard: weekly off / holiday is not counted as absent', async () => {
    const before = (await api().get('/api/v1/dashboard/summary').set(as('owner')).expect(200)).body;
    expect(before.present + before.onLeave + before.offToday + before.absent).toBe(before.total);
    const h = (await pg.query(`INSERT INTO holidays (holiday_date, name) VALUES ($1,'Dashboard test holiday') ON CONFLICT DO NOTHING RETURNING id`, [today])).rows[0];
    try {
      const d = (await api().get('/api/v1/dashboard/summary').set(as('owner')).expect(200)).body;
      expect(d.absent).toBe(0); // everyone not present and not on leave is on holiday today
      expect(d.offToday).toBe(d.total - d.present - d.onLeave);
    } finally { if (h) await pg.query('DELETE FROM holidays WHERE id=$1', [h.id]); }
  });
  test('dashboard shows live GPS and what is waiting for me', async () => {
    const s = (await api().get('/api/v1/dashboard/summary').set(as('vikram')).expect(200)).body;
    expect(s.gps).toEqual({ sessions: 0, live: 0 }); // every session in this test has ended (punch-out, consent withdrawn, maximum duration)
    await pg.query(`DELETE FROM attendance_records WHERE employee_id=$1 AND work_date=$2`, [E.vikram, today]);
    await api().post('/api/v1/attendance/punch-in').set(as('vikram')).send({ ...SITE, accuracyM: 8 }).expect(200);
    await api().post('/api/v1/gps/points').set(as('vikram')).send({ points: [{ recordedAt: new Date().toISOString(), ...off(5), accuracyM: 6 }] }).expect(200);
    expect((await api().get('/api/v1/dashboard/summary').set(as('owner')).expect(200)).body.gps).toEqual({ sessions: 1, live: 1 }); // owner sees everyone
    expect(s.approvals).toMatchObject({ tasks: 0, exits: 0 });
    expect((await api().get('/api/v1/dashboard/summary').set(as('owner')).expect(200)).body.approvals).toHaveProperty('recoveries');
  });
});
