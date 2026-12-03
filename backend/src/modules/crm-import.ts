import { BadRequestException, Body, Controller, NotFoundException, Param, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, Perm, User } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { phone10 } from './crm-lib';

/**
 * Bookings from an existing Excel register (unit-wise customer & pending report).
 * Each booked unit becomes a booking whose price is, for now, the PENDING amount written in the Excel (price_pending_only=true),
 * with one demand "Pending as per Excel" due today – so Dues & demands and payment follow-ups work at once.
 * The real agreement value and past payments can be entered later.
 */
const num = (v: any) => { const s = String(v ?? '').replace(/[,₹\s]/g, ''); const m = s.match(/^([\d.]+)(lacs?|lakhs?|l)?$/i); if (!m) return null; const n = Number(m[1]) * (m[2] ? 100000 : 1); return n > 0 ? Math.round(n * 100) / 100 : null; };
/** Files saved by some tools (openpyxl, Google Sheets) write cell comments with absolute paths that ExcelJS cannot read – drop the comments, keep all data. */
async function cleanXlsx(buf: Buffer): Promise<Buffer> {
  try {
    const z = await JSZip.loadAsync(buf); let changed = false;
    for (const name of Object.keys(z.files)) {
      if (/^xl\/worksheets\/_rels\/.*\.rels$/.test(name)) { const x = await z.file(name)!.async('string'); const y = x.replace(/<Relationship\b[^>]*(comments|vmlDrawing)[^>]*\/>/g, ''); if (y !== x) { z.file(name, y); changed = true; } }
      else if (/^xl\/worksheets\/[^/]+\.xml$/.test(name)) { const x = await z.file(name)!.async('string'); const y = x.replace(/<legacyDrawing\b[^>]*\/>/g, ''); if (y !== x) { z.file(name, y); changed = true; } }
    }
    return changed ? Buffer.from(await z.generateAsync({ type: 'nodebuffer' })) : buf;
  } catch { return buf; }
}
const CAT = (t: string) => /shop/i.test(t) ? 'Shop' : /office/i.test(t) ? 'Office' : /row|villa/i.test(t) ? 'Row house' : /plot/i.test(t) ? 'Plot' : 'Flat';
const CFG = (t: string) => { const m = String(t ?? '').match(/(\d)\s*bhk/i); return m ? `${m[1]} BHK` : /shop/i.test(t) ? 'Shop' : null; };

@Controller()
export class CrmBookingImportController {
  constructor(private db: Db, private audit: Audit) {}

  private async read(buf: Buffer) {
    const wb = new ExcelJS.Workbook(); try { await wb.xlsx.load(await cleanXlsx(buf)); } catch { throw new BadRequestException('Could not read this Excel file – open it in Excel and "Save as" .xlsx, then try again'); }
    for (const ws of wb.worksheets) {
      let hr = 0; const h: Record<string, number> = {};
      for (let r = 1; r <= Math.min(ws.rowCount, 15) && !hr; r++) {
        const t: string[] = []; ws.getRow(r).eachCell((c, i) => { t[i] = String(c.text ?? '').trim().toUpperCase(); });
        if (t.filter(Boolean).length >= 4 && t.some(x => /^(UNIT|FLAT|SHOP)\b/.test(x ?? '')) && t.some(x => /^(CUSTOMER|BUYER)/.test(x ?? ''))) { hr = r; t.forEach((x, i) => { if (x) h[x] = i; }); }
      }
      if (!hr) continue;
      const col = (...k: string[]) => { const key = Object.keys(h).find(x => k.some(y => x.includes(y))); return key ? h[key] : 0; };
      const C = { unit: h[Object.keys(h).find(x => /^(UNIT|FLAT|SHOP)\b/.test(x)) ?? ''] ?? 0, floor: col('FLOOR'), type: col('TYPE'), carpet: col('CARPET'), sale: col('SALEABLE'), name: h[Object.keys(h).find(x => /^(CUSTOMER|BUYER)/.test(x)) ?? ''] ?? 0, phone: col('CONTACT', 'MOBILE', 'PHONE'),
        pend: col('PENDING'), loan: col('LOAN AMOUNT'), bank: col('BANK'), rem: col('LOAN REMARK', 'REMARK'), docs: col('DOCUMENTS PENDING'), note: col('PAYMENT / FOLLOW-UP NOTE') || (col('PENDING') ? col('PENDING') + 1 : 0) };
      const rows: any[] = [];
      for (let r = hr + 1; r <= ws.rowCount; r++) {
        const row = ws.getRow(r); const g = (i: number) => i ? String(row.getCell(i).text ?? '').trim() : '';
        const unit = g(C.unit); if (!unit || /total|note/i.test(unit) || unit.length > 30) continue;
        rows.push({ row: r, unit, floor: g(C.floor), type: g(C.type), carpet: num(g(C.carpet)), saleable: num(g(C.sale)), name: g(C.name), phone: g(C.phone), pending: num(g(C.pend)),
          loan: g(C.loan), bank: g(C.bank), remark: g(C.rem), docs: g(C.docs), note: C.note !== C.loan ? g(C.note) : '' });
      }
      return { sheet: ws.name, rows };
    }
    throw new BadRequestException('No sheet with "UNIT" and "CUSTOMER" columns was found');
  }

