'use client';
// The website inside the Android app (android-app/lib/screens/office_web.dart). The app shows its own menu bar at the bottom,
// so the page tells the app which groups this person has; files, prints and outside links are handed over to the phone.
export const inApp = () => typeof navigator !== 'undefined' && /SDIApp\//.test(navigator.userAgent);
export function tell(handler: string, data?: any): Promise<any> { try { return Promise.resolve((window as any).flutter_inappwebview?.callHandler(handler, data)); } catch { return Promise.resolve(null); } }
const abs = (u: string) => { try { return new URL(u, location.href).href; } catch { return u; } };

/** A file made on the page (Excel, CSV, PDF) → saved and opened by the phone. */
async function save(url: string, name: string) {
  const b = await (await fetch(url)).blob(); const rd = new FileReader();
  rd.onload = () => tell('sdiSave', { name: name || 'file', mime: b.type, data: String(rd.result).split(',')[1] ?? '' }); rd.readAsDataURL(b);
}
let on = false;
export function startAppBridge() {
  if (on || !inApp()) return; on = true; document.documentElement.classList.add('in-app');
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) { if (this.href.startsWith('blob:')) { save(this.href, this.download).catch(() => {}); return; } click.call(this); };
  document.addEventListener('click', e => { const a = (e.target as Element | null)?.closest?.('a'); if (!a || !a.href || e.defaultPrevented) return;
    if (a.href.startsWith('blob:')) { e.preventDefault(); save(a.href, a.download).catch(() => {}); }
    else if (a.target === '_blank') { e.preventDefault(); tell('sdiOpen', a.href); } });
  window.open = ((u?: string | URL) => { if (u) { const s = abs(String(u)); s.startsWith('blob:') ? save(s, 'document.pdf').catch(() => {}) : tell('sdiOpen', s); } return null; }) as any;
  window.close = () => history.back();
}
