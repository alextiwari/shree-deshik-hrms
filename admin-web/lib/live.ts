'use client';
/** One shared WebSocket (socket.io) connection for live notifications and GPS. Falls back to long-polling automatically. */
import { io, Socket } from 'socket.io-client';
import { session } from './api';

let sock: Socket | null = null;
export function live(): Socket | null {
  const s = session(); if (!s) return null;
  if (sock && (sock as any).auth?.token === s.accessToken) return sock;
  sock?.close();
  sock = io({ path: '/api/v1/live', auth: { token: s.accessToken } });
  return sock;
}
export function closeLive() { sock?.close(); sock = null; }
