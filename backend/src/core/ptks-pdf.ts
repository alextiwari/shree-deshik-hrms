import PDFDocument from 'pdfkit';
import { pdfFonts } from './doclang';

export type PtksRow = { date: string; tab: string; line: number; dated: boolean; side: 'IN' | 'OUT'; name: string; amount: number; type: string; remarks: string; bills?: string[] };
const NAVY = '#1C335C', GREEN = '#1A6B4D', RED = '#9E2929', ORANGE = '#CC660D', YELLOW = '#FFD966', LIGHT = '#EAF0FA', LINE = '#C5CCD6';
export const money = (n: number) => (Math.round(n * 100) / 100).toLocaleString('en-IN');
const dmy = (d: string) => d.split('-').reverse().join('-');
const longMonth = (m: string) => new Date(m + '-01T00:00:00Z').toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).toUpperCase();
const shortMonth = (m: string) => `${longMonth(m).slice(0, 3)} ${m.slice(0, 4)}`;
const safe = (t: string) => t.replace(/₹/g, 'Rs ').replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\x7E\u00A0-\u00FF]/g, '');

export type PtksMonth = { month: string; opening: number; tin: number; tout: number; closing: number; rows: PtksRow[] };
/** The book cut into months, each opening with what the month before left. */
export function ptksMonths(rows: PtksRow[]): PtksMonth[] {
  const by = new Map<string, PtksRow[]>(); for (const r of rows) { const m = r.date.slice(0, 7); if (!by.has(m)) by.set(m, []); by.get(m)!.push(r); }
  let bal = 0;
  return [...by.keys()].sort().map(month => { const l = by.get(month)!; const sum = (s: string) => Math.round(l.filter(r => r.side === s).reduce((a, r) => a + r.amount, 0) * 100) / 100;
    const tin = sum('IN'), tout = sum('OUT'), opening = bal; bal = Math.round((bal + tin - tout) * 100) / 100; return { month, opening, tin, tout, closing: bal, rows: l }; });
}

