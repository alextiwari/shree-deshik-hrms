import { BadRequestException, Body, Controller, Delete, OnModuleInit, Get, NotFoundException, Param, Patch, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../core/config';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Files } from '../core/files';
import { Live } from '../core/notify';
import { AuthUser, Perm, Public, User, can, requireEmployee } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { AUDIO_EVENTS, buildCacheManifest, wavDurationSec } from '@sdi/audio-studio';
import { planReminders, resolveClip } from '@sdi/notification-engine';
import { validatePalette, toCssVars, SHREE_DESHIK_LIGHT, SHREE_DESHIK_DARK } from '@sdi/theme-builder';
import { Calc, istDate } from './calc';

@Controller()
export class StudioController implements OnModuleInit {
  constructor(private db: Db, private audit: Audit, private files: Files, private calc: Calc, private live: Live) {}

  /** Fresh installs had no sounds at all (they came only with demo data), so nothing played. Create the built-in tones once. */
  async onModuleInit() {
    try {
      const dir = path.join(__dirname, '../../assets/tones');
      const titles: Record<string, string> = { good_morning: 'Morning bells', good_afternoon: 'Afternoon marimba', attendance_success: 'Punch-in ta-da', checkout_thanks: 'Check-out harp', attendance_reminder: 'Reminder xylophone',
        late_alert: 'Late beeps', missing_attendance: 'Missing attendance buzz', break_alert: 'Break wood blocks', duty_ending: 'Duty ending chime', custom_ringtone: 'Classic ring', announcement: 'Ding-dong' };
      const saveTone = async (ev: string) => {
        const f = path.join(dir, `${ev}.wav`); if (!fs.existsSync(f)) return null;
        const buf = fs.readFileSync(f); fs.mkdirSync(path.join(config.storageDir, 'builtin'), { recursive: true });
        const name = `builtin/${crypto.randomUUID()}.wav`; fs.writeFileSync(path.join(config.storageDir, name), buf);
        const fid = (await this.db.one(`INSERT INTO files(original_name, stored_name, mime_type, size_bytes, sha256, purpose) VALUES ($1,$2,'audio/wav',$3,$4,'audio') RETURNING id`, [`${titles[ev]}.wav`, name, buf.length, crypto.createHash('sha256').update(buf).digest('hex')])).id;
        return { fid, dur: wavDurationSec(new Uint8Array(buf)) };
      };
      // v2: every event gets its own, clearly different tone (v1 tones were near-identical short beeps)
      const done = await this.db.one(`SELECT 1 FROM system_settings WHERE key='builtin_tones_v2'`);
      if (!done) {
        for (const ev of Object.keys(titles)) {
          if (!AUDIO_EVENTS.includes(ev as any)) continue;
          const t = await saveTone(ev); if (!t) continue;
          const old = await this.db.one(`SELECT c.id FROM audio_clips c WHERE c.category=$1 AND c.license_note='Built-in tone' ORDER BY c.id LIMIT 1`, [ev]);
          let clip = old?.id;
          if (clip) await this.db.q(`UPDATE audio_clips SET file_id=$2, title=$3, duration_sec=$4 WHERE id=$1`, [clip, t.fid, titles[ev], t.dur]);
          else clip = (await this.db.one(`INSERT INTO audio_clips(file_id, title, category, source, license_note, duration_sec) VALUES ($1,$2,$3,'company_recording','Built-in tone',$4) RETURNING id`, [t.fid, titles[ev], ev, t.dur])).id;
          // events still on "system default" (no company sound) get the new built-in one; company-uploaded choices are kept
          await this.db.q(`INSERT INTO audio_assignments(event_key, clip_id, scope) SELECT $1,$2,'company' WHERE NOT EXISTS (SELECT 1 FROM audio_assignments WHERE event_key=$1 AND scope='company')`, [ev, clip]);
        }
        await this.db.q(`INSERT INTO system_settings(key, value) VALUES ('builtin_tones_v2', '{"done": true}') ON CONFLICT (key) DO NOTHING`);
      }
    } catch (e) { console.warn('built-in sounds not created:', (e as Error).message); }
  }

  // ---------------- Audio studio (Modules 19, 20)
  @Perm('audio.manage') @Get('audio/clips') clips() { return this.db.q(`SELECT a.*, f.mime_type, f.size_bytes, e.employee_code owner_code FROM audio_clips a JOIN files f ON f.id=a.file_id LEFT JOIN employees e ON e.id=a.owner_employee_id ORDER BY a.id DESC`); }
  @Perm('audio.manage') @Post('audio/clips') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 << 20 } }))
  async upload(@UploadedFile() file: any, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { title: { type: 'string', required: true }, category: { type: 'string', required: true, enum: AUDIO_EVENTS }, source: { type: 'string', required: true, enum: ['company_upload', 'company_recording', 'licensed_library'] }, license_note: 'text', duration_sec: 'number' });
    if (d.source !== 'company_recording' && !d.license_note) throw new BadRequestException('Licence / source note is required for uploaded audio (use licensed audio only)');
    const f = await this.files.save(file, 'audio', null, u);
    const dur = d.duration_sec ?? wavDurationSec(new Uint8Array(file.buffer));
    const r = (await this.db.q(`INSERT INTO audio_clips(file_id, title, category, source, license_note, duration_sec, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [f.id, d.title, d.category, d.source, d.license_note ?? null, dur, u.userId]))[0];
    await this.audit.log(u, 'create', 'audio_clips', r.id, null, r); return r;
  }
  @Perm('audio.manage') @Patch('audio/clips/:id') async updClip(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { title: 'string', status: { type: 'string', enum: ['pending_review', 'active', 'inactive'] }, category: { type: 'string', enum: AUDIO_EVENTS } }, true);
    const r = await this.db.one(`UPDATE audio_clips SET title=COALESCE($2,title), status=COALESCE($3,status), category=COALESCE($4,category) WHERE id=$1 RETURNING *`, [idParam(id), d.title ?? null, d.status ?? null, d.category ?? null]);
    if (!r) throw new NotFoundException(); await this.audit.log(u, 'update', 'audio_clips', r.id, null, d); return r;
  }
  @Perm('audio.manage') @Get('audio/assignments') assignments() { return this.db.q(`SELECT a.*, c.title clip_title, d.name department_name, g.name designation_name FROM audio_assignments a JOIN audio_clips c ON c.id=a.clip_id LEFT JOIN departments d ON d.id=a.department_id LEFT JOIN designations g ON g.id=a.designation_id ORDER BY a.event_key`); }
  @Perm('audio.manage') @Post('audio/assignments') async assign(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { event_key: { type: 'string', required: true, enum: AUDIO_EVENTS }, clip_id: { type: 'int', required: true }, scope: { type: 'string', enum: ['company', 'department', 'designation'] }, department_id: 'int', designation_id: 'int' });
    const clip = await this.db.one(`SELECT * FROM audio_clips WHERE id=$1 AND status='active' AND owner_employee_id IS NULL`, [d.clip_id]); if (!clip) throw new BadRequestException('Clip must be an active company clip');
    await this.db.q(`DELETE FROM audio_assignments WHERE event_key=$1 AND scope=$2 AND COALESCE(department_id,0)=COALESCE($3,0) AND COALESCE(designation_id,0)=COALESCE($4,0)`, [d.event_key, d.scope ?? 'company', d.department_id ?? null, d.designation_id ?? null]);
    const r = (await this.db.q(`INSERT INTO audio_assignments(event_key, clip_id, scope, department_id, designation_id) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [d.event_key, d.clip_id, d.scope ?? 'company', d.department_id ?? null, d.designation_id ?? null]))[0];
    await this.audit.log(u, 'assign', 'audio_assignments', r.id, null, r); return r;
  }
  @Perm('audio.manage') @Delete('audio/assignments/:id') async unassign(@Param('id') id: string, @User() u: AuthUser) { await this.db.q('DELETE FROM audio_assignments WHERE id=$1', [idParam(id)]); await this.audit.log(u, 'delete', 'audio_assignments', id); return { ok: true }; }

  /** Employee: library visible to them + their own uploads + resolved sound per event. */
  @Get('me/audio') async myAudio(@User() u: AuthUser) {
    const eid = requireEmployee(u); const e = await this.db.one('SELECT department_id, designation_id FROM employees WHERE id=$1', [eid]);
    const library = await this.db.q(`SELECT a.id, a.title, a.category, a.source, a.duration_sec, a.file_id, a.owner_employee_id, f.sha256, f.size_bytes, a.status FROM audio_clips a JOIN files f ON f.id=a.file_id WHERE (a.owner_employee_id IS NULL AND a.status='active') OR a.owner_employee_id=$1 ORDER BY a.category, a.id`, [eid]);
    const prefs = await this.db.q('SELECT * FROM employee_audio_prefs WHERE employee_id=$1', [eid]);
    const asg = await this.db.q('SELECT * FROM audio_assignments');
    const events = AUDIO_EVENTS.filter(x => x !== 'announcement').map(ev => ({ event_key: ev, ...resolveClip(ev, prefs.find(p => p.event_key === ev), asg, e) }));
    return { library, events, manifest: buildCacheManifest(library.filter(l => l.status === 'active').map(l => ({ id: l.id, category: l.category, sha256: l.sha256, size_bytes: l.size_bytes, status: 'active', url: `/api/files/${l.file_id}` }))),
      note: 'Sounds play through Android/iOS notification channels. The operating system, Do-Not-Disturb and battery settings may delay or silence them; playback is not guaranteed.' };
  }
  @Post('me/audio/prefs') async setPref(@Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u); const d = pick(b, { event_key: { type: 'string', required: true, enum: AUDIO_EVENTS }, clip_id: 'int', enabled: 'bool' });
    if (d.clip_id) { const ok = await this.db.one(`SELECT 1 FROM audio_clips WHERE id=$1 AND status='active' AND (owner_employee_id IS NULL OR owner_employee_id=$2)`, [d.clip_id, eid]); if (!ok) throw new BadRequestException('Clip not available'); }
    await this.db.q(`INSERT INTO employee_audio_prefs(employee_id, event_key, clip_id, enabled) VALUES ($1,$2,$3,$4) ON CONFLICT (employee_id, event_key) DO UPDATE SET clip_id=EXCLUDED.clip_id, enabled=EXCLUDED.enabled`, [eid, d.event_key, d.clip_id ?? null, d.enabled ?? true]);
    return { ok: true };
  }
  @Post('me/audio/clips') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 << 20 } }))
  async myUpload(@UploadedFile() file: any, @Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u); const d = pick(b, { title: { type: 'string', required: true }, category: { type: 'string', required: true, enum: AUDIO_EVENTS }, source: { type: 'string', enum: ['employee_upload', 'employee_recording'] }, duration_sec: 'number' });
    const f = await this.files.save(file, 'audio', eid, u);
    // personal clips are usable only by the owner; active immediately (company can deactivate)
    return (await this.db.q(`INSERT INTO audio_clips(file_id, title, category, source, owner_employee_id, duration_sec, status, created_by) VALUES ($1,$2,$3,$4,$5,$6,'active',$7) RETURNING *`, [f.id, d.title, d.category, d.source ?? 'employee_upload', eid, d.duration_sec ?? wavDurationSec(new Uint8Array(file.buffer)), u.userId]))[0];
  }
  /** Today's smart reminder plan, from the employee's own shift, leave and attendance. Client schedules local notifications from this. */
  @Get('me/reminders/today') async reminders(@User() u: AuthUser) {
    const eid = requireEmployee(u); const date = istDate();
    const ev = await this.calc.evaluate(eid, date, date); const d = ev.days[0];
    const rules = await this.db.q('SELECT * FROM reminder_rules');
    const plan = planReminders(rules.map(r => ({ ...r, fixed_time: r.fixed_time?.slice(0, 5) })), { date, shift_start: ev.shift?.start_time ?? null, shift_end: ev.shift?.end_time ?? null, on_leave: !!(d.leave && d.leave.fraction >= 1) || d.status === 'on_leave', is_holiday: d.status === 'holiday', is_weekly_off: d.status === 'weekly_off', punched_in: !!d.punch_in_at, punched_out: !!d.punch_out_at });
    return { date, shift: ev.shift, plan, guarantee: false };
  }

  // ---------------- Branding & themes (Module 21)
  @Public() @Get('public/branding') async branding() {
    const b = await this.db.one('SELECT company_name, tagline, logo_file_id, favicon_file_id, updated_at FROM branding WHERE id=1');
    const admin = await this.db.one('SELECT id, name, light, dark, default_mode FROM themes WHERE is_active_admin');
    const emp = await this.db.one('SELECT id, name, light, dark, default_mode FROM themes WHERE is_active_employee');
    const fallback = { id: 0, name: 'Shree Deshik (built-in)', light: SHREE_DESHIK_LIGHT, dark: SHREE_DESHIK_DARK, default_mode: 'light' };
    return { ...b, logo_url: b?.logo_file_id ? `/api/files/${b.logo_file_id}` : null, favicon_url: b?.favicon_file_id ? `/api/files/${b.favicon_file_id}` : null, admin_theme: admin ?? fallback, employee_theme: emp ?? admin ?? fallback };
  }
  @Perm('branding.manage') @Patch('branding') async setBranding(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { company_name: { type: 'string', maxLen: 120 }, tagline: { type: 'string', maxLen: 160 } }, true);
    const before = await this.db.one('SELECT * FROM branding WHERE id=1');
    await this.db.q('INSERT INTO branding_history(snapshot, changed_by) VALUES ($1,$2)', [JSON.stringify(before), u.userId]);
    const r = await this.db.one('UPDATE branding SET company_name=COALESCE($1,company_name), tagline=COALESCE($2,tagline), updated_by=$3, updated_at=now() WHERE id=1 RETURNING *', [d.company_name ?? null, d.tagline ?? null, u.userId]);
    await this.audit.log(u, 'update', 'branding', 1, before, r); this.live.emit('dashboard', 'branding', {}); return r;
  }
  @Perm('branding.manage') @Post('branding/:kind') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 << 20 } }))
  async uploadBrand(@Param('kind') kind: string, @UploadedFile() file: any, @User() u: AuthUser) {
    if (!['logo', 'favicon'].includes(kind)) throw new BadRequestException('kind must be logo or favicon');
    const f = await this.files.save(file, kind as any, null, u); const before = await this.db.one('SELECT * FROM branding WHERE id=1');
    await this.db.q('INSERT INTO branding_history(snapshot, changed_by) VALUES ($1,$2)', [JSON.stringify(before), u.userId]);
    await this.db.q(`UPDATE branding SET ${kind}_file_id=$1, updated_by=$2, updated_at=now() WHERE id=1`, [f.id, u.userId]);
    await this.audit.log(u, `upload_${kind}`, 'branding', 1, before, { file_id: f.id }); this.live.emit('dashboard', 'branding', {}); return { ...f, url: `/api/files/${f.id}` };
  }
  @Perm('branding.manage') @Get('branding/history') history() { return this.db.q('SELECT h.*, u.email FROM branding_history h LEFT JOIN users u ON u.id=h.changed_by ORDER BY id DESC LIMIT 50'); }
  @Perm('branding.manage') @Get('themes') themes() { return this.db.q('SELECT * FROM themes ORDER BY id'); }
  @Perm('branding.manage') @Post('themes/validate') validate(@Body() b: any) { return { light: validatePalette(b?.light), dark: validatePalette(b?.dark), css_preview: b?.light && validatePalette(b.light).errors.length === 0 ? toCssVars(b.light) : null }; }
  @Perm('branding.manage') @Post('themes') async createTheme(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { name: { type: 'string', required: true }, target: { type: 'string', enum: ['admin', 'employee', 'both'] }, light: { type: 'json', required: true }, dark: { type: 'json', required: true }, default_mode: { type: 'string', enum: ['light', 'dark', 'system'] } });
    for (const k of ['light', 'dark']) { const v = validatePalette(JSON.parse(d[k])); if (v.errors.length) throw new BadRequestException({ message: `${k} palette invalid`, errors: v.errors }); }
    const r = (await this.db.q('INSERT INTO themes(name, target, light, dark, default_mode, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [d.name, d.target ?? 'both', d.light, d.dark, d.default_mode ?? 'light', u.userId]))[0];
    await this.audit.log(u, 'create', 'themes', r.id, null, r); return r;
  }
  @Perm('branding.manage') @Patch('themes/:id') async updTheme(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { name: 'string', target: { type: 'string', enum: ['admin', 'employee', 'both'] }, light: 'json', dark: 'json', default_mode: { type: 'string', enum: ['light', 'dark', 'system'] } }, true);
    for (const k of ['light', 'dark']) if (d[k]) { const v = validatePalette(JSON.parse(d[k])); if (v.errors.length) throw new BadRequestException({ message: `${k} palette invalid`, errors: v.errors }); }
    const before = await this.db.one('SELECT * FROM themes WHERE id=$1', [idParam(id)]); if (!before) throw new NotFoundException();
    const r = await this.db.one('UPDATE themes SET name=COALESCE($2,name), target=COALESCE($3,target), light=COALESCE($4,light), dark=COALESCE($5,dark), default_mode=COALESCE($6,default_mode), updated_at=now() WHERE id=$1 RETURNING *', [before.id, d.name ?? null, d.target ?? null, d.light ?? null, d.dark ?? null, d.default_mode ?? null]);
    await this.audit.log(u, 'update', 'themes', r.id, before, r); this.live.emit('dashboard', 'branding', {}); return r;
  }
  @Perm('branding.manage') @Post('themes/:id/activate') async activate(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { for: { type: 'string', required: true, enum: ['admin', 'employee', 'both'] } });
    return this.db.tx(async c => {
      const t = (await c.query('SELECT * FROM themes WHERE id=$1', [idParam(id)])).rows[0]; if (!t) throw new NotFoundException();
      if (d.for !== 'employee') { await c.query('UPDATE themes SET is_active_admin=false WHERE is_active_admin'); await c.query('UPDATE themes SET is_active_admin=true WHERE id=$1', [t.id]); }
      if (d.for !== 'admin') { await c.query('UPDATE themes SET is_active_employee=false WHERE is_active_employee'); await c.query('UPDATE themes SET is_active_employee=true WHERE id=$1', [t.id]); }
      await this.audit.log(u, 'activate', 'themes', t.id, null, d, c); this.live.emit('dashboard', 'branding', {}); return { ok: true };
    });
  }
  @Perm('branding.manage') @Delete('themes/:id') async delTheme(@Param('id') id: string, @User() u: AuthUser) {
    const t = await this.db.one('SELECT * FROM themes WHERE id=$1', [idParam(id)]); if (!t) throw new NotFoundException();
    if (t.is_active_admin || t.is_active_employee) throw new BadRequestException('Activate another theme before deleting this one');
    await this.db.q('DELETE FROM themes WHERE id=$1', [t.id]); await this.audit.log(u, 'delete', 'themes', t.id, t, null); return { ok: true };
  }
}
