import { BadRequestException, Body, Controller, Get, Post, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import crypto from 'crypto';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, Perm, User, can } from '../core/auth';
import { fieldRights } from '../core/fields';
import { idParam } from '../core/validate';
import { BookingEditController, PAY_MODES } from './booking-edit';
import { PaymentsController } from './payments';
import { CrmCustomersController, CUSTOMER_XL_COLS } from './crm-customers';

/**
 * Bookings & payments in bulk – by ticking rows in the software, or with one Excel file that has ALL the data
 * (sheet "Bookings" = customer + deal details, sheet "Payments" = every receipt). Edit the cells, upload the same file:
 * a preview shows every change and every problem, nothing is saved until the person confirms.
 * Every change goes through the same checks as a single edit (rights, history line with the reason, charges and
 * instalments worked out again on a new price). Payments: correct, mark verified, or add (a row without Receipt ID).
 * Nothing is deleted from Excel.
 */
const LOAN_ST: Record<string, string> = { 'docs pending': 'docs_pending', docs_pending: 'docs_pending', 'in process': 'in_process', in_process: 'in_process', sanctioned: 'sanctioned', disbursed: 'disbursed' };
const LOAN_LBL: Record<string, string> = { docs_pending: 'Docs pending', in_process: 'In process', sanctioned: 'Sanctioned', disbursed: 'Disbursed' };
type Kind = 'date' | 'money' | 'text' | 'partner' | 'loan';
const DEAL: [string, string, Kind, 'price' | 'loan' | null][] = [
  ['CP / associate', 'partner_id', 'partner', null], ['Booked on (YYYY-MM-DD)', 'booked_on', 'date', null], ['Price (₹)', 'price', 'money', 'price'], ['Discount (₹)', 'discount', 'money', 'price'],
  ['Agreement value (₹)', 'agreement_value', 'money', 'price'], ['Agreement date (YYYY-MM-DD)', 'agreement_date', 'date', null], ['Registry date (YYYY-MM-DD)', 'registry_date', 'date', null],
  ['Registry no', 'registry_no', 'text', null], ['Loan bank', 'loan_bank', 'text', 'loan'], ['Loan amount (₹)', 'loan_amount', 'money', 'loan'], ['Loan status', 'loan_status', 'loan', 'loan']];
const PAY: [string, string][] = [['Receipt ID', 'id'], ['Booking ID', 'booking_id'], ['Project', ''], ['Unit', ''], ['Buyer', ''], ['Receipt no', ''], ['Paid on (YYYY-MM-DD)', 'paid_on'], ['Amount (₹)', 'amount'],
  ['Mode', 'mode'], ['Reference / UTR', 'reference'], ['Payer bank', 'payer_bank'], ['Cheque / DD no', 'instrument_no'], ['For instalment', 'for_stage'], ['Verified (Yes/No)', 'verified']];
const PAY_EDIT = ['paid_on', 'amount', 'mode', 'reference', 'payer_bank', 'instrument_no', 'for_stage'];
const iso = (v: any) => v == null || v === '' ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim().slice(0, 10);
const r2 = (n: number) => Math.round(n * 100) / 100;
const MAX = 2000;

@Controller()
export class BulkEditController {
  constructor(private db: Db, private audit: Audit, private edit: BookingEditController, private pay: PaymentsController, private cust: CrmCustomersController) {}

  private scope(u: AuthUser, p: any[]) { if (can(u, 'crm.leads.all') || can(u, 'crm.receipts')) return 'TRUE'; p.push(u.userId); return `b.owner_user_id=$${p.length}`; }

