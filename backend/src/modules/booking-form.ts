import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Put, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { PDFDocument as PdfLib } from 'pdf-lib';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Files } from '../core/files';
import { config } from '../core/config';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';

/**
 * Booking form, two templates.
 *  - original: the company's own 12-page Shree Deshik Infra booking form (backend/assets/booking-form-original.pdf) with the
 *    booking's data written on its blank lines. Every word, clause, table and declaration of the form stays exactly as it is.
 *  - premium : a redesigned form. Pages 1–6 (the data pages) are laid out again with the same labels, declarations and wording;
 *    pages 7–12 (check list, notes, payment terms, cancellation, specifications, taxes) are the original pages themselves,
 *    placed inside the premium frame, so no legal wording is retyped or changed.
 * Generating, previewing or printing never changes the booking, the unit, receipts or any money record.
 * Aadhaar, PAN and bank account numbers are never printed by the software – the buyer writes them by hand.
 */
export type FormTemplate = 'original' | 'premium';
const TEMPLATES: FormTemplate[] = ['original', 'premium'];
const ASSETS = path.join(__dirname, '../../assets');
const A4: [number, number] = [595.2756, 841.8898];
const NAVY = '#0B1F3A', GOLD = '#C9A227', INK = '#1d2433', MUTED = '#6b7280';
let ORIGINAL: Buffer | null = null;
const original = () => (ORIGINAL ??= fs.readFileSync(path.join(ASSETS, 'booking-form-original.pdf')));
/** Pages 7–12 of the same form with only the big header-logo pictures taken out (the premium frame has its own header); every word is unchanged. */
let LEGAL: Buffer | null = null;
const legalPages = () => (LEGAL ??= fs.readFileSync(path.join(ASSETS, 'booking-form-legal-pages.pdf')));

// ------------------------------------------------------------------ helpers
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function two(n: number) { return n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ' ' + ONES[n % 10] : ''}`; }
function three(n: number) { const h = Math.floor(n / 100), r = n % 100; return [h ? `${ONES[h]} Hundred` : '', r ? two(r) : ''].filter(Boolean).join(' '); }
/** Indian system: 12,34,567 → Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven Rupees Only */
export function rupeesInWords(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '';
  let n = Math.floor(amount); const paise = Math.round((amount - n) * 100); const parts: string[] = [];
  const crore = Math.floor(n / 10000000); n %= 10000000; const lakh = Math.floor(n / 100000); n %= 100000; const th = Math.floor(n / 1000); n %= 1000;
  if (crore) parts.push(`${crore >= 100 ? three(crore) : two(crore)} Crore`); if (lakh) parts.push(`${two(lakh)} Lakh`); if (th) parts.push(`${two(th)} Thousand`); if (n) parts.push(three(n));
  return `${parts.join(' ')} Rupees${paise ? ` and ${two(paise)} Paise` : ''} Only`;
}
const inr = (n: any) => n == null || n === '' || !Number.isFinite(Number(n)) ? '' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const dmy = (d: any) => { if (!d) return ''; const s = String(d instanceof Date ? d.toISOString() : d).slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}` : s; };
const s = (v: any) => (v == null ? '' : String(v)).replace(/\s+/g, ' ').trim();

function registerFonts(doc: any) {
  const f = (n: string) => path.join(ASSETS, n);
  doc.registerFont('R', f('DejaVuSans.ttf')); doc.registerFont('B', f('DejaVuSans-Bold.ttf'));
  doc.registerFont('HI', f('NotoSansDevanagari_400Regular.ttf')); doc.registerFont('HIB', f('NotoSansDevanagari_700Bold.ttf'));
  doc.registerFont('GU', f('NotoSansGujarati_400Regular.ttf')); doc.registerFont('GUB', f('NotoSansGujarati_700Bold.ttf'));
}
/** Font for a value: Hindi / Gujarati names and addresses get a font that has those letters. */
const fontFor = (t: string, bold = false) => /[ऀ-ॿ]/.test(t) ? (bold ? 'HIB' : 'HI') : /[઀-૿]/.test(t) ? (bold ? 'GUB' : 'GU') : (bold ? 'B' : 'R');

/** Writes `text` on a blank line (yLine = the line, top-left origin), shrinking the font so it never runs past the line. */
function onLine(doc: any, text: any, x1: number, x2: number, yLine: number, size = 9.5, opts: { align?: 'left' | 'right' | 'center'; bold?: boolean; color?: string } = {}) {
  const t = s(text); if (!t) return;
  const font = fontFor(t, opts.bold); doc.font(font); let fs2 = size; const w = x2 - x1 - 4;
  while (fs2 > 5.5 && doc.fontSize(fs2).widthOfString(t) > w) fs2 -= 0.25;
  const hasIndic = font !== 'R' && font !== 'B';
  doc.fillColor(opts.color ?? '#0a2a8a').fontSize(fs2).text(t, x1 + 2, yLine - fs2 * (hasIndic ? 1.3 : 1.2), { width: w, align: opts.align ?? 'left', lineBreak: false, ellipsis: true });
}
/** Splits a long address into two lines that each fit. */
function split2(doc: any, t: string, w1: number, size = 9.5) {
  const words = s(t).split(' '); let a = ''; doc.font(fontFor(t)).fontSize(size);
  while (words.length && doc.widthOfString((a + ' ' + words[0]).trim()) <= w1) a = (a + ' ' + words.shift()).trim();
  return [a, words.join(' ')];
}
function imageOk(p: string | null) { if (!p) return null; try { const b = fs.readFileSync(path.join(config.storageDir, p)); return (b[0] === 0x89 && b[1] === 0x50) || (b[0] === 0xff && b[1] === 0xd8) ? b : null; } catch { return null; } }
function pdfkitBuffer(build: (doc: any) => void, opts: any = {}) {
  const doc = new PDFDocument({ size: A4, margin: 0, autoFirstPage: false, ...opts }); registerFonts(doc);
  const chunks: Buffer[] = []; doc.on('data', (c: Buffer) => chunks.push(c)); const done = new Promise<Buffer>(r => doc.on('end', () => r(Buffer.concat(chunks))));
  build(doc); doc.end(); return done;
}

