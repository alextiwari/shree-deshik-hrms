'use client';
/** Module 21: the published admin theme and logo, applied to the whole web app without a rebuild. */
import { useEffect, useState } from 'react';

export type Branding = { company: { name: string; tagline?: string; appName?: string } | null; theme: { tokens: Record<string, any>; mode: string; logo: string | null; logoDark: string | null; favicon: string | null; loginBackground: string | null } | null };
const KEY = 'sdi_branding';

function shade(hex: string, pct: number) {
  const n = parseInt(hex.slice(1), 16); const f = (c: number) => Math.max(0, Math.min(255, Math.round(c * (1 + pct))));
  return `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => f(c).toString(16).padStart(2, '0')).join('')}`;
}
/** builds the CSS for a theme; used both to apply it and for the live preview in the theme builder */
export function themeCss(t: Record<string, any>, selector = ':root') {
  const brand = `--brand:${t.primary};--brand-600:${shade(t.primary, -0.12)};--navy:${t.secondary};--accent:${t.success};--radius:${t.radius}px;`;
  return `${selector}{${brand}--bg:${t.background};--card:${t.surface};--ink:${t.text};--muted:${t.muted};}${selector}[data-theme=dark]{${brand}}`;
}
export function applyBranding(b: Branding | null) {
  if (typeof document === 'undefined' || !b?.theme) return;
  let el = document.getElementById('brand-theme') as HTMLStyleElement | null;
  if (!el) { el = document.createElement('style'); el.id = 'brand-theme'; document.head.appendChild(el); }
  el.textContent = themeCss(b.theme.tokens);
  try { if (b.theme.mode === 'dark' && localStorage.getItem('sdi_dark') == null) document.documentElement.dataset.theme = 'dark'; } catch { /* storage unavailable */ }
  if (b.theme.favicon) { let l = document.querySelector("link[rel='icon']") as HTMLLinkElement | null; if (!l) { l = document.createElement('link'); l.rel = 'icon'; document.head.appendChild(l); } l.href = b.theme.favicon; }
  if (b.company?.name) document.title = `${b.company.appName || b.company.name} – HRMS`;
}
export function useBranding(): Branding | null {
  const [b, setB] = useState<Branding | null>(null); // filled after mount (avoids a server/client mismatch)
  useEffect(() => {
    try { const cached = JSON.parse(localStorage.getItem(KEY) || 'null'); if (cached) { setB(cached); applyBranding(cached); } } catch { /* ignore */ }
    fetch('/api/v1/branding?target=admin').then((r) => (r.ok ? r.json() : null)).then((x) => { if (!x) return; setB(x); applyBranding(x); try { localStorage.setItem(KEY, JSON.stringify(x)); } catch { /* ignore */ } }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return b;
}
