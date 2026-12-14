'use client';
import { createContext, useCallback, useContext, useEffect, useState, ReactNode } from 'react';
import { X } from 'lucide-react';

const STATUS_COLOR: Record<string, string> = {
  active: 'b-green', approved: 'b-green', present: 'b-green', paid: 'b-green', completed: 'b-green', locked: 'b-navy', live: 'b-green', in_stock: 'b-green', settled: 'b-green', joined: 'b-green', good: 'b-green', new: 'b-green', reviewed: 'b-green', acknowledged: 'b-green', scheduled: 'b-blue', open: 'b-blue',
  pending: 'b-amber', submitted: 'b-amber', under_review: 'b-amber', pending_approval: 'b-amber', half_day: 'b-amber', short_hours: 'b-amber', info_requested: 'b-amber', in_progress: 'b-blue', recent: 'b-amber', payment_processing: 'b-blue', in_repair: 'b-amber', on_notice: 'b-amber', onboarding: 'b-blue', waiting: 'plain', fair: 'b-amber', interview: 'b-blue', screening: 'b-blue', offered: 'b-orange',
  rejected: 'b-red', absent: 'b-red', cancelled: 'plain', stale: 'b-red', lost: 'b-red', damaged: 'b-red', exited: 'plain', suspended: 'b-red', missed_punch: 'b-red', urgent: 'b-red', high: 'b-orange',
  on_leave: 'b-blue', holiday: 'plain', weekly_off: 'plain', draft: 'plain', superseded: 'plain', assigned: 'b-orange', unavailable: 'plain', off: 'plain', skipped: 'plain', upcoming: 'plain', inactive: 'plain', retired: 'plain', medium: 'b-blue', low: 'plain',
};
export function Badge({ s, children, c }: { s?: string; children?: ReactNode; c?: string }) {
  const t = String(s ?? '').replace(/_/g, ' '); // "pending_approval" → "Pending approval"
  return <span className={`badge ${c ?? STATUS_COLOR[s ?? ''] ?? ''}`}>{children ?? (t ? t[0].toUpperCase() + t.slice(1) : t)}</span>;
}
export function Modal({ title, onClose, children, footer, size }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; size?: 'lg' | 'xl' }) {
  useEffect(() => { const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);
  return <div className="overlay" onMouseDown={e => e.target === e.currentTarget && onClose()}><div className={`modal ${size ?? ''}`}>
    <div className="modal-h"><h2>{title}</h2><button className="iconbtn right" onClick={onClose} aria-label="Close"><X size={16} /></button></div>
    <div className="modal-b">{children}</div>{footer && <div className="modal-f">{footer}</div>}</div></div>;
}
export function Stat({ icon, label, value, sub, color = 'var(--c-primary)', onClick }: { icon: ReactNode; label: string; value: ReactNode; sub?: ReactNode; color?: string; onClick?: () => void }) {
  return <div className={`card stat${onClick ? ' click' : ''}`} onClick={onClick} role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined} onKeyDown={onClick ? e => (e.key === 'Enter' || e.key === ' ') && onClick() : undefined} title={onClick ? 'Click to see the list' : undefined}><div className="ic" style={{ background: `color-mix(in srgb, ${color} 14%, transparent)`, color }}>{icon}</div><div><div className="v">{value}</div><div className="l">{label}</div>{sub && <div className="sub">{sub}</div>}</div></div>;
}
export function Tabs({ tabs, value, onChange }: { tabs: [string, string][]; value: string; onChange: (v: string) => void }) {
  return <div className="tabs">{tabs.map(([k, l]) => <button key={k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>)}</div>;
}
export function Avatar({ name, photo, size = 'sm' }: { name: string; photo?: string | null; size?: 'sm' | 'md' | 'lg' }) {
  const ini = (name || '?').split(' ').filter(Boolean).map(s => s[0]).slice(0, 2).join('').toUpperCase();
  return photo ? <img className={`avatar ${size}`} src={fileUrl(photo)} alt={name} loading="lazy" style={{ objectFit: 'cover' }} /> : <div className={`avatar ${size}`}>{ini}</div>;
}
export function Person({ name, sub, photo }: { name: string; sub?: ReactNode; photo?: string | null }) {
  return <div className="person"><Avatar name={name} photo={photo} /><div><b>{name}</b>{sub && <small>{sub}</small>}</div></div>;
}
/** Small selfie thumbnail that opens full size in a new tab. */
export function Selfie({ id, label }: { id?: string | null; label?: string }) {
  if (!id) return null;
  return <a href={fileUrl(id)} target="_blank" rel="noreferrer" title={label ?? 'Selfie – click to enlarge'} onClick={e => e.stopPropagation()}><img src={fileUrl(id)} alt={label ?? 'selfie'} loading="lazy" className="selfie" /></a>;
}
/** Google Maps link for a recorded punch location. */
export function MapLink({ lat, lng, acc }: { lat?: any; lng?: any; acc?: any }) {
  if (lat == null || lng == null) return null;
  return <a className="small" href={`https://www.google.com/maps?q=${lat},${lng}`} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>📍 map{acc != null ? ` ±${Math.round(Number(acc))} m` : ''}</a>;
}
export function PageHead({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return <div className="pagehead"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>{children && <div className="actions">{children}</div>}</div>;
}
export function ErrorBox({ e }: { e: any }) { if (!e) return null; return <div className="err">{e.message ?? String(e)}{e.errors?.length ? <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{e.errors.map((x: string) => <li key={x}>{x}</li>)}</ul> : null}</div>; }

const ToastC = createContext<(m: string, err?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastC);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: number; m: string; e?: boolean }[]>([]);
  const push = useCallback((m: string, e?: boolean) => { const id = Date.now() + Math.random(); setItems(x => [...x, { id, m, e }]); setTimeout(() => setItems(x => x.filter(i => i.id !== id)), 4200); }, []);
  return <ToastC.Provider value={push}>{children}<div className="toast">{items.map(i => <div key={i.id} className={i.e ? 'e' : ''}>{i.m}</div>)}</div></ToastC.Provider>;
}

/** Hook: load data from API with reload & error state */
import { get, fileUrl } from '@/lib/api';
export function useLoad<T = any>(path: string | null, deps: any[] = []) {
  const [data, setData] = useState<T | null>(null); const [error, setError] = useState<any>(null); const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => { if (!path) { setLoading(false); return; } setLoading(true); try { setData(await get<T>(path)); setError(null); } catch (e) { setError(e); } finally { setLoading(false); } }, [path]);
  useEffect(() => { reload(); /* eslint-disable-next-line */ }, [reload, ...deps]);
  return { data, error, loading, reload, setData };
}