  /** All payments (for the payments table with tick boxes). */
  @Perm('crm.receipts') @Get('crm/receipts') async receipts(@Query() q: any) {
    const p: any[] = []; const w = ['TRUE'];
    if (q.project_id) { p.push(idParam(q.project_id)); w.push(`x.project_id=$${p.length}`); }
    if (q.from) { p.push(iso(q.from)); w.push(`r.paid_on >= $${p.length}::date`); } if (q.to) { p.push(iso(q.to)); w.push(`r.paid_on <= $${p.length}::date`); }
    if (q.mode) { p.push(String(q.mode)); w.push(`r.mode=$${p.length}`); }
    if (q.verified === 'no') w.push('r.verified_at IS NULL'); if (q.verified === 'yes') w.push('r.verified_at IS NOT NULL');
    if (q.q) { p.push(`%${String(q.q).toLowerCase()}%`); w.push(`(lower(b.buyer_name) LIKE $${p.length} OR lower(x.label) LIKE $${p.length} OR lower(COALESCE(r.receipt_no,'')) LIKE $${p.length} OR lower(COALESCE(r.reference,'')) LIKE $${p.length})`); }
    return this.db.q(`SELECT r.id, r.booking_id, r.receipt_no, r.paid_on, r.amount::float, r.mode, r.reference, r.payer_bank, r.instrument_no, r.for_stage, r.verified_at, b.buyer_name, x.label unit, p.name project
      FROM crm_receipts r JOIN crm_bookings b ON b.id=r.booking_id JOIN crm_units x ON x.id=b.unit_id JOIN projects p ON p.id=x.project_id WHERE ${w.join(' AND ')} ORDER BY r.paid_on DESC, r.id DESC LIMIT 2000`, p);
  }

  /** One Excel with everything: Bookings (customer + deal) and Payments, filled with today's data. */
  @Perm('crm.bookings', 'crm.receipts') @Get('crm/bulk-edit/export') async export(@Query('project_id') projectId: string, @User() u: AuthUser, @Res({ passthrough: true }) res: any) {
    const p: any[] = []; const w = [`b.status='active'`, this.scope(u, p)];
    if (projectId) { p.push(idParam(projectId)); w.push(`x.project_id=$${p.length}`); }
    const bks = await this.db.q(`SELECT b.*, b.price::float, b.discount::float, b.agreement_value::float, b.loan_amount::float, pr.name project, x.label unit, ou.email owner_email, cp.name partner
      FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects pr ON pr.id=x.project_id LEFT JOIN users ou ON ou.id=b.owner_user_id LEFT JOIN crm_partners cp ON cp.id=b.partner_id
      WHERE ${w.join(' AND ')} ORDER BY pr.name, length(x.label), x.label`, p);
    const f = fieldRights(u); const wb = new ExcelJS.Workbook();
    const head = (ws: ExcelJS.Worksheet, cols: string[], widths: number[]) => { ws.addRow(cols); ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }; ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE97039' } }; widths.forEach((x, i) => { ws.getColumn(i + 1).width = x; }); ws.views = [{ state: 'frozen', ySplit: 1, xSplit: 3 }]; };
    const ws = wb.addWorksheet('Bookings'); const bCols = [...CUSTOMER_XL_COLS.map(c => c[0]), ...DEAL.map(d => d[0])];
    head(ws, bCols, bCols.map(c => Math.max(12, Math.min(30, c.length + 2))));
    for (const b of bks) ws.addRow([b.id, b.project, b.unit, b.buyer_name, b.phone, b.buyer_email ?? '', b.buyer_address ?? '', iso(b.buyer_dob), iso(b.buyer_anniversary), b.owner_email ?? '', b.remarks ?? '',
      b.partner ?? '', iso(b.booked_on), f.price ? b.price : '', f.price ? b.discount : '', f.price ? (b.agreement_value ?? '') : '', iso(b.agreement_date), iso(b.registry_date), b.registry_no ?? '',
      f.loan ? b.loan_bank ?? '' : '', f.loan ? (b.loan_amount ?? '') : '', f.loan ? LOAN_LBL[b.loan_status] ?? '' : '']);
    ws.getColumn(5).numFmt = '@';
    if (can(u, 'crm.receipts') || f.payments) {
      const rp: any[] = []; const rw = [`b.status='active'`, this.scope(u, rp)]; if (projectId) { rp.push(idParam(projectId)); rw.push(`x.project_id=$${rp.length}`); }
      const rs = await this.db.q(`SELECT r.*, r.amount::float, b.buyer_name, x.label unit, pr.name project FROM crm_receipts r JOIN crm_bookings b ON b.id=r.booking_id JOIN crm_units x ON x.id=b.unit_id JOIN projects pr ON pr.id=x.project_id
        WHERE ${rw.join(' AND ')} ORDER BY pr.name, length(x.label), x.label, r.paid_on, r.id`, rp);
      const ps = wb.addWorksheet('Payments'); head(ps, PAY.map(c => c[0]), [11, 11, 20, 10, 24, 14, 16, 14, 11, 22, 18, 14, 20, 14]);
      for (const r of rs) ps.addRow([r.id, r.booking_id, r.project, r.unit, r.buyer_name, r.receipt_no ?? '', iso(r.paid_on), r.amount, r.mode, r.reference ?? '', r.payer_bank ?? '', r.instrument_no ?? '', r.for_stage ?? '', r.verified_at ? 'Yes' : 'No']);
    }
    const h = wb.addWorksheet('How to fill'); h.getColumn(1).width = 120;
    ['Change only the cells you want. Do not change Booking ID / Receipt ID, Project or Unit.', 'Upload this same file: you will see every change and every problem first. Nothing is saved until you confirm.',
      'Dates as YYYY-MM-DD. Money in rupees without commas. Mobile 10 digits. Sales person = their login email. CP / associate = the name exactly as in Associates.',
      `Loan status: ${Object.values(LOAN_LBL).join(' / ')}. Payment mode: ${PAY_MODES.join(' / ')}.`,
      'A new price or discount keeps each instalment\'s share and works the charges out again (only people with price rights).',
      'Payments sheet: correct a receipt, write Yes in "Verified" once the money is in the bank, or add a new row with Booking ID (no Receipt ID) to enter a new payment.',
      'Removing a booking or a receipt is never done from Excel – do it in the booking.', 'Blank price / loan columns = you do not have the right to see them; they are left as they are.'].forEach(t => h.addRow([t]));
    await this.audit.log(u, 'crm.bulk_edit.export', 'crm_booking', projectId || 'all', null, { bookings: bks.length });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', 'attachment; filename="bookings-and-payments.xlsx"');
    return new StreamableFile(Buffer.from(await wb.xlsx.writeBuffer()));
  }

