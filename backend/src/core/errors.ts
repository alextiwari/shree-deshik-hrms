import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Injectable, Logger } from '@nestjs/common';
import crypto from 'node:crypto';
import { Db } from './db';
import { Notify } from './notify';
import { redact } from './redact';

export interface ErrorReport { source: 'api' | 'web' | 'process'; message: string; stack?: string | null; method?: string | null; path?: string | null; userId?: number | null; appBuild?: number | null }

/** /api/employees/12/docs?x=1 → /api/employees/:id/docs (so the same error on different records is one entry). */
export function normPath(p?: string | null): string | null {
  if (!p) return null;
  return String(p).split('?')[0].replace(/\/\d+(?=\/|$)/g, '/:id').replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}(?=\/|$)/gi, '/:uuid').slice(0, 200);
}

/**
 * Keeps every unexpected error in `error_log` (grouped, personal data masked) and alerts the Super Admin / Admin
 * at most once per hour per error. Never throws – a failure here must not break the request that already failed.
 */
@Injectable()
export class ErrorTracker {
  private log = new Logger('Errors');
  constructor(private db: Db, private notify: Notify) {}

  async record(r: ErrorReport): Promise<void> {
    try {
      const message = redact(String(r.message || 'Unknown error')).slice(0, 500);
      const stack = r.stack ? redact(String(r.stack)).slice(0, 4000) : null;
      const path = normPath(r.path);
      // Same place + same kind of message = same error (numbers removed so ids / amounts do not split it)
      const where = (stack ?? '').split('\n').slice(1).find(l => !l.includes('node_modules') && !l.includes('node:')) ?? '';
      const fp = crypto.createHash('sha1').update([r.source, r.method ?? '', path ?? '', message.replace(/\d+/g, '#'), where.replace(/:\d+:\d+\)?$/, '')].join('|')).digest('hex');
      const row = await this.db.one<{ id: number; count: number; alert: boolean }>(
        `INSERT INTO error_log(fingerprint, source, method, path, message, stack, user_id, app_build) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (fingerprint) DO UPDATE SET count = error_log.count + 1, last_at = now(), message = EXCLUDED.message, stack = COALESCE(EXCLUDED.stack, error_log.stack),
           user_id = COALESCE(EXCLUDED.user_id, error_log.user_id), app_build = COALESCE(EXCLUDED.app_build, error_log.app_build), resolved_at = NULL, resolved_by = NULL
         RETURNING id, count, (alerted_at IS NULL OR alerted_at < now() - interval '1 hour') alert`,
        [fp, r.source, r.method ?? null, path, message, stack, r.userId ?? null, r.appBuild ?? null]);
      if (!row?.alert) return;
      await this.db.q('UPDATE error_log SET alerted_at = now() WHERE id = $1', [row.id]);
      const admins = (await this.db.q<{ id: number }>(`SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE u.is_active AND r.key IN ('super_admin','admin')`)).map(x => x.id);
      const where2 = r.source === 'web' ? 'Website' : r.source === 'process' ? 'Server' : `${r.method ?? ''} ${path ?? ''}`.trim();
      await this.notify.send(admins, '⚠️ System error', `${where2}: ${message.slice(0, 160)}${row.count > 1 ? ` (${row.count} times)` : ''}. Details: Administration → System Errors.`, 'system_error', { type: 'error_log', id: row.id });
    } catch (e: any) { this.log.warn(`could not record error: ${e?.message ?? e}`); }
  }
}

@Catch()
@Injectable()
export class ErrorFilter implements ExceptionFilter {
  private log = new Logger('API');
  constructor(private tracker: ErrorTracker) {}
  catch(e: any, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    if (e instanceof HttpException) { const r: any = e.getResponse(); return res.status(e.getStatus()).json(typeof r === 'string' ? { statusCode: e.getStatus(), message: r } : { statusCode: e.getStatus(), ...r }); }
    const map: Record<string, [number, string]> = {
      '23505': [409, 'A record with the same unique value already exists'], '23503': [400, 'Referenced record does not exist or is in use'],
      '23514': [400, 'Value violates a business rule'], '23502': [400, 'A required value is missing'], '22P02': [400, 'Invalid value format'], 'P0001': [409, e.message],
    };
    if (e?.code && map[e.code]) { const [s, m] = map[e.code]; return res.status(s).json({ statusCode: s, message: m, detail: e.detail || e.constraint }); }
    if (e?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ statusCode: 413, message: 'File too large' });
    this.log.error(e?.stack || e);
    res.status(500).json({ statusCode: 500, message: 'Internal server error' });
    const req = host.switchToHttp().getRequest();
    void this.tracker.record({ source: 'api', message: e?.message ?? String(e), stack: e?.stack, method: req?.method, path: req?.originalUrl ?? req?.url, userId: req?.user?.userId ?? null, appBuild: Number(req?.headers?.['x-app-build']) || null });
  }
}
