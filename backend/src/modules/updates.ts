import { BadRequestException, Body, Controller, ForbiddenException, Get, Post, Req } from '@nestjs/common';
import fs from 'node:fs';
import path from 'node:path';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { config } from '../core/config';
import { AuthUser, Perm, Public, User, loadUser, optionalUser } from '../core/auth';
import { APP_RELEASES, DIVISIONS, isAdminUser, neededBuild } from '../core/app-releases';
import { pick } from '../core/validate';

/**
 * Updates without manual work:
 *  • the server's auto-update script (deployment/auto-update.sh, run nightly by cron and every 5 min for "Update now") pulls the new code,
 *    rebuilds, health-checks (rolls back on failure), then places the newest APK + app-version.json in storage/public;
 *  • the mobile app reads /public/app-version. Only people of the divisions that changed (core/app-releases.ts) get the update, and must take it;
 *    nobody else is asked, their app keeps working. The admin can also send the newest version to divisions, or to everyone, by hand.
 */
/** Version names: builds up to 110 were 1.1.<build>; from build 111 the owner asked for 1.2.1, 1.2.2 … (1.2.99 → 1.3.1).
 *  The build number itself (GitHub run number) stays the one that decides "newer", so phones keep updating correctly. */
export const VER_BASE = 110;
export function verName(build: number) { if (!build || build <= VER_BASE) return `1.1.${build}`; const i = build - VER_BASE - 1; return `1.${2 + Math.floor(i / 99)}.${(i % 99) + 1}`; }

@Controller()
export class UpdatesController {
  constructor(private db: Db, private audit: Audit) {}
  private read(file: string) { try { return JSON.parse(fs.readFileSync(path.join(config.storageDir, file), 'utf8')); } catch { return null; } }

  @Public() @Get('public/app-version') async appVersion(@Req() req: any) {
    const v = this.read('public/app-version.json');
    const s = (await this.db.one(`SELECT value FROM system_settings WHERE key='app_update'`))?.value ?? {};
    if (!v?.build) return { available: false };
    const latest = Number(v.build), have = Number(req.headers['x-app-build']) || 0; let min = Number(s.min_build ?? 0), available = true;
    // a phone (it sends its own build): is there anything this person needs? Admins also see an update that nobody must take.
    if (have) { const u = await optionalUser(this.db, req); if (u) min = Math.max(min, neededBuild(u, latest, s.sent)); available = have < min || (!!u && isAdminUser(u)); }
    return { available, build: latest, version: v.version ?? verName(Number(v.build)), notes: s.notes ?? v.notes ?? '', apk_url: '/download/SDI-Employee.apk', published_at: v.published_at ?? null,
      min_build: min, mandatory: s.force_latest === true || min > 0 };
  }

  /** Website / server version in the same form as the phone app ("1.1.42"): the build number of the GitHub build made from the running commit. */
  private static builds = new Map<string, number | null>();
  private async serverVersion() {
    const v = this.read('server-version.json'); if (!v?.commit) return v;
    if (v.build) return { ...v, version: v.version ?? verName(Number(v.build)) };
    let n = UpdatesController.builds.get(v.commit);
    if (n === undefined) {
      const repo = process.env.UPDATE_REPO || 'alextiwari/shree-deshik-hrms';
      const get = async (u: string) => { const r = await fetch(`https://api.github.com/repos/${repo}/${u}`, { headers: { 'User-Agent': 'sdi-hrms', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(6000) }); if (!r.ok) throw new Error(String(r.status)); return r.json() as any; };
      try { const c = await get(`commits/${v.commit}`); const runs = await get(`actions/runs?head_sha=${c.sha}&per_page=5`); n = runs.workflow_runs?.map((x: any) => x.run_number).sort((a: number, b: number) => b - a)[0] ?? null; }
      catch { n = null; }
      if (n != null) UpdatesController.builds.set(v.commit, n);   // failures are retried next time
    }
    return n ? { ...v, build: n, version: verName(n) } : v;
  }
  @Public() @Get('public/server-version') async publicServer() { const v = await this.serverVersion(); return { version: v?.version ?? null, build: v?.build ?? null, commit: v?.commit ?? null, updated_at: v?.updated_at ?? null }; }

  @Perm('settings.manage') @Get('updates/status') async status() {
    const server = await this.serverVersion(); const app = this.read('public/app-version.json');
    return { server, app, same: !!(server?.build && app?.build && Number(server.build) === Number(app.build)), last_run: this.read('update-log.json'), divisions: await this.divisions(Number(app?.build ?? 0)), update_requested: fs.existsSync(path.join(config.storageDir, '.update-now')) };
  }

  /** Per division: the version its people must have, how many people use the app there and how many phones are still older. */
  private async divisions(latest: number) {
    const s = (await this.db.one(`SELECT value FROM system_settings WHERE key='app_update'`))?.value ?? {}; const min = Number(s.min_build ?? 0);
    const rows = await this.db.q(`SELECT id, last_app_build FROM users WHERE is_active AND last_app_build IS NOT NULL`); const users: { u: AuthUser; build: number }[] = [];
    for (const r of rows) { const u = await loadUser(this.db, r.id); if (u) users.push({ u, build: Number(r.last_app_build) }); }
    return Object.entries(DIVISIONS).map(([key, d]) => {
      const need = Math.max(min, ...[...APP_RELEASES, ...(s.sent ?? [])].filter((r: any) => r.build <= latest && r.divisions.includes(key)).map((r: any) => Number(r.build)), 0); const mine = users.filter(x => d.has(x.u));
      return { key, name: d.name, build: need || null, version: need ? verName(need) : null, phones: mine.length, older: mine.filter(x => x.build < need).length };
    });
  }

  /** Send the newest app to chosen divisions: only their people get the popup and must update. [] = take back what was sent by hand. */
  @Perm('settings.manage') @Post('updates/send') async sendTo(@Body() b: any, @User() u: AuthUser) {
    const list = b?.divisions; if (!Array.isArray(list) || list.some((x: any) => typeof x !== 'string' || !Object.keys(DIVISIONS).includes(x))) throw new BadRequestException('Choose the divisions');
    const { notes } = pick(b, { notes: 'text' }); const v = this.read('public/app-version.json'); if (!v?.build) throw new BadRequestException('There is no app on the server yet');
    const cur = (await this.db.one(`SELECT value FROM system_settings WHERE key='app_update'`))?.value ?? {}; const build = Number(v.build);
    const sent = list.length ? [...(cur.sent ?? []).filter((r: any) => !(r.build === build && r.divisions.every((d: string) => list.includes(d)))), { build, divisions: [...new Set(list)] }].slice(-50) : [];
    const next = { ...cur, sent, ...(notes !== undefined && { notes }) };
    await this.db.q(`INSERT INTO system_settings(key, value, updated_by) VALUES ('app_update', $1, $2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_by=EXCLUDED.updated_by, updated_at=now()`, [JSON.stringify(next), u.userId]);
    await this.audit.log(u, 'update', 'system_settings', 'app_update', cur, next); return { sent };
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
