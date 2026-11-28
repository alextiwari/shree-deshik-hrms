'use client';
// Thin client for the NestJS API. The same endpoints are used by the Windows desktop (Tauri) and the Android app.
import type { Role, Permission } from '../../shared/src/permissions';
import { can as canRole } from '../../shared/src/permissions';

const KEY = 'sdi_admin_session';
export interface Session { accessToken: string; mustChangePassword: boolean; user: { id: number; role: Role; employeeId: number | null; name: string; code: string } }
let mem: Session | null = null;
export function session(): Session | null {
  if (typeof window === 'undefined') return null;
  if (mem) return mem;
  try { mem = JSON.parse(sessionStorage.getItem(KEY) || localStorage.getItem(KEY) || 'null'); } catch { mem = null; }
  return mem;
}
export function saveSession(s: Session, remember: boolean) {
  mem = s;
  try { (remember ? localStorage : sessionStorage).setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ }
}
export function logout() { mem = null; try { localStorage.removeItem(KEY); sessionStorage.removeItem(KEY); } catch { /* ignore */ } window.location.href = '/login'; }
export const can = (p: Permission) => { const s = session(); return !!s && canRole(s.user.role, p); };

export class ApiError extends Error { constructor(public status: number, msg: string) { super(msg); } }
export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; form?: FormData; raw?: boolean } = {}): Promise<T> {
  const s = session();
  const headers: Record<string, string> = {};
  if (s) headers.Authorization = `Bearer ${s.accessToken}`;
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form; else if (opts.body !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.body); }
  const res = await fetch(`/api/v1${path}`, { method: opts.method || (body ? 'POST' : 'GET'), headers, body });
  if (res.status === 401 && path !== '/auth/login') { logout(); throw new ApiError(401, 'Session expired'); }
  if (opts.raw) { if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => ({}))).message || 'Download failed'); return res as unknown as T; }
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : await res.text();
  if (!res.ok) { const m = (data as any)?.message; throw new ApiError(res.status, Array.isArray(m) ? m.join('; ') : m || `Request failed (${res.status})`); }
  return data as T;
}
/** Download a protected file (PDF payslip, CSV, attachment) with the auth header. */
export async function download(path: string, filename: string) {
  const res = await api<Response>(path, { raw: true });
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export const todayIST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
export const thisMonth = () => todayIST().slice(0, 7);
export const prevMonth = () => { const d = new Date(`${thisMonth()}-01T00:00:00Z`); d.setUTCDate(0); return d.toISOString().slice(0, 7); };
export const inr = (n: number | null | undefined) => (n == null ? '—' : `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
export const fmtD = (d?: string | null) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
export const fmtT = (d?: string | null) => (d ? new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '—');
export const fmtDT = (d?: string | null) => (d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }) : '—');
export const hm = (min: number) => `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`;
export const t24 = (d?: string | null) => (d ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(d)) : '');
