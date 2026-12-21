import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import { Db, Q } from '../core/db';
import { Files } from '../core/files';
import { Audit } from '../core/audit';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam } from '../core/validate';
import { cleanXlsx } from './crm-import';
import { scheduleOf, verifiedSum, pendingSum } from './crm-lib';

/**
 * Payments in full detail: who paid, from which bank, cheque / DD / UTR, into which company account, for which instalment,
 * proof files. Cheque register: post-dated → in hand → deposited → cleared (becomes a receipt) or bounced / failed (never
 * counted as money received). Receipts are verified by Accounts. Cash of ₹2 lakh or more from one person in a day is refused
 * (Income-tax Act s.269ST). Client page with every booking of a person, statement of account, UPI link, money moved from a
 * cancelled booking to a new one, bank statement matching.
 */
export const PAY_MODES = ['RTGS', 'NEFT', 'IMPS', 'UPI', 'Cheque', 'Cash', 'Home loan', 'DD', 'Card', 'TDS', 'Transfer'] as const;
export const PAYER_TYPES = ['buyer', 'co_applicant', 'bank_loan', 'relative', 'company', 'other'] as const;
export const CASH_LIMIT = 200000;
const r2 = (n: number) => Math.round(n * 100) / 100;
const ymd = (d: any) => (d instanceof Date ? d.toISOString() : String(d ?? '')).slice(0, 10);
const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const str = (v: any, n = 120) => (v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim().slice(0, n));
const p10 = (p: any) => String(p ?? '').replace(/\D/g, '').slice(-10);

/** Checks the extra details of a payment (all optional). Full account numbers are refused – only the last 4 digits are kept. */
export function cleanPayDetails(b: any) {
  const out: any = {};
  if (b?.payer_type != null && b.payer_type !== '') { if (!(PAYER_TYPES as readonly string[]).includes(b.payer_type)) throw new BadRequestException('Choose who paid'); out.payer_type = b.payer_type; }
  for (const k of ['payer_name', 'payer_bank', 'payer_branch', 'instrument_no', 'for_stage']) if (b?.[k] !== undefined) out[k] = str(b[k], k === 'for_stage' ? 80 : 100);
  if (b?.payer_acc_last4 !== undefined && b.payer_acc_last4 !== null && b.payer_acc_last4 !== '') {
    const d = String(b.payer_acc_last4).replace(/\D/g, '');
    if (d.length > 4) throw new BadRequestException('Enter only the last 4 digits of the account number');
    if (d.length !== 4) throw new BadRequestException('Last 4 digits of the account must be 4 numbers');
    out.payer_acc_last4 = d;
  }
  if (b?.instrument_date) { const d = ymd(b.instrument_date); if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new BadRequestException('Wrong cheque date'); out.instrument_date = d; }
  if (b?.to_account_id) { const n = Number(b.to_account_id); if (!Number.isInteger(n) || n <= 0) throw new BadRequestException('Choose the company account'); out.to_account_id = n; }
  if (b?.file_ids !== undefined) { const f = (Array.isArray(b.file_ids) ? b.file_ids : []).map(Number).filter((x: number) => Number.isInteger(x) && x > 0).slice(0, 10); out.file_ids = f.length ? f : null; }
  return out;
}
/** s.269ST: no cash of ₹2,00,000 or more from one person in one day (all bookings of the same mobile number together). */
export async function cashCheck(c: Q, bookingId: number, paidOn: string, amount: number, ignoreReceiptId?: number) {
  const b = (await c.query('SELECT phone FROM crm_bookings WHERE id=$1', [bookingId])).rows[0]; if (!b) return;
  const already = Number((await c.query(`SELECT COALESCE(sum(r.amount),0)::float s FROM crm_receipts r JOIN crm_bookings b ON b.id=r.booking_id
    WHERE r.mode='Cash' AND r.paid_on=$2 AND right(regexp_replace(b.phone,'\\D','','g'),10)=$1 AND r.id<>$3`, [p10(b.phone), paidOn, ignoreReceiptId ?? 0])).rows[0].s);
  if (already + amount >= CASH_LIMIT) throw new BadRequestException(`Cash of ₹2,00,000 or more from one person in a day is not allowed (Income-tax Act s.269ST). Already received in cash that day: ₹${already.toLocaleString('en-IN')}. Take the rest by cheque / bank transfer.`);
}
/** Inserts a receipt with all details and gives it its number. Verified at once when entered by Accounts (crm.receipts). */
export async function insertReceipt(c: Q, bookingId: number, d: any, u: AuthUser) {
  if (d.to_account_id && !(await c.query('SELECT 1 FROM crm_company_accounts WHERE id=$1', [d.to_account_id])).rowCount) throw new BadRequestException('Company account not found');
  if (d.mode === 'Cash') await cashCheck(c, bookingId, ymd(d.paid_on), Number(d.amount));
  const verified = can(u, 'crm.receipts');
  const r = (await c.query(`INSERT INTO crm_receipts(booking_id, paid_on, amount, mode, reference, note, created_by, payer_type, payer_name, payer_bank, payer_branch, payer_acc_last4, instrument_no, instrument_date, to_account_id, for_stage, file_ids, verified_by, verified_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING *`,
    [bookingId, d.paid_on, d.amount, d.mode, d.reference ?? null, d.note ?? null, u.userId, d.payer_type ?? null, d.payer_name ?? null, d.payer_bank ?? null, d.payer_branch ?? null, d.payer_acc_last4 ?? null,
      d.instrument_no ?? null, d.instrument_date ?? null, d.to_account_id ?? null, d.for_stage ?? null, d.file_ids ?? null, verified ? u.userId : null, verified ? new Date() : null])).rows[0];
  return (await c.query(`UPDATE crm_receipts SET receipt_no='SDI-R-' || lpad(id::text, 5, '0') WHERE id=$1 RETURNING *`, [r.id])).rows[0];
}
const hist = (h: any[], what: string, u: AuthUser, extra: any = {}) => JSON.stringify([...(Array.isArray(h) ? h : []), { at: new Date().toISOString(), what, by: u.userId, ...extra }]);
const CHQ_COLS = `q.*, q.amount::float, q.bounce_charge::float, b.buyer_name, b.phone, x.label unit, p.name project, p.id project_id, ca.label to_account, r.receipt_no`;
const CHQ_FROM = `FROM crm_cheques q JOIN crm_bookings b ON b.id=q.booking_id JOIN crm_units x ON x.id=b.unit_id JOIN projects p ON p.id=x.project_id LEFT JOIN crm_company_accounts ca ON ca.id=q.to_account_id LEFT JOIN crm_receipts r ON r.id=q.receipt_id`;

