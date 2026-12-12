import { Body, Controller, ForbiddenException, Get, Param, Post, Query, Req } from '@nestjs/common';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { ErrorTracker } from '../core/errors';
import { AuthUser, Perm, User } from '../core/auth';
import { idParam } from '../core/validate';

/** Administration → System Errors: list, mark fixed, test alert; the website reports its own crashes here too. */
@Controller('system/errors')
export class SystemErrorsController {
  constructor(private db: Db, private audit: Audit, private tracker: ErrorTracker) {}

  @Perm('settings.manage') @Get() async list(@Query('status') status?: string) {
    const where = status === 'resolved' ? 'e.resolved_at IS NOT NULL' : status === 'all' ? 'true' : 'e.resolved_at IS NULL';
    const rows = await this.db.q(`SELECT e.id, e.source, e.method, e.path, e.message, e.stack, e.count, e.first_at, e.last_at, e.resolved_at, e.app_build,
        u.email AS last_user, rb.email AS resolved_by
      FROM error_log e LEFT JOIN users u ON u.id = e.user_id LEFT JOIN users rb ON rb.id = e.resolved_by
      WHERE ${where} ORDER BY e.last_at DESC LIMIT 300`);
    const s = await this.db.one(`SELECT count(*) FILTER (WHERE resolved_at IS NULL)::int open, count(*) FILTER (WHERE resolved_at IS NULL AND last_at > now() - interval '24 hours')::int today FROM error_log`);
    return { rows, open: s?.open ?? 0, today: s?.today ?? 0 };
  }

  @Perm('settings.manage') @Post(':id/resolve') async resolve(@Param('id') id: string, @User() u: AuthUser) {
    const n = idParam(id);
    await this.db.q('UPDATE error_log SET resolved_at = now(), resolved_by = $2 WHERE id = $1 AND resolved_at IS NULL', [n, u.userId]);
    await this.audit.log(u, 'error.resolve', 'error_log', n);
    return { ok: true };
  }

  @Perm('settings.manage') @Post('resolve-all') async resolveAll(@User() u: AuthUser) {
    const r = await this.db.q('UPDATE error_log SET resolved_at = now(), resolved_by = $1 WHERE resolved_at IS NULL RETURNING id', [u.userId]);
    await this.audit.log(u, 'error.resolve_all', 'error_log', null, null, { count: r.length });
    return { ok: true, count: r.length };
  }

  /** Super Admin: create a test error to check that alerts reach the phone / website. */
  @Post('test') async test(@User() u: AuthUser) {
    if (u.role !== 'super_admin') throw new ForbiddenException('Only the Super Admin can send a test error');
    throw new Error('Test error – pressed by the Super Admin to check alerts');
  }

  /** Any logged-in user's website reports a crash it hit (message + stack only, masked on save). */
  @Post('client') async client(@Body() b: any, @User() u: AuthUser, @Req() req: any) {
    const message = typeof b?.message === 'string' ? b.message.slice(0, 500) : '';
    if (!message) return { ok: false };
    const recent = await this.db.one<{ n: number }>(`SELECT count(*)::int n FROM error_log WHERE source = 'web' AND last_at > now() - interval '1 hour'`);
    if ((recent?.n ?? 0) > 200) return { ok: false };
    await this.tracker.record({ source: 'web', message, stack: typeof b?.stack === 'string' ? b.stack.slice(0, 4000) : null, method: 'PAGE', path: typeof b?.page === 'string' ? b.page.slice(0, 200) : null, userId: u.userId, appBuild: Number(req?.headers?.['x-app-build']) || null });
    return { ok: true };
  }
}
