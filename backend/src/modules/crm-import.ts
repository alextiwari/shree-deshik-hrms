import { BadRequestException, Body, Controller, NotFoundException, Param, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { phone10, priceChange } from './crm-lib';
import { applyCharges } from './crm-charges';

/**
 * Bookings from an existing Excel register (unit-wise customer & pending report).
 * Each booked unit becomes a booking whose price is, for now, the PENDING amount written in the Excel (price_pending_only=true),
 * with one demand "Pending as per Excel" due today – so Dues & demands and payment follow-ups work at once.
 * The real agreement value and past payments can be entered later.
 */
export const num = (v: any) => { const s = String(v ?? '').replace(/[,₹\s]/g, ''); const m = s.match(/^([\d.]+)(lacs?|lakhs?|l)?$/i); if (!m) return null; const n = Number(m[1]) * (m[2] ? 100000 : 1); return n > 0 ? Math.round(n * 100) / 100 : null; };
/** Files saved by some tools (openpyxl, Google Sheets) write cell comments with absolute paths that ExcelJS cannot read – drop the comments, keep all data. */
export async function cleanXlsx(buf: Buffer): Promise<Buffer> {
  try {
    const z = await JSZip.loadAsync(buf); let changed = false;
    for (const name of Object.keys(z.files)) {
      if (/^xl\/worksheets\/_rels\/.*\.rels$/.test(name)) { const x = await z.file(name)!.async('string'); const y = x.replace(/<Relationship\b[^>]*(comments|vmlDrawing)[^>]*\/>/g, ''); if (y !== x) { z.file(name, y); changed = true; } }
      else if (/^xl\/worksheets\/[^/]+\.xml$/.test(name)) { const x = await z.file(name)!.async('string'); const y = x.replace(/<legacyDrawing\b[^>]*\/>/g, ''); if (y !== x) { z.file(name, y); changed = true; } }
    }
    return changed ? Buffer.from(await z.generateAsync({ type: 'nodebuffer' })) : buf;
  } catch { return buf; }
}
export const CAT = (t: string) => /shop/i.test(t) ? 'Shop' : /office/i.test(t) ? 'Office' : /row|villa/i.test(t) ? 'Row house' : /plot/i.test(t) ? 'Plot' : 'Flat';
export const CFG = (t: string) => { const m = String(t ?? '').match(/(\d)\s*bhk/i); return m ? `${m[1]} BHK` : /shop/i.test(t) ? 'Shop' : null; };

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
        pend: col('PENDING'), agr: col('AGREEMENT', 'SALE VALUE', 'TOTAL PRICE', 'DEAL VALUE'), loan: col('LOAN AMOUNT'), bank: col('BANK'), rem: col('LOAN REMARK', 'REMARK'), docs: col('DOCUMENTS PENDING'), note: col('PAYMENT / FOLLOW-UP NOTE') || (col('PENDING') ? col('PENDING') + 1 : 0) };
      const rows: any[] = [];
      for (let r = hr + 1; r <= ws.rowCount; r++) {
        const row = ws.getRow(r); const g = (i: number) => i ? String(row.getCell(i).text ?? '').trim() : '';
        const unit = g(C.unit); if (!unit || /total|note/i.test(unit) || unit.length > 30) continue;
        rows.push({ row: r, unit, floor: g(C.floor), type: g(C.type), carpet: num(g(C.carpet)), saleable: num(g(C.sale)), name: g(C.name), phone: g(C.phone), pending: num(g(C.pend)), agreement: num(g(C.agr)),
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
      const base = { unit: r.unit, name: free ? '' : nm, phone: phone10(r.phone), pending: r.pending, agreement: r.agreement, remark: [r.note, r.remark, r.docs].filter(Boolean).join(' · ') };
      if (free) { out.push({ ...base, action: ex ? 'available' : 'new unit (available)' }); if (!ex && !dry) { await this.addUnit(p.id, r); newUnits++; } continue; }
      if (phone10(r.phone).length !== 10) { out.push({ ...base, action: 'skip', why: 'mobile number missing' }); continue; }
      if (r.agreement && r.pending != null && r.pending > r.agreement) { out.push({ ...base, action: 'skip', why: 'pending is more than the agreement value' }); continue; }
      if (!r.pending && !r.agreement) { out.push({ ...base, action: 'skip', why: 'pending amount missing – add this booking by hand' }); continue; }
      if (ex?.booked) { out.push({ ...base, action: 'skip', why: 'already booked in the software' }); continue; }
      out.push({ ...base, action: ex ? 'book' : 'new unit + book' });
      if (dry) continue;
      await this.db.tx(async c => {
        let x = ex; if (!x) { x = await this.addUnit(p.id, r, c); newUnits++; units.set(r.unit.toLowerCase(), x); }
        const loanAmt = num(r.loan); const loan = /loan/i.test(`${r.loan} ${r.remark} ${r.note}`) || !!loanAmt;
        const note = [`Imported from Excel "${sheet}" on ${today}. Price = pending amount only – enter the real agreement value later.`, r.note && `Note: ${r.note}`, r.remark && `Loan: ${r.remark}`, r.docs && `Docs: ${r.docs}`].filter(Boolean).join('\n');
        // with an agreement value: price = agreement, the part already paid is one opening receipt, the rest (= pending) is due now
        const price = r.agreement ?? r.pending; const pend = r.pending ?? 0; const paid = Math.round((price - pend) * 100) / 100;
        const bk = (await c.query(`INSERT INTO crm_bookings(unit_id, buyer_name, phone, price, discount, booked_on, plan, owner_user_id, loan_bank, loan_amount, loan_status, note, created_by, price_pending_only, pay_followup_at)
          VALUES ($1,$2,$3,$4,0,(now() AT TIME ZONE 'Asia/Kolkata')::date,'Opening balance (Excel)',$5,$6,$7,$8,$9,$5,$10, now()) RETURNING *`,
          [x.id, nm, phone10(r.phone), price, u.userId, r.bank || null, loanAmt, loan ? 'docs_pending' : null, r.agreement ? note.replace('Price = pending amount only – enter the real agreement value later.', 'Agreement value from Excel; amount already paid entered as one opening receipt.') : note, !r.agreement])).rows[0];
        if (paid > 0) { const rc = (await c.query(`INSERT INTO crm_receipts(booking_id, paid_on, amount, mode, reference, note, created_by, verified_by, verified_at) VALUES ($1,(now() AT TIME ZONE 'Asia/Kolkata')::date,$2,'RTGS','Opening balance','Paid before the software – from Excel',$3,$4,CASE WHEN $4::int IS NULL THEN NULL ELSE now() END) RETURNING id`, [bk.id, paid, u.userId, can(u, 'crm.receipts') ? u.userId : null])).rows[0];
          await c.query(`UPDATE crm_receipts SET receipt_no='SDI-R-' || lpad(id::text, 5, '0') WHERE id=$1`, [rc.id]); }
        await c.query(`INSERT INTO crm_booking_schedule(booking_id, seq, stage, pct, amount, trigger, due_date, demanded_at) VALUES ($1,1,$2,100,$3,'booking',(now() AT TIME ZONE 'Asia/Kolkata')::date, now())`, [bk.id, r.agreement ? `Agreement value (as per Excel ${today})` : `Pending as per Excel (${today})`, price]);
        await applyCharges(c, bk.id, []);
        await c.query(`UPDATE crm_units SET status='booked', hold_until=NULL, hold_by=NULL, updated_at=now() WHERE id=$1`, [x.id]);
        const first = [r.note, r.remark, r.docs].filter(Boolean).join(' · ');
        if (first) await c.query('INSERT INTO crm_booking_followups(booking_id, note, by_user) VALUES ($1,$2,$3)', [bk.id, `From Excel: ${first}`, u.userId]);
      });
      made++;
    }
    if (!dry) await this.audit.log(u, 'crm.booking.import', 'project', p.id, null, { sheet, bookings: made, new_units: newUnits });
    const sum = (a: string) => out.filter(o => o.action.includes(a)).length;
    return { sheet, project: p.name, dry_run: dry, rows: out, will_book: sum('book'), skipped: sum('skip'), available: sum('available'), booked: made, new_units: newUnits, total_pending: out.filter(o => o.action.includes('book')).reduce((s, o) => s + (o.pending ?? 0), 0), total_agreement: out.filter(o => o.action.includes('book')).reduce((s, o) => s + (o.agreement ?? 0), 0) };
  }
  /** Inventory from Excel: one row per unit – number, category, type (BHK), block, floor, carpet, saleable, price, facing, status. Existing units are updated; booked units keep their status. */
  @Perm('crm.inventory.manage') @Post('crm/projects/:id/units/import') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 << 20 } }))
  async units(@Param('id') id: string, @UploadedFile() file: any, @Body() b: any, @User() u: AuthUser) {
    if (!file) throw new BadRequestException('Choose the Excel file');
    const p = await this.db.one('SELECT id, name FROM projects WHERE id=$1', [idParam(id)]); if (!p) throw new NotFoundException('Project not found');
    const dry = String(b?.dry_run ?? 'true') !== 'false';
    const wb = new ExcelJS.Workbook(); try { await wb.xlsx.load(await cleanXlsx(file.buffer)); } catch { throw new BadRequestException('Could not read this Excel file'); }
    let ws: any = null, hr = 0, h: Record<string, number> = {};
    const only = b?.sheet ? String(b.sheet) : null; if (only && !wb.worksheets.some(w => w.name === only)) throw new BadRequestException(`Sheet "${only}" is not in this file`);
    for (const w of wb.worksheets) { if (only && w.name !== only) continue; for (let r = 1; r <= Math.min(w.rowCount, 15) && !hr; r++) { const t: string[] = []; w.getRow(r).eachCell((c: any, i: number) => { t[i] = String(c.text ?? '').trim().toUpperCase(); }); if (t.some(x => /^(UNIT|FLAT|SHOP|PLOT)\b/.test(x ?? '')) && t.filter(Boolean).length >= 2) { hr = r; t.forEach((x, i) => { if (x) h[x] = i; }); } } if (hr) { ws = w; break; } }
    if (!ws) throw new BadRequestException('No sheet with a "Unit no." column was found – use the sample file');
    const col = (...k: RegExp[]) => { const key = Object.keys(h).find(x => k.some(y => y.test(x))); return key ? h[key] : 0; };
    const C = { unit: col(/^(UNIT|FLAT|SHOP|PLOT)\b/), cat: col(/CATEGORY/), type: col(/^TYPE|BHK|CONFIG/), block: col(/BLOCK|WING|TOWER/), floor: col(/FLOOR/), carpet: col(/CARPET/), sale: col(/SALEABLE|SUPER|BUILT/), area: col(/^AREA|PLOT AREA/), rate: col(/^(?!.*(JANTRI|AGREEMENT)).*(PRICE|RATE|VALUE|COST)/), facing: col(/FACING/), status: col(/STATUS/), cons: col(/CONSTRUCTION/), jantri: col(/JANTRI/), owner: col(/OWNER|ALLOCATED/) };
    // JV: "Ownership / Allocated to" = Builder, Land Owner, Joint, Unallocated or a partner's name of this project
    const partners = (await this.db.q('SELECT id, name, kind FROM project_partners WHERE project_id=$1 AND is_active', [p.id])) as any[];
    const ownerOf = (t: string): { kind: string | null; partner_id: number | null; name: string } | null | 'unknown' => { const x = t.trim(); if (!x) return null; const pp = partners.find(q => q.name.toLowerCase() === x.toLowerCase());
      if (pp) return { kind: pp.kind === 'land_owner' ? 'land_owner' : pp.kind === 'builder' ? 'builder' : 'partner', partner_id: pp.id, name: pp.name };
      if (/^unalloc|^none$|^-$/i.test(x)) return { kind: null, partner_id: null, name: 'Unallocated' }; if (/joint/i.test(x)) return { kind: 'joint', partner_id: null, name: 'Joint' };
      if (/land\s*owner/i.test(x)) return { kind: 'land_owner', partner_id: null, name: 'Land owner' }; if (/builder|developer/i.test(x)) return { kind: 'builder', partner_id: null, name: 'Builder' }; return 'unknown'; };
    const FAC = ['East', 'West', 'North', 'South', 'North-East', 'North-West', 'South-East', 'South-West'];
    const out: any[] = []; const seen = new Set<string>(); let added = 0, updated = 0;
    const work = async (cx: any) => {
      for (let r = hr + 1; r <= ws.rowCount; r++) {
        const row = ws.getRow(r); const g = (i: number) => i ? String(row.getCell(i).text ?? '').trim() : '';
        const label = g(C.unit); if (!label || /total|note/i.test(label) || label.length > 30) continue;
        if (seen.has(label.toLowerCase())) { out.push({ row: r, unit: label, action: 'skip', why: 'unit number twice in the file' }); continue; } seen.add(label.toLowerCase());
        const type = g(C.type); const catTxt = g(C.cat) || type; const fl = g(C.floor); const floor = /^-?\d+$/.test(fl) ? Number(fl) : /ground|^g$/i.test(fl) ? 0 : null;
        const fc = FAC.find(f => f.toLowerCase() === g(C.facing).toLowerCase().replace(/\s+/g, '-')) ?? null; const st = g(C.status).toLowerCase();
        const ow = ownerOf(g(C.owner)); const ownNote = ow === 'unknown' ? `owner "${g(C.owner)}" is not a partner of this project – add the partner first` : undefined;
        const v = { construction_sqft: num(g(C.cons)), jantri_rate: num(g(C.jantri)), category: CAT(catTxt), config: CFG(type) ?? (type && !/shop|plot/i.test(type) ? type.slice(0, 60) : null), block: g(C.block) || null, floor, carpet_sqft: num(g(C.carpet)), saleable_sqft: num(g(C.sale)), area_sqft: num(g(C.area)) ?? num(g(C.sale)) ?? num(g(C.carpet)), rate: num(g(C.rate)), facing: fc,
          status: /hold/.test(st) ? 'hold' : /block|not for sale/.test(st) ? 'blocked' : /avail|^$/.test(st) ? 'available' : null };
        const cur = (await cx.query(`SELECT x.id, EXISTS (SELECT 1 FROM crm_bookings k WHERE k.unit_id=x.id AND k.status='active') booked FROM crm_units x WHERE x.project_id=$1 AND lower(x.label)=lower($2)`, [p.id, label])).rows[0];
        const note = /book|sold/.test(st) && !cur?.booked ? 'status "booked" needs a booking – add it in Bookings (or Import bookings)' : undefined;
        out.push({ row: r, unit: label, ...v, owner: ow && ow !== 'unknown' ? ow.name : null, action: cur ? 'update' : 'add', note: [note, ownNote].filter(Boolean).join(' · ') || undefined });
        if (dry) continue;
        const direct = can(u, 'crm.price.approve');
        const ks = ['category', 'config', 'block', 'floor', 'carpet_sqft', 'saleable_sqft', 'area_sqft', 'construction_sqft', 'jantri_rate', 'rate', 'facing'].filter(k => (v as any)[k] != null && (k !== 'rate' || direct));
        if (cur) { const sets = ks.map((k, i) => `"${k}"=$${i + 2}`); if (v.status && !cur.booked) sets.push(`status='${v.status}'`); if (sets.length) await cx.query(`UPDATE crm_units SET ${sets.join(',')}, updated_at=now() WHERE id=$1`, [cur.id, ...ks.map(k => (v as any)[k])]); updated++; }
        else { await cx.query(`INSERT INTO crm_units(project_id, label, status${ks.map(k => `,"${k}"`).join('')}) VALUES ($1,$2,$3${ks.map((_, i) => `,$${i + 4}`).join('')})`, [p.id, label, v.status ?? 'available', ...ks.map(k => (v as any)[k])]); added++; }
        if (ow && ow !== 'unknown') { const x = (await cx.query('SELECT id, owner_kind, owner_partner_id FROM crm_units WHERE project_id=$1 AND lower(label)=lower($2)', [p.id, label])).rows[0];
          if (x && ((x.owner_kind ?? null) !== ow.kind || (x.owner_partner_id ?? null) !== ow.partner_id)) { await cx.query('UPDATE crm_units SET owner_kind=$2, owner_partner_id=$3, owner_note=$4, owner_at=now() WHERE id=$1', [x.id, ow.kind, ow.partner_id, 'Excel upload']);
            await cx.query('INSERT INTO unit_owner_history(unit_id, project_id, old_kind, old_partner_id, new_kind, new_partner_id, reason, by_user) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [x.id, p.id, x.owner_kind, x.owner_partner_id, ow.kind, ow.partner_id, 'Excel upload', u.userId]); } }
        if (!direct && v.rate != null) { const uid = cur?.id ?? (await cx.query('SELECT id FROM crm_units WHERE project_id=$1 AND lower(label)=lower($2)', [p.id, label])).rows[0].id; const old = cur ? (await cx.query('SELECT rate FROM crm_units WHERE id=$1', [uid])).rows[0].rate : null; await priceChange(cx, u, uid, old, v.rate, 'Excel upload'); }
      }
    };
    if (dry) await work({ query: (q: string, v: any[]) => this.db.pool.query(q, v) }); else await this.db.tx(async c => { await work(c); await c.query('UPDATE projects SET for_sale=true WHERE id=$1', [p.id]); });
    if (!dry) await this.audit.log(u, 'crm.units.import', 'project', p.id, null, { added, updated });
    return { project: p.name, dry_run: dry, rows: out, will_add: out.filter(o => o.action === 'add').length, will_update: out.filter(o => o.action === 'update').length, skipped: out.filter(o => o.action === 'skip').length, added, updated };
  }

  private async addUnit(projectId: number, r: any, c?: any) {
    const q = c ? (s: string, v: any[]) => c.query(s, v).then((x: any) => x.rows) : (s: string, v: any[]) => this.db.q(s, v);
    const fl = /^\d+$/.test(r.floor) ? Number(r.floor) : /ground|shop/i.test(`${r.floor} ${r.type}`) ? 0 : null;
    return (await q(`INSERT INTO crm_units(project_id, label, floor, category, config, carpet_sqft, saleable_sqft, area_sqft, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'available') RETURNING *`,
      [projectId, r.unit, fl, CAT(r.type), CFG(r.type), r.carpet, r.saleable, r.saleable ?? r.carpet]))[0];
  }

  /** Payment follow-up: what the buyer said + next date. */
  /** Smart upload: reads every sheet, finds the unit table, guesses the project (by sheet name / title / PROJECT column) and the project type from the unit categories. Nothing is saved. */
  @Perm('crm.inventory.manage') @Post('crm/inventory/detect') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 << 20 } }))
  async detect(@UploadedFile() file: any) {
    if (!file) throw new BadRequestException('Choose the Excel file');
    const wb = new ExcelJS.Workbook(); try { await wb.xlsx.load(await cleanXlsx(file.buffer)); } catch { throw new BadRequestException('Could not read this Excel file – open it in Excel and "Save as" .xlsx'); }
    const projects = await this.db.q('SELECT id, name, code, crm_type FROM projects ORDER BY name') as any[];
    const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9\u0900-\u0aff]+/g, ' ').trim();
    const STOP = new Set(['project', 'the', 'and', 'sheet', 'list', 'inventory', 'units', 'unit', 'booking', 'bookings', 'master', 'data', 'phase', 'shree', 'deshik', 'infra']);
    const score = (text: string, name: string) => { const t = ` ${norm(text)} `; const tok = norm(name).split(' ').filter(w => w.length > 2 && !STOP.has(w)); if (!tok.length) return 0; return tok.filter(w => t.includes(` ${w} `) || t.includes(` ${w}s `)).length / tok.length; };
    const out: any[] = [];
    for (const ws of wb.worksheets) {
      let hr = 0; const h: Record<string, number> = {}; const before: string[] = [ws.name];
      for (let r = 1; r <= Math.min(ws.rowCount, 15) && !hr; r++) { const t: string[] = []; ws.getRow(r).eachCell((c: any, i: number) => { t[i] = String(c.text ?? '').trim(); });
        if (t.some(x => /^(UNIT|FLAT|SHOP|PLOT|VILLA|ROW ?HOUSE)\b/i.test(x ?? '')) && t.filter(Boolean).length >= 2) { hr = r; t.forEach((x, i) => { if (x) h[x.toUpperCase()] = i; }); } else before.push(...t.filter(Boolean)); }
      if (!hr) { out.push({ sheet: ws.name, usable: false, why: 'No “Unit / Flat / Shop / Plot no.” column in the first 15 rows' }); continue; }
      const col = (re: RegExp) => { const k = Object.keys(h).find(x => re.test(x)); return k ? h[k] : 0; };
      const C = { unit: col(/^(UNIT|FLAT|SHOP|PLOT|VILLA|ROW ?HOUSE)\b/), cat: col(/CATEGORY/), type: col(/^TYPE|BHK|CONFIG/), project: col(/^PROJECT|SCHEME|SITE/), block: col(/BLOCK|WING|TOWER/) };
      const cats: Record<string, number> = {}; const projVals = new Map<string, number>(); let rows = 0; const sample: string[] = [];
      for (let r = hr + 1; r <= ws.rowCount; r++) { const row = ws.getRow(r); const g = (i: number) => i ? String(row.getCell(i).text ?? '').trim() : '';
        const label = g(C.unit); if (!label || /total|note/i.test(label) || label.length > 30) continue; rows++; if (sample.length < 5) sample.push(label);
        const ct = CAT(`${g(C.cat)} ${g(C.type)} ${label} ${Object.keys(h).find(k => h[k] === C.unit) ?? ''}`); cats[ct] = (cats[ct] ?? 0) + 1;
        const pv = g(C.project); if (pv) projVals.set(pv, (projVals.get(pv) ?? 0) + 1); }
      const kinds = Object.keys(cats); const has = (k: string) => kinds.includes(k);
      const suggested_type = has('Row house') && !has('Flat') ? 'row_house' : has('Plot') && kinds.length === 1 ? 'plot' : (has('Shop') || has('Office')) && has('Flat') ? 'mixed' : has('Flat') ? 'apartment' : (has('Shop') || has('Office')) ? 'commercial' : 'row_house';
      const text = [...before, ...[...projVals.keys()]].join(' ');
      const ranked = projects.map(p => ({ id: p.id, name: p.name, crm_type: p.crm_type, score: Math.max(score(text, p.name), p.code ? (norm(text).includes(norm(p.code)) ? 1 : 0) : 0) })).filter(x => x.score >= 0.5).sort((a, b) => b.score - a.score);
      const topProj = [...projVals.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
      out.push({ sheet: ws.name, usable: true, header_row: hr, rows, sample, categories: cats, columns: Object.keys(h).slice(0, 20), suggested_type, project: ranked[0] ?? null, other_matches: ranked.slice(1, 4),
        suggested_name: topProj ?? (/^sheet\s*\d*$/i.test(ws.name) ? (before.slice(1).find(x => x.length > 3 && x.length < 60 && !/^\d/.test(x)) ?? ws.name) : ws.name), mixed_projects: projVals.size > 1 ? [...projVals.keys()].slice(0, 10) : [] });
    }
    if (!out.some(x => x.usable)) throw new BadRequestException('No sheet with a unit table was found – use the sample file');
    return { sheets: out };
  }
  @Perm('crm.receipts', 'crm.bookings', 'crm.leads.all') @Post('crm/bookings/:id/followup') async followup(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { note: { type: 'text', required: true, maxLen: 1000 }, next_at: 'string' });
    const next = d.next_at ? new Date(d.next_at) : null; if (next && isNaN(next.getTime())) throw new BadRequestException('Wrong next follow-up date');
    const bk = await this.db.one(`SELECT id FROM crm_bookings WHERE id=$1 AND status='active'`, [idParam(id)]); if (!bk) throw new NotFoundException('Booking not found');
    await this.db.tx(async c => { await c.query('INSERT INTO crm_booking_followups(booking_id, note, next_at, by_user) VALUES ($1,$2,$3,$4)', [bk.id, d.note, next, u.userId]); await c.query('UPDATE crm_bookings SET pay_followup_at=$2 WHERE id=$1', [bk.id, next]); });
    return { ok: true, history: await this.db.q(`SELECT f.at, f.note, f.next_at, COALESCE(u.email,'') by FROM crm_booking_followups f LEFT JOIN users u ON u.id=f.by_user WHERE booking_id=$1 ORDER BY at DESC LIMIT 30`, [bk.id]) };
  }
}
