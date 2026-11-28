'use client';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { get, token, setToken } from './api';

export interface Me { user_id: number; email: string; role: string; permissions: string[]; employee: any; must_change_password: boolean }
interface Ctx { me: Me | null; branding: any; mode: 'light' | 'dark'; setMode: (m: 'light' | 'dark') => void; reload: () => Promise<void>; can: (...p: string[]) => boolean; logout: () => void; loading: boolean }
const C = createContext<Ctx>(null as any);
export const useApp = () => useContext(C);

const KEYS = ['primary', 'primaryText', 'secondary', 'accent', 'background', 'surface', 'surfaceAlt', 'text', 'textMuted', 'border', 'success', 'warning', 'danger', 'sidebar', 'sidebarText'];
export function applyPalette(p: any, el: HTMLElement = document.documentElement) {
  if (!p) return; for (const k of KEYS) if (p[k]) el.style.setProperty('--c-' + k.replace(/[A-Z]/g, m => '-' + m.toLowerCase()), p[k]);
}

export function AppProvider({ children, audience = 'admin' }: { children: React.ReactNode; audience?: 'admin' | 'employee' }) {
  const [me, setMe] = useState<Me | null>(null); const [branding, setBranding] = useState<any>(null); const [loading, setLoading] = useState(true);
  const [mode, setModeS] = useState<'light' | 'dark'>('light');
  const loadBranding = useCallback(async () => { try { const b = await get('/public/branding'); setBranding(b); } catch { /* offline */ } }, []);
  const reload = useCallback(async () => {
    await loadBranding();
    if (token()) { try { setMe(await get('/auth/me')); } catch { setMe(null); } } else setMe(null);
    setLoading(false);
  }, [loadBranding]);
  useEffect(() => { const saved = localStorage.getItem('sdi.mode') as any; if (saved) setModeS(saved); reload(); }, [reload]);
  useEffect(() => {
    const th = audience === 'employee' ? branding?.employee_theme : branding?.admin_theme; if (!th) return;
    applyPalette(mode === 'dark' ? th.dark : th.light); document.documentElement.dataset.mode = mode;
    if (branding?.favicon_url) { const l: any = document.querySelector('link[rel=icon]') || document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'icon' })); l.href = branding.favicon_url; }
    document.title = `${branding.company_name ?? 'HRMS'} – ${audience === 'employee' ? 'Employee' : 'Admin'}`;
  }, [branding, mode, audience]);
  const setMode = (m: 'light' | 'dark') => { localStorage.setItem('sdi.mode', m); setModeS(m); };
  const can = (...p: string[]) => !!me && (me.permissions.includes('*') || p.some(x => me.permissions.includes(x)));
  const logout = () => { setToken(null); location.href = audience === 'employee' ? '/m/' : '/login/'; };
  return <C.Provider value={{ me, branding, mode, setMode, reload, can, logout, loading }}>{children}</C.Provider>;
}
