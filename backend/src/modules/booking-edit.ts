import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Put } from '@nestjs/common';
import { Db, Q } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { fieldRights } from '../core/fields';
import { scheduleOf } from './crm-lib';
import { applyCharges } from './crm-charges';
import { unitHist } from './inventory';

/**
 * Everything about one client's booking can be set at booking time and changed later, with a reason and a history line:
 * own payment plan (any stages, % or ₹, due on booking / after N days / on a date / on a construction stage), agreement value,
 * payments already received, buyer & deal details, price / discount, change of unit, receipts (correct or remove).
 */
export const PAY_MODES = ['RTGS', 'NEFT', 'UPI', 'Cheque', 'Cash', 'Home loan', 'DD'] as const;
const r2 = (n: number) => Math.round(n * 100) / 100;
const p10 = (p: any) => String(p ?? '').replace(/\D/g, '').slice(-10);
const ymd = (d: any) => (d instanceof Date ? d.toISOString() : String(d ?? '')).slice(0, 10);

export type CustomStage = { stage: string; amount?: number | null; pct?: number | null; when: 'booking' | 'days' | 'date' | 'stage'; days?: number | null; due_date?: string | null };

/** Checks a client's own instalments and turns % into ₹. The total must equal the deal value (price − discount). */
export function cleanStages(raw: any, net: number): { stage: string; amount: number; pct: number; trigger: string; due: string | null; days: number | null }[] {
  if (!Array.isArray(raw) || !raw.length) throw new BadRequestException('Add at least one instalment');
  if (raw.length > 60) throw new BadRequestException('Too many instalments (60 at most)');
  const rows = raw.map((x: any, i: number) => {
    const stage = String(x?.stage ?? x?.name ?? '').trim().slice(0, 80); if (!stage) throw new BadRequestException(`Instalment ${i + 1}: write its name`);
    const when = ['booking', 'days', 'date', 'stage'].includes(x?.when) ? x.when : 'stage';
    const amt = x?.amount === '' || x?.amount == null ? null : Number(x.amount); const pct = x?.pct === '' || x?.pct == null ? null : Number(x.pct);
    if (amt === null && pct === null) throw new BadRequestException(`${stage}: enter ₹ amount or %`);
    if ((amt !== null && !(amt >= 0 && amt <= 1e10)) || (pct !== null && !(pct >= 0 && pct <= 100))) throw new BadRequestException(`${stage}: wrong amount`);
    const days = when === 'days' ? Math.round(Number(x?.days ?? 30)) : null; if (days !== null && !(days >= 0 && days <= 3650)) throw new BadRequestException(`${stage}: days must be 0–3650`);
    const due = when === 'date' ? String(x?.due_date ?? '').slice(0, 10) : null; if (when === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(due ?? '')) throw new BadRequestException(`${stage}: choose the due date`);
    return { stage, amount: amt !== null ? r2(amt) : r2(net * (pct as number) / 100), when, days, due };
  });
  const tot = r2(rows.reduce((a, x) => a + x.amount, 0));
  if (Math.abs(tot - net) > 1) throw new BadRequestException(`Instalments add up to ₹${tot.toLocaleString('en-IN')} but the deal value is ₹${net.toLocaleString('en-IN')} – they must be equal`);
  rows[rows.length - 1].amount = r2(rows[rows.length - 1].amount + (net - tot)); // paise rounding goes to the last instalment
  return rows.map(x => ({ stage: x.stage, amount: x.amount, pct: net ? r2(x.amount / net * 100) : 0, trigger: x.when === 'date' ? 'days' : x.when, due: x.due, days: x.days }));
}