// ------------------------------------------------------------------ data
type CoApp = { name?: string; dob?: string; phone?: string; email?: string; address?: string; city?: string; pin?: string; occupation?: string; designation?: string; organisation?: string; work_address?: string; work_city?: string };
export interface FormData {
  b: any; unit: any; project: string; company: string; tagline: string | null; exec: string; inq: string; payee: string;
  details: any; co: CoApp; rows: { label: string; amount: number | null; note?: string }[]; total: number;
  first: any; bookingAmount: number | null; companyLogo: Buffer | null; projectLogo: Buffer | null; bhk: number | null;
}
const PRICE_ROWS: [string, RegExp | null][] = [
  ['Basic Cost', null], ['Maintenance Expense Annually', /maint.*(annual|expense|yearly)/i], ['Maintenance Deposit', /maint.*deposit|corpus/i],
  ['Parking-Stilt, Basement , Open ,Common Parking', /parking/i], ['Electric Meter Cost', /electric|dgvcl|meter.*elec/i], ['GST@', /gst/i],
  ['Water Meter Installation', /water/i], ['GSPC Connection Charges', /gspc|gas/i], ['Name Transfer Charges', /name transfer/i], ['Club Development Charges', /club/i],
];

@Controller()
export class BookingFormController {
  constructor(private db: Db, private audit: Audit, private files: Files) {}

  private async settings() {
    const v = (await this.db.one(`SELECT value FROM system_settings WHERE key='booking_form'`))?.value ?? {};
    return { default_template: (TEMPLATES.includes(v.default_template) ? v.default_template : 'original') as FormTemplate, company_logo_file_id: v.company_logo_file_id ?? null, payee_name: v.payee_name ?? null, place: v.place ?? null,
      original_file_id: (v.original_file_id ?? null) as string | null, original_name: (v.original_name ?? null) as string | null, original_uploaded_at: (v.original_uploaded_at ?? null) as string | null };
  }
  /** Same rule as the booking screen: all bookings with crm.leads.all or crm.receipts, otherwise only own. */
  private async booking(id: number, u: AuthUser) {
    if (!can(u, 'crm.bookings') && !can(u, 'crm.receipts')) throw new ForbiddenException();
    const b = await this.db.one(`SELECT b.*, b.price::float price, b.discount::float discount, (b.price-b.discount)::float net FROM crm_bookings b WHERE b.id=$1`, [id]);
    if (!b) throw new NotFoundException('Booking not found');
    if (!can(u, 'crm.leads.all') && !can(u, 'crm.receipts') && b.owner_user_id !== u.userId) throw new ForbiddenException('Not your booking');
    return b;
  }
  async data(id: number, u: AuthUser): Promise<FormData> {
    const b = await this.booking(id, u); const st = await this.settings();
    const unit = await this.db.one(`SELECT x.*, x.carpet_sqft::float carpet, COALESCE(x.saleable_sqft, x.area_sqft)::float saleable, p.name project, p.id pid, pf.stored_name plogo
      FROM crm_units x JOIN projects p ON p.id=x.project_id LEFT JOIN files pf ON pf.id=p.logo_file_id WHERE x.id=$1`, [b.unit_id]);
    const brand = await this.db.one(`SELECT b.company_name, b.tagline, f.stored_name logo FROM branding b LEFT JOIN files f ON f.id=b.logo_file_id WHERE b.id=1`).catch(() => null);
    const over = st.company_logo_file_id ? await this.db.one('SELECT stored_name FROM files WHERE id=$1', [st.company_logo_file_id]) : null;
    const exec = await this.db.one(`SELECT COALESCE(NULLIF(trim(e.first_name || ' ' || COALESCE(e.last_name,'')),''), u.email) n FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.id=$1`, [b.owner_user_id]).catch(() => null);
    const charges = await this.db.q('SELECT name, calc, value::float, amount::float FROM crm_booking_charges WHERE booking_id=$1 ORDER BY sort, id', [b.id]);
    const used = new Set<number>();
    const rows = PRICE_ROWS.map(([label, re], i) => {
      if (i === 0) return { label, amount: b.net };
      const hits = charges.map((c: any, k: number) => ({ c, k })).filter(({ c, k }) => !used.has(k) && re!.test(c.name));
      hits.forEach(h => used.add(h.k));
      if (!hits.length) return { label, amount: null };
      const amount = Math.round(hits.reduce((a: number, h: any) => a + h.c.amount, 0) * 100) / 100;
      const note = label === 'GST@' && hits[0].c.calc === 'pct' ? `${hits[0].c.value}%` : undefined;
      return { label, amount, note };
    });
    const total = Math.round(rows.reduce((a, r) => a + (r.amount ?? 0), 0) * 100) / 100;
    const first = await this.db.one(`SELECT r.*, r.amount::float amount FROM crm_receipts r WHERE r.booking_id=$1 ORDER BY r.paid_on, r.id LIMIT 1`, [b.id]);
    const m = /(\d)\s*bhk/i.exec(`${unit?.config ?? ''} ${unit?.category ?? ''}`);
    const details = b.form_details ?? {};
    return {
      b, unit, project: unit?.project ?? '', company: brand?.company_name ?? 'Shree Deshik Infra', tagline: brand?.tagline ?? null,
      exec: s(exec?.n), inq: b.lead_id ? `INQ-${b.lead_id}` : `BK-${b.id}`, payee: s(details.payee_name || st.payee_name || brand?.company_name || 'Shree Deshik Infra'),
      details: { ...details, location: details.location || st.place || '' }, co: details.co ?? {}, rows, total, first: first ?? null, bookingAmount: first?.amount ?? null,
      companyLogo: imageOk(over?.stored_name ?? brand?.logo ?? null), projectLogo: imageOk(unit?.plogo ?? null), bhk: m ? Number(m[1]) : null,
    };
  }

