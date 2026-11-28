import { Body, Controller, Get, Global, HttpCode, Injectable, Logger, Module, Optional, Param, Post, Query } from '@nestjs/common';
import { LiveGateway } from '../../common/live.gateway';
import { IsIn, IsString, MaxLength, MinLength } from 'class-validator';
import { DbService, Db } from '../../common/db.service';
import { AuthUser, CurrentUser } from '../../common/auth';

class DeviceDto { @IsString() @MinLength(20) @MaxLength(400) token: string; @IsIn(['android', 'ios', 'web', 'desktop']) platform: string; }

/**
 * Notification engine: in-app inbox + Firebase Cloud Messaging (HTTP v1).
 * FCM needs FCM_PROJECT_ID and an OAuth access token (FCM_ACCESS_TOKEN, e.g. from a
 * service account via a token refresher). Without them push is 'skipped' and
 * the in-app inbox still works. A notification never grants approval rights.
 */
@Injectable()
export class NotificationsService {
  private log = new Logger('Notifications');
  constructor(private db: DbService, @Optional() private live?: LiveGateway) {}
  async send(c: Db, userIds: (number | null | undefined)[], n: { title: string; body: string; module: string; refId?: number | null; approvalFor?: number[]; soundId?: number | null; eventKey?: string }) {
    const ids = [...new Set(userIds.filter((x): x is number => !!x))];
    for (const uid of ids) {
      const approval = (n.approvalFor || []).includes(uid);
      const row = (await c.query(`INSERT INTO notifications (user_id, title, body, module, ref_id, is_approval_request) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [uid, n.title, n.body, n.module, n.refId ?? null, approval])).rows[0];
      this.live?.toUser(uid, 'notification', { id: row.id, title: n.title, body: n.body, module: n.module, refId: n.refId ?? null, approval });
      const tokens = (await c.query('SELECT fcm_token FROM notification_devices WHERE user_id=$1', [uid])).rows.map((r: any) => r.fcm_token);
      const status = await this.push(tokens, { ...n, notificationId: row.id });
      await c.query('UPDATE notifications SET push_status=$1 WHERE id=$2', [status, row.id]);
    }
  }
  private async push(tokens: string[], n: { title: string; body: string; module: string; refId?: number | null; soundId?: number | null; eventKey?: string; notificationId?: number }): Promise<'sent' | 'failed' | 'skipped'> {
    const project = process.env.FCM_PROJECT_ID; const token = process.env.FCM_ACCESS_TOKEN;
    if (!tokens.length || !project || !token) return 'skipped';
    let ok = 0;
    for (const t of tokens) {
      try {
        const r = await fetch(`https://fcm.googleapis.com/v1/projects/${project}/messages:send`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          // data-only message: the app shows it with the chosen sound (custom sounds need the app; OS settings still apply)
          body: JSON.stringify({ message: { token: t, android: { priority: 'high' }, data: { title: n.title, body: n.body, module: n.module, refId: String(n.refId ?? ''), notificationId: String(n.notificationId ?? ''), soundId: String(n.soundId ?? ''), eventKey: n.eventKey ?? '' } } }) });
        if (r.ok) ok += 1;
      } catch (e) { this.log.warn(`push failed: ${(e as Error).message}`); }
    }
    return ok ? 'sent' : 'failed';
  }
}

@Controller('notifications')
export class NotificationsController {
  constructor(private db: DbService) {}
  @Get() list(@CurrentUser() u: AuthUser, @Query('unread') unread?: string) {
    return this.db.query(`SELECT * FROM notifications WHERE user_id=$1 ${unread === 'true' ? 'AND NOT is_read' : ''} ORDER BY id DESC LIMIT 200`, [u.id]);
  }
  @Get('count') async count(@CurrentUser() u: AuthUser) { return this.db.one('SELECT count(*)::int AS unread FROM notifications WHERE user_id=$1 AND NOT is_read', [u.id]); }
  @Post('read-all') @HttpCode(200) async readAll(@CurrentUser() u: AuthUser) { await this.db.query('UPDATE notifications SET is_read=true WHERE user_id=$1', [u.id]); return { ok: true }; }
  @Post(':id/read') @HttpCode(200) async read(@CurrentUser() u: AuthUser, @Param('id') id: string) { await this.db.query('UPDATE notifications SET is_read=true WHERE id=$1 AND user_id=$2', [id, u.id]); return { ok: true }; }
  @Post('devices') @HttpCode(200) async device(@CurrentUser() u: AuthUser, @Body() d: DeviceDto) {
    await this.db.query(`INSERT INTO notification_devices (user_id, fcm_token, platform) VALUES ($1,$2,$3) ON CONFLICT (fcm_token) DO UPDATE SET user_id=$1, platform=$3, updated_at=now()`, [u.id, d.token, d.platform]);
    return { ok: true };
  }
}

@Global()
@Module({ providers: [NotificationsService], controllers: [NotificationsController], exports: [NotificationsService] })
export class NotificationsModule {}
