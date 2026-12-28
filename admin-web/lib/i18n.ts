'use client';
import dict from './i18n-dict.json';
import gu from './i18n-gu.json';
import { tell } from './app-bridge';

/**
 * Website language: English (default) / हिंदी / ગુજરાતી. Texts written in either language are switched on screen using one dictionary
 * (the same words the mobile app uses). Works on every page without touching each page's code.
 */
export type Lang = 'en' | 'hi' | 'gu';
const EN_GU: Record<string, string> = gu as any;
const EN_HI: Record<string, string> = (dict as any).en_hi; const HI_EN: Record<string, string> = (dict as any).hi_en;
/** Hindi texts written in the page code with English words → the same in clean Devanagari Hindi (style guide: no Latin letters in Hindi except acronyms). */
const HI_FIX: Record<string, string> = (dict as any).hi_fix ?? {};
const HI_TO_EN_BACK: Record<string, string> = Object.fromEntries(Object.entries(EN_HI).map(([e, h]) => [h, e]));
export function getLang(): Lang { try { return (localStorage.getItem('sdi.lang') as Lang) || 'en'; } catch { return 'en'; } }
export function setLang(l: Lang) { try { localStorage.setItem('sdi.lang', l); } catch {} tell('sdiLang', l); location.reload(); }

const NUM = /₹?-?\d[\d,]*(?:\.\d+)?%?/g;
/** Gujarati: the English (or Hindi → English) text is looked up in the Gujarati word list; anything not listed stays as it is. */
function exact(t: string, lang: Lang): string | undefined { if (lang === 'gu') return EN_GU[HI_EN[t] ?? HI_TO_EN_BACK[t] ?? t]; return lang === 'en' ? HI_EN[t] ?? HI_TO_EN_BACK[t] : EN_HI[t] ?? HI_FIX[t]; }
/** Exact text, else the same text with numbers as {n} (e.g. "{n} नहीं आए"), numbers put back in order. */
function one(t: string, lang: Lang): string | undefined {
  const e = exact(t, lang); if (e !== undefined) return e;
  const nums = t.match(NUM); if (!nums) return undefined;
  const pat = exact(t.replace(NUM, '{n}'), lang); if (pat === undefined) return undefined;
  let i = 0; return pat.replace(/\{n\}/g, () => nums[i++] ?? '');
}
function tr(s: string, lang: Lang): string | null {
  const t = s.trim(); if (!t || t.length > 300) return null;
  let out = one(t, lang);
  if (out === undefined && t.includes(' · ')) { // "4 नहीं आए · 0 छुट्टी · 0 late" → translate each part
    const parts = t.split(' · '); const done = parts.map(p => one(p.trim(), lang) ?? p);
    if (done.some((d, i) => d !== parts[i])) out = done.join(' · ');
  }
  if (out === undefined || out === t) return null;
  return s.replace(t, out);
}
const ATTRS = ['placeholder', 'title', 'aria-label'];
function walk(node: Node, lang: Lang) {
  if (node.nodeType === 3) { const v = node.nodeValue ?? ''; const n = tr(v, lang); if (n !== null) node.nodeValue = n; return; }
  if (node.nodeType !== 1) return;
  const el = node as Element; const tag = el.tagName;
  if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA' || (el as HTMLElement).isContentEditable || el.hasAttribute('data-notr')) return;
  if (tag === 'INPUT') { for (const a of ATTRS) { const v = el.getAttribute(a); if (v) { const n = tr(v, lang); if (n !== null) el.setAttribute(a, n); } } return; }
  for (const a of ATTRS) { const v = el.getAttribute(a); if (v) { const n = tr(v, lang); if (n !== null) el.setAttribute(a, n); } }
  for (const c of Array.from(node.childNodes)) walk(c, lang);
}
let started = false;
export function startTranslator() {
  if (started || typeof window === 'undefined') return; started = true;
  const lang = getLang(); document.documentElement.lang = lang;
  const run = (n: Node) => { try { const el = n.nodeType === 1 ? n as Element : n.parentElement; if (el?.closest('[data-notr]')) return; walk(n, lang); } catch {} };
  run(document.body);
  new MutationObserver(ms => { for (const m of ms) { if (m.type === 'characterData') run(m.target); else m.addedNodes.forEach(run); } })
    .observe(document.body, { childList: true, subtree: true, characterData: true });
}