  // ------------------------------------------------------------------ Original template: write on the company's own form
  async renderOriginal(d: FormData): Promise<Buffer> {
    const b = d.b; const det = d.details; const co = d.co; const cheque = d.first && ['Cheque', 'DD'].includes(d.first.mode) ? d.first : null;
    const overlay = await pdfkitBuffer(doc => {
      for (let p = 1; p <= 12; p++) {
        doc.addPage({ size: A4, margin: 0 });
        if (p >= 2 && d.projectLogo) { try { doc.image(d.projectLogo, 36, 14, { fit: [70, 40] }); } catch { /* bad image: skip */ } }
        if (p === 2) {
          const bottoms = [336.5, 355.5, 374, 393, 412, 430.5, 449.5, 468.5, 487, 506, 524.5];
          const vals = [d.project, d.unit?.label, dmy(b.booked_on), b.buyer_name, b.phone, b.buyer_email || b.email, b.buyer_address, `Rs ${inr(b.price)}`, b.discount ? `Rs ${inr(b.discount)}` : 'Nil', `Rs ${inr(b.net)}`, d.exec];
          vals.forEach((v, i) => onLine(doc, v, 233, 530, bottoms[i] - 3, i === 6 ? 9 : 10.5));
        }
        if (p === 3) {
          onLine(doc, d.inq, 145, 217, 178.5); onLine(doc, dmy(b.booked_on), 404.5, 507.5, 178.5);
          onLine(doc, d.company, 85, 330, 236, 10, { bold: true, color: INK });
          onLine(doc, `${d.project} – ${d.unit?.label ?? ''}`, 85.5, 219.5, 333); onLine(doc, d.company, 304, 489, 333);
          if (cheque) {
            onLine(doc, cheque.reference, 331, 404, 375); onLine(doc, dmy(cheque.paid_on), 85.5, 157.5, 388.5); onLine(doc, det.cheque_bank || det.cheque_drawn_by, 201.5, 505.5, 388.5);
            onLine(doc, d.payee, 138, 509, 402.5); onLine(doc, inr(cheque.amount), 140.5, 223, 416); onLine(doc, rupeesInWords(cheque.amount), 259.5, 501.5, 416);
          }
          onLine(doc, det.location, 126.5, 188.5, 612.5); onLine(doc, dmy(b.booked_on), 110.5, 187.5, 654.5);
        }
        if (p === 4) {
          onLine(doc, b.buyer_name, 198.5, 438, 146); onLine(doc, dmy(b.buyer_dob), 199.5, 439.5, 176); onLine(doc, [b.phone, det.alt_phone].filter(Boolean).join(' / '), 199.5, 440, 206);
          onLine(doc, b.buyer_email || b.email, 197, 444, 236);
          const [a1, a2] = split2(doc, s(b.buyer_address), 310); onLine(doc, a1, 197, 513, 266); onLine(doc, a2, 35, 508.5, 296);
          onLine(doc, det.city, 197.5, 348.5, 326); onLine(doc, det.pin, 406, 509, 326); onLine(doc, det.occupation, 196.5, 512.5, 356);
          onLine(doc, det.designation, 199, 405, 386); onLine(doc, det.organisation, 200, 413, 416); onLine(doc, det.work_address, 191, 513.5, 446); onLine(doc, det.work_city, 149.5, 259.5, 476.5);
        }
        if (p === 5 && co.name) {
          onLine(doc, co.name, 206, 450.5, 144); onLine(doc, dmy(co.dob), 192.5, 436.5, 173.5); onLine(doc, co.phone, 192.5, 437, 202.5); onLine(doc, co.email, 190, 441.5, 232);
          const [a1, a2] = split2(doc, s(co.address), 315); onLine(doc, a1, 190, 511.5, 261); onLine(doc, a2, 25.5, 507, 290.5);
          onLine(doc, co.city, 190.5, 344.5, 320); onLine(doc, co.pin, 402.5, 507, 320); onLine(doc, co.occupation, 189.5, 510.5, 349);
          onLine(doc, co.designation, 192, 401.5, 378.5); onLine(doc, co.organisation, 193, 410, 407.5); onLine(doc, co.work_address, 184, 512, 437); onLine(doc, co.work_city, 142, 253.5, 466.5);
        }
        if (p === 6) {
          onLine(doc, d.project, 159.5, 245.5, 117.5); onLine(doc, dmy(b.booked_on), 320, 435.5, 117.5);
          if (d.bhk && d.bhk >= 1 && d.bhk <= 5) doc.font('B').fontSize(11).fillColor('#0a2a8a').text('✓', [145, 199, 246.5, 296, 343][d.bhk - 1] - 4, 129, { lineBreak: false });
          onLine(doc, d.unit?.block, 136, 227.5, 164.5); onLine(doc, d.unit?.label, 275, 378.5, 164.5);
          onLine(doc, d.unit?.carpet ? `${inr(d.unit.carpet)} sq.ft.` : '', 151, 236.5, 188.5); onLine(doc, det.stage, 466.5, 509.5, 188.5, 8);
          onLine(doc, det.wash_area, 145.5, 200.5, 212); onLine(doc, det.balcony_area, 274, 341, 212); onLine(doc, det.terrace_area, 414.5, 506.5, 212);
          const rowBottom = [296, 309, 322, 335, 348, 361.5, 374.5, 387.5, 400.5, 414];
          d.rows.forEach((r, i) => { if (r.amount != null) onLine(doc, inr(r.amount), 370, 508, rowBottom[i] - 1.5, 8, { align: 'right' }); if (r.note) onLine(doc, r.note, 140, 240, rowBottom[i] - 1.5, 8); });
          onLine(doc, inr(d.total), 370, 508, 425.5, 8.5, { align: 'right', bold: true });
          if (d.first) {
            if (cheque) { onLine(doc, det.cheque_drawn_by || b.buyer_name, 164.5, 478.5, 515); onLine(doc, dmy(cheque.paid_on), 140, 202, 556); onLine(doc, cheque.reference, 221.5, 314.5, 556); onLine(doc, det.cheque_bank, 405.5, 498.5, 556); }
            if (d.first.mode === 'Cash') { onLine(doc, d.first.receipt_no, 281.5, 358.5, 529); onLine(doc, inr(d.first.amount), 397, 500, 529); }
            onLine(doc, rupeesInWords(d.first.amount), 124.5, 500.5, 542.5);
          }
        }
        if (p === 12) { onLine(doc, det.location, 124.5, 222.5, 394); onLine(doc, dmy(b.booked_on), 108.5, 232.5, 436); }
      }
    });
    const out = await PdfLib.load(await this.originalBase()); const ov = await PdfLib.load(overlay);
    const pages = out.getPages(); const emb = await out.embedPdf(ov, ov.getPageIndices());
    emb.forEach((e, i) => { const pg = pages[i]; if (pg) pg.drawPage(e, { x: 0, y: 0, width: pg.getWidth(), height: pg.getHeight() }); });
    out.setTitle(`Booking form – ${d.project} ${d.unit?.label ?? ''} – ${b.buyer_name}`); out.setProducer('SDI HRMS'); out.setCreator('SDI HRMS');
    return Buffer.from(await out.save());
  }