/** A4 portrait, same look as the sheet: every month starts on its own page. */
export function ptksPdf(title: string, months: PtksMonth[], zeros: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 24, bufferPages: true, autoFirstPage: false, info: { Title: title } }); const chunks: Buffer[] = [];
    doc.on('data', c => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    const E = { R: 'Helvetica', B: 'Helvetica-Bold', unicode: false }; // narrow: a full date and amount fit on one line
    const L = 24, W = 595.28 - 48, BOTTOM = 841.89 - 34; let y = 0;
    let hindi: { R: string; B: string; unicode: boolean } | null = null;
    const font = (t: string, b: boolean) => { const dev = /[\u0900-\u097F]/.test(t); if (dev) hindi ??= pdfFonts(doc, 'hi'); const f = dev && hindi ? hindi : E; doc.font(b ? f.B : f.R); return f.unicode ? t : safe(t); };
    type Cell = { t: string; w: number; a?: 'left' | 'right' | 'center'; bg?: string; c?: string; b?: boolean };
    const row = (cells: Cell[], o: { fs?: number; min?: number; again?: () => void } = {}) => {
      const fs = o.fs ?? 7.5; doc.fontSize(fs);
      const h = Math.max(o.min ?? 13, ...cells.map(k => { const t = font(k.t, !!k.b); return k.t ? doc.heightOfString(t, { width: k.w - 6 }) + 5 : 0; }));
      if (y + h > BOTTOM) { doc.addPage(); y = 24; o.again?.(); }
      let x = L;
      for (const k of cells) {
        doc.rect(x, y, k.w, h); if (k.bg) doc.fillAndStroke(k.bg, LINE); else doc.lineWidth(0.4).strokeColor(LINE).stroke();
        if (k.t) { const t = font(k.t, !!k.b); doc.fontSize(fs).fillColor(k.c ?? '#111').text(t, x + 3, y + (h - doc.heightOfString(t, { width: k.w - 6 })) / 2 + 0.8, { width: k.w - 6, align: k.a ?? 'left' }); }
        x += k.w;
      }
      y += h;
    };
    const col = (n: number) => (n < 0 ? RED : '#111');
    const head = (t: string) => row([{ t, w: W, bg: NAVY, c: '#fff', b: true, a: 'center' }], { fs: 13, min: 24 });
    const boxes = (m: { opening: number; tin: number; tout: number; closing: number }) => { const w = W / 4;
      row(['OPENING BALANCE', 'PAYMENT IN', 'EXPENSE OUT', 'CLOSING BALANCE'].map(t => ({ t, w, bg: LIGHT, a: 'center' as const, b: true, c: '#44546A' })), { fs: 7 });
      row([[m.opening, col(m.opening)], [m.tin, GREEN], [m.tout, RED], [m.closing, col(m.closing)]].map(([v, c]) => ({ t: money(v as number), w, bg: LIGHT, a: 'center' as const, b: true, c: c as string })), { fs: 11.5, min: 19 }); };

    if (months.length > 1) { // summary first
      doc.addPage(); y = 24; const f = months[0], l = months[months.length - 1]; head(title);
      boxes({ opening: f.opening, tin: months.reduce((a, m) => a + m.tin, 0), tout: months.reduce((a, m) => a + m.tout, 0), closing: l.closing }); y += 6;
      const w = W / 5, H = () => row(['MONTH', 'OPENING BALANCE', 'PAYMENT IN', 'EXPENSE OUT', 'CLOSING BALANCE'].map(t => ({ t, w, bg: NAVY, c: '#fff', b: true, a: 'center' as const })), { fs: 8.5, min: 18 }); H();
      for (const m of months) row([{ t: shortMonth(m.month), w, b: true, a: 'center' }, { t: money(m.opening), w, a: 'right', c: col(m.opening) }, { t: money(m.tin), w, a: 'right', c: GREEN, b: true }, { t: money(m.tout), w, a: 'right', c: RED, b: true }, { t: money(m.closing), w, a: 'right', c: col(m.closing), b: true }], { fs: 9, min: 17, again: H });
      row([{ t: 'TOTAL', w, bg: NAVY, c: '#fff', b: true, a: 'center' }, { t: '', w, bg: NAVY }, { t: money(months.reduce((a, m) => a + m.tin, 0)), w, bg: NAVY, c: '#fff', b: true, a: 'right' }, { t: money(months.reduce((a, m) => a + m.tout, 0)), w, bg: NAVY, c: '#fff', b: true, a: 'right' }, { t: money(l.closing), w, bg: NAVY, c: '#fff', b: true, a: 'right' }], { fs: 9, min: 18 });
    }

    const C = [47, 84, 47, 47, 82, 50, 0, 47, 50]; C[6] = W - C.reduce((a, b) => a + b, 0);
    for (const m of months) {
      doc.addPage(); y = 24; head(`${title}: ${longMonth(m.month)}`); boxes(m);
      const inW = C[0] + C[1] + C[2], outW = C[3] + C[4] + C[5] + C[6] + C[7];
      const H = () => { row([{ t: 'PAYMENT IN', w: inW, bg: GREEN, c: '#fff', b: true, a: 'center' }, { t: 'EXPENSE OUT', w: outW, bg: RED, c: '#fff', b: true, a: 'center' }, { t: '', w: C[8], bg: NAVY }]);
        row(['DATE', 'RECEIVED FROM', 'AMOUNT', 'DATE', 'PAID TO', 'TYPE', 'REMARKS', 'AMOUNT', 'BALANCE'].map((t, i) => ({ t, w: C[i], bg: i < 3 ? GREEN : i < 8 ? RED : NAVY, c: '#fff', b: true, a: 'center' as const })), { fs: 7 }); };
      H(); row([{ t: '', w: C[0], bg: LIGHT }, { t: 'Opening Balance', w: C[1], bg: LIGHT, b: true }, ...C.slice(2, 8).map(w => ({ t: '', w, bg: LIGHT })), { t: money(m.opening), w: C[8], bg: LIGHT, b: true, a: 'right', c: col(m.opening) }]);
      let bal = m.opening, i = 0; const left = zeros.filter(z => z.startsWith(m.month)).sort(); const zero = () => { const n = [...zeros].sort().indexOf(left.shift()!) + 1;
        row([{ t: `ZERO ${n}: HISAB ${n} CLOSED HERE, BALANCE GOES TO HISAB ${n + 1}`, w: W - C[8], bg: YELLOW, b: true, a: 'center' }, { t: money(bal), w: C[8], bg: YELLOW, b: true, a: 'right', c: col(bal) }], { again: H }); };
      while (i < m.rows.length) {
        const r = m.rows[i++]; while (left.length && r.date > left[0]) zero();
        // money in and out written on the same line of the sheet stay on one line
        const n = m.rows[i]; const pair = r.side === 'IN' && n?.side === 'OUT' && n.line === r.line && n.tab === r.tab ? m.rows[i++] : null;
        const a = r.side === 'IN' ? r : null, b = r.side === 'OUT' ? r : pair; bal = Math.round((bal + (a?.amount ?? 0) - (b?.amount ?? 0)) * 100) / 100;
        row([{ t: a?.dated ? dmy(a.date) : '', w: C[0], a: 'center' }, { t: a?.name ?? '', w: C[1] }, { t: a ? money(a.amount) : '', w: C[2], a: 'right', b: true, c: GREEN },
          { t: b?.dated ? dmy(b.date) : '', w: C[3], a: 'center' }, { t: b?.name ?? '', w: C[4] }, { t: b?.type ?? '', w: C[5] }, { t: b?.remarks || a?.remarks || '', w: C[6] }, { t: b ? money(b.amount) : '', w: C[7], a: 'right', b: true, c: RED }, { t: money(bal), w: C[8], a: 'right', b: true, c: col(bal) }], { again: H });
      }
      while (left.length) zero();
      row([{ t: 'TOTAL IN', w: C[0] + C[1], bg: NAVY, c: '#fff', b: true }, { t: money(m.tin), w: C[2], bg: NAVY, c: '#fff', b: true, a: 'right' }, { t: 'TOTAL OUT / CLOSING', w: outW - C[7], bg: NAVY, c: '#fff', b: true, a: 'right' }, { t: money(m.tout), w: C[7], bg: NAVY, c: '#fff', b: true, a: 'right' }, { t: money(m.closing), w: C[8], bg: NAVY, c: '#fff', b: true, a: 'right' }]);

      const group = (side: string, key: (r: PtksRow) => string) => { const g = new Map<string, { n: number; s: number; who: Set<string> }>(); for (const r of m.rows) if (r.side === side) { const k = key(r); const x = g.get(k) ?? { n: 0, s: 0, who: new Set<string>() }; x.n++; x.s += r.amount; x.who.add(r.name); g.set(k, x); } return [...g].sort((p, q) => q[1].s - p[1].s); };
      const table = (t: string, bg: string, cols: string[], ws: number[], rows: string[][], total: number) => { if (!rows.length) return; y += 8; if (y + 54 > BOTTOM) { doc.addPage(); y = 24; }
        row([{ t, w: W, bg, c: '#fff', b: true, a: 'center' }], { fs: 8.5, min: 15 }); const HH = () => row(cols.map((c, k) => ({ t: c, w: ws[k], bg: LIGHT, b: true, a: k === cols.length - 1 ? 'right' as const : 'left' as const }))); HH();
        for (const r of rows) row(r.map((c, k) => ({ t: c, w: ws[k], a: k === r.length - 1 ? 'right' as const : 'left' as const, b: k === r.length - 1 || k === 0 })), { again: HH });
        row([{ t: 'TOTAL', w: W - ws[ws.length - 1], bg, c: '#fff', b: true }, { t: money(total), w: ws[ws.length - 1], bg, c: '#fff', b: true, a: 'right' }]); };
      const mm = shortMonth(m.month);
      table(`WHO PAID IN ${mm}`, GREEN, ['RECEIVED FROM', 'ENTRIES', 'AMOUNT'], [W - 150, 60, 90], group('IN', r => r.name.trim()).map(([k, x]) => [k, String(x.n), money(x.s)]), m.tin);
      table(`MONEY SPENT IN ${mm}`, RED, ['EXPENSE TYPE', 'ENTRIES', 'PAID TO', 'AMOUNT'], [100, 50, W - 240, 90], group('OUT', r => r.type || 'Other').map(([k, x]) => { const w = [...x.who]; return [k, String(x.n), w.slice(0, 4).join(', ') + (w.length > 4 ? ` +${w.length - 4}` : ''), money(x.s)]; }), m.tout);
    }
    const pages = doc.bufferedPageRange();
    for (let p = 0; p < pages.count; p++) { doc.switchToPage(p); doc.page.margins.bottom = 0; doc.font(E.R).fontSize(7).fillColor('#777').text(`Page ${p + 1} of ${pages.count}`, L, 841.89 - 22, { width: W, align: 'center', lineBreak: false }); }
    doc.end();
  });
}
