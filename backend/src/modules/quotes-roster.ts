import { verifiedSum } from './crm-lib';
import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import { computeCharges } from '../core/charge-engine';
import { projectCharges, unitCtx } from './crm-charges';
import PDFDocument from 'pdfkit';
import crypto from 'node:crypto';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { AuthUser, Public, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { istDate } from './calc';
import { checklistScope, isCompany } from './checklists';
import { pdfFonts } from '../core/doclang';

/**
 * Older ideas, batch C:
 *  #12 quotation PDF for a unit (before booking) and a share link for the quotation / demand letter (WhatsApp)
 *  #14 shift roster: day-wise shift, site or off day per employee (used by attendance and salary for that day)
 */
const r2 = (n: number) => Math.round(n * 100) / 100;
const inr = (n: any) => `Rs ${Number(n ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const dmy = (d: any) => { const s = String(d instanceof Date ? d.toISOString() : d).slice(0, 10); return `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}`; };
const DATE = /^\d{4}-\d{2}-\d{2}$/;

async function pdf(build: (doc: any, f: { R: string; B: string }) => void) {
  const doc = new PDFDocument({ size: 'A4', margin: 50 }); const f = pdfFonts(doc, 'en'); const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c)); const done = new Promise<Buffer>(r => doc.on('end', () => r(Buffer.concat(chunks))));
  build(doc, f); doc.end(); return done;
}
function row(doc: any, f: any, a: string, b: string, bold = false) { const y = doc.y; doc.font(bold ? f.B : f.R).fontSize(10).text(a, 50, y, { width: 350 }); doc.text(b, 400, y, { width: 145, align: 'right' }); doc.moveDown(0.25); }

@Controller()
export class QuotesRosterController {
  constructor(private db: Db, private audit: Audit, private notify: Notify) {}

  // ================================================================== #12 quotation
  private salesUser(u: AuthUser) { if (!can(u, 'crm.leads.own') && !can(u, 'crm.leads.all') && !can(u, 'crm.bookings')) throw new ForbiddenException(); }
  private async company() { return (await this.db.one('SELECT company_name, tagline FROM branding WHERE id=1').catch(() => null)) ?? { company_name: 'Shree Deshik Infra' }; }

  @Post('crm/quotations') async create(@Body() b: any, @User() u: AuthUser) {
    this.salesUser(u);
    const d = pick(b, { unit_id: { type: 'int', required: true }, lead_id: 'int', customer_name: { type: 'string', maxLen: 120 }, phone: { type: 'string', maxLen: 20 }, email: 'email',
      discount: { type: 'money', min: 0 }, optional_ids: 'int[]', valid_days: { type: 'int', min: 1, max: 60 }, note: { type: 'text', maxLen: 600 } });
    const unit = await this.db.one(`SELECT x.*, x.rate::float rate, COALESCE(x.saleable_sqft, x.area_sqft, x.carpet_sqft)::float sqft, p.name project FROM crm_units x JOIN projects p ON p.id=x.project_id WHERE x.id=$1`, [d.unit_id]);
    if (!unit) throw new NotFoundException('Unit not found');
    if (!['available', 'hold'].includes(unit.status)) throw new ConflictException(`Unit ${unit.label} is ${unit.status} – a quotation is only for an available unit`);
    if (!(unit.rate > 0)) throw new BadRequestException('This unit has no price yet – set it in the inventory first');
    let lead: any = null;
    if (d.lead_id) { lead = await this.db.one('SELECT * FROM crm_leads WHERE id=$1', [d.lead_id]); if (!lead) throw new NotFoundException('Lead not found');
      if (!can(u, 'crm.leads.all') && lead.owner_user_id !== u.userId) throw new ForbiddenException('Not your lead'); }
    const name = (d.customer_name ?? lead?.name ?? '').trim(); if (!name) throw new BadRequestException('Customer name is required');
    const discount = d.discount ?? 0;
    if (discount > 0 && !can(u, 'crm.price.approve') && !can(u, 'crm.leads.all')) throw new ForbiddenException('Only a sales manager can give a discount in a quotation');
    if (discount >= unit.rate) throw new BadRequestException('Discount must be less than the price');
    const agr = unit.rate - discount;
    const uc = await unitCtx(this.db.pool, unit.id, agr);
    const list = await projectCharges(this.db.pool, uc.project_id, uc.category, d.optional_ids ?? []);
    let calc: any[]; try { calc = computeCharges(list, uc.ctx); } catch (e: any) { throw new BadRequestException(e.message); }
    const charges = calc.map((x: any) => ({ name: x.name, calc: x.calc, value: Number(x.value) || 0, amount: x.amount, paid_to: x.paid_to, gst_amount: x.gst_amount, explain: x.explain })).filter((x: any) => x.amount > 0);
    const total = r2(agr + charges.reduce((a: number, x: any) => a + x.amount, 0));
    const ym = istDate().slice(0, 7).replace('-', ''); const n = (await this.db.one(`SELECT count(*)::int n FROM crm_quotations WHERE quote_no LIKE $1`, [`QT-${ym}-%`])).n + 1;
    const valid = new Date(Date.parse(istDate() + 'T00:00:00Z') + (d.valid_days ?? 15) * 86400000).toISOString().slice(0, 10);
    const q = await this.db.one(`INSERT INTO crm_quotations(quote_no, unit_id, lead_id, customer_name, phone, email, price, discount, charges, total, valid_until, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [`QT-${ym}-${String(n).padStart(4, '0')}`, unit.id, lead?.id ?? null, name, d.phone ?? lead?.phone ?? null, d.email ?? lead?.email ?? null, unit.rate, discount, JSON.stringify(charges), total, valid, d.note ?? null, u.userId]);
    if (lead) await this.db.q(`INSERT INTO crm_activities(lead_id, kind, text, by_user) VALUES ($1,'note',$2,$3)`, [lead.id, `Quotation ${q.quote_no}: ${unit.project} · ${unit.label} – total ${inr(total)} (valid till ${dmy(valid)})`, u.userId]).catch(() => {});
    await this.audit.log(u, 'create', 'crm_quotations', q.id, null, { quote_no: q.quote_no, unit: unit.label, total }); return { ...q, total: Number(q.total) };
  }
  @Get('crm/quotations') async list(@Query() q: any, @User() u: AuthUser) {
    this.salesUser(u); const p: any[] = []; const w: string[] = [];
    if (!can(u, 'crm.leads.all')) { p.push(u.userId); w.push(`q.created_by=$${p.length}`); }
    if (q.lead_id) { p.push(idParam(q.lead_id)); w.push(`q.lead_id=$${p.length}`); }
    return this.db.q(`SELECT q.id, q.quote_no, q.customer_name, q.phone, q.total::float, q.discount::float, q.valid_until, q.created_at, q.lead_id, x.label unit, pr.name project, cu.email created_by_email
      FROM crm_quotations q JOIN crm_units x ON x.id=q.unit_id JOIN projects pr ON pr.id=x.project_id LEFT JOIN users cu ON cu.id=q.created_by ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY q.id DESC LIMIT 300`, p);
  }
  private async quoteOf(id: number, u?: AuthUser) {
    const q = await this.db.one(`SELECT q.*, x.label unit, x.config, x.category, x.facing, x.floor, x.block, COALESCE(x.saleable_sqft, x.area_sqft)::float sqft, x.carpet_sqft::float carpet, pr.name project, pr.location,
        COALESCE(ce.first_name || ' ' || COALESCE(ce.last_name,''), cu.email) by_name, ce.phone by_phone
      FROM crm_quotations q JOIN crm_units x ON x.id=q.unit_id JOIN projects pr ON pr.id=x.project_id LEFT JOIN users cu ON cu.id=q.created_by LEFT JOIN employees ce ON ce.id=cu.employee_id WHERE q.id=$1`, [id]).catch(async () =>
      this.db.one(`SELECT q.*, x.label unit, x.config, x.category, x.facing, x.floor, x.block, COALESCE(x.saleable_sqft, x.area_sqft)::float sqft, x.carpet_sqft::float carpet, pr.name project, NULL location, cu.email by_name, NULL by_phone
        FROM crm_quotations q JOIN crm_units x ON x.id=q.unit_id JOIN projects pr ON pr.id=x.project_id LEFT JOIN users cu ON cu.id=q.created_by WHERE q.id=$1`, [id]));
    if (!q) throw new NotFoundException('Quotation not found');
    if (u && !can(u, 'crm.leads.all') && q.created_by !== u.userId) throw new ForbiddenException();
    return q;
  }
  private async quotePdf(q: any) {
    const co = await this.company(); const charges: any[] = typeof q.charges === 'string' ? JSON.parse(q.charges) : q.charges ?? [];
    return pdf((doc, f) => {
      doc.font(f.B).fontSize(17).text(co.company_name ?? 'Shree Deshik Infra', { align: 'center' }); if (co.tagline) doc.font(f.R).fontSize(9).fillColor('#666').text(co.tagline, { align: 'center' }).fillColor('#000');
      doc.moveDown(0.6).font(f.B).fontSize(13).text('QUOTATION', { align: 'center' }).moveDown(0.6);
      doc.font(f.R).fontSize(10).text(`Quotation no: ${q.quote_no}`, { continued: true }).text(`Date: ${dmy(q.created_at)}`, { align: 'right' });
      doc.text(`To: ${q.customer_name}${q.phone ? ' · ' + q.phone : ''}`, { continued: true }).text(`Valid till: ${dmy(q.valid_until)}`, { align: 'right' }).moveDown(0.8);
      doc.font(f.B).fontSize(11).text('Property').moveDown(0.2); doc.font(f.R).fontSize(10);
      doc.text(`${q.project}${q.location ? ', ' + q.location : ''}`); doc.text([`Unit ${q.unit}`, q.block && `Block ${q.block}`, q.config ?? q.category, q.floor != null && `Floor ${q.floor}`, q.facing && `${q.facing} facing`].filter(Boolean).join(' · '));
      if (q.sqft || q.carpet) doc.text([q.sqft && `Saleable ${q.sqft} sq ft`, q.carpet && `Carpet ${q.carpet} sq ft`].filter(Boolean).join(' · ')); doc.moveDown(0.8);
      row(doc, f, 'Price details', 'Amount', true); row(doc, f, 'Basic price', inr(q.price)); if (Number(q.discount) > 0) row(doc, f, 'Less: discount', `- ${inr(q.discount)}`);
      row(doc, f, 'Agreement value', inr(Number(q.price) - Number(q.discount)), true); doc.moveDown(0.3);
      for (const [k, t] of [['builder', 'Charges payable to the builder'], ['government', 'Government charges (stamp duty, registration, GST etc.)'], ['other', 'Other charges']] as const) {
        const xs = charges.filter(x => x.paid_to === k); if (!xs.length) continue; doc.font(f.B).fontSize(10).text(t).moveDown(0.15);
        for (const x of xs) row(doc, f, `${x.name}${x.calc === 'pct' ? ` (${x.value}%)` : x.calc === 'per_sqft' ? ` (Rs ${x.value}/sq ft)` : ''}`, inr(x.amount)); doc.moveDown(0.2);
      }
      doc.moveTo(50, doc.y).lineTo(545, doc.y).stroke().moveDown(0.3); row(doc, f, 'Total cost to you', inr(q.total), true);
      if (q.note) doc.moveDown(0.6).font(f.R).fontSize(9.5).text(`Note: ${q.note}`);
      doc.moveDown(1).font(f.R).fontSize(8.5).fillColor('#555').text('This quotation is not a booking or an allotment. Prices, charges and taxes are as on the date above and may change after the validity date; government charges are as per the rates in force on the day of payment. The unit is subject to availability.');
      doc.moveDown(1.2).fillColor('#000').fontSize(10).text(`Prepared by: ${String(q.by_name ?? '').trim()}${q.by_phone ? ' · ' + q.by_phone : ''}`);
    });
  }
  @Get('crm/quotations/:id.pdf') async pdfOf(@Param('id') id: string, @User() u: AuthUser, @Res({ passthrough: true }) res: any) {
    this.salesUser(u); const q = await this.quoteOf(idParam(id), u); const buf = await this.quotePdf(q);
    res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `attachment; filename="${q.quote_no}.pdf"`); return new StreamableFile(buf);
  }
  private async link(kind: 'quotation' | 'demand' | 'statement', ref: number, days: number, u: AuthUser) {
    const token = crypto.randomBytes(24).toString('base64url'); const exp = new Date(Date.now() + days * 86400000);
    await this.db.q('INSERT INTO crm_share_links(token, kind, ref_id, expires_at, created_by) VALUES ($1,$2,$3,$4,$5)', [token, kind, ref, exp, u.userId]);
    return { token, path: `/api/share/${token}`, expires_at: exp.toISOString() };
  }
  /** A link the customer can open without login (for WhatsApp). Ends with the quotation's validity. */
  @Post('crm/quotations/:id/share') async shareQuote(@Param('id') id: string, @User() u: AuthUser) {
    this.salesUser(u); const q = await this.quoteOf(idParam(id), u);
    const days = Math.max(1, Math.ceil((Date.parse(String(q.valid_until instanceof Date ? q.valid_until.toISOString() : q.valid_until).slice(0, 10) + 'T23:59:59+05:30') - Date.now()) / 86400000));
    if (Date.parse(String(q.valid_until instanceof Date ? q.valid_until.toISOString() : q.valid_until).slice(0, 10) + 'T23:59:59+05:30') < Date.now()) throw new ConflictException('This quotation has expired – make a new one');
    const l = await this.link('quotation', q.id, days, u); await this.audit.log(u, 'share', 'crm_quotations', q.id, null, { expires_at: l.expires_at });
    return { ...l, phone: q.phone, text: `Namaste ${q.customer_name}, here is your quotation ${q.quote_no} for ${q.project} · ${q.unit} (valid till ${dmy(q.valid_until)}):` };
  }
  /** Demand letter for a booking (what is due now), shared the same way. */
  @Post('crm/bookings/:id/demand-share') async shareDemand(@Param('id') id: string, @User() u: AuthUser) {
    if (!can(u, 'crm.receipts') && !can(u, 'crm.bookings')) throw new ForbiddenException();
    const d = await this.demandData(idParam(id)); if (!(d.due_now > 0)) throw new BadRequestException('Nothing is due right now for this booking');
    const l = await this.link('demand', d.b.id, 30, u); await this.audit.log(u, 'share', 'crm_bookings', d.b.id, null, { demand: d.due_now });
    return { ...l, phone: d.b.phone, text: `Namaste ${d.b.buyer_name}, payment demand for ${d.b.project} · ${d.b.unit}: ${inr(d.due_now)} is due. Details:` };
  }
  private async demandData(id: number) {
    const b = await this.db.one(`SELECT b.*, (b.price-b.discount)::float net, x.label unit, pr.name project FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects pr ON pr.id=x.project_id WHERE b.id=$1 AND b.status='active'`, [id]);
    if (!b) throw new NotFoundException('Booking not found');
    const today = istDate();
    const stages = await this.db.q(`SELECT seq, stage, amount::float, due_date, demanded_at FROM crm_booking_schedule WHERE booking_id=$1 ORDER BY seq`, [b.id]);
    const received = (await this.db.one('SELECT COALESCE(sum(amount),0)::float v FROM crm_receipts WHERE booking_id=$1 AND verified_at IS NOT NULL', [b.id])).v;
    const dueStages = stages.filter((s: any) => (s.due_date && String(s.due_date instanceof Date ? s.due_date.toISOString() : s.due_date).slice(0, 10) <= today) || s.demanded_at);
    const dueTotal = r2(dueStages.reduce((a: number, s: any) => a + s.amount, 0));
    return { b, stages: dueStages, received, due_total: dueTotal, due_now: r2(Math.max(0, dueTotal - received)) };
  }
  private async demandPdf(id: number) {
    const d = await this.demandData(id); const co = await this.company();
    return pdf((doc, f) => {
      doc.font(f.B).fontSize(17).text(co.company_name ?? 'Shree Deshik Infra', { align: 'center' }).moveDown(0.5).fontSize(13).text('PAYMENT DEMAND LETTER', { align: 'center' }).moveDown(0.8);
      doc.font(f.R).fontSize(10).text(`Date: ${dmy(istDate())}`, { align: 'right' }).text(`To: ${d.b.buyer_name}`).text(`Booking: ${d.b.project} · Unit ${d.b.unit} (booked on ${dmy(d.b.booked_on)})`).moveDown(0.6);
      doc.text('Dear Sir / Madam, as per your payment plan the following instalments have become due:').moveDown(0.5);
      row(doc, f, 'Instalment', 'Amount', true); for (const s of d.stages) row(doc, f, `${s.stage}${s.due_date ? ` (due ${dmy(s.due_date)})` : ''}`, inr(s.amount));
      doc.moveDown(0.2); row(doc, f, 'Total due till today', inr(d.due_total)); row(doc, f, 'Less: received so far', `- ${inr(d.received)}`); row(doc, f, 'Amount payable now', inr(d.due_now), true);
      doc.moveDown(0.8).font(f.R).fontSize(10).text('Kindly pay the amount at the earliest and share the payment details with us. Please ignore this letter if already paid.');
      doc.moveDown(1.5).text(`For ${co.company_name ?? 'Shree Deshik Infra'}`).moveDown(1.5).text('Authorised signatory');
    });
  }
  /** Full account statement (sale value, every instalment, receipts, balance, overdue, next due) – shared to the customer on WhatsApp. */
  @Post('crm/bookings/:id/statement-share') async shareStatement(@Param('id') id: string, @User() u: AuthUser) {
    if (!can(u, 'crm.field.payments')) throw new ForbiddenException('You cannot see payment details');
    const st = await this.statementData(idParam(id));
    if (!can(u, 'crm.receipts') && !can(u, 'crm.leads.all') && st.b.owner_user_id !== u.userId) throw new ForbiddenException();
    const l = await this.link('statement', st.b.id, 15, u); await this.audit.log(u, 'share', 'crm_bookings', st.b.id, null, { statement: true, balance: st.balance });
    const lines = [`Namaste ${st.b.buyer_name},`, `Payment status – ${st.b.project} · ${st.b.unit}`, `Sale value: ${inr(st.net)}`, `Received: ${inr(st.received)}`, `Balance: ${inr(st.balance)}`];
    if (st.overdue > 0) lines.push(`Due now: ${inr(st.overdue)}`);
    if (st.next) lines.push(`Next instalment: ${inr(st.next.amount)} – ${st.next.stage}${st.next.due_date ? ` (${dmy(st.next.due_date)})` : ''}`);
    lines.push('Full statement:');
    return { ...l, phone: st.b.phone, text: lines.join('\n'), summary: { net: st.net, received: st.received, balance: st.balance, overdue: st.overdue, next: st.next } };
  }
  private async statementData(id: number) {
    const b = await this.db.one(`SELECT b.*, (b.price-b.discount)::float net, x.label unit, pr.name project FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects pr ON pr.id=x.project_id WHERE b.id=$1 AND b.status='active'`, [id]);
    if (!b) throw new NotFoundException('Booking not found');
    const today = istDate(); const ds = (v: any) => v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null;
    const stages = await this.db.q(`SELECT seq, stage, amount::float, due_date, demanded_at, is_charge FROM crm_booking_schedule WHERE booking_id=$1 ORDER BY seq`, [b.id]);
    const receipts = await this.db.q(`SELECT receipt_no, paid_on, amount::float, mode, verified_at IS NOT NULL verified FROM crm_receipts WHERE booking_id=$1 ORDER BY paid_on, id`, [b.id]);
    const received = r2(verifiedSum(receipts));
    // Payments fill instalments in order, so each row shows paid / pending
    let left = received; const rows = stages.map((s: any) => { const paid = r2(Math.min(s.amount, Math.max(0, left))); left = r2(left - paid);
      const due = (ds(s.due_date) && ds(s.due_date)! <= today) || !!s.demanded_at; return { ...s, paid, pending: r2(s.amount - paid), due }; });
    const overdue = r2(rows.filter((r: any) => r.due).reduce((a: number, r: any) => a + r.pending, 0));
    const next = rows.find((r: any) => !r.due && r.pending > 0) ?? null;
    const total = r2(stages.reduce((a: number, s: any) => a + s.amount, 0)) || b.net;
    return { b, rows, receipts, received, net: total, balance: r2(Math.max(0, total - received)), overdue, next: next ? { stage: next.stage, amount: next.pending, due_date: ds(next.due_date) } : null };
  }
  private async statementPdf(id: number) {
    const d = await this.statementData(id); const co = await this.company();
    return pdf((doc, f) => {
      doc.font(f.B).fontSize(17).text(co.company_name ?? 'Shree Deshik Infra', { align: 'center' }).moveDown(0.5).fontSize(13).text('PAYMENT STATEMENT', { align: 'center' }).moveDown(0.8);
      doc.font(f.R).fontSize(10).text(`Date: ${dmy(istDate())}`, { align: 'right' }).text(`Customer: ${d.b.buyer_name}`).text(`Booking: ${d.b.project} · Unit ${d.b.unit} (booked on ${dmy(d.b.booked_on)})`).moveDown(0.6);
      row(doc, f, 'Sale value (incl. charges)', inr(d.net), true); row(doc, f, 'Received so far', inr(d.received)); row(doc, f, 'Balance', inr(d.balance), true);
      if (d.overdue > 0) row(doc, f, 'Due now', inr(d.overdue), true);
      if (d.next) row(doc, f, `Next: ${d.next.stage}${d.next.due_date ? ` (${dmy(d.next.due_date)})` : ''}`, inr(d.next.amount));
      doc.moveDown(0.8).font(f.B).fontSize(11).text('Instalments').moveDown(0.3);
      row(doc, f, 'Instalment', 'Amount · Paid · Pending', true);
      for (const r of d.rows) row(doc, f, `${r.stage}${r.due_date ? ` (${dmy(r.due_date)})` : ''}${r.due && r.pending > 0 ? ' – DUE' : ''}`, `${inr(r.amount)} · ${inr(r.paid)} · ${inr(r.pending)}`);
      if (d.receipts.length) { doc.moveDown(0.8).font(f.B).fontSize(11).text('Payments received').moveDown(0.3); row(doc, f, 'Date · Mode · Receipt', 'Amount', true);
        for (const r of d.receipts) row(doc, f, `${dmy(r.paid_on)} · ${r.mode}${r.receipt_no ? ' · ' + r.receipt_no : ''}`, inr(r.amount)); }
      doc.moveDown(1).font(f.R).fontSize(9).fillColor('#555').text('This statement is for your information. If you see a difference with your records, please contact us with the payment details.');
    });
  }
  @Public() @Get('share/:token') async open(@Param('token') token: string, @Res() res: any) {
    const t = String(token ?? ''); const l = /^[A-Za-z0-9_-]{20,64}$/.test(t) ? await this.db.one('SELECT * FROM crm_share_links WHERE token=$1', [t]) : null;
    if (!l || new Date(l.expires_at) < new Date()) { res.status(404).send('This link has expired. Please ask us for a new one.'); return; }
    try {
      const buf = l.kind === 'quotation' ? await this.quotePdf(await this.quoteOf(l.ref_id)) : l.kind === 'statement' ? await this.statementPdf(l.ref_id) : await this.demandPdf(l.ref_id);
      await this.db.q('UPDATE crm_share_links SET opened=opened+1, last_opened_at=now() WHERE token=$1', [t]);
      res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `inline; filename="${l.kind}.pdf"`); res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Robots-Tag', 'noindex'); res.send(buf);
    } catch { res.status(404).send('This document is no longer available.'); }
  }

  // ================================================================== #14 shift roster
  private manager(u: AuthUser) { return isCompany(u) || can(u, 'attendance.manage') || can(u, 'tasks.manage') || can(u, 'approvals.act'); }
  @Get('roster') async roster(@Query() q: any, @User() u: AuthUser) {
    if (!this.manager(u)) throw new ForbiddenException();
    const from = DATE.test(q.from ?? '') ? q.from : istDate(); const to = DATE.test(q.to ?? '') ? q.to : new Date(Date.parse(from + 'T00:00:00Z') + 6 * 86400000).toISOString().slice(0, 10);
    if (Date.parse(to) - Date.parse(from) > 62 * 86400000 || to < from) throw new BadRequestException('Choose up to 62 days');
    const p: any[] = []; let w = can(u, 'attendance.manage') ? 'TRUE' : checklistScope(u, 'e', p);
    if (q.department_id) { p.push(idParam(q.department_id)); w += ` AND e.department_id=$${p.length}`; }
    if (q.site_id) { p.push(idParam(q.site_id)); w += ` AND e.site_id=$${p.length}`; }
    const emps = await this.db.q(`SELECT e.id, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, d.name department, e.shift_id, sh.name shift, e.site_id, si.name site, e.weekly_off_days
      FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN shifts sh ON sh.id=e.shift_id LEFT JOIN sites si ON si.id=e.site_id
      WHERE e.status IN ('active','on_notice') AND NOT COALESCE(e.attendance_exempt,false) AND ${w} ORDER BY d.name NULLS LAST, name LIMIT 400`, p);
    const ids = emps.map((e: any) => e.id);
    const entries = ids.length ? await this.db.q(`SELECT r.employee_id, r.work_date, r.shift_id, r.site_id, r.is_off, r.note, sh.name shift, si.name site FROM shift_roster r LEFT JOIN shifts sh ON sh.id=r.shift_id LEFT JOIN sites si ON si.id=r.site_id
      WHERE r.employee_id = ANY($1) AND r.work_date BETWEEN $2 AND $3`, [ids, from, to]) : [];
    const shifts = await this.db.q(`SELECT id, name, start_time::text start_time, end_time::text end_time FROM shifts WHERE COALESCE(is_active, true) ORDER BY name`).catch(() => this.db.q(`SELECT id, name, start_time::text start_time, end_time::text end_time FROM shifts ORDER BY name`));
    const sites = await this.db.q(`SELECT id, name FROM sites ORDER BY name`);
    return { from, to, employees: emps, entries, shifts, sites };
  }
  private async canEdit(u: AuthUser, employeeId: number) {
    if (can(u, 'attendance.manage')) return true;
    const p: any[] = [employeeId]; return !!(await this.db.one(`SELECT 1 FROM employees e WHERE e.id=$1 AND e.id <> ${Number(u.employeeId ?? -1)} AND ${checklistScope(u, 'e', p)}`, p));
  }
  private async lockedDate(date: string) { return !!(await this.db.one(`SELECT 1 FROM payroll_runs WHERE status IN ('approved','locked') AND $1::date BETWEEN period_start AND period_end`, [date])); }
  /** Save cells: [{employee_id, work_date, shift_id?, site_id?, is_off?, note?, clear?}] (at most 1000). */
  @Put('roster') async save(@Body() b: any, @User() u: AuthUser) {
    if (!this.manager(u)) throw new ForbiddenException();
    const list = Array.isArray(b?.entries) ? b.entries : []; if (!list.length || list.length > 1000) throw new BadRequestException('Send 1 to 1000 entries');
    const touched = new Map<number, string[]>(); const okEmp = new Map<number, boolean>(); let n = 0;
    await this.db.tx(async c => {
      for (const raw of list) {
        const e = pick(raw, { employee_id: { type: 'int', required: true }, work_date: { type: 'date', required: true }, shift_id: 'int', site_id: 'int', is_off: 'bool', note: { type: 'text', maxLen: 200 }, clear: 'bool' });
        if (!okEmp.has(e.employee_id)) okEmp.set(e.employee_id, await this.canEdit(u, e.employee_id));
        if (!okEmp.get(e.employee_id)) throw new ForbiddenException(`Employee ${e.employee_id} is not in your team`);
        if (await this.lockedDate(e.work_date)) throw new ConflictException(`${e.work_date}: salary for this month is final – the roster cannot change`);
        if (e.clear) await c.query('DELETE FROM shift_roster WHERE employee_id=$1 AND work_date=$2', [e.employee_id, e.work_date]);
        else {
          if (!e.is_off && !e.shift_id && !e.site_id) throw new BadRequestException('Choose a shift, a site or Off');
          await c.query(`INSERT INTO shift_roster(employee_id, work_date, shift_id, site_id, is_off, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
            ON CONFLICT (employee_id, work_date) DO UPDATE SET shift_id=$3, site_id=$4, is_off=$5, note=$6, created_by=$7, updated_at=now()`, [e.employee_id, e.work_date, e.is_off ? null : e.shift_id ?? null, e.is_off ? null : e.site_id ?? null, !!e.is_off, e.note ?? null, u.userId]);
        }
        if (e.work_date >= istDate()) touched.set(e.employee_id, [...(touched.get(e.employee_id) ?? []), e.work_date]); n++;
      }
      await this.audit.log(u, 'roster.save', 'shift_roster', null, null, { entries: n }, c);
    });
    for (const [eid, dates] of touched) { const eu = await this.db.one('SELECT id FROM users WHERE employee_id=$1 AND is_active', [eid]); if (eu) await this.notify.send([eu.id], '🗓️ Your duty roster changed', `Dates: ${[...new Set(dates)].sort().slice(0, 7).map(dmy).join(', ')}${dates.length > 7 ? ' …' : ''}. Open My roster in the app.`, 'attendance').catch(() => {}); }
    return { ok: true, saved: n };
  }
  /** Same plan for many people over a date range (e.g. night shift for a week, every Sunday off). */
  @Post('roster/bulk') async bulk(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { employee_ids: { type: 'int[]', required: true }, from: { type: 'date', required: true }, to: { type: 'date', required: true }, weekdays: 'int[]', shift_id: 'int', site_id: 'int', is_off: 'bool', clear: 'bool', note: { type: 'text', maxLen: 200 } });
    if (!d.employee_ids.length || d.employee_ids.length > 200) throw new BadRequestException('Choose 1 to 200 people');
    if (d.to < d.from || Date.parse(d.to) - Date.parse(d.from) > 62 * 86400000) throw new BadRequestException('Choose up to 62 days');
    const entries: any[] = [];
    for (let t = Date.parse(d.from + 'T00:00:00Z'); t <= Date.parse(d.to + 'T00:00:00Z'); t += 86400000) {
      const day = new Date(t); if (d.weekdays?.length && !d.weekdays.includes(day.getUTCDay())) continue;
      for (const eid of d.employee_ids) entries.push({ employee_id: eid, work_date: day.toISOString().slice(0, 10), shift_id: d.shift_id, site_id: d.site_id, is_off: d.is_off, clear: d.clear, note: d.note });
    }
    if (!entries.length) throw new BadRequestException('No dates match'); if (entries.length > 1000) throw new BadRequestException('Too many cells at once (more than 1000) – choose fewer days or people');
    return this.save({ entries }, u);
  }
  @Get('me/roster') async mine(@Query('days') days: string, @User() u: AuthUser) {
    if (!u.employeeId) return [];
    const n = Math.min(31, Math.max(1, Number(days) || 14)); const from = istDate(); const to = new Date(Date.parse(from + 'T00:00:00Z') + (n - 1) * 86400000).toISOString().slice(0, 10);
    const e = await this.db.one(`SELECT e.weekly_off_days, sh.name shift, sh.start_time::text st, sh.end_time::text et, si.name site FROM employees e LEFT JOIN shifts sh ON sh.id=e.shift_id LEFT JOIN sites si ON si.id=e.site_id WHERE e.id=$1`, [u.employeeId]);
    const ro = new Map((await this.db.q(`SELECT r.work_date, r.is_off, r.note, sh.name shift, sh.start_time::text st, sh.end_time::text et, si.name site FROM shift_roster r LEFT JOIN shifts sh ON sh.id=r.shift_id LEFT JOIN sites si ON si.id=r.site_id WHERE r.employee_id=$1 AND r.work_date BETWEEN $2 AND $3`, [u.employeeId, from, to]))
      .map((r: any) => [String(r.work_date instanceof Date ? r.work_date.toISOString() : r.work_date).slice(0, 10), r]));
    const out: any[] = [];
    for (let i = 0; i < n; i++) {
      const day = new Date(Date.parse(from + 'T00:00:00Z') + i * 86400000); const ds = day.toISOString().slice(0, 10); const r: any = ro.get(ds);
      const off = r ? r.is_off : (e?.weekly_off_days ?? []).includes(day.getUTCDay());
      out.push({ date: ds, off, changed: !!r, shift: off ? null : (r?.shift ?? e?.shift ?? null), start: off ? null : (r?.st ?? e?.st)?.slice(0, 5) ?? null, end: off ? null : (r?.et ?? e?.et)?.slice(0, 5) ?? null, site: off ? null : (r?.site ?? e?.site ?? null), note: r?.note ?? null });
    }
    return out;
  }
}
