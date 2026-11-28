import { Injectable, Logger } from '@nestjs/common';
import { WebSocketGateway, WebSocketServer, OnGatewayConnection } from '@nestjs/websockets';
import jwt from 'jsonwebtoken';
import { Server, Socket } from 'socket.io';
import { Db, Q } from './db';
import { config } from './config';

@WebSocketGateway({ path: '/api/ws', cors: { origin: config.corsOrigins, credentials: true } })
export class Live implements OnGatewayConnection {
  @WebSocketServer() server!: Server;
  private log = new Logger('WS');
  constructor(private db: Db) {}
  async handleConnection(s: Socket) {
    try {
      const sub = Number((jwt.verify(String(s.handshake.auth?.token || ''), config.jwtSecret, { issuer: 'sdi-hrms' }) as any).sub);
      const u = await this.db.one('SELECT u.id, r.permissions FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=$1 AND u.is_active', [sub]);
      if (!u) return s.disconnect();
      s.join(`user:${u.id}`);
      if (u.permissions.includes('*') || u.permissions.includes('gps.view')) s.join('gps');
      if (u.permissions.includes('*') || u.permissions.includes('attendance.read')) s.join('dashboard');
    } catch { s.disconnect(); }
  }
  emit(room: string, ev: string, data: any) { try { this.server?.to(room).emit(ev, data); } catch (e) { this.log.warn(String(e)); } }
}

@Injectable()
export class Notify {
  constructor(private db: Db, private live: Live) {}
  /** In-app notification + realtime push to connected clients. Mobile push (FCM) is sent by the push worker when credentials are configured. */
  async send(userIds: number[], title: string, body: string, category = 'general', ref?: { type: string; id: number }, client?: Q) {
    const ids = [...new Set(userIds.filter(Boolean))];
    for (const uid of ids) {
      const r = await (client ?? this.db.pool).query('INSERT INTO notifications(user_id, title, body, category, ref_type, ref_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [uid, title, body, category, ref?.type ?? null, ref?.id ?? null]);
      this.live.emit(`user:${uid}`, 'notification', r.rows[0]);
    }
  }
  async userOfEmployee(empId: number | null | undefined, client?: Q): Promise<number | null> {
    if (!empId) return null; const r = await (client ?? this.db.pool).query('SELECT id FROM users WHERE employee_id=$1 AND is_active', [empId]); return r.rows[0]?.id ?? null;
  }
}
