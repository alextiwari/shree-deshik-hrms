'use client';
import { tell } from './app-bridge';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { get, token, setToken } from './api';

export interface Me { user_id: number; email: string; role: string; permissions: string[]; employee: any; must_change_password: boolean }
interface Ctx { me: Me | null; branding: any; mode: 'light' | 'dark'; setMode: (m: 'light' | 'dark') => void; reload: () => Promise<void>; can: (...p: string[]) => boolean; logout: () => void; loading: boolean }
const C = createContext<Ctx>(null as any);
export const useApp = () => useContext(C);
/** Every page has its own frame, so what was already loaded is remembered here: the menu does not blink or start again on each page. */
const mem: { tok: string | null; me: Me | null; branding: any; mode: 'light' | 'dark' | null } = { tok: null, me: null, branding: null, mode: null };

const KEYS = ['primary', 'primaryText', 'secondary', 'accent', 'background', 'surface', 'surfaceAlt', 'text', 'textMuted', 'border', 'success', 'warning', 'danger', 'sidebar', 'sidebarText'];
export function applyPalette(p: any, el: HTMLElement = document.documentElement) {
  if (!p) return; for (const k of KEYS) if (p[k]) el.style.setProperty('--c-' + k.replace(/[A-Z]/g, m => '-' + m.toLowerCase()), p[k]);
}

export function AppProvider({ children, audience = 'admin' }: { children: React.ReactNode; audience?: 'admin' | 'employee' }) {
  const [me, setMe] = useState<Me | null>(() => mem.me && mem.tok === token() ? mem.me : null); const [branding, setBranding] = useState<any>(() => mem.branding); const [loading, setLoading] = useState(() => !(mem.me && mem.tok === token()));
  const [mode, setModeS] = useState<'light' | 'dark'>(() => mem.mode ?? 'light');
  const loadBranding = useCallback(async () => { try { const b = await get('/public/branding'); mem.branding = b; setBranding(b); } catch { /* offline */ } }, []);
  const reload = useCallback(async () => {
    await loadBranding();
    if (token()) { try { const t = token(); const m = await get('/auth/me'); mem.me = m; mem.tok = t; setMe(m); } catch { mem.me = null; setMe(null); } } else { mem.me = null; setMe(null); }
    setLoading(false);
  }, [loadBranding]);
  useEffect(() => { const saved = localStorage.getItem('sdi.mode') as any; if (saved) { mem.mode = saved; setModeS(saved); } reload(); }, [reload]);
  useEffect(() => {
    const th = audience === 'employee' ? branding?.employee_theme : branding?.admin_theme; if (!th) return;
    applyPalette(mode === 'dark' ? th.dark : th.light); document.documentElement.dataset.mode = mode;
    if (branding?.favicon_url) { const l: any = document.querySelector('link[rel=icon]') || document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'icon' })); l.href = branding.favicon_url; }
    document.title = `${branding.company_name ?? 'HRMS'} – ${audience === 'employee' ? 'Employee' : 'Admin'}`;
  }, [branding, mode, audience]);
  const setMode = (m: 'light' | 'dark') => { localStorage.setItem('sdi.mode', m); tell('sdiMode', m); mem.mode = m; setModeS(m); };
  const can = (...p: string[]) => !!me && (me.permissions.includes('*') || p.some(x => me.permissions.includes(x)));
  const logout = () => { setToken(null); location.href = audience === 'employee' ? '/m/' : '/login/'; };
  return <C.Provider value={{ me, branding, mode, setMode, reload, can, logout, loading }}>{children}</C.Provider>;
}