/** Puts the client's own instalments in place of the plan rows (charge rows stay). */
export async function writeCustomSchedule(c: Q, bk: { id: number; booked_on: any }, projectId: number, rows: ReturnType<typeof cleanStages>) {
  const done = new Set((await c.query('SELECT stage FROM crm_stage_done WHERE project_id=$1', [projectId])).rows.map((r: any) => String(r.stage).toLowerCase()));
  const booked = new Date(ymd(bk.booked_on) + 'T00:00:00Z');
  await c.query('DELETE FROM crm_booking_schedule WHERE booking_id=$1 AND NOT is_charge', [bk.id]);
  await c.query('UPDATE crm_booking_schedule SET seq=seq+10000 WHERE booking_id=$1', [bk.id]);
  for (const [i, x] of rows.entries()) {
    let due = x.due; if (x.trigger === 'booking') due = ymd(booked); if (x.trigger === 'days' && !due) due = new Date(booked.getTime() + (x.days ?? 30) * 864e5).toISOString().slice(0, 10);
    if (x.trigger === 'stage' && done.has(x.stage.toLowerCase())) due = new Date(Date.now() + 15 * 864e5).toISOString().slice(0, 10);
    await c.query(`INSERT INTO crm_booking_schedule(booking_id, seq, stage, pct, amount, trigger, due_date, demanded_at, trigger_stage, fixed_due) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [bk.id, i + 1, x.stage, x.pct, x.amount, x.trigger, due, x.trigger === 'booking' || (x.trigger === 'stage' && due) ? new Date() : null, x.trigger === 'stage' ? x.stage : null, !!x.due]);
  }
  const ch = (await c.query('SELECT id FROM crm_booking_schedule WHERE booking_id=$1 AND seq>10000 ORDER BY seq', [bk.id])).rows;
  for (const [i, r] of ch.entries()) await c.query('UPDATE crm_booking_schedule SET seq=$2 WHERE id=$1', [r.id, rows.length + i + 1]);
}

/** Keeps every instalment's share when the deal value changes (charge rows are worked out again separately). */
async function rescale(c: Q, bookingId: number, oldNet: number, net: number) {
  if (!oldNet || Math.abs(oldNet - net) < 0.01) return;
  const rows = (await c.query('SELECT id, amount::float FROM crm_booking_schedule WHERE booking_id=$1 AND NOT is_charge ORDER BY seq', [bookingId])).rows; if (!rows.length) return;
  let acc = 0;
  for (const [i, r] of rows.entries()) { const a = i === rows.length - 1 ? r2(net - acc) : r2(r.amount * net / oldNet); acc = r2(acc + a); await c.query('UPDATE crm_booking_schedule SET amount=$2, pct=$3 WHERE id=$1', [r.id, a, net ? r2(a / net * 100) : 0]); }
}
/** The optional charges a booking has now, so they are kept when charges are worked out again. */
async function chosenOptional(c: Q, bookingId: number, projectId: number) {
  return (await c.query(`SELECT pc.id FROM crm_project_charges pc JOIN crm_booking_charges bc ON lower(bc.name)=lower(pc.name) AND bc.booking_id=$1 WHERE pc.project_id=$2 AND pc.optional`, [bookingId, projectId])).rows.map((r: any) => r.id);
}
export async function addReceiptRow(c: Q, bookingId: number, d: { paid_on: string; amount: number; mode: string; reference?: string | null; note?: string | null }, userId: number) {
  const r = (await c.query(`INSERT INTO crm_receipts(booking_id, paid_on, amount, mode, reference, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [bookingId, d.paid_on, d.amount, d.mode, d.reference ?? null, d.note ?? null, userId])).rows[0];
  return (await c.query(`UPDATE crm_receipts SET receipt_no='SDI-R-' || lpad(id::text, 5, '0') WHERE id=$1 RETURNING *`, [r.id])).rows[0];
}
/** Payments received before the booking was entered (several at once). */
export function cleanPayments(raw: any, bookedOn: string | null): { paid_on: string; amount: number; mode: string; reference: string | null; note: string | null }[] {
  if (raw == null) return []; if (!Array.isArray(raw)) throw new BadRequestException('Payments must be a list'); if (raw.length > 100) throw new BadRequestException('Too many payments');
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  return raw.filter((x: any) => x && (x.amount !== '' && x.amount != null)).map((x: any, i: number) => {
    const amount = Number(x.amount); if (!(amount > 0 && amount <= 1e10)) throw new BadRequestException(`Payment ${i + 1}: wrong amount`);
    const paid_on = String(x.paid_on ?? bookedOn ?? today).slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(paid_on)) throw new BadRequestException(`Payment ${i + 1}: wrong date`);
    if (paid_on > today) throw new BadRequestException(`Payment ${i + 1}: date is in the future`);
    const mode = String(x.mode ?? 'RTGS'); if (!(PAY_MODES as readonly string[]).includes(mode)) throw new BadRequestException(`Payment ${i + 1}: choose the payment mode`);
    return { paid_on, amount: r2(amount), mode, reference: x.reference ? String(x.reference).slice(0, 80) : null, note: x.note ? String(x.note).slice(0, 300) : null };
  });
}