  private async readFile(file: any) {
    if (!file?.buffer?.length) throw new BadRequestException('Choose the Excel file');
    const wb = new ExcelJS.Workbook(); try { await wb.xlsx.load(file.buffer); } catch { throw new BadRequestException('This is not an Excel (.xlsx) file'); }
    const cell = (c: any) => c && typeof c === 'object' && 'text' in c ? c.text : c && typeof c === 'object' && 'result' in c ? c.result : c instanceof Date ? c.toISOString().slice(0, 10) : c;
    const sheet = (name: string, cols: string[]) => { const ws = wb.getWorksheet(name); if (!ws) return null; const hd = (ws.getRow(1).values as any[]).slice(1).map(v => String(v ?? '').trim().toLowerCase());
      const idx = cols.map(c => hd.indexOf(c.toLowerCase())); const rows: any[] = [];
      ws.eachRow((row, n) => { if (n === 1) return; const o: any = { row: n }; let any = false; cols.forEach((c, i) => { if (idx[i] < 0) return; const v = cell(row.getCell(idx[i] + 1).value); o[c] = v == null ? '' : v; if (o[c] !== '') any = true; }); if (any) rows.push(o); });
      return { rows, has: (c: string) => idx[cols.indexOf(c)] >= 0 }; };
    const B = sheet('Bookings', [...CUSTOMER_XL_COLS.map(c => c[0]), ...DEAL.map(d => d[0])]); const P = sheet('Payments', PAY.map(c => c[0]));
    if (!B && !P) throw new BadRequestException('Sheets "Bookings" / "Payments" not found – download the Excel from this screen first');
    const cust: any[] = [], deal: any[] = [], pays: any[] = [];
    for (const r of B?.rows ?? []) {
      const id = Number(r['Booking ID']); const c: any = { row: r.row, booking_id: id }; const d: any = { row: r.row, booking_id: id };
      for (const [h, f] of CUSTOMER_XL_COLS) if (f && B!.has(h)) c[f] = r[h];
      for (const [h, f] of DEAL) if (B!.has(h)) d[f] = r[h];
      cust.push(c); deal.push(d);
    }
    for (const r of P?.rows ?? []) { const o: any = { row: r.row }; for (const [h, f] of PAY) if (f && P!.has(h)) o[f] = r[h]; pays.push(o); }
    if (cust.length > MAX || pays.length > MAX) throw new BadRequestException(`At most ${MAX} rows per sheet`);
    return { cust_rows: cust, deal_rows: deal, pay_rows: pays };
  }