  // ------------------------------------------------------------------ Premium template
  async renderPremium(d: FormData): Promise<Buffer> {
    const b = d.b; const det = d.details; const co = d.co; const cheque = d.first && ['Cheque', 'DD'].includes(d.first.mode) ? d.first : null;
    const W = A4[0], H = A4[1], L = 46, R = W - 46;
    const header = (doc: any, title: string) => {
      doc.rect(0, 0, W, 58).fill(NAVY); doc.rect(0, 58, W, 2.5).fill(GOLD);
      if (d.companyLogo) { try { doc.save(); doc.roundedRect(L - 4, 9, 44, 40, 5).fill('#FFFFFF'); doc.restore(); doc.image(d.companyLogo, L - 1, 11, { fit: [38, 36], align: 'center', valign: 'center' }); } catch { /* skip */ } }
      doc.font('B').fontSize(12.5).fillColor('#FFFFFF').text(d.company.toUpperCase(), L + 48, 15, { width: 300, lineBreak: false });
      doc.font('R').fontSize(8).fillColor(GOLD).text(title, L + 48, 34, { width: 300, lineBreak: false });
      if (d.projectLogo) { try { doc.save(); doc.roundedRect(R - 52, 9, 56, 40, 5).fill('#FFFFFF'); doc.restore(); doc.image(d.projectLogo, R - 49, 11, { fit: [50, 36], align: 'center', valign: 'center' }); } catch { /* skip */ } }
      else doc.font('B').fontSize(9).fillColor('#FFFFFF').text(d.project, R - 200, 24, { width: 200, align: 'right', lineBreak: false });
    };
    const footer = (doc: any, n: number, total: number) => {
      doc.moveTo(L, H - 40).lineTo(R, H - 40).lineWidth(0.5).strokeColor('#d6d9df').stroke();
      doc.font('R').fontSize(7.5).fillColor(MUTED).text(`Booking ${d.inq} · ${d.project} · Unit ${d.unit?.label ?? ''}`, L, H - 33, { width: 300, lineBreak: false });
      if (n <= 6) doc.text(`Page ${n} of ${total}`, R - 100, H - 33, { width: 100, align: 'right', lineBreak: false }); // pages 7–12 keep the original page number printed on them
    };
    const section = (doc: any, t: string, y: number) => { doc.rect(L, y, 3, 14).fill(GOLD); doc.font('B').fontSize(11).fillColor(NAVY).text(t, L + 9, y + 1, { lineBreak: false }); return y + 24; };
    /** A label with its value on a line (the same label wording as the original form). */
    const field = (doc: any, label: string, value: any, x: number, y: number, w: number, lw = 120) => {
      doc.font('R').fontSize(8.5).fillColor(MUTED).text(label, x, y + 2, { width: lw - 4, lineBreak: false });
      doc.moveTo(x + lw, y + 14).lineTo(x + w, y + 14).lineWidth(0.6).strokeColor('#b8bfcc').stroke();
      onLine(doc, value, x + lw, x + w, y + 14, 9.5, { color: INK });
    };
    const sign = (doc: any, labels: string[], y: number) => {
      const gap = (R - L) / labels.length;
      labels.forEach((t, i) => { const x = L + i * gap + 10, w = gap - 20; doc.moveTo(x, y).lineTo(x + w, y).lineWidth(0.7).strokeColor('#8a93a6').stroke(); doc.font('R').fontSize(8.5).fillColor(INK).text(t, x, y + 5, { width: w, align: 'center' }); });
    };
    const para = (doc: any, t: string, y: number, size = 9.5, opts: any = {}) => { doc.font(opts.bold ? 'B' : 'R').fontSize(size).fillColor(INK).text(t, L, y, { width: R - L, lineGap: 2.5, align: opts.align ?? 'left' }); return doc.y; };
    const TOTAL = 12;

    const body = await pdfkitBuffer(doc => {
      // 1 — cover
      doc.addPage({ size: A4, margin: 0 });
      doc.rect(0, 0, W, H * 0.56).fill(NAVY); doc.rect(0, H * 0.56, W, 4).fill(GOLD);
      if (d.companyLogo) { try { doc.save(); doc.roundedRect(W / 2 - 60, 90, 120, 104, 12).fill('#FFFFFF'); doc.restore(); doc.image(d.companyLogo, W / 2 - 52, 98, { fit: [104, 88], align: 'center', valign: 'center' }); } catch { /* skip */ } }
      doc.font('B').fontSize(26).fillColor('#FFFFFF').text(d.company.toUpperCase(), 0, 220, { width: W, align: 'center' });
      if (d.tagline) doc.font('R').fontSize(11).fillColor(GOLD).text(d.tagline, 0, 256, { width: W, align: 'center' });
      doc.font('B').fontSize(30).fillColor(GOLD).text('BOOKING FORM', 0, 330, { width: W, align: 'center', characterSpacing: 3 });
      doc.font('R').fontSize(12).fillColor('#FFFFFF').text(`${d.project}${d.unit?.label ? ' · Unit ' + d.unit.label : ''}`, 0, 378, { width: W, align: 'center' });
      if (d.projectLogo) { try { doc.image(d.projectLogo, W / 2 - 60, H * 0.56 + 40, { fit: [120, 70], align: 'center', valign: 'center' }); } catch { /* skip */ } }
      const cy = H * 0.56 + 130; const box = (x: number, label: string, v: string) => { doc.roundedRect(x, cy, 150, 54, 8).lineWidth(0.8).strokeColor('#e3d7a8').stroke(); doc.font('R').fontSize(8).fillColor(MUTED).text(label, x + 12, cy + 10); onLine(doc, v, x + 10, x + 145, cy + 44, 11, { bold: true, color: NAVY }); };
      box(L + 4, 'Booking / ERP INQ No', d.inq); box(W / 2 - 75, 'Date Of Booking', dmy(b.booked_on)); box(R - 154, 'Customer Name', b.buyer_name);
      doc.font('R').fontSize(8).fillColor(MUTED).text('Please read every page carefully before signing.', 0, H - 60, { width: W, align: 'center' });

      // 2 — booking summary (same 11 rows as the original)
      doc.addPage({ size: A4, margin: 0 }); header(doc, 'BOOKING FORM'); let y = section(doc, 'Booking Form', 86);
      const rows: [string, string][] = [['Project Name', d.project], ['Unit No', s(d.unit?.label)], ['Date Of Booking', dmy(b.booked_on)], ['Customer Name', b.buyer_name], ['Mobile No', b.phone], ['E-mail Id', s(b.buyer_email || b.email)],
        ['Address', s(b.buyer_address)], ['Rate', `Rs ${inr(b.price)}`], ['Discount', b.discount ? `Rs ${inr(b.discount)}` : 'Nil'], ['Final Rate', `Rs ${inr(b.net)}`], ['Name Of Sales Executive', d.exec]];
      doc.rect(L, y, R - L, 22).fill(NAVY); doc.font('B').fontSize(9).fillColor('#FFFFFF'); doc.text('Sr No', L + 8, y + 7, { lineBreak: false }); doc.text('Activity', L + 60, y + 7, { lineBreak: false }); doc.text('Remarks', L + 220, y + 7, { lineBreak: false }); y += 22;
      rows.forEach(([k, v], i) => { const h = k === 'Address' ? 34 : 24; if (i % 2) doc.rect(L, y, R - L, h).fill('#f6f3e7'); doc.font('R').fontSize(9).fillColor(INK).text(String(i + 1), L + 12, y + 7, { lineBreak: false }); doc.font('B').text(k, L + 60, y + 7, { width: 150 });
        doc.font(fontFor(v)).fontSize(9.5).fillColor(INK).text(v, L + 220, y + 7, { width: R - L - 228, height: h - 6, ellipsis: true }); y += h; });
      doc.rect(L, 108, R - L, y - 108).lineWidth(0.7).strokeColor('#c9cdd6').stroke();
      footer(doc, 2, TOTAL);

      // 3 — Booking Acceptance Form (wording as in the original form)
      doc.addPage({ size: A4, margin: 0 }); header(doc, 'BOOKING ACCEPTANCE FORM'); y = section(doc, 'Booking Acceptance Form', 86);
      doc.font('R').fontSize(8.5).fillColor(MUTED).text('(Please Fill In Block Letters)', L + 9, y - 8); y += 12;
      field(doc, 'ERP INQ NO:.', d.inq, L, y, L + 220, 80); field(doc, 'Date:.', dmy(b.booked_on), W / 2 + 30, y, R - W / 2 - 30, 50); y += 34;
      doc.font('B').fontSize(9.5).fillColor(INK).text('To,', L, y); doc.font(fontFor(d.company)).text(d.company, L, y + 14); y += 46;
      y = para(doc, 'Dear Sir,', y) + 6;
      y = para(doc, `I/We having read all the notes mentioned in the application form and having agreed to abide by the same,hereby apply to provisionally allot to me/us,a residential apartment in ${d.project}${d.unit?.label ? ' (Unit ' + d.unit.label + ')' : ''} being developed by ${d.company}.`, y) + 12;
      y = para(doc, `I/We hereby enclose herewith Demand Draft/ Cheque No ${cheque ? s(cheque.reference) || '__________' : '__________'}, dated ${cheque ? dmy(cheque.paid_on) : '__________'},drawn by ${cheque ? s(det.cheque_bank || det.cheque_drawn_by) || '____________________' : '____________________'} in favour of ${cheque ? d.payee : '____________________'} for sum of Rs${cheque ? ' ' + inr(cheque.amount) : '__________'},(Rupees ${cheque ? rupeesInWords(cheque.amount) : '______________________________'}) towards application money with an undertaking that it will be honored by my Bankers on presentation and alos agree to pay balance amount of total sales price.`, y) + 70;
      sign(doc, ['Primary Applicant', 'Co-Applicant 1', 'Co-Applicant 2'], y); y += 50;
      field(doc, 'Location:.', det.location, L, y, 200, 60); field(doc, 'Date:.', dmy(b.booked_on), L, y + 30, 200, 60);
      footer(doc, 3, TOTAL);

      // 4 / 5 — personal details
      const person = (title: string, p: any, label: string, signer: string, n: number) => {
        doc.addPage({ size: A4, margin: 0 }); header(doc, title); let yy = section(doc, title, 86);
        doc.roundedRect(R - 104, yy, 104, 124, 6).dash(3, { space: 3 }).lineWidth(0.8).strokeColor('#9aa3b5').stroke().undash();
        doc.font('R').fontSize(9).fillColor(MUTED).text('Paste Photo', R - 104, yy + 56, { width: 104, align: 'center' });
        const fw = R - 112 - L; const list: [string, any][] = [[label, p.name], ['Date Of Birth:.', dmy(p.dob)], ['Contact Numbers:.', p.phone], ['E-Mail:.', p.email]];
        for (const [k, v] of list) { field(doc, k, v, L, yy, fw, 150); yy += 30; }
        const [a1, a2] = split2(doc, s(p.address), R - L - 160); field(doc, 'Residential Address', a1, L, yy, R - L, 150); yy += 26; field(doc, '', a2, L, yy, R - L, 0); yy += 30;
        field(doc, 'City:.', p.city, L, yy, 250, 150); field(doc, 'PIN NO:.', p.pin, L + 270, yy, R - L - 270, 60); yy += 30;
        for (const [k, v] of [['Occupation Details:', p.occupation], ['Designation & Contact No:.', p.designation], ['Name Of Organization:.', p.organisation], ['Work Place (Address)', p.work_address]] as [string, any][]) { field(doc, k, v, L, yy, R - L, 150); yy += 30; }
        field(doc, 'City', p.work_city, L, yy, 250, 150); field(doc, 'PAN NO', '', L + 270, yy, R - L - 270, 60); yy += 30;
        field(doc, 'Aadhar Card No:.', '', L, yy, 330, 150); yy += 20;
        doc.font('R').fontSize(7.5).fillColor(MUTED).text('PAN and Aadhaar are written by the applicant by hand; the software does not print them.', L, yy + 4); yy += 70;
        sign(doc, [signer], yy); footer(doc, n, TOTAL);
      };
      person('PERSONAL DETAILS: PRIMARY APPLICANT', { name: b.buyer_name, dob: b.buyer_dob, phone: [b.phone, det.alt_phone].filter(Boolean).join(' / '), email: b.buyer_email || b.email, address: b.buyer_address, city: det.city, pin: det.pin, occupation: det.occupation, designation: det.designation, organisation: det.organisation, work_address: det.work_address, work_city: det.work_city }, 'Name Of Primary Applicant:.', 'Primary Applicant', 4);
      person('PERSONAL DETAILS: SECONDARY APPLICANT', co, 'Name Of Secondary Applicant:.', 'Secondary Applicant', 5);

      // 6 — project & unit details, price break up, booking amount, declaration (wording as in the original)
      doc.addPage({ size: A4, margin: 0 }); header(doc, 'PROJECT & UNIT DETAILS'); y = section(doc, 'PROJECT & UNIT DETAILS', 80);
      field(doc, 'Project Name:.', d.project, L, y, 250, 80); field(doc, 'Booking Date:', dmy(b.booked_on), L + 265, y, R - L - 265, 75); y += 26;
      doc.font('R').fontSize(8.5).fillColor(MUTED).text('Unit Type', L, y + 3); [1, 2, 3, 4, 5].forEach((n, i) => { const x = L + 80 + i * 72; doc.rect(x, y + 1, 11, 11).lineWidth(0.8).strokeColor(NAVY).stroke(); if (d.bhk === n) doc.font('B').fontSize(10).fillColor(NAVY).text('✓', x + 1, y - 1, { lineBreak: false }); doc.font('R').fontSize(9).fillColor(INK).text(`${n} Bhk`, x + 16, y + 2, { lineBreak: false }); }); y += 24;
      field(doc, 'Block No:.', d.unit?.block, L, y, 230, 80); field(doc, 'Unit No:.', d.unit?.label, L + 250, y, R - L - 250, 60); y += 26;
      field(doc, 'Carpet Area:.', d.unit?.carpet ? `${inr(d.unit.carpet)} sq.ft.` : '', L, y, 230, 80); field(doc, 'Stage Of Construction at the time of booking.:', det.stage, L + 250, y, R - L - 250, 175); y += 26;
      field(doc, 'Wash Area.:', det.wash_area, L, y, 160, 70); field(doc, 'Balcony Area.:', det.balcony_area, L + 170, y, 160, 75); field(doc, 'Terrace Area .:', det.terrace_area, L + 340, y, R - L - 340, 75); y += 30;
      doc.font('B').fontSize(9.5).fillColor(NAVY).text('Unit Price Break Up.:', L, y); y += 16;
      doc.rect(L, y, R - L, 17).fill(NAVY); doc.font('B').fontSize(8.5).fillColor('#FFFFFF'); doc.text('Sr No', L + 6, y + 5, { lineBreak: false }); doc.text('Cost Description', L + 50, y + 5, { lineBreak: false }); doc.text('Total Cost', R - 110, y + 5, { width: 104, align: 'right', lineBreak: false }); y += 17;
      d.rows.forEach((r, i) => { if (i % 2) doc.rect(L, y, R - L, 15).fill('#f6f3e7'); doc.font('R').fontSize(8.5).fillColor(INK).text(`${i + 1}.`, L + 10, y + 4, { lineBreak: false }); doc.text(r.label + (r.note ? ` ${r.note}` : ''), L + 50, y + 4, { lineBreak: false }); if (r.amount != null) doc.text(inr(r.amount), R - 150, y + 4, { width: 144, align: 'right', lineBreak: false }); y += 15; });
      doc.rect(L, y, R - L, 17).fill('#efe6c4'); doc.font('B').fontSize(9).fillColor(NAVY).text('Total.:-', L + 50, y + 5, { lineBreak: false }); doc.text(inr(d.total), R - 150, y + 5, { width: 144, align: 'right', lineBreak: false }); y += 24;
      y = para(doc, 'Note:-Govt Duties, Stamp Duty, Registration Charges & Advocate Fees to be paid before executing the sale deed at prevailing rates separately', y, 8.5, { bold: true }) + 8;
      doc.font('B').fontSize(9.5).fillColor(NAVY).text('Booking Amount:', L, y); y += 15;
      field(doc, 'Cheque drawn by :', cheque ? s(det.cheque_drawn_by || b.buyer_name) : '', L, y, R - L - 40, 85); doc.font('R').fontSize(8.5).fillColor(MUTED).text('and/or', R - 34, y + 3); y += 22;
      field(doc, 'Cash (Up to Rs. 20,000) Token Receipt Number', d.first?.mode === 'Cash' ? d.first.receipt_no : '', L, y, 330, 200); field(doc, 'Amount', d.first?.mode === 'Cash' ? inr(d.first.amount) : '', L + 340, y, R - L - 340, 45); y += 22;
      field(doc, 'In words', d.first ? rupeesInWords(d.first.amount) : '', L, y, R - L, 50); y += 22;
      field(doc, 'Cheque Date', cheque ? dmy(cheque.paid_on) : '', L, y, 150, 60); field(doc, 'No.:', cheque ? cheque.reference : '', L + 160, y, 150, 25); field(doc, 'Bank Name & Branch', cheque ? det.cheque_bank : '', L + 320, y, R - L - 320, 95); y += 28;
      y = para(doc, 'I/We agree to bear all expenses towards stamp duty and registration and all other misc. expenses for transfer of the said unit my / our name/s', y, 8.5) + 6;
      doc.font('B').fontSize(9).fillColor(NAVY).text('Declaration.:', L, y); y += 13;
      y = para(doc, 'I/We, the above named applicant/s do hereby declarer that the facts and information provided here in above are true and correct and  I/we have not suppressed any materials facts. I / We agree and undertake to abide by the terms & conditions mentioned herein.', y, 8.5) + 36;
      sign(doc, ['Primary Applicant', 'Co-Applicant 1'], Math.min(y, H - 70)); footer(doc, 6, TOTAL);

      // 7–12 — frames for the original legal pages (drawn in below)
      for (let p = 7; p <= 12; p++) { doc.addPage({ size: A4, margin: 0 }); header(doc, ['CHECK LIST', 'NOTES TO CUSTOMER', 'PAYMENT TERMS', 'CANCELLATION & SPECIFICATIONS', 'EXTRA WORK, CONNECTIONS & POSSESSION', 'TAXES & DUTIES'][p - 7]); footer(doc, p, TOTAL);
      }
    });
    // values written on the original page 12 (Location / Date), drawn above that page once it is placed
    const sx = (x: number) => (A4[0] - A4[0] * 0.935) / 2 + x * 0.935, sy = (y: number) => 66 + (y - 60) * 0.935;
    const top12 = await pdfkitBuffer(doc => { doc.addPage({ size: A4, margin: 0 }); onLine(doc, det.location, sx(124.5), sx(222.5), sy(394), 9); onLine(doc, dmy(b.booked_on), sx(108.5), sx(232.5), sy(436), 9); });

    // pages 7–12: the original pages themselves (cropped below their own header logo and above their page number), scaled into the frame
    const out = await PdfLib.load(body); const src = await PdfLib.load(legalPages()); const pages = out.getPages();
    for (let p = 7; p <= 12; p++) {
      const sp = src.getPage(p - 7); const e = await out.embedPage(sp, { left: 0, bottom: 87, right: A4[0], top: A4[1] - 60 });
      const scale = 0.935; const w = A4[0] * scale, h = (A4[1] - 60 - 87) * scale;
      pages[p - 1].drawPage(e, { x: (A4[0] - w) / 2, y: A4[1] - 66 - h, width: w, height: h });
    }
    const [t12] = await out.embedPdf(await PdfLib.load(top12), [0]); pages[11].drawPage(t12, { x: 0, y: 0, width: A4[0], height: A4[1] });
    out.setTitle(`Booking form (premium) – ${d.project} ${d.unit?.label ?? ''} – ${b.buyer_name}`); out.setProducer('SDI HRMS'); out.setCreator('SDI HRMS');
    return Buffer.from(await out.save());
  }