@Controller()
export class BookingEditController {
  constructor(private db: Db, private audit: Audit) {}

  private async load(c: Q, id: number, u: AuthUser, lock = false) {
    const bk = (await c.query(`SELECT b.*, b.price::float, b.discount::float, b.agreement_value::float, (b.price-b.discount)::float net, x.project_id, x.label unit_label FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id WHERE b.id=$1 ${lock ? 'FOR UPDATE OF b' : ''}`, [id])).rows[0];
    if (!bk) throw new NotFoundException('Booking not found');
    if (!can(u, 'crm.leads.all') && !can(u, 'crm.receipts') && bk.owner_user_id !== u.userId) throw new ForbiddenException('Not your booking');
    return bk;
  }
  private hist(c: Q, bookingId: number, kind: string, summary: string, old: any, nw: any, reason: string | null, u: AuthUser) {
    return c.query('INSERT INTO crm_booking_history(booking_id, kind, summary, old, new, reason, by_user) VALUES ($1,$2,$3,$4,$5,$6,$7)', [bookingId, kind, summary, old ? JSON.stringify(old) : null, nw ? JSON.stringify(nw) : null, reason, u.userId]);
  }
  private reason(b: any) { const r = String(b?.reason ?? '').trim(); if (r.length < 3) throw new BadRequestException('Write the reason for this change'); return r.slice(0, 300); }

  /** All the facts the edit screen needs. */
  @Perm('crm.bookings', 'crm.receipts') @Get('crm/bookings/:id/edit-info') async info(@Param('id') id: string, @User() u: AuthUser) {
    const bk = await this.load(this.db.pool, idParam(id), u);
    const schedule = await scheduleOf(this.db.pool, bk.id);
    const receipts = await this.db.q(`SELECT r.*, r.amount::float, COALESCE(NULLIF(trim(e.first_name || ' ' || COALESCE(e.last_name,'')),''), us.email) by_name FROM crm_receipts r LEFT JOIN users us ON us.id=r.created_by LEFT JOIN employees e ON e.id=us.employee_id WHERE r.booking_id=$1 ORDER BY r.paid_on, r.id`, [bk.id]);
    const history = await this.db.q(`SELECT h.*, COALESCE(NULLIF(trim(e.first_name || ' ' || COALESCE(e.last_name,'')),''), us.email) by_name FROM crm_booking_history h LEFT JOIN users us ON us.id=h.by_user LEFT JOIN employees e ON e.id=us.employee_id WHERE h.booking_id=$1 ORDER BY h.at DESC, h.id DESC LIMIT 200`, [bk.id]);
    const f = fieldRights(u);
    return { booking: bk, schedule, receipts, history, rights: { price: f.price, loan: f.loan, receipts: can(u, 'crm.receipts'), transfer: can(u, 'crm.leads.all'), owner: can(u, 'crm.leads.all') }, pay_modes: PAY_MODES };
  }