  /** Booking deal fields: what would change (same rules as one booking). */
  private async dealPreview(u: AuthUser, rows: any[]) {
    const f = fieldRights(u); const partners = await this.db.q('SELECT id, name FROM crm_partners'); const byName = new Map<string, number>(partners.map((x: any) => [x.name.trim().toLowerCase(), x.id]));
    const pName = new Map<number, string>(partners.map((x: any) => [x.id, x.name])); const out: any[] = []; const seen = new Set<number>();
    for (const raw of rows) {
      const id = Number(raw.booking_id); const base = { row: raw.row, booking_id: id || null, unit: null as any, project: null as any, buyer_name: null as any, changes: [] as any[], errors: [] as string[], values: {} as any };
      if (!id) { if (DEAL.some(([, k]) => raw[k] != null && raw[k] !== '')) out.push({ ...base, errors: ['Booking ID is missing'] }); continue; }
      if (seen.has(id)) { out.push({ ...base, errors: ['Same booking appears twice'] }); continue; } seen.add(id);
      const p: any[] = [id]; const b = await this.db.one(`SELECT b.*, b.price::float, b.discount::float, b.agreement_value::float, b.loan_amount::float, x.label unit, pr.name project FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects pr ON pr.id=x.project_id WHERE b.id=$1 AND ${this.scope(u, p)}`, p);
      if (!b) { out.push({ ...base, errors: ['Booking not found, or not yours'] }); continue; }
      const o = { ...base, unit: b.unit, project: b.project, buyer_name: b.buyer_name };
      if (b.status !== 'active') { if (DEAL.some(([, k]) => k in raw)) out.push({ ...o, errors: ['Booking is cancelled'] }); continue; }
      for (const [label, k, kind, right] of DEAL) {
        if (!(k in raw) || raw[k] === undefined) continue; let v: any = typeof raw[k] === 'string' ? raw[k].trim() : raw[k];
        if (v === '' && (right || kind === 'money' || kind === 'date')) continue; // blank money / date / hidden cells never wipe a value
        let nv: any, ov: any = b[k];
        if (kind === 'date') { nv = iso(v); ov = iso(ov); if (!/^\d{4}-\d{2}-\d{2}$/.test(nv)) { o.errors.push(`${label}: write the date as YYYY-MM-DD`); continue; } }
        else if (kind === 'money') { nv = Number(String(v).replace(/[₹,\s]/g, '')); if (!(nv >= 0 && nv <= 1e10)) { o.errors.push(`${label}: wrong amount`); continue; } nv = r2(nv); ov = ov == null ? null : r2(Number(ov)); }
        else if (kind === 'partner') { if (v === '' || /^(none|-)$/i.test(v)) nv = null; else { nv = byName.get(String(v).toLowerCase()) ?? null; if (!nv) { o.errors.push(`CP / associate "${v}" not found in Associates`); continue; } } }
        else if (kind === 'loan') { nv = LOAN_ST[String(v).toLowerCase()]; if (!nv) { o.errors.push(`Loan status: write ${Object.values(LOAN_LBL).join(' / ')}`); continue; } }
        else { nv = String(v).slice(0, 120) || null; }
        if (String(nv ?? '') === String(ov ?? '')) continue;
        if (right === 'price' && !f.price) { o.errors.push(`${label}: you cannot change the price, discount or agreement value`); continue; }
        if (right === 'loan' && !f.loan) { o.errors.push(`${label}: you cannot change loan details`); continue; }
        o.values[k] = nv; const show = (x: any) => kind === 'partner' ? (x ? pName.get(x) : '—') : kind === 'loan' ? LOAN_LBL[x] ?? x : x;
        o.changes.push({ field: k, label: label.replace(/ \(.*\)$/, ''), old: show(ov), new: show(nv) });
      }
      const price = o.values.price ?? b.price, disc = o.values.discount ?? b.discount; if (disc >= price) o.errors.push('Discount must be less than the price');
      if (o.changes.length || o.errors.length) out.push(o);
    }
    return out;
  }

