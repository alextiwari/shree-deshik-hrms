/**
 * Live updates over WebSockets (socket.io) – Module 24.
 * Clients connect to path /api/v1/live with { auth: { token } }.
 *  • every user joins `user:<id>` → new notifications arrive instantly
 *  • GPS viewers send `watch` with employee ids; the server only lets them watch people in their own team
 * Live data is a convenience: the REST endpoints remain the source of truth.
 */
import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OnGatewayConnection, OnGatewayInit, SubscribeMessage, WebSocketGateway, WebSocketServer, ConnectedSocket, MessageBody } from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { DbService } from './db.service';
import { WorkContextService } from './work-context.service';
import { can } from '../../../shared/src/permissions';

@Injectable()
@WebSocketGateway({ path: '/api/v1/live', cors: { origin: process.env.CORS_ORIGINS?.split(',').map((x) => x.trim()).filter(Boolean) || false } })
export class LiveGateway implements OnGatewayInit, OnGatewayConnection {
  @WebSocketServer() server?: Server;
  private log = new Logger('Live');
  constructor(private jwt: JwtService, private db: DbService, private ctx: WorkContextService) {}

  /** Authenticate in the handshake, before the connection is accepted – so a client can never send `watch`
   *  before its user is known (a race that made `watch` fail on slower servers). Bad token → connect_error. */
  afterInit(server: Server) {
    server.use(async (client, next) => {
      try {
        const token = (client.handshake.auth as any)?.token || '';
        const p: any = this.jwt.verify(token);
        if (p.typ !== 'access') throw new Error('wrong token');
        const u = await this.db.one('SELECT id, role, employee_id, is_active FROM users WHERE id=$1', [p.sub]);
        if (!u?.is_active) throw new Error('inactive');
        client.data.user = { id: u.id, role: u.role, employeeId: u.employee_id };
        next();
      } catch {
        next(new Error('unauthorised'));
      }
    });
  }

  async handleConnection(client: Socket) {
    if (!client.data.user) { client.disconnect(true); return; }
    await client.join(`user:${client.data.user.id}`);
  }

  /** Watch live GPS of employees – only those the viewer is allowed to see */
  @SubscribeMessage('watch')
  async watch(@ConnectedSocket() client: Socket, @MessageBody() ids: number[]) {
    const u = client.data.user; if (!u || !can(u.role, 'gps.view')) return { ok: false };
    const team = await this.ctx.teamIds(u);
    const allowed = (Array.isArray(ids) ? ids : []).map(Number).filter((i) => Number.isInteger(i) && (!team || team.includes(i))).slice(0, 500);
    for (const r of client.rooms) if (r.startsWith('gps-emp:')) await client.leave(r);
    for (const i of allowed) await client.join(`gps-emp:${i}`);
    return { ok: true, watching: allowed.length };
  }

  toUser(userId: number, event: string, data: unknown) { this.server?.to(`user:${userId}`).emit(event, data); }
  gps(employeeId: number, data: unknown) { this.server?.to(`gps-emp:${employeeId}`).emit('gps', data); }
}

@Global()
@Module({ providers: [LiveGateway], exports: [LiveGateway] })
export class LiveModule {}