  /** Buyer and deal details. A new price / discount keeps each instalment's share and works the charges out again. */
  @Perm('crm.bookings', 'crm.receipts') @Put('crm/bookings/:id/details') async details(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { buyer_name: 'string', phone: 'string', email: 'email', buyer_address: 'text', booked_on: 'date', price: { type: 'money', min: 1 }, discount: { type: 'money', min: 0 }, agreement_value: { type: 'money', min: 0 },
      partner_id: 'int', owner_user_id: 'int', loan_bank: 'string', loan_amount: { type: 'money', min: 0 }, loan_status: { type: 'string', enum: ['docs_pending', 'in_process', 'sanctioned', 'disbursed'] }, note: 'text', plan: 'string' }, true);
    const reason = this.reason(b); const f = fieldRights(u);
    const out = await this.db.tx(async c => {
      const bk = await this.load(c, idParam(id), u, true); if (bk.status !== 'active') throw new ConflictException('This booking is cancelled');
      if (('price' in d || 'discount' in d || 'agreement_value' in d) && !f.price) throw new ForbiddenException('You cannot change the price, discount or agreement value');
      if (['loan_bank', 'loan_amount', 'loan_status'].some(k => k in d) && !f.loan) throw new ForbiddenException('You cannot change loan details');
      if ('owner_user_id' in d && !can(u, 'crm.leads.all')) throw new ForbiddenException('Only a sales manager can change the sales person');
      if ('buyer_name' in d && !String(d.buyer_name ?? '').trim()) throw new BadRequestException('Buyer name is required');
      if ('phone' in d) { if (p10(d.phone).length !== 10) throw new BadRequestException('Mobile number must have 10 digits'); d.phone = p10(d.phone); }
      if ('partner_id' in d && d.partner_id && !(await c.query('SELECT 1 FROM crm_partners WHERE id=$1', [d.partner_id])).rowCount) throw new BadRequestException('Channel partner not found');
      if ('owner_user_id' in d && d.owner_user_id && !(await c.query('SELECT 1 FROM users WHERE id=$1 AND is_active', [d.owner_user_id])).rowCount) throw new BadRequestException('Sales person not found');
      const price = d.price ?? bk.price, disc = d.discount ?? bk.discount; if (disc >= price) throw new BadRequestException('Discount must be less than the price');
      const keys = Object.keys(d).filter(k => String(d[k] ?? '') !== String(bk[k] ?? '') && !(k === 'booked_on' && ymd(d[k]) === ymd(bk[k]))); if (!keys.length) return { changed: [] };
      await c.query(`UPDATE crm_bookings SET ${keys.map((k, i) => `"${k}"=$${i + 2}`).join(',')} WHERE id=$1`, [bk.id, ...keys.map(k => d[k])]);
      const net = r2(price - disc);
      if (net !== bk.net) { await rescale(c, bk.id, bk.net, net); await applyCharges(c, bk.id, await chosenOptional(c, bk.id, bk.project_id)); }
      if (keys.includes('booked_on')) { // dates that follow the booking date move with it
        const shift = Math.round((Date.parse(ymd(d.booked_on)) - Date.parse(ymd(bk.booked_on))) / 864e5);
        if (shift) await c.query(`UPDATE crm_booking_schedule SET due_date=due_date + $2::int WHERE booking_id=$1 AND trigger IN ('booking','days') AND due_date IS NOT NULL AND NOT fixed_due`, [bk.id, shift]); }
      if ('phone' in d && keys.includes('phone')) await c.query(`UPDATE users SET login_phone=$2 WHERE login_phone=$1 AND role_id=(SELECT id FROM roles WHERE key='customer') AND NOT EXISTS (SELECT 1 FROM users WHERE login_phone=$2)`, [p10(bk.phone), d.phone]);
      const old = Object.fromEntries(keys.map(k => [k, bk[k]])), nw = Object.fromEntries(keys.map(k => [k, d[k]]));
      await this.hist(c, bk.id, 'details', `Changed ${keys.map(k => k.replace(/_/g, ' ')).join(', ')}`, old, nw, reason, u);
      return { changed: keys, old, new: nw };
    });
    await this.audit.log(u, 'crm.booking.edit', 'crm_booking', idParam(id), out.old ?? null, { ...out.new, reason }); return out;
  }

  /** This client's own payment plan (replaces the instalments; charges and receipts stay). */
  @Perm('crm.bookings', 'crm.receipts') @Put('crm/bookings/:id/plan') async plan(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const reason = this.reason(b);
    const out = await this.db.tx(async c => {
      const bk = await this.load(c, idParam(id), u, true); if (bk.status !== 'active') throw new ConflictException('This booking is cancelled');
      if (!can(u, 'crm.leads.all') && !can(u, 'crm.receipts') && !fieldRights(u).payments) throw new ForbiddenException('Only a sales manager or Accounts can change the payment plan');
      const rows = cleanStages(b?.stages, bk.net); const old = (await c.query('SELECT stage, amount::float, trigger, due_date FROM crm_booking_schedule WHERE booking_id=$1 AND NOT is_charge ORDER BY seq', [bk.id])).rows;
      await writeCustomSchedule(c, bk, bk.project_id, rows);
      const name = String(b?.plan_name ?? '').trim().slice(0, 80) || `Own plan – ${bk.buyer_name}`;
      await c.query('UPDATE crm_bookings SET plan=$2, plan_id=NULL, custom_plan=true WHERE id=$1', [bk.id, name]);
      await this.hist(c, bk.id, 'plan', `Payment plan changed to “${name}” (${rows.length} instalments)`, { stages: old }, { stages: rows }, reason, u);
      return scheduleOf(c, bk.id);
    });
    await this.audit.log(u, 'crm.booking.plan', 'crm_booking', idParam(id), null, { reason }); return out;
  }

  /** Several payments at once (old payments of a client entered late). */
  @Perm('crm.receipts', 'crm.bookings') @Post('crm/bookings/:id/payments') async payments(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    if (!can(u, 'crm.receipts') && !fieldRights(u).payments) throw new ForbiddenException('You cannot enter payments');
    const out = await this.db.tx(async c => {
      const bk = await this.load(c, idParam(id), u, true); if (bk.status !== 'active') throw new ConflictException('This booking is cancelled');
      const list = cleanPayments(b?.payments, ymd(bk.booked_on)); if (!list.length) throw new BadRequestException('Enter at least one payment');
      const rows = []; for (const p of list) rows.push(await addReceiptRow(c, bk.id, p, u.userId));
      await this.hist(c, bk.id, 'receipts_added', `${rows.length} payment(s) entered – ₹${r2(list.reduce((a, x) => a + x.amount, 0)).toLocaleString('en-IN')}`, null, { receipts: rows.map(r => ({ no: r.receipt_no, amount: Number(r.amount), paid_on: ymd(r.paid_on) })) }, b?.reason ? String(b.reason).slice(0, 300) : null, u);
      return rows;
    });
    await this.audit.log(u, 'crm.receipt.bulk', 'crm_booking', idParam(id), null, { count: out.length }); return out;
  }

  /** Correct a receipt (wrong amount, date, mode or cheque no.). */
  @Perm('crm.receipts') @Put('crm/receipts/:rid') async editReceipt(@Param('rid') rid: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { paid_on: 'date', amount: { type: 'money', min: 1 }, mode: { type: 'string', enum: PAY_MODES as any }, reference: 'string', note: 'text' }, true); const reason = this.reason(b);
    const out = await this.db.tx(async c => {
      const r = (await c.query('SELECT r.*, r.amount::float FROM crm_receipts r WHERE r.id=$1 FOR UPDATE', [idParam(rid)])).rows[0]; if (!r) throw new NotFoundException('Receipt not found');
      await this.load(c, r.booking_id, u);
      const keys = Object.keys(d).filter(k => String(d[k] ?? '') !== String(k === 'paid_on' ? ymd(r[k]) : r[k] ?? '')); if (!keys.length) return r;
      const x = (await c.query(`UPDATE crm_receipts SET ${keys.map((k, i) => `"${k}"=$${i + 2}`).join(',')}, edited_at=now(), edited_by=$${keys.length + 2} WHERE id=$1 RETURNING *`, [r.id, ...keys.map(k => d[k]), u.userId])).rows[0];
      await this.hist(c, r.booking_id, 'receipt_edit', `Receipt ${r.receipt_no} corrected (${keys.join(', ')})`, Object.fromEntries(keys.map(k => [k, k === 'paid_on' ? ymd(r[k]) : r[k]])), Object.fromEntries(keys.map(k => [k, d[k]])), reason, u);
      return x;
    });
    await this.audit.log(u, 'crm.receipt.edit', 'crm_receipt', idParam(rid), null, { reason }); return out;
  }
  /** Remove a wrong / bounced receipt. A copy stays in the booking history. */
  @Perm('crm.receipts') @Post('crm/receipts/:rid/remove') async removeReceipt(@Param('rid') rid: string, @Body() b: any, @User() u: AuthUser) {
    const reason = this.reason(b);
    const out = await this.db.tx(async c => {
      const r = (await c.query('SELECT r.*, r.amount::float FROM crm_receipts r WHERE r.id=$1 FOR UPDATE', [idParam(rid)])).rows[0]; if (!r) throw new NotFoundException('Receipt not found');
      await this.load(c, r.booking_id, u);
      await c.query('UPDATE loan_disbursements SET crm_receipt_id=NULL, reconciled=false WHERE crm_receipt_id=$1', [r.id]);   // a home-loan disbursement linked to it becomes unmatched
      await c.query('DELETE FROM crm_receipts WHERE id=$1', [r.id]);
      await this.hist(c, r.booking_id, 'receipt_remove', `Receipt ${r.receipt_no} of ₹${r.amount.toLocaleString('en-IN')} removed`, { ...r, paid_on: ymd(r.paid_on) }, null, reason, u);
      return { ok: true, booking_id: r.booking_id };
    });
    await this.audit.log(u, 'crm.receipt.remove', 'crm_receipt', idParam(rid), null, { reason }); return out;
  }

  /** Move the booking to another unit (e.g. 2 BHK → 3 BHK). Old unit becomes available; receipts stay with the booking. */
  @Perm('crm.leads.all') @Post('crm/bookings/:id/transfer') async transfer(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { unit_id: { type: 'int', required: true }, price: { type: 'money', min: 1 }, discount: { type: 'money', min: 0 } }); const reason = this.reason(b);
    const out = await this.db.tx(async c => {
      const bk = await this.load(c, idParam(id), u, true); if (bk.status !== 'active') throw new ConflictException('This booking is cancelled');
      if (d.unit_id === bk.unit_id) throw new BadRequestException('Choose a different unit');
      const nu = (await c.query('SELECT * FROM crm_units WHERE id=$1 FOR UPDATE', [d.unit_id])).rows[0]; if (!nu) throw new NotFoundException('Unit not found');
      if (!['available', 'hold'].includes(nu.status)) throw new ConflictException(`Unit ${nu.label} is already ${nu.status}`);
      const ou = (await c.query('SELECT * FROM crm_units WHERE id=$1 FOR UPDATE', [bk.unit_id])).rows[0];
      const price = d.price ?? (Number(nu.rate) || bk.price); const disc = d.discount ?? bk.discount; if (disc >= price) throw new BadRequestException('Discount must be less than the price');
      if ((price !== bk.price || disc !== bk.discount) && !fieldRights(u).price) throw new ForbiddenException('You cannot change the price');
      await c.query('UPDATE crm_bookings SET unit_id=$2, price=$3, discount=$4 WHERE id=$1', [bk.id, nu.id, price, disc]);
      await c.query(`UPDATE crm_units SET status='available', updated_at=now() WHERE id=$1`, [ou.id]);
      await c.query(`UPDATE crm_units SET status='booked', hold_until=NULL, hold_by=NULL, updated_at=now() WHERE id=$1`, [nu.id]);
      await unitHist(c, [{ unit_id: ou.id, project_id: ou.project_id, label: ou.label, action: 'booking_moved_out', old: { status: 'booked', buyer: bk.buyer_name }, new: { status: 'available', moved_to: nu.label }, reason, by: u.userId },
        { unit_id: nu.id, project_id: nu.project_id, label: nu.label, action: 'booking_moved_in', old: { status: nu.status }, new: { status: 'booked', buyer: bk.buyer_name, moved_from: ou.label }, reason, by: u.userId }]);
      await rescale(c, bk.id, bk.net, r2(price - disc));
      await applyCharges(c, bk.id, nu.project_id === bk.project_id ? await chosenOptional(c, bk.id, bk.project_id) : []);
      await this.hist(c, bk.id, 'transfer', `Unit changed ${ou.label} → ${nu.label}`, { unit: ou.label, unit_id: ou.id, price: bk.price, discount: bk.discount }, { unit: nu.label, unit_id: nu.id, price, discount: disc }, reason, u);
      return { from: ou.label, to: nu.label, price, discount: disc };
    });
    await this.audit.log(u, 'crm.booking.transfer', 'crm_booking', idParam(id), null, { ...out, reason }); return out;
  }
}