  /** Payments: corrections, "verified", or new payments (row without Receipt ID). */
  private async payPreview(u: AuthUser, rows: any[]) {
    const out: any[] = []; const seen = new Set<number>(); const accts = can(u, 'crm.receipts'); const addRight = accts || fieldRights(u).payments;
    for (const raw of rows) {
      const rid = Number(raw.id); const base = { row: raw.row, receipt_id: rid || null, booking_id: Number(raw.booking_id) || null, receipt_no: null as any, unit: null as any, buyer_name: null as any, action: 'edit', changes: [] as any[], errors: [] as string[], values: {} as any, verify: false };
      const norm = (k: string, v: any) => { if (v == null || v === '') return ''; if (k === 'paid_on') return iso(v); if (k === 'amount') return r2(Number(String(v).replace(/[₹,\s]/g, ''))); return String(v).trim(); };
      if (!rid) {
        if (!base.booking_id) { out.push({ ...base, action: 'new', errors: ['Write the Booking ID (or the Receipt ID to correct a payment)'] }); continue; }
        const p: any[] = [base.booking_id]; const b = await this.db.one(`SELECT b.id, b.status, b.buyer_name, x.label unit FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id WHERE b.id=$1 AND ${this.scope(u, p)}`, p);
        const o = { ...base, action: 'new', unit: b?.unit, buyer_name: b?.buyer_name };
        if (!b) { out.push({ ...o, errors: ['Booking not found, or not yours'] }); continue; } if (b.status !== 'active') { out.push({ ...o, errors: ['Booking is cancelled'] }); continue; }
        if (!addRight) { out.push({ ...o, errors: ['You cannot enter payments'] }); continue; }
        const v: any = {}; for (const k of PAY_EDIT) { const x = norm(k, raw[k]); if (x !== '') v[k] = x; }
        if (!(v.amount > 0)) o.errors.push('Amount is missing'); if (!v.paid_on) o.errors.push('Paid on date is missing'); else if (!/^\d{4}-\d{2}-\d{2}$/.test(v.paid_on)) o.errors.push('Paid on: write YYYY-MM-DD');
        if (!v.mode || !(PAY_MODES as readonly string[]).includes(v.mode)) o.errors.push(`Mode: write ${PAY_MODES.join(' / ')}`);
        o.values = v; o.changes = [{ field: 'new', label: 'New payment', old: '—', new: `₹${Number(v.amount || 0).toLocaleString('en-IN')} · ${v.mode ?? '?'} · ${v.paid_on ?? '?'}` }]; out.push(o); continue;
      }
      if (seen.has(rid)) { out.push({ ...base, errors: ['Same receipt appears twice'] }); continue; } seen.add(rid);
      const p: any[] = [rid]; const r = await this.db.one(`SELECT r.*, r.amount::float, b.buyer_name, b.status, x.label unit FROM crm_receipts r JOIN crm_bookings b ON b.id=r.booking_id JOIN crm_units x ON x.id=b.unit_id WHERE r.id=$1 AND ${this.scope(u, p)}`, p);
      if (!r) { out.push({ ...base, errors: ['Receipt not found, or not yours'] }); continue; }
      const o = { ...base, booking_id: r.booking_id, receipt_no: r.receipt_no, unit: r.unit, buyer_name: r.buyer_name };
      for (const k of PAY_EDIT) {
        if (!(k in raw)) continue; const nv = norm(k, raw[k]); const ov = norm(k, r[k]); if (nv === '' && ['paid_on', 'amount', 'mode'].includes(k)) continue; if (String(nv) === String(ov)) continue;
        if (k === 'amount' && !(Number(nv) > 0)) { o.errors.push('Amount: wrong number'); continue; }
        if (k === 'paid_on' && !/^\d{4}-\d{2}-\d{2}$/.test(String(nv))) { o.errors.push('Paid on: write YYYY-MM-DD'); continue; }
        if (k === 'mode' && !(PAY_MODES as readonly string[]).includes(String(nv))) { o.errors.push(`Mode: write ${PAY_MODES.join(' / ')}`); continue; }
        o.values[k] = nv === '' ? null : nv; o.changes.push({ field: k, label: PAY.find(x => x[1] === k)![0].replace(/ \(.*\)$/, ''), old: ov || '—', new: nv || '—' });
      }
      const ver = String(raw.verified ?? '').trim().toLowerCase();
      if (['yes', 'y', 'true', '1', 'verified'].includes(ver) && !r.verified_at) { o.verify = true; o.changes.push({ field: 'verified', label: 'Verified', old: 'No', new: 'Yes' }); }
      if (['no', 'n'].includes(ver) && r.verified_at) o.errors.push('A verified receipt cannot be made un-verified from Excel');
      if (o.changes.length && !accts) o.errors.push('Only Accounts can correct or verify payments');
      if (r.status !== 'active' && o.changes.length) o.errors.push('Booking is cancelled');
      if (o.changes.length || o.errors.length) out.push(o);
    }
    return out;
  }

