import { Controller, Get } from '@nestjs/common';
import fs from 'node:fs';
import path from 'node:path';
import { Db } from '../core/db';
import { config } from '../core/config';
import { AuthUser, Perm, User } from '../core/auth';
import { HELP_GUIDE } from './help-guide';

/**
 * "Ask Claude" (free): the website copies this text + the Admin's question and opens claude.ai.
 * No AI API is called from the server and no personal data is included (errors are already masked when saved).
 */
@Controller('help')
export class HelpController {
  constructor(private db: Db) {}
  private read(file: string) { try { return JSON.parse(fs.readFileSync(path.join(config.storageDir, file), 'utf8')); } catch { return null; } }

  @Perm('settings.manage') @Get('claude-context') async context(@User() u: AuthUser) {
    const server = this.read('server-version.json'); const app = this.read('public/app-version.json'); const run = this.read('update-log.json');
    const errs = await this.db.q(`SELECT source, method, path, message, count, last_at, stack FROM error_log WHERE resolved_at IS NULL ORDER BY last_at DESC LIMIT 8`);
    const now = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
    const lines = [
      HELP_GUIDE, '', `LIVE STATUS (${now} IST)`,
      `- Person asking: role ${u.role}`,
      `- Website version: ${server?.build ? 'v1.1.' + server.build : server?.commit ?? 'unknown'}${server?.updated_at ? ', updated ' + server.updated_at : ''}`,
      `- Newest mobile app on server: ${app?.build ? 'v1.1.' + app.build : 'unknown'}`,
      `- Last automatic update: ${run ? `${run.status} – ${run.message} (${run.at})` : 'no record'}`,
      `- Open system errors: ${errs.length ? '' : 'none'}`,
      ...errs.map((e: any, i: number) => `  ${i + 1}. [${e.source}] ${`${e.method ?? ''} ${e.path ?? ''}`.trim()} – ${e.message} (${e.count}×, last ${new Date(e.last_at).toISOString()})${i < 3 && e.stack ? '\n     ' + String(e.stack).split('\n').slice(0, 4).join('\n     ') : ''}`),
    ];
    return { text: lines.join('\n') };
  }
}
