import { Body, Controller, ForbiddenException, Get, Post } from '@nestjs/common';
import fs from 'node:fs';
import path from 'node:path';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { config } from '../core/config';
import { AuthUser, Perm, Public, User } from '../core/auth';
import { pick } from '../core/validate';

/**
 * Updates without manual work:
 *  • the server's auto-update script (deployment/auto-update.sh, run nightly by cron and every 5 min for "Update now") pulls the new code,
 *    rebuilds, health-checks (rolls back on failure), then places the newest APK + app-version.json in storage/public;
 *  • the mobile app reads /public/app-version and offers "Update" (or forces it when the admin marks the update as required).
 */
@Controller()
export class UpdatesController {
  constructor(private db: Db, private audit: Audit) {}
  private read(file: string) { try { return JSON.parse(fs.readFileSync(path.join(config.storageDir, file), 'utf8')); } catch { return null; } }

  @Public() @Get('public/app-version') async appVersion() {
    const v = this.read('public/app-version.json');
    const s = (await this.db.one(`SELECT value FROM system_settings WHERE key='app_update'`))?.value ?? {};
    if (!v?.build) return { available: false };
    return { available: true, build: Number(v.build), version: v.version ?? `1.1.${v.build}`, notes: s.notes ?? v.notes ?? '', apk_url: '/download/SDI-Employee.apk', published_at: v.published_at ?? null,
      min_build: Number(s.min_build ?? 0), mandatory: s.force_latest === true || Number(s.min_build ?? 0) > 0 };
  }

  @Perm('settings.manage') @Get('updates/status') status() {
    return { server: this.read('server-version.json'), app: this.read('public/app-version.json'), last_run: this.read('update-log.json'), update_requested: fs.existsSync(path.join(config.storageDir, '.update-now')) };
  }

  /** "Update now" (Super Admin): the host script picks this up within ~5 minutes. */
  @Post('updates/request') async request(@User() u: AuthUser) {
    if (u.role !== 'super_admin') throw new ForbiddenException('Only the Super Admin can update the server');
    fs.writeFileSync(path.join(config.storageDir, '.update-now'), JSON.stringify({ by: u.email, at: new Date().toISOString() }));
    await this.audit.log(u, 'server.update_requested', 'system', null); return { ok: true, message: 'Update will start within 5 minutes. The app keeps working; it restarts for a few seconds.' };
  }

  /** Make the newest app version mandatory (older apps must update before use) and set "what's new" text. */
  @Perm('settings.manage') @Post('updates/app-policy') async policy(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { force_latest: 'bool', min_build: { type: 'int', min: 0 }, notes: 'text' });
    const cur = (await this.db.one(`SELECT value FROM system_settings WHERE key='app_update'`))?.value ?? {};
    const next = { ...cur, ...Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined)) };
    if (next.force_latest) { const v = this.read('public/app-version.json'); if (v?.build) next.min_build = Number(v.build); }
    await this.db.q(`INSERT INTO system_settings(key, value, updated_by) VALUES ('app_update', $1, $2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_by=EXCLUDED.updated_by, updated_at=now()`, [JSON.stringify(next), u.userId]);
    await this.audit.log(u, 'update', 'system_settings', 'app_update', cur, next); return next;
  }
}