  private async previewAll(u: AuthUser, src: any) {
    const cust = src.cust_rows?.length ? await (this.cust as any).previewRows(u, src.cust_rows) : { rows: [] };
    const custRows = (cust.rows as any[]).filter(r => r.changes.length || r.errors.length);
    const deal = src.deal_rows?.length ? await this.dealPreview(u, src.deal_rows) : [];
    const pays = src.pay_rows?.length ? await this.payPreview(u, src.pay_rows) : [];
    const n = (a: any[]) => ({ ok: a.filter(r => !r.errors.length && r.changes.length).length, bad: a.filter(r => r.errors.length).length });
    return { customers: custRows, deals: deal, payments: pays, counts: { customers: n(custRows), deals: n(deal), payments: n(pays) } };
  }

  /** Step 1 – what would change. Either the Excel (multipart) or JSON { cust_rows, deal_rows, pay_rows } from tick boxes. */
  @Perm('crm.bookings', 'crm.receipts') @Post('crm/bulk-edit/preview') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 << 20 } }))
  async preview(@UploadedFile() file: any, @Body() body: any, @User() u: AuthUser) {
    const src = file ? await this.readFile(file) : { cust_rows: Array.isArray(body?.cust_rows) ? body.cust_rows : [], deal_rows: Array.isArray(body?.deal_rows) ? body.deal_rows : [], pay_rows: Array.isArray(body?.pay_rows) ? body.pay_rows : [] };
    if (!src.cust_rows.length && !src.deal_rows.length && !src.pay_rows.length) throw new BadRequestException('Nothing to check');
    if ([src.cust_rows, src.deal_rows, src.pay_rows].some(a => a.length > MAX)) throw new BadRequestException(`At most ${MAX} rows at a time`);
    return { ...(await this.previewAll(u, src)), source: src };
  }

  /** Step 2 – after the person confirmed. Checked again; only rows without problems are saved, each with a history line. */
  @Perm('crm.bookings', 'crm.receipts') @Post('crm/bulk-edit/apply') async apply(@Body() body: any, @User() u: AuthUser) {
    if (body?.confirm !== true) throw new BadRequestException('Confirm the changes first');
    const src = body?.source ?? {}; for (const k of ['cust_rows', 'deal_rows', 'pay_rows']) { if (!Array.isArray(src[k])) src[k] = []; if (src[k].length > MAX) throw new BadRequestException(`At most ${MAX} rows at a time`); }
    const batch = 'E' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(2).toString('hex').toUpperCase();
    const reason = `${String(body?.reason ?? '').trim().slice(0, 200) || 'Bulk update'} (batch ${batch})`;
    const pv = await this.previewAll(u, src); const failed: any[] = []; let customers = 0, deals = 0, payments = 0, verified = 0, added = 0;
    const okCust = pv.customers.filter((r: any) => !r.errors.length && r.changes.length);
    if (okCust.length) { const ids = new Set(okCust.map((r: any) => r.booking_id)); const r = await (this.cust as any).applyBulk({ rows: src.cust_rows.filter((x: any) => ids.has(Number(x.booking_id))), confirm: true }, u); customers = r.saved; }
    for (const r of pv.deals) { if (r.errors.length || !r.changes.length) continue;
      try { await this.edit.details(String(r.booking_id), { ...r.values, reason }, u); deals++; } catch (e: any) { failed.push({ row: r.row, unit: r.unit, error: e?.response?.message ?? e.message }); } }
    for (const r of pv.payments) { if (r.errors.length || !r.changes.length) continue;
      try {
        if (r.action === 'new') { await this.edit.payments(String(r.booking_id), { payments: [r.values], reason }, u); added++; continue; }
        if (Object.keys(r.values).length) { await this.edit.editReceipt(String(r.receipt_id), { ...r.values, reason }, u); payments++; }
        if (r.verify) { await this.pay.verify(String(r.receipt_id), u); verified++; }
      } catch (e: any) { failed.push({ row: r.row, unit: r.unit, receipt: r.receipt_no, error: e?.response?.message ?? e.message }); } }
    const counts = { customers, deals, payments_corrected: payments, payments_verified: verified, payments_added: added };
    await this.audit.log(u, 'crm.bulk_edit.apply', 'crm_booking', batch, null, { ...counts, failed: failed.length });
    return { batch, ...counts, failed, not_saved: pv.counts.customers.bad + pv.counts.deals.bad + pv.counts.payments.bad };
  }
}
