'use client';
/** API client. Base URL: same origin (/api) for the web dashboard; configurable for the Windows desktop app. */
export function apiBase(): string {
  if (typeof window === 'undefined') return '/api';
  const saved = localStorage.getItem('sdi.server');
  if (saved) return saved.replace(/\/$/, '') + '/api';
  if (location.protocol === 'tauri:' || location.hostname === 'tauri.localhost') return 'http://localhost:4000/api';
  return '/api';
}
export const token = () => (typeof window === 'undefined' ? null : localStorage.getItem('sdi.token'));
export function setToken(t: string | null) { t ? localStorage.setItem('sdi.token', t) : localStorage.removeItem('sdi.token'); }

export class ApiError extends Error { status: number; errors?: string[]; constructor(s: number, m: string, e?: string[]) { super(m); this.status = s; this.errors = e; } }

export async function api<T = any>(path: string, opts: { method?: string; body?: any; form?: FormData } = {}): Promise<T> {
  const headers: Record<string, string> = {}; const t = token(); if (t) headers.Authorization = `Bearer ${t}`;
  let body: any; if (opts.form) body = opts.form; else if (opts.body !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.body); }
  const r = await fetch(apiBase() + path, { method: opts.method || (body ? 'POST' : 'GET'), headers, body });
  if (r.status === 401 && typeof window !== 'undefined' && !path.startsWith('/auth/login')) { setToken(null); if (!location.pathname.startsWith('/login')) location.href = '/login/'; }
  const txt = await r.text(); let data: any = null; try { data = txt ? JSON.parse(txt) : null; } catch { data = txt; }
  if (!r.ok) throw new ApiError(r.status, (Array.isArray(data?.message) ? data.message.join(', ') : data?.message) || `Request failed (${r.status})`, data?.errors);
  return data as T;
}
export const get = <T = any>(p: string) => api<T>(p);
export const post = <T = any>(p: string, b?: any) => api<T>(p, { method: 'POST', body: b ?? {} });
export const patch = <T = any>(p: string, b: any) => api<T>(p, { method: 'PATCH', body: b });
export const put = <T = any>(p: string, b: any) => api<T>(p, { method: 'PUT', body: b });
export const del = <T = any>(p: string) => api<T>(p, { method: 'DELETE' });
export const upload = <T = any>(p: string, file: File | Blob, fields: Record<string, any> = {}, name = 'file') => { const f = new FormData(); Object.entries(fields).forEach(([k, v]) => v != null && f.append(k, String(v))); f.append(name, file); return api<T>(p, { form: f }); };
/** Authenticated download (bills, payslips, exports). */
export async function download(path: string, filename?: string) {
  let lang = 'en'; try { lang = localStorage.getItem('sdi.lang') || 'en'; } catch { /* private mode */ }
  const r = await fetch(apiBase() + path, { headers: { Authorization: `Bearer ${token()}`, 'X-Lang': lang } });
  if (!r.ok) throw new ApiError(r.status, 'Download failed');
  const blob = await r.blob(); const url = URL.createObjectURL(blob); const a = document.createElement('a');
  a.href = url; a.download = filename || decodeURIComponent((r.headers.get('content-disposition') || '').match(/filename="?([^"]+)"?/)?.[1] || 'download'); a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export function fileUrl(id: string | null | undefined, dl = false) { if (!id) return ''; return `${apiBase()}/files/${id}?access_token=${encodeURIComponent(token() || '')}${dl ? '&download=1' : ''}`; }
export const inr = (n: any) => n == null || n === '' ? '—' : '₹' + Number(n).toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 });
export const fmtDate = (d: any) => d ? new Date(String(d).length === 10 ? d + 'T00:00:00' : d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
export const fmtTime = (d: any) => d ? new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '—';
export const fmtDT = (d: any) => d ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
export const hm = (m: number) => m == null ? '—' : `${Math.floor(m / 60)}h ${String(Math.abs(m % 60)).padStart(2, '0')}m`;
export const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
export const thisPeriod = () => today().slice(0, 7);
/** App / website version name from the build number: up to 110 → 1.1.N, then 1.2.1, 1.2.2 … (1.2.99 → 1.3.1). Same rule as the server. */
export function verName(b: number) { b = Number(b); if (!b || b <= 110) return `1.1.${b}`; const i = b - 111; return `1.${2 + Math.floor(i / 99)}.${(i % 99) + 1}`; }
