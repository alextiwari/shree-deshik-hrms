'use client';
import dict from './i18n-dict.json';

/**
 * Website language: English / हिंदी. Texts written in either language are switched on screen using one dictionary
 * (the same words the mobile app uses). Works on every page without touching each page's code.
 */
export type Lang = 'en' | 'hi';
const EN_HI: Record<string, string> = (dict as any).en_hi; const HI_EN: Record<string, string> = (dict as any).hi_en;
const HI_TO_EN_BACK: Record<string, string> = Object.fromEntries(Object.entries(EN_HI).map(([e, h]) => [h, e]));
export function getLang(): Lang { try { return (localStorage.getItem('sdi.lang') as Lang) || 'en'; } catch { return 'en'; } }
export function setLang(l: Lang) { try { localStorage.setItem('sdi.lang', l); } catch {} location.reload(); }

function tr(s: string, lang: Lang): string | null {
  const t = s.trim(); if (!t || t.length > 300) return null;
  let out: string | undefined;
  if (lang === 'en') out = HI_EN[t] ?? HI_TO_EN_BACK[t];
  else out = EN_HI[t];
  if (out === undefined || out === t) return null;
  return s.replace(t, out);
}
const ATTRS = ['placeholder', 'title', 'aria-label'];
function walk(node: Node, lang: Lang) {
  if (node.nodeType === 3) { const v = node.nodeValue ?? ''; const n = tr(v, lang); if (n !== null) node.nodeValue = n; return; }
  if (node.nodeType !== 1) return;
  const el = node as Element; const tag = el.tagName;
  if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA' || (el as HTMLElement).isContentEditable) return;
  if (tag === 'INPUT') { for (const a of ATTRS) { const v = el.getAttribute(a); if (v) { const n = tr(v, lang); if (n !== null) el.setAttribute(a, n); } } return; }
  for (const a of ATTRS) { const v = el.getAttribute(a); if (v) { const n = tr(v, lang); if (n !== null) el.setAttribute(a, n); } }
  for (const c of Array.from(node.childNodes)) walk(c, lang);
}
let started = false;
export function startTranslator() {
  if (started || typeof window === 'undefined') return; started = true;
  const lang = getLang(); document.documentElement.lang = lang;
  const run = (n: Node) => { try { walk(n, lang); } catch {} };
  run(document.body);
  new MutationObserver(ms => { for (const m of ms) { if (m.type === 'characterData') run(m.target); else m.addedNodes.forEach(run); } })
    .observe(document.body, { childList: true, subtree: true, characterData: true });
}