@Controller()
export class PaymentsController {
  constructor(private db: Db, private audit: Audit, private files: Files) {}
  /** Photo / PDF of a cheque, bank slip or payment screenshot (kept with Accounts files: only Accounts and the person who uploaded it can open it). */
  @Perm('crm.receipts', 'crm.bookings') @Post('crm/payment-proof') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 15 << 20 } }))
  async proof(@UploadedFile() file: any, @User() u: AuthUser) { const f = await this.files.save(file, 'accounts', null, u); return { id: f.id, name: f.original_name }; }
  private reason(b: any) { const r = String(b?.reason ?? '').trim(); if (r.length < 3) throw new BadRequestException('Write the reason'); return r.slice(0, 300); }
  private async bookingFor(c: Q, id: number, u: AuthUser, lock = false) {
    const bk = (await c.query(`SELECT b.*, (b.price-b.discount)::float net FROM crm_bookings b WHERE b.id=$1 ${lock ? 'FOR UPDATE' : ''}`, [id])).rows[0]; if (!bk) throw new NotFoundException('Booking not found');
    if (!can(u, 'crm.leads.all') && !can(u, 'crm.receipts') && bk.owner_user_id !== u.userId) throw new ForbiddenException('Not your booking');
    return bk;
  }
  private bookingHist(c: Q, bookingId: number, kind: string, summary: string, u: AuthUser, reason: string | null = null, nw: any = null) {
    return c.query('INSERT INTO crm_booking_history(booking_id, kind, summary, new, reason, by_user) VALUES ($1,$2,$3,$4,$5,$6)', [bookingId, kind, summary, nw ? JSON.stringify(nw) : null, reason, u.userId]);
  }

  /* ---------------------------------------------------------------- company bank accounts (+ UPI) */
  @Perm('crm.receipts', 'crm.bookings', 'settings.manage') @Get('crm/company-accounts') accounts() {
    return this.db.q(`SELECT a.*, p.name project FROM crm_company_accounts a LEFT JOIN projects p ON p.id=a.project_id WHERE a.is_active ORDER BY a.is_default DESC, a.label`);
  }
  @Perm('settings.manage', 'crm.receipts') @Post('crm/company-accounts') async addAccount(@Body() b: any, @User() u: AuthUser) { return this.saveAccount(null, b, u); }
  @Perm('settings.manage', 'crm.receipts') @Put('crm/company-accounts/:id') async updAccount(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) { return this.saveAccount(idParam(id), b, u); }
  private async saveAccount(id: number | null, b: any, u: AuthUser) {
    if (!can(u, 'settings.manage') && !can(u, 'crm.receipts')) throw new ForbiddenException();
    const label = str(b?.label, 80); if (!label) throw new BadRequestException('Name of the account is required');
    const last4 = b?.last4 ? String(b.last4).replace(/\D/g, '') : null; if (last4 && last4.length !== 4) throw new BadRequestException('Enter only the last 4 digits of the account number');
    const upi = str(b?.upi_id, 130); if (upi && !/^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9.-]{2,64}$/.test(upi)) throw new BadRequestException('UPI ID looks wrong (example: shreedeshik@hdfcbank)');
    const ifsc = str(b?.ifsc, 11); if (ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(ifsc)) throw new BadRequestException('IFSC looks wrong');
    const vals = [label, str(b?.bank, 80), last4, ifsc?.toUpperCase() ?? null, upi, b?.project_id ? Number(b.project_id) : null, !!b?.is_default, b?.is_active !== false];
    const r = await this.db.tx(async c => {
      if (vals[6]) await c.query('UPDATE crm_company_accounts SET is_default=false');
      return id ? (await c.query('UPDATE crm_company_accounts SET label=$2, bank=$3, last4=$4, ifsc=$5, upi_id=$6, project_id=$7, is_default=$8, is_active=$9 WHERE id=$1 RETURNING *', [id, ...vals])).rows[0]
        : (await c.query('INSERT INTO crm_company_accounts(label, bank, last4, ifsc, upi_id, project_id, is_default, is_active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *', vals)).rows[0];
    });
    if (!r) throw new NotFoundException('Account not found');
    await this.audit.log(u, id ? 'crm.company_account.update' : 'crm.company_account.create', 'crm_company_account', r.id); return r;
  }

  /** UPI payment link for a booking (amount = given or what is due now), shown as a QR on demand letters / statements. */
  @Perm('crm.bookings', 'crm.receipts', 'crm.leads.own') @Get('crm/bookings/:id/upi') async upi(@Param('id') id: string, @Query('amount') amt: string, @User() u: AuthUser) {
    const bk = await this.bookingFor(this.db.pool, idParam(id), u);
    const x = await this.db.one(`SELECT x.label unit, x.project_id FROM crm_units x WHERE x.id=$1`, [bk.unit_id]);
    const acc = await this.db.one(`SELECT * FROM crm_company_accounts WHERE is_active AND upi_id IS NOT NULL ORDER BY (project_id=$1) DESC NULLS LAST, is_default DESC, id LIMIT 1`, [x.project_id]);
    if (!acc) return { upi_url: null, why: 'Add the company UPI ID in Sales → Company bank accounts' };
    let amount = Number(amt) || 0;
    if (!amount) { const sch = await scheduleOf(this.db.pool, bk.id); amount = r2(sch.filter((s: any) => ['due', 'overdue', 'part'].includes(s.state)).reduce((a: number, s: any) => a + Number(s.balance || 0), 0)); }
    const co = (await this.db.one(`SELECT value->>'company_name' n FROM system_settings WHERE key='branding'`))?.n ?? 'Shree Deshik Infra';
    const note = `Booking ${bk.id} ${x.unit}`.slice(0, 40);
    const q = new URLSearchParams({ pa: acc.upi_id, pn: String(co).slice(0, 40), cu: 'INR', tn: note }); if (amount > 0) q.set('am', amount.toFixed(2));
    return { upi_url: `upi://pay?${q.toString().replace(/\+/g, '%20')}`, amount, upi_id: acc.upi_id, account: acc.label, note };
  }

  /* ---------------------------------------------------------------- receipt verification by Accounts */
  @Perm('crm.receipts') @Get('crm/receipts/unverified') unverified() {
    return this.db.q(`SELECT r.*, r.amount::float, b.buyer_name, b.phone, x.label unit, p.name project, ca.label to_account,
        COALESCE(NULLIF(trim(e.first_name || ' ' || COALESCE(e.last_name,'')),''), us.email) by_name
      FROM crm_receipts r JOIN crm_bookings b ON b.id=r.booking_id JOIN crm_units x ON x.id=b.unit_id JOIN projects p ON p.id=x.project_id LEFT JOIN crm_company_accounts ca ON ca.id=r.to_account_id
      LEFT JOIN users us ON us.id=r.created_by LEFT JOIN employees e ON e.id=us.employee_id WHERE r.verified_at IS NULL ORDER BY r.paid_on, r.id`);
  }
  @Perm('crm.receipts') @Post('crm/receipts/:rid/verify') async verify(@Param('rid') rid: string, @User() u: AuthUser) {
    const r = await this.db.one('UPDATE crm_receipts SET verified_by=$2, verified_at=now() WHERE id=$1 AND verified_at IS NULL RETURNING id, booking_id, receipt_no', [idParam(rid), u.userId]);
    if (!r) throw new ConflictException('Already verified or not found');
    await this.bookingHist(this.db.pool, r.booking_id, 'receipt_verify', `Receipt ${r.receipt_no} verified in the bank`, u);
    await this.audit.log(u, 'crm.receipt.verify', 'crm_receipt', r.id); return { ok: true };
  }

  /* ---------------------------------------------------------------- cheque register */
  @Perm('crm.receipts', 'crm.bookings') @Get('crm/cheques') async cheques(@Query('status') st: string, @Query('booking_id') bid: string, @User() u: AuthUser) {
    const p: any[] = []; const w: string[] = [];
    if (st) { p.push(String(st).split(',')); w.push(`q.status = ANY($${p.length})`); }
    if (bid) { p.push(idParam(bid)); w.push(`q.booking_id=$${p.length}`); }
    if (!can(u, 'crm.receipts') && !can(u, 'crm.leads.all')) { p.push(u.userId); w.push(`b.owner_user_id=$${p.length}`); }
    return this.db.q(`SELECT ${CHQ_COLS} ${CHQ_FROM} ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY CASE q.status WHEN 'pdc' THEN 0 WHEN 'in_hand' THEN 1 WHEN 'deposited' THEN 2 ELSE 3 END, q.instrument_date NULLS LAST, q.id DESC LIMIT 2000`, p);
  }
  /** A cheque / DD received (post-dated if its date is ahead), or an online attempt that failed (kept, never counted). */
  @Perm('crm.receipts', 'crm.bookings') @Post('crm/bookings/:id/cheques') async addCheque(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const out = await this.db.tx(async c => {
      const bk = await this.bookingFor(c, idParam(id), u); if (bk.status !== 'active') throw new ConflictException('This booking is cancelled');
      const kind = ['cheque', 'dd', 'online', 'upi', 'card', 'cash', 'other'].includes(b?.kind) ? b.kind : 'cheque';
      const amount = Number(b?.amount); if (!(amount > 0 && amount <= 1e10)) throw new BadRequestException('Enter the amount');
      const d = cleanPayDetails(b);
      if (['cheque', 'dd'].includes(kind) && !d.instrument_no) throw new BadRequestException('Enter the cheque / DD number');
      const failed = b?.status === 'failed' || ['online', 'upi', 'card', 'cash', 'other'].includes(kind);
      if (failed && !str(b?.reason)) throw new BadRequestException('Write what happened (e.g. UPI failed, RTGS returned)');
      const status = failed ? 'failed' : (d.instrument_date && d.instrument_date > todayIst() ? 'pdc' : 'in_hand');
      const r = (await c.query(`INSERT INTO crm_cheques(booking_id, kind, status, amount, instrument_no, instrument_date, payer_type, payer_name, payer_bank, payer_branch, payer_acc_last4, to_account_id, received_on, reason, for_stage, file_ids, note, history, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING *`,
        [bk.id, kind, status, amount, d.instrument_no ?? null, d.instrument_date ?? null, d.payer_type ?? null, d.payer_name ?? null, d.payer_bank ?? null, d.payer_branch ?? null, d.payer_acc_last4 ?? null, d.to_account_id ?? null,
          b?.received_on ? ymd(b.received_on) : todayIst(), str(b?.reason, 300), d.for_stage ?? null, d.file_ids ?? null, str(b?.note, 300), hist([], status === 'failed' ? 'Attempt failed' : status === 'pdc' ? 'Post-dated cheque received' : 'Received', u), u.userId])).rows[0];
      await this.bookingHist(c, bk.id, 'cheque', status === 'failed' ? `Payment attempt of ₹${amount.toLocaleString('en-IN')} failed – ${r.reason}` : `${kind === 'dd' ? 'DD' : 'Cheque'} ${r.instrument_no} of ₹${amount.toLocaleString('en-IN')} received${status === 'pdc' ? ` (dated ${r.instrument_date})` : ''}`, u);
      return r;
    });
    await this.audit.log(u, 'crm.cheque.create', 'crm_cheque', out.id, null, { status: out.status, amount: Number(out.amount) }); return out;
  }
  private async chq(c: Q, id: string, u: AuthUser) {
    const q = (await c.query('SELECT q.*, q.amount::float FROM crm_cheques q WHERE q.id=$1 FOR UPDATE', [idParam(id)])).rows[0]; if (!q) throw new NotFoundException('Cheque not found');
    await this.bookingFor(c, q.booking_id, u); return q;
  }
  @Perm('crm.receipts') @Post('crm/cheques/:id/deposit') async deposit(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    return this.db.tx(async c => {
      const q = await this.chq(c, id, u); if (!['pdc', 'in_hand', 'bounced'].includes(q.status)) throw new ConflictException(`This cheque is ${q.status}`);
      const on = b?.deposited_on ? ymd(b.deposited_on) : todayIst(); if (q.instrument_date && on < ymd(q.instrument_date)) throw new BadRequestException(`The cheque is dated ${ymd(q.instrument_date)} – it cannot be deposited before that`);
      const acc = b?.to_account_id ? Number(b.to_account_id) : q.to_account_id;
      const r = (await c.query(`UPDATE crm_cheques SET status='deposited', deposited_on=$2, to_account_id=$3, history=$4, updated_at=now() WHERE id=$1 RETURNING *`, [q.id, on, acc, hist(q.history, q.status === 'bounced' ? 'Deposited again' : 'Deposited', u, { on })])).rows[0];
      await this.bookingHist(c, q.booking_id, 'cheque', `Cheque ${q.instrument_no} deposited on ${on}`, u); return r;
    });
  }
  /** Cleared in the bank → becomes a receipt (counted as money received from now on). */
  @Perm('crm.receipts') @Post('crm/cheques/:id/clear') async clear(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const out = await this.db.tx(async c => {
      const q = await this.chq(c, id, u); if (!['in_hand', 'deposited', 'pdc'].includes(q.status)) throw new ConflictException(`This cheque is ${q.status}`);
      const on = b?.cleared_on ? ymd(b.cleared_on) : todayIst(); if (on > todayIst()) throw new BadRequestException('Cleared date cannot be in the future');
      const bk = (await c.query(`SELECT status FROM crm_bookings WHERE id=$1`, [q.booking_id])).rows[0]; if (bk.status !== 'active') throw new ConflictException('This booking is cancelled');
      const rc = await insertReceipt(c, q.booking_id, { paid_on: on, amount: q.amount, mode: q.kind === 'dd' ? 'DD' : 'Cheque', reference: q.instrument_no, note: q.note, payer_type: q.payer_type, payer_name: q.payer_name, payer_bank: q.payer_bank,
        payer_branch: q.payer_branch, payer_acc_last4: q.payer_acc_last4, instrument_no: q.instrument_no, instrument_date: q.instrument_date ? ymd(q.instrument_date) : null, to_account_id: q.to_account_id, for_stage: q.for_stage, file_ids: q.file_ids }, u);
      await c.query(`UPDATE crm_cheques SET status='cleared', cleared_on=$2, receipt_id=$3, deposited_on=COALESCE(deposited_on,$2), history=$4, updated_at=now() WHERE id=$1`, [q.id, on, rc.id, hist(q.history, 'Cleared', u, { on, receipt: rc.receipt_no })]);
      await this.bookingHist(c, q.booking_id, 'cheque', `Cheque ${q.instrument_no} cleared – receipt ${rc.receipt_no}`, u); return rc;
    });
    await this.audit.log(u, 'crm.cheque.clear', 'crm_cheque', idParam(id), null, { receipt: out.receipt_no }); return out;
  }
  /** Bounced: never counted; an optional bounce charge is added to the buyer's dues. */
  @Perm('crm.receipts') @Post('crm/cheques/:id/bounce') async bounce(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const reason = this.reason(b); const charge = Number(b?.charge ?? 0); if (!(charge >= 0 && charge <= 1e6)) throw new BadRequestException('Wrong bounce charge');
    return this.db.tx(async c => {
      const q = await this.chq(c, id, u); if (!['in_hand', 'deposited', 'pdc'].includes(q.status)) throw new ConflictException(`This cheque is ${q.status}`);
      const on = b?.bounced_on ? ymd(b.bounced_on) : todayIst();
      const r = (await c.query(`UPDATE crm_cheques SET status='bounced', bounced_on=$2, reason=$3, bounce_charge=$4, history=$5, updated_at=now() WHERE id=$1 RETURNING *`, [q.id, on, reason, charge, hist(q.history, 'Bounced', u, { on, reason, charge })])).rows[0];
      if (charge > 0) await this.addBounceCharge(c, q.booking_id, charge, q.instrument_no, on);
      await this.bookingHist(c, q.booking_id, 'cheque_bounce', `Cheque ${q.instrument_no} of ₹${q.amount.toLocaleString('en-IN')} bounced – ${reason}${charge ? ` (charge ₹${charge.toLocaleString('en-IN')})` : ''}`, u, reason); return r;
    });
  }
  @Perm('crm.receipts', 'crm.bookings') @Post('crm/cheques/:id/cancel') async cancelChq(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const reason = this.reason(b);
    return this.db.tx(async c => {
      const q = await this.chq(c, id, u); if (!['pdc', 'in_hand', 'bounced'].includes(q.status)) throw new ConflictException(`This cheque is ${q.status}`);
      const r = (await c.query(`UPDATE crm_cheques SET status=$2, reason=COALESCE(reason || ' · ', '') || $3, history=$4, updated_at=now() WHERE id=$1 RETURNING *`, [q.id, q.status === 'bounced' ? 'returned' : 'cancelled', reason, hist(q.history, q.status === 'bounced' ? 'Returned to buyer' : 'Cancelled', u, { reason })])).rows[0];
      await this.bookingHist(c, q.booking_id, 'cheque', `Cheque ${q.instrument_no} ${r.status}`, u, reason); return r;
    });
  }
  /** A receipt that was already counted turns out to be a bounced cheque / returned transfer: it leaves the receipts and goes to the register. */
  @Perm('crm.receipts') @Post('crm/receipts/:rid/bounce') async bounceReceipt(@Param('rid') rid: string, @Body() b: any, @User() u: AuthUser) {
    const reason = this.reason(b); const charge = Number(b?.charge ?? 0); if (!(charge >= 0 && charge <= 1e6)) throw new BadRequestException('Wrong bounce charge');
    const out = await this.db.tx(async c => {
      const r = (await c.query('SELECT r.*, r.amount::float FROM crm_receipts r WHERE r.id=$1 FOR UPDATE', [idParam(rid)])).rows[0]; if (!r) throw new NotFoundException('Receipt not found');
      await this.bookingFor(c, r.booking_id, u);
      const kind = r.mode === 'DD' ? 'dd' : r.mode === 'Cheque' ? 'cheque' : r.mode === 'UPI' ? 'upi' : r.mode === 'Card' ? 'card' : 'online';
      const on = b?.bounced_on ? ymd(b.bounced_on) : todayIst();
      const q = (await c.query(`INSERT INTO crm_cheques(booking_id, kind, status, amount, instrument_no, instrument_date, payer_type, payer_name, payer_bank, payer_branch, payer_acc_last4, to_account_id, received_on, deposited_on, bounced_on, reason, bounce_charge, for_stage, file_ids, note, history, created_by)
        VALUES ($1,$2,'bounced',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING *`,
        [r.booking_id, kind, r.amount, r.instrument_no ?? r.reference, r.instrument_date, r.payer_type, r.payer_name, r.payer_bank, r.payer_branch, r.payer_acc_last4, r.to_account_id, ymd(r.paid_on), on, reason, charge, r.for_stage, r.file_ids, `Was receipt ${r.receipt_no}`,
          hist([], 'Receipt bounced', u, { receipt: r.receipt_no, reason }), u.userId])).rows[0];
      await c.query('UPDATE loan_disbursements SET crm_receipt_id=NULL, reconciled=false WHERE crm_receipt_id=$1', [r.id]);
      await c.query('DELETE FROM crm_receipts WHERE id=$1', [r.id]);
      if (charge > 0) await this.addBounceCharge(c, r.booking_id, charge, r.instrument_no ?? r.reference, on);
      await this.bookingHist(c, r.booking_id, 'receipt_bounce', `Receipt ${r.receipt_no} of ₹${r.amount.toLocaleString('en-IN')} bounced – not counted any more`, u, reason, { ...r, paid_on: ymd(r.paid_on) });
      return q;
    });
    await this.audit.log(u, 'crm.receipt.bounce', 'crm_receipt', idParam(rid), null, { reason }); return out;
  }
  private async addBounceCharge(c: Q, bookingId: number, charge: number, ref: string | null, on: string) {
    const seq = Number((await c.query('SELECT COALESCE(max(seq),0)::int m FROM crm_booking_schedule WHERE booking_id=$1', [bookingId])).rows[0].m) + 1;
    await c.query(`INSERT INTO crm_booking_schedule(booking_id, seq, stage, pct, amount, trigger, due_date, demanded_at, is_charge, fixed_due) VALUES ($1,$2,$3,0,$4,'days',$5,now(),true,true)`, [bookingId, seq, `Cheque bounce charge${ref ? ` (${ref})` : ''}`, charge, on]);
  }

  /* ---------------------------------------------------------------- client page, statement of account */
  /** Everything of one person (by mobile number): every booking (active and cancelled), paid, due, cheques, refunds. */
  @Perm('crm.bookings', 'crm.receipts', 'crm.leads.all') @Get('crm/client-360') async client(@Query('phone') phone: string, @User() u: AuthUser) {
    const ph = p10(phone); if (ph.length !== 10) throw new BadRequestException('Enter a 10-digit mobile number');
    const all = can(u, 'crm.leads.all') || can(u, 'crm.receipts');
    const bookings = await this.db.q(`SELECT b.id, b.status, b.buyer_name, b.phone, b.email, b.booked_on, b.plan, b.custom_plan, (b.price-b.discount)::float net, b.agreement_value::float, b.owner_user_id, b.agreement_date, b.registry_date, b.loan_bank, b.loan_status,
        x.label unit, x.config, p.id project_id, p.name project,
        COALESCE((SELECT sum(amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NOT NULL),0)::float received,
        COALESCE((SELECT sum(amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NULL),0)::float pending_verification,
        COALESCE((SELECT sum(amount) FROM crm_refunds f WHERE f.booking_id=b.id),0)::float refunded,
        COALESCE((SELECT sum(amount) FROM crm_booking_schedule s WHERE s.booking_id=b.id AND s.is_charge),0)::float charges,
        (SELECT count(*) FROM crm_cheques q WHERE q.booking_id=b.id AND q.status IN ('pdc','in_hand','deposited'))::int cheques_open,
        (SELECT count(*) FROM crm_cheques q WHERE q.booking_id=b.id AND q.status='bounced')::int bounced
      FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects p ON p.id=x.project_id
      WHERE right(regexp_replace(b.phone,'\\D','','g'),10)=$1 ${all ? '' : 'AND b.owner_user_id=$2'} ORDER BY b.booked_on DESC, b.id DESC`, all ? [ph] : [ph, u.userId]);
    if (!bookings.length) throw new NotFoundException('No booking with this mobile number');
    for (const b of bookings) { const sch = await scheduleOf(this.db.pool, b.id); b.due_now = r2(sch.filter((s: any) => ['due', 'overdue', 'part'].includes(s.state)).reduce((a: number, s: any) => a + Number(s.balance || 0), 0)); b.late = sch.some((s: any) => s.state === 'overdue'); b.balance = b.status === 'active' ? r2(b.net + b.charges - b.received) : 0; b.held = b.status === 'cancelled' ? r2(b.received - b.refunded) : 0; }
    const act = bookings.filter((b: any) => b.status === 'active');
    return { name: bookings[0].buyer_name, phone: ph, email: bookings.find((b: any) => b.email)?.email ?? null, bookings,
      totals: { bookings: act.length, value: r2(act.reduce((a: number, b: any) => a + b.net + b.charges, 0)), received: r2(act.reduce((a: number, b: any) => a + b.received, 0)), due_now: r2(act.reduce((a: number, b: any) => a + b.due_now, 0)), balance: r2(act.reduce((a: number, b: any) => a + b.balance, 0)), held_in_cancelled: r2(bookings.reduce((a: number, b: any) => a + b.held, 0)) } };
  }
  /** Statement of account: every demand (debit) and payment (credit) with running balance, plus cheques not yet counted. */
  @Perm('crm.bookings', 'crm.receipts', 'crm.leads.own') @Get('crm/bookings/:id/soa') async soa(@Param('id') id: string, @User() u: AuthUser) {
    const bk = await this.bookingFor(this.db.pool, idParam(id), u);
    const b = await this.db.one(`SELECT b.*, (b.price-b.discount)::float net, b.agreement_value::float, x.label unit, x.config, x.area_sqft::float, p.name project, p.location, p.rera_no rera FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects p ON p.id=x.project_id WHERE b.id=$1`, [bk.id]);
    const sch = await scheduleOf(this.db.pool, bk.id);
    const rec = await this.db.q(`SELECT r.*, r.amount::float, ca.label to_account FROM crm_receipts r LEFT JOIN crm_company_accounts ca ON ca.id=r.to_account_id WHERE r.booking_id=$1 ORDER BY r.paid_on, r.id`, [bk.id]);
    const ref = await this.db.q(`SELECT f.*, f.amount::float FROM crm_refunds f WHERE f.booking_id=$1 ORDER BY f.paid_on, f.id`, [bk.id]);
    const today = todayIst(); const rows: any[] = [];
    for (const s of sch) if (s.due_date && ymd(s.due_date) <= today) rows.push({ date: ymd(s.due_date), kind: 'demand', text: s.stage, debit: Number(s.amount), credit: 0 });
    for (const r of rec) rows.push({ date: ymd(r.paid_on), kind: 'receipt', text: `${r.receipt_no} · ${r.mode}${r.instrument_no || r.reference ? ` · ${r.instrument_no ?? r.reference}` : ''}${r.payer_bank ? ` · ${r.payer_bank}` : ''}`, debit: 0, credit: r.verified_at ? r.amount : 0, verified: !!r.verified_at, ...(r.verified_at ? {} : { pending_amount: r.amount, text_note: 'Awaiting verification by Accounts' }) });
    for (const f of ref) rows.push({ date: ymd(f.paid_on), kind: 'refund', text: `Refund · ${f.mode}${f.reference ? ` · ${f.reference}` : ''}`, debit: f.amount, credit: 0 });
    rows.sort((a, z) => a.date.localeCompare(z.date) || (a.kind === 'demand' ? -1 : 1)); let bal = 0; for (const r of rows) { bal = r2(bal + r.debit - r.credit); r.balance = bal; }
    const future = sch.filter((s: any) => !s.due_date || ymd(s.due_date) > today).map((s: any) => ({ stage: s.stage, due_date: s.due_date ? ymd(s.due_date) : null, amount: Number(s.amount), trigger: s.trigger }));
    const cheques = await this.db.q(`SELECT ${CHQ_COLS} ${CHQ_FROM} WHERE q.booking_id=$1 AND q.status IN ('pdc','in_hand','deposited','bounced') ORDER BY q.instrument_date NULLS LAST`, [bk.id]);
    const charges = sch.filter((s: any) => s.is_charge).reduce((a: number, s: any) => a + Number(s.amount), 0);
    const received = verifiedSum(rec); const pending = pendingSum(rec);
    return { booking: b, rows, future, cheques, totals: { value: r2(b.net + charges), demanded: r2(rows.filter(r => r.kind === 'demand').reduce((a, r) => a + r.debit, 0)), received: r2(received), pending_verification: r2(pending), due_now: Math.max(0, bal), balance: r2(b.net + charges - received), generated_at: new Date().toISOString() } };
  }

  /** Money of a cancelled booking used for the person's new booking (instead of a refund). */
  @Perm('crm.receipts') @Post('crm/bookings/:id/transfer-money') async moveMoney(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const reason = this.reason(b); const amount = r2(Number(b?.amount)); if (!(amount > 0)) throw new BadRequestException('Enter the amount');
    if (!can(u, 'crm.leads.all') && !can(u, 'crm.receipts')) throw new ForbiddenException();
    const out = await this.db.tx(async c => {
      const from = (await c.query(`SELECT b.* FROM crm_bookings b WHERE b.id=$1 FOR UPDATE`, [idParam(id)])).rows[0]; if (!from) throw new NotFoundException('Booking not found');
      if (from.status !== 'cancelled') throw new ConflictException('Money can be moved only from a cancelled booking');
      const to = (await c.query(`SELECT b.* FROM crm_bookings b WHERE b.id=$1 FOR UPDATE`, [idParam(String(b?.to_booking_id))])).rows[0]; if (!to) throw new NotFoundException('New booking not found');
      if (to.status !== 'active') throw new ConflictException('The new booking must be active'); if (to.id === from.id) throw new BadRequestException('Choose another booking');
      if (p10(to.phone) !== p10(from.phone) && !b?.other_person_ok) throw new BadRequestException('The new booking is in another person’s name – tick “other person” to confirm');
      const held = Number((await c.query(`SELECT (COALESCE((SELECT sum(amount) FROM crm_receipts WHERE booking_id=$1 AND verified_at IS NOT NULL),0) - COALESCE((SELECT sum(amount) FROM crm_refunds WHERE booking_id=$1),0))::float h`, [from.id])).rows[0].h);
      if (amount > held + 0.001) throw new BadRequestException(`Only ₹${held.toLocaleString('en-IN')} of this booking is still with the company`);
      const today = todayIst();
      await c.query(`INSERT INTO crm_refunds(booking_id, amount, paid_on, mode, reference, reason, created_by, transfer_booking_id) VALUES ($1,$2,$3,'Transfer',$4,$5,$6,$7)`, [from.id, amount, today, `To booking #${to.id}`, reason, u.userId, to.id]);
      const rc = await insertReceipt(c, to.id, { paid_on: today, amount, mode: 'Transfer', reference: `From booking #${from.id}`, note: reason, payer_type: 'buyer', payer_name: from.buyer_name }, u);
      await this.bookingHist(c, from.id, 'money_out', `₹${amount.toLocaleString('en-IN')} moved to booking #${to.id}`, u, reason);
      await this.bookingHist(c, to.id, 'money_in', `₹${amount.toLocaleString('en-IN')} brought from cancelled booking #${from.id} – receipt ${rc.receipt_no}`, u, reason);
      return { receipt: rc, from: from.id, to: to.id, amount };
    });
    await this.audit.log(u, 'crm.booking.move_money', 'crm_booking', out.from, null, { to: out.to, amount: out.amount, reason }); return out;
  }

  /* ---------------------------------------------------------------- bank statement → receipts / cheques */
  /** Upload the bank statement (Excel). Credits are matched to unverified receipts (UTR / cheque no. in the narration, or same amount ±3 days)
   *  and to deposited cheques (cheque no. + amount). `apply=true` verifies those receipts and clears those cheques. */
  @Perm('crm.receipts') @Post('crm/receipts/bank-match') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 << 20 } }))
  async bankMatch(@UploadedFile() file: any, @Body() b: any, @User() u: AuthUser) {
    if (!file) throw new BadRequestException('Choose the bank statement (Excel)');
    const wb = new ExcelJS.Workbook(); try { await wb.xlsx.load(await cleanXlsx(file.buffer)); } catch { throw new BadRequestException('Could not read this Excel file – save it as .xlsx'); }
    const ws = wb.worksheets[0]; let hr = 0; const h: Record<string, number> = {};
    for (let r = 1; r <= Math.min(ws.rowCount, 30) && !hr; r++) { const t: string[] = []; ws.getRow(r).eachCell((c: any, i: number) => { t[i] = String(c.text ?? '').trim().toUpperCase(); });
      if (t.some(x => /DATE/.test(x ?? '')) && t.some(x => /(CREDIT|DEPOSIT|CR\b|AMOUNT)/.test(x ?? ''))) { hr = r; t.forEach((x, i) => { if (x) h[x] = i; }); } }
    if (!hr) throw new BadRequestException('Could not find the columns Date and Credit / Deposit in the first 30 rows');
    const col = (re: RegExp, not?: RegExp) => { const k = Object.keys(h).find(x => re.test(x) && !(not && not.test(x))); return k ? h[k] : 0; };
    const C = { date: col(/(TXN|TRAN|VALUE)?\s*DATE/), narr: col(/(NARRATION|DESCRIPTION|PARTICULARS|REMARK|DETAILS)/), ref: col(/(REF|CHQ|CHEQUE|UTR)/), cr: col(/(CREDIT|DEPOSIT|CR\b)/, /DEBIT/) || col(/AMOUNT/) };
    if (!C.cr) throw new BadRequestException('Credit / Deposit column not found');
    const toDate = (v: any) => { if (v instanceof Date) return v.toISOString().slice(0, 10); const s = String(v ?? '').trim(); let m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/); if (m) { const y = m[3].length === 2 ? `20${m[3]}` : m[3]; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; } m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[0] : null; };
    const credits: any[] = [];
    for (let r = hr + 1; r <= ws.rowCount; r++) { const row = ws.getRow(r); const g = (i: number) => i ? row.getCell(i).value : null;
      const amt = Number(String((g(C.cr) as any)?.result ?? g(C.cr) ?? '').replace(/[,₹\s]/g, '')); if (!(amt > 0)) continue;
      credits.push({ row: r, date: toDate((g(C.date) as any)?.result ?? g(C.date)), amount: r2(amt), text: `${String(row.getCell(C.narr || 1).text ?? '')} ${C.ref ? String(row.getCell(C.ref).text ?? '') : ''}`.toUpperCase() }); }
    const recs = await this.db.q(`SELECT r.id, r.receipt_no, r.booking_id, r.amount::float, r.paid_on, r.mode, r.reference, r.instrument_no, b.buyer_name, x.label unit FROM crm_receipts r JOIN crm_bookings b ON b.id=r.booking_id JOIN crm_units x ON x.id=b.unit_id WHERE r.verified_at IS NULL AND r.mode <> 'Cash'`);
    const chqs = await this.db.q(`SELECT q.id, q.booking_id, q.amount::float, q.instrument_no, q.status, b.buyer_name, x.label unit FROM crm_cheques q JOIN crm_bookings b ON b.id=q.booking_id JOIN crm_units x ON x.id=b.unit_id WHERE q.status IN ('deposited','in_hand')`);
    const used = new Set<string>(); const out: any[] = [];
    const refIn = (t: string, ref: any) => { const s = String(ref ?? '').toUpperCase().replace(/\s/g, ''); return s.length >= 5 && t.replace(/\s/g, '').includes(s); };
    for (const cr of credits) {
      let m: any = chqs.find(q => !used.has('q' + q.id) && Math.abs(q.amount - cr.amount) < 0.01 && refIn(cr.text, q.instrument_no)); if (m) { used.add('q' + m.id); out.push({ ...cr, match: 'cheque', id: m.id, booking_id: m.booking_id, who: `${m.buyer_name} · ${m.unit}`, ref: m.instrument_no }); continue; }
      m = recs.find(r => !used.has('r' + r.id) && Math.abs(r.amount - cr.amount) < 0.01 && (refIn(cr.text, r.reference) || refIn(cr.text, r.instrument_no))); if (m) { used.add('r' + m.id); out.push({ ...cr, match: 'receipt', id: m.id, booking_id: m.booking_id, who: `${m.buyer_name} · ${m.unit}`, ref: m.receipt_no, sure: true }); continue; }
      const near = recs.filter(r => !used.has('r' + r.id) && Math.abs(r.amount - cr.amount) < 0.01 && cr.date && Math.abs(Date.parse(ymd(r.paid_on)) - Date.parse(cr.date)) <= 3 * 864e5);
      if (near.length === 1) { used.add('r' + near[0].id); out.push({ ...cr, match: 'receipt', id: near[0].id, booking_id: near[0].booking_id, who: `${near[0].buyer_name} · ${near[0].unit}`, ref: near[0].receipt_no, sure: false }); continue; }
      out.push({ ...cr, match: null, why: near.length > 1 ? `${near.length} receipts have this amount – check by hand` : 'No receipt or cheque found' });
    }
    const apply = b?.apply === true || b?.apply === 'true';
    if (apply) {
      const sure = b?.include_unsure === true || b?.include_unsure === 'true';
      await this.db.tx(async c => {
        for (const x of out) {
          if (x.match === 'receipt' && (x.sure || sure)) { await c.query('UPDATE crm_receipts SET verified_by=$2, verified_at=now() WHERE id=$1 AND verified_at IS NULL', [x.id, u.userId]); await this.bookingHist(c, x.booking_id, 'receipt_verify', `Receipt ${x.ref} matched with the bank statement`, u); x.done = true; }
          if (x.match === 'cheque') { const q = (await c.query('SELECT q.*, q.amount::float FROM crm_cheques q WHERE q.id=$1 FOR UPDATE', [x.id])).rows[0];
            if (q && ['in_hand', 'deposited'].includes(q.status)) { const rc = await insertReceipt(c, q.booking_id, { paid_on: x.date ?? todayIst(), amount: q.amount, mode: q.kind === 'dd' ? 'DD' : 'Cheque', reference: q.instrument_no, payer_type: q.payer_type, payer_name: q.payer_name, payer_bank: q.payer_bank, payer_branch: q.payer_branch, payer_acc_last4: q.payer_acc_last4, instrument_no: q.instrument_no, instrument_date: q.instrument_date ? ymd(q.instrument_date) : null, to_account_id: q.to_account_id, for_stage: q.for_stage }, u);
              await c.query(`UPDATE crm_cheques SET status='cleared', cleared_on=$2, receipt_id=$3, history=$4, updated_at=now() WHERE id=$1`, [q.id, x.date ?? todayIst(), rc.id, hist(q.history, 'Cleared (bank statement)', u, { receipt: rc.receipt_no })]);
              await this.bookingHist(c, q.booking_id, 'cheque', `Cheque ${q.instrument_no} cleared (bank statement) – receipt ${rc.receipt_no}`, u); x.done = true; x.receipt = rc.receipt_no; } }
        }
      });
      await this.audit.log(u, 'crm.receipt.bank_match', 'crm_receipt', null, null, { matched: out.filter(x => x.done).length });
    }
    return { credits: credits.length, matched: out.filter(x => x.match).length, rows: out };
  }
}