  async render(id: number, template: FormTemplate, u: AuthUser) { const d = await this.data(id, u); return template === 'premium' ? this.renderPremium(d) : this.renderOriginal(d); }
  private async pickTemplate(q: any, b: any) { const t = q ?? b?.form_template ?? (await this.settings()).default_template; if (!TEMPLATES.includes(t)) throw new BadRequestException('template must be original or premium'); return t as FormTemplate; }

  // ------------------------------------------------------------------ endpoints
  /** Preview / print: returns the PDF only. Nothing is saved and nothing about the booking changes. */
  @Get('crm/bookings/:id/booking-form.pdf') async preview(@Param('id') id: string, @Query('template') t: string, @User() u: AuthUser, @Res({ passthrough: true }) res: any) {
    const b = await this.booking(idParam(id), u); const template = await this.pickTemplate(t || undefined, b);
    const buf = await this.render(b.id, template, u);
    res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `inline; filename="Booking-form-${template}-${b.id}.pdf"`); res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(buf);
  }
  /** Saves the PDF against the booking (as a booking document, staff-only) and remembers the chosen template. */
  @Post('crm/bookings/:id/booking-form') async save(@Param('id') id: string, @Body() body: any, @User() u: AuthUser) {
    const b = await this.booking(idParam(id), u); const template = await this.pickTemplate(body?.template, b);
    const buf = await this.render(b.id, template, u);
    const f = { id: await this.files.saveBuffer(buf, `Booking-form-${template}-${b.id}.pdf`, 'application/pdf', 'crm', null) };
    return this.db.tx(async c => {
      const v = (await c.query('SELECT COALESCE(max(version),0)+1 v FROM crm_booking_forms WHERE booking_id=$1', [b.id])).rows[0].v;
      const doc = (await c.query(`INSERT INTO crm_documents(booking_id, title, file_id, visible_to_buyer, uploaded_by) VALUES ($1,$2,$3,false,$4) RETURNING id`, [b.id, `Booking form – ${template === 'premium' ? 'Premium' : 'Original'} (v${v})`, f.id, u.userId])).rows[0];
      const r = (await c.query(`INSERT INTO crm_booking_forms(booking_id, template, document_id, file_id, version, generated_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [b.id, template, doc.id, f.id, v, u.userId])).rows[0];
      await c.query('UPDATE crm_bookings SET form_template=$2 WHERE id=$1', [b.id, template]);
      await this.audit.log(u, 'booking_form.save', 'crm_bookings', b.id, null, { template, version: v, file_id: f.id }, c);
      return { ...r, size: buf.length };
    });
  }
  @Get('crm/bookings/:id/booking-forms') async list(@Param('id') id: string, @User() u: AuthUser) {
    const b = await this.booking(idParam(id), u);
    const forms = await this.db.q(`SELECT f.id, f.template, f.version, f.file_id, f.document_id, f.generated_at, gu.email generated_by FROM crm_booking_forms f LEFT JOIN users gu ON gu.id=f.generated_by WHERE f.booking_id=$1 ORDER BY f.version DESC`, [b.id]);
    return { template: b.form_template ?? (await this.settings()).default_template, saved_template: b.form_template, details: b.form_details ?? {}, forms };
  }
  /** Extra form-only details (city, PIN, occupation, co-applicant …). Aadhaar / PAN / bank account numbers are refused. */
  @Put('crm/bookings/:id/form-details') async details(@Param('id') id: string, @Body() body: any, @User() u: AuthUser) {
    const b = await this.booking(idParam(id), u);
    const text = (v: any, n = 200) => v == null ? undefined : String(v).trim().slice(0, n);
    const one = (x: any) => ({ city: text(x?.city, 60), pin: text(x?.pin, 10), occupation: text(x?.occupation), designation: text(x?.designation), organisation: text(x?.organisation), work_address: text(x?.work_address, 300), work_city: text(x?.work_city, 60) });
    const d: any = { ...one(body), alt_phone: text(body?.alt_phone, 20), location: text(body?.location, 60), stage: text(body?.stage, 80), wash_area: text(body?.wash_area, 30), balcony_area: text(body?.balcony_area, 30), terrace_area: text(body?.terrace_area, 30),
      cheque_drawn_by: text(body?.cheque_drawn_by, 120), cheque_bank: text(body?.cheque_bank, 120), payee_name: text(body?.payee_name, 120) };
    if (body?.co && typeof body.co === 'object') d.co = { name: text(body.co.name, 120), dob: /^\d{4}-\d{2}-\d{2}$/.test(body.co.dob ?? '') ? body.co.dob : undefined, phone: text(body.co.phone, 20), email: text(body.co.email, 120), address: text(body.co.address, 300), ...one(body.co) };
    const all = JSON.stringify(d);
    if (/\b\d{4}\s?\d{4}\s?\d{4}\b/.test(all) || /\b[A-Z]{5}\d{4}[A-Z]\b/i.test(all)) throw new BadRequestException('Aadhaar / PAN numbers are not stored – they are written by hand on the printed form');
    if (d.pin && !/^\d{6}$/.test(d.pin)) throw new BadRequestException('PIN must be 6 digits');
    const clean = JSON.parse(all);
    await this.db.q('UPDATE crm_bookings SET form_details=$2 WHERE id=$1', [b.id, clean]);
    await this.audit.log(u, 'booking_form.details', 'crm_bookings', b.id, b.form_details ?? null, clean);
    return { ok: true, details: clean };
  }

  // ------------------------------------------------------------------ settings (Super Admin / settings.manage)
  @Get('settings/booking-form') async getSettings(@User() u: AuthUser) {
    if (!can(u, 'crm.bookings') && !can(u, 'settings.manage')) throw new ForbiddenException();
    const st = await this.settings();
    const projects = can(u, 'settings.manage') ? await this.db.q(`SELECT id, name, logo_file_id FROM projects WHERE for_sale ORDER BY name`) : [];
    return { ...st, projects };
  }
  @Perm('settings.manage') @Put('settings/booking-form') async setSettings(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { default_template: { type: 'string', enum: TEMPLATES }, payee_name: { type: 'string', maxLen: 120 }, place: { type: 'string', maxLen: 60 }, clear_company_logo: 'bool' });
    const before = await this.settings(); const next: any = { ...before };
    if (d.default_template) next.default_template = d.default_template; if (d.payee_name !== undefined) next.payee_name = d.payee_name || null; if (d.place !== undefined) next.place = d.place || null;
    if (d.clear_company_logo) next.company_logo_file_id = null;
    await this.db.q(`INSERT INTO system_settings(key, value) VALUES ('booking_form', $1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_by=$2, updated_at=now()`, [next, u.userId]);
    await this.audit.log(u, 'update', 'system_settings', 'booking_form', before, next); return next;
  }
  /** Company logo just for the booking form (otherwise the Branding logo is used). PNG or JPEG. */
  /** The company's own form: a newer print of the same 12-page form can be uploaded (same pages, same sizes); otherwise the built-in copy is used. */
  private async originalBase(): Promise<Buffer> {
    const st = await this.settings(); if (!st.original_file_id) return original();
    const f = await this.db.one('SELECT stored_name FROM files WHERE id=$1', [st.original_file_id]).catch(() => null);
    try { return f ? fs.readFileSync(path.join(config.storageDir, f.stored_name)) : original(); } catch { return original(); }
  }
  @Perm('settings.manage') @Post('settings/booking-form/original') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 40 << 20 } }))
  async uploadOriginal(@UploadedFile() file: any, @User() u: AuthUser) {
    if (!file?.buffer?.length || file.buffer.subarray(0, 5).toString() !== '%PDF-') throw new BadRequestException('Upload the booking form as a PDF');
    let doc: any; try { doc = await PdfLib.load(file.buffer, { ignoreEncryption: true }); } catch { throw new BadRequestException('The PDF could not be read'); }
    const base = await PdfLib.load(original()); const a = doc.getPages(), b = base.getPages();
    if (a.length !== b.length) throw new BadRequestException(`The form must have the same ${b.length} pages as the company form (this one has ${a.length}). The filling is placed on the lines of that form, so a different layout cannot be filled automatically.`);
    a.forEach((pg: any, i: number) => { const w = pg.getWidth(), h = pg.getHeight(), W = b[i].getWidth(), H = b[i].getHeight();
      if (Math.abs(w - W) / W > 0.03 || Math.abs(h - H) / H > 0.03) throw new BadRequestException(`Page ${i + 1} has a different size from the company form – the filled values would not sit on the lines`); });
    const f = await this.files.save(file, 'project', null, u);
    const st = await this.settings(); const next = { ...st, original_file_id: f.id, original_name: file.originalname ?? 'booking-form.pdf', original_uploaded_at: new Date().toISOString() };
    await this.db.q(`INSERT INTO system_settings(key, value) VALUES ('booking_form', $1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_by=$2, updated_at=now()`, [next, u.userId]);
    await this.audit.log(u, 'booking_form.original', 'system_settings', 'booking_form', st, next); return next;
  }
  @Perm('settings.manage') @Post('settings/booking-form/original/reset') async resetOriginal(@User() u: AuthUser) {
    const st = await this.settings(); const next = { ...st, original_file_id: null, original_name: null, original_uploaded_at: null };
    await this.db.q(`UPDATE system_settings SET value=$1, updated_by=$2, updated_at=now() WHERE key='booking_form'`, [next, u.userId]);
    await this.audit.log(u, 'booking_form.original_reset', 'system_settings', 'booking_form', st, next); return next;
  }
  @Perm('settings.manage') @Post('settings/booking-form/logo') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 << 20 } }))
  async logo(@UploadedFile() file: any, @User() u: AuthUser) {
    const f = await this.files.save(file, 'logo', null, u);
    const st = await this.settings(); const next = { ...st, company_logo_file_id: f.id };
    await this.db.q(`INSERT INTO system_settings(key, value) VALUES ('booking_form', $1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_by=$2, updated_at=now()`, [next, u.userId]);
    await this.audit.log(u, 'update', 'system_settings', 'booking_form', st, next); return next;
  }
}