  /** dry_run=true → preview only. */
  @Perm('crm.bookings') @Post('crm/bookings/import') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 << 20 } }))
  async import(@UploadedFile() file: any, @Body() b: any, @User() u: AuthUser) {
    if (!file) throw new BadRequestException('Choose the Excel file');
    const pid = idParam(b?.project_id); const dry = String(b?.dry_run ?? 'true') !== 'false';
    const p = await this.db.one('SELECT id, name FROM projects WHERE id=$1', [pid]); if (!p) throw new NotFoundException('Project not found');
    const { sheet, rows } = await this.read(file.buffer);
    const units = new Map<string, any>((await this.db.q('SELECT x.*, EXISTS (SELECT 1 FROM crm_bookings k WHERE k.unit_id=x.id AND k.status=\'active\') booked FROM crm_units x WHERE x.project_id=$1', [p.id])).map((x: any) => [x.label.toLowerCase(), x]));
    const out: any[] = []; let made = 0, newUnits = 0;
    const today = new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
    for (const r of rows) {
      const nm = r.name.replace(/-\s*\d+$/, '').trim(); const free = !nm || /^(na|n\/a|available|-|blank)$/i.test(nm);
      const ex = units.get(r.unit.toLowerCase());
      const base = { unit: r.unit, name: free ? '' : nm, phone: phone10(r.phone), pending: r.pending, remark: [r.note, r.remark, r.docs].filter(Boolean).join(' · ') };
      if (free) { out.push({ ...base, action: ex ? 'available' : 'new unit (available)' }); if (!ex && !dry) { await this.addUnit(p.id, r); newUnits++; } continue; }
      if (phone10(r.phone).length !== 10) { out.push({ ...base, action: 'skip', why: 'mobile number missing' }); continue; }
      if (!r.pending) { out.push({ ...base, action: 'skip', why: 'pending amount missing – add this booking by hand' }); continue; }
      if (ex?.booked) { out.push({ ...base, action: 'skip', why: 'already booked in the software' }); continue; }
      out.push({ ...base, action: ex ? 'book' : 'new unit + book' });
      if (dry) continue;
      await this.db.tx(async c => {
        let x = ex; if (!x) { x = await this.addUnit(p.id, r, c); newUnits++; units.set(r.unit.toLowerCase(), x); }
        const loanAmt = num(r.loan); const loan = /loan/i.test(`${r.loan} ${r.remark} ${r.note}`) || !!loanAmt;
        const note = [`Imported from Excel "${sheet}" on ${today}. Price = pending amount only – enter the real agreement value later.`, r.note && `Note: ${r.note}`, r.remark && `Loan: ${r.remark}`, r.docs && `Docs: ${r.docs}`].filter(Boolean).join('\n');
        const bk = (await c.query(`INSERT INTO crm_bookings(unit_id, buyer_name, phone, price, discount, booked_on, plan, owner_user_id, loan_bank, loan_amount, loan_status, note, created_by, price_pending_only, pay_followup_at)
          VALUES ($1,$2,$3,$4,0,(now() AT TIME ZONE 'Asia/Kolkata')::date,'Opening balance (Excel)',$5,$6,$7,$8,$9,$5,true, now()) RETURNING *`,
          [x.id, nm, phone10(r.phone), r.pending, u.userId, r.bank || null, loanAmt, loan ? 'docs_pending' : null, note])).rows[0];
        await c.query(`INSERT INTO crm_booking_schedule(booking_id, seq, stage, pct, amount, trigger, due_date, demanded_at) VALUES ($1,1,$2,100,$3,'booking',(now() AT TIME ZONE 'Asia/Kolkata')::date, now())`, [bk.id, `Pending as per Excel (${today})`, r.pending]);
        await c.query(`UPDATE crm_units SET status='booked', hold_until=NULL, hold_by=NULL, updated_at=now() WHERE id=$1`, [x.id]);
        const first = [r.note, r.remark, r.docs].filter(Boolean).join(' · ');
        if (first) await c.query('INSERT INTO crm_booking_followups(booking_id, note, by_user) VALUES ($1,$2,$3)', [bk.id, `From Excel: ${first}`, u.userId]);
      });
      made++;
    }
    if (!dry) await this.audit.log(u, 'crm.booking.import', 'project', p.id, null, { sheet, bookings: made, new_units: newUnits });
    const sum = (a: string) => out.filter(o => o.action.includes(a)).length;
    return { sheet, project: p.name, dry_run: dry, rows: out, will_book: sum('book'), skipped: sum('skip'), available: sum('available'), booked: made, new_units: newUnits, total_pending: out.filter(o => o.action.includes('book')).reduce((s, o) => s + (o.pending ?? 0), 0) };
  }
  private async addUnit(projectId: number, r: any, c?: any) {
    const q = c ? (s: string, v: any[]) => c.query(s, v).then((x: any) => x.rows) : (s: string, v: any[]) => this.db.q(s, v);
    const fl = /^\d+$/.test(r.floor) ? Number(r.floor) : /ground|shop/i.test(`${r.floor} ${r.type}`) ? 0 : null;
    return (await q(`INSERT INTO crm_units(project_id, label, floor, category, config, carpet_sqft, saleable_sqft, area_sqft, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'available') RETURNING *`,
      [projectId, r.unit, fl, CAT(r.type), CFG(r.type), r.carpet, r.saleable, r.saleable ?? r.carpet]))[0];
  }

  /** Payment follow-up: what the buyer said + next date. */
  @Perm('crm.receipts', 'crm.bookings', 'crm.leads.all') @Post('crm/bookings/:id/followup') async followup(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { note: { type: 'text', required: true, maxLen: 1000 }, next_at: 'string' });
    const next = d.next_at ? new Date(d.next_at) : null; if (next && isNaN(next.getTime())) throw new BadRequestException('Wrong next follow-up date');
    const bk = await this.db.one(`SELECT id FROM crm_bookings WHERE id=$1 AND status='active'`, [idParam(id)]); if (!bk) throw new NotFoundException('Booking not found');
    await this.db.tx(async c => { await c.query('INSERT INTO crm_booking_followups(booking_id, note, next_at, by_user) VALUES ($1,$2,$3,$4)', [bk.id, d.note, next, u.userId]); await c.query('UPDATE crm_bookings SET pay_followup_at=$2 WHERE id=$1', [bk.id, next]); });
    return { ok: true, history: await this.db.q(`SELECT f.at, f.note, f.next_at, COALESCE(u.email,'') by FROM crm_booking_followups f LEFT JOIN users u ON u.id=f.by_user WHERE booking_id=$1 ORDER BY at DESC LIMIT 30`, [bk.id]) };
  }
}
