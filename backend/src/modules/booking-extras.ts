import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Db, Q } from '../core/db';
import { Files } from '../core/files';
import { Audit } from '../core/audit';
import { AuthUser, Perm, User } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { scheduleOf } from './crm-lib';
import { costSheet } from './crm-charges';
import { PAY_MODES, insertReceipt } from './payments';
import { runAgentTool } from './shree-agents';

/**
 * Booking extras: token / EOI before booking (converted into the booking later), joint owners, buyer document checklist,
 * late-payment interest (rate set by the admin, added only when a person presses the button), add-ons (parking, kitchen …),
 * TDS 1% register with Form 16B, GST part of the money received, and the owner's daily report text for WhatsApp.
 */
const ymd = (d: any) => (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10);
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
export const DOC_KEYS: [string, string][] = [['booking_form', 'Booking form (signed)'], ['buyer_aadhaar', 'Buyer Aadhaar'], ['buyer_pan', 'Buyer PAN'], ['photo', 'Buyer photo'], ['co_owner_kyc', 'Joint owner KYC'],
  ['agreement', 'Agreement for sale'], ['loan_sanction', 'Bank loan sanction letter'], ['bank_noc', 'Bank NOC / tripartite'], ['payment_proofs', 'Payment proofs'], ['registry_deed', 'Registry / sale deed'], ['possession_letter', 'Possession letter']];
const LATE_KEY = 'crm_late_interest';

@Controller()
export class BookingExtrasController {
  constructor(private db: Db, private audit: Audit, private files: Files) {}
  private async booking(id: number) { const b = await this.db.one(`SELECT b.*, x.project_id, x.label unit, p.name project FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects p ON p.id=x.project_id WHERE b.id=$1`, [id]); if (!b) throw new NotFoundException('Booking not found'); return b; }
  private hist(c: Q | Db, id: number, kind: string, summary: string, u: AuthUser, nw?: any) {
    const q = 'INSERT INTO crm_booking_history(booking_id, kind, summary, new, by_user) VALUES ($1,$2,$3,$4,$5)'; const v = [id, kind, summary, nw ? JSON.stringify(nw) : null, u.userId];
    return (c as any).query ? (c as any).query(q, v) : (c as Db).q(q, v);
  }
  private async addCharge(c: Q, bookingId: number, stage: string, amount: number) {
    const seq = Number((await c.query('SELECT COALESCE(max(seq),0)::int m FROM crm_booking_schedule WHERE booking_id=$1', [bookingId])).rows[0].m) + 1;
    await c.query(`INSERT INTO crm_booking_schedule(booking_id, seq, stage, pct, amount, trigger, due_date, demanded_at, is_charge, fixed_due) VALUES ($1,$2,$3,0,$4,'days',$5,now(),true,true)`, [bookingId, seq, stage.slice(0, 120), amount, today()]);
  }

  /* ---------------- token / EOI */
  @Perm('crm.bookings', 'crm.receipts', 'crm.leads.own', 'crm.leads.all') @Get('crm/tokens') tokens(@Query('status') s?: string) {
    return this.db.q(`SELECT t.*, t.amount::float, p.name project, x.label unit, b.buyer_name FROM crm_tokens t LEFT JOIN projects p ON p.id=t.project_id LEFT JOIN crm_units x ON x.id=t.unit_id LEFT JOIN crm_bookings b ON b.id=t.booking_id
      ${s ? 'WHERE t.status=$1' : ''} ORDER BY t.id DESC LIMIT 300`, s ? [s] : []);
  }
  @Perm('crm.bookings', 'crm.receipts') @Post('crm/tokens') async addToken(@Body() body: any, @User() u: AuthUser) {
    const d = pick(body, { name: { type: 'string', required: true, maxLen: 120 }, phone: { type: 'string', required: true, maxLen: 20 }, lead_id: 'int', project_id: 'int', unit_id: 'int', amount: { type: 'number', required: true, min: 1 },
      mode: { type: 'string', required: true, enum: PAY_MODES as any }, reference: { type: 'string', maxLen: 80 }, paid_on: { type: 'date', required: true }, valid_till: 'date', note: { type: 'text', maxLen: 500 } });
    if (d.mode === 'Cash' && Number(d.amount) >= 200000) throw new BadRequestException('Cash of ₹2,00,000 or more is not allowed (Income-tax s.269ST)');
    const r = await this.db.one(`INSERT INTO crm_tokens(token_no, lead_id, name, phone, project_id, unit_id, amount, mode, reference, paid_on, valid_till, note, created_by)
      VALUES ('TMP-' || gen_random_uuid(), $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`, [d.lead_id ?? null, d.name, d.phone, d.project_id ?? null, d.unit_id ?? null, d.amount, d.mode, d.reference ?? null, d.paid_on, d.valid_till ?? null, d.note ?? null, u.userId]);
    const t = await this.db.one(`UPDATE crm_tokens SET token_no='SDI-T-' || lpad(id::text, 4, '0') WHERE id=$1 RETURNING *`, [r.id]);
    await this.audit.log(u, 'crm.token.add', 'crm_tokens', t.id, null, t); return t;
  }
  /** Token becomes part of the booking: one receipt with the token's own date, mode and reference. */
  @Perm('crm.bookings', 'crm.receipts') @Post('crm/tokens/:id/convert') async convert(@Param('id') id: string, @Body() body: any, @User() u: AuthUser) {
    const d = pick(body, { booking_id: { type: 'int', required: true } });
    return this.db.tx(async c => {
      const t = (await c.query('SELECT * FROM crm_tokens WHERE id=$1 FOR UPDATE', [idParam(id)])).rows[0]; if (!t) throw new NotFoundException('Token not found');
      if (t.status !== 'open') throw new BadRequestException(`Token is already ${t.status}`);
      const b = (await c.query(`SELECT id, status FROM crm_bookings WHERE id=$1`, [d.booking_id])).rows[0]; if (!b || b.status !== 'active') throw new BadRequestException('Active booking not found');
      const r = await insertReceipt(c, b.id, { paid_on: ymd(t.paid_on), amount: t.amount, mode: t.mode, reference: t.reference, note: `Token ${t.token_no}`, for_stage: 'Booking amount' }, u);
      await c.query(`UPDATE crm_tokens SET status='converted', booking_id=$2, receipt_id=$3, closed_at=now() WHERE id=$1`, [t.id, b.id, r.id]);
      await this.hist(c, b.id, 'token', `Token ${t.token_no} (₹${Number(t.amount).toLocaleString('en-IN')}) added as receipt ${r.receipt_no}`, u);
      await this.audit.log(u, 'crm.token.convert', 'crm_tokens', t.id, null, { booking_id: b.id, receipt_id: r.id }, c);
      return { ok: true, receipt_no: r.receipt_no };
    });
  }
  @Perm('crm.receipts') @Post('crm/tokens/:id/close') async closeToken(@Param('id') id: string, @Body() body: any, @User() u: AuthUser) {
    const d = pick(body, { status: { type: 'string', required: true, enum: ['refunded', 'cancelled'] }, note: { type: 'text', required: true, maxLen: 500 } });
    const r = await this.db.one(`UPDATE crm_tokens SET status=$2, note=concat_ws(' · ', note, $3::text), closed_at=now() WHERE id=$1 AND status='open' RETURNING *`, [idParam(id), d.status, d.note]);
    if (!r) throw new BadRequestException('Only an open token can be closed'); await this.audit.log(u, `crm.token.${d.status}`, 'crm_tokens', r.id, null, d); return r;
  }

  /* ---------------- joint owners */
  @Perm('crm.bookings', 'crm.receipts', 'crm.leads.all') @Get('crm/bookings/:id/owners') owners(@Param('id') id: string) { return this.db.q('SELECT *, share_pct::float FROM crm_booking_owners WHERE booking_id=$1 ORDER BY id', [idParam(id)]); }
  @Perm('crm.bookings') @Post('crm/bookings/:id/owners') async addOwner(@Param('id') id: string, @Body() body: any, @User() u: AuthUser) {
    const b = await this.booking(idParam(id));
    const d = pick(body, { name: { type: 'string', required: true, maxLen: 120 }, phone: { type: 'string', maxLen: 20 }, relation: { type: 'string', maxLen: 40 }, share_pct: { type: 'number', min: 0.01, max: 100 } });
    const used = Number((await this.db.one('SELECT COALESCE(sum(share_pct),0)::float s FROM crm_booking_owners WHERE booking_id=$1', [b.id])).s);
    if (d.share_pct && used + Number(d.share_pct) >= 100) throw new BadRequestException('Shares of joint owners must leave a share for the main buyer (total below 100%)');
    const r = await this.db.one('INSERT INTO crm_booking_owners(booking_id, name, phone, relation, share_pct, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [b.id, d.name, d.phone ?? null, d.relation ?? null, d.share_pct ?? null, u.userId]);
    await this.hist(this.db, b.id, 'owner', `Joint owner added: ${d.name}${d.relation ? ` (${d.relation})` : ''}`, u); return r;
  }
  @Perm('crm.bookings') @Delete('crm/booking-owners/:id') async delOwner(@Param('id') id: string, @User() u: AuthUser) {
    const r = await this.db.one('DELETE FROM crm_booking_owners WHERE id=$1 RETURNING *', [idParam(id)]); if (!r) throw new NotFoundException('Not found');
    await this.hist(this.db, r.booking_id, 'owner', `Joint owner removed: ${r.name}`, u); return { ok: true };
  }

  /* ---------------- document checklist */
  @Perm('crm.bookings', 'crm.receipts', 'crm.leads.all') @Get('crm/bookings/:id/docs') async docs(@Param('id') id: string) {
    const rows = await this.db.q('SELECT d.*, f.original_name file_name FROM crm_booking_docs d LEFT JOIN files f ON f.id=d.file_id WHERE booking_id=$1', [idParam(id)]);
    const list = DOC_KEYS.map(([key, label]) => ({ key, label, ...(rows.find((r: any) => r.doc_key === key) ?? { status: 'pending' }) }));
    return { items: list, done: list.filter(x => ['received', 'verified', 'na'].includes(x.status)).length, total: list.length };
  }
  @Perm('crm.bookings', 'crm.receipts') @Put('crm/bookings/:id/docs/:key') async setDoc(@Param('id') id: string, @Param('key') key: string, @Body() body: any, @User() u: AuthUser) {
    if (!DOC_KEYS.some(([k]) => k === key)) throw new BadRequestException('Unknown document');
    const d = pick(body, { status: { type: 'string', required: true, enum: ['pending', 'received', 'verified', 'na'] }, note: { type: 'text', maxLen: 300 } });
    await this.db.q(`INSERT INTO crm_booking_docs(booking_id, doc_key, status, note, updated_by) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (booking_id, doc_key) DO UPDATE SET status=$3, note=COALESCE($4, crm_booking_docs.note), updated_by=$5, updated_at=now()`, [idParam(id), key, d.status, d.note ?? null, u.userId]);
    return this.docs(id);
  }
  @Perm('crm.bookings', 'crm.receipts') @Post('crm/bookings/:id/docs/:key/file') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 15 << 20 } }))
  async docFile(@Param('id') id: string, @Param('key') key: string, @UploadedFile() file: any, @User() u: AuthUser) {
    if (!DOC_KEYS.some(([k]) => k === key)) throw new BadRequestException('Unknown document'); if (!file) throw new BadRequestException('File?');
    const f = await this.files.save(file, 'accounts', null, u);
    await this.db.q(`INSERT INTO crm_booking_docs(booking_id, doc_key, status, file_id, updated_by) VALUES ($1,$2,'received',$3,$4) ON CONFLICT (booking_id, doc_key) DO UPDATE SET file_id=$3, status=CASE WHEN crm_booking_docs.status='verified' THEN 'verified' ELSE 'received' END, updated_by=$4, updated_at=now()`, [idParam(id), key, f.id, u.userId]);
    return this.docs(id);
  }

  /* ---------------- late interest + add-ons */
  @Perm('crm.receipts', 'crm.bookings', 'settings.manage') @Get('crm/settings/late-interest') async lateGet() { const r = await this.db.one('SELECT value FROM system_settings WHERE key=$1', [LATE_KEY]); return { pct_pa: 12, grace_days: 15, ...(r?.value ?? {}) }; }
  @Perm('settings.manage') @Put('crm/settings/late-interest') async latePut(@Body() body: any, @User() u: AuthUser) {
    const d = pick(body, { pct_pa: { type: 'number', required: true, min: 0, max: 36 }, grace_days: { type: 'int', required: true, min: 0, max: 90 } });
    await this.db.q(`INSERT INTO system_settings(key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2`, [LATE_KEY, d]); await this.audit.log(u, 'crm.late_interest.settings', 'system_settings', LATE_KEY, null, d); return d;
  }
  /** Interest on late instalments (simple interest per day after the grace days). Only shown – added when a person presses "Add". */
  @Perm('crm.receipts', 'crm.bookings') @Get('crm/bookings/:id/interest') async interest(@Param('id') id: string) {
    const s = await this.lateGet(); const t = today(); const rows: any[] = [];
    for (const x of await scheduleOf(this.db.pool, idParam(id))) {
      if (x.is_charge || !x.due_date || x.balance <= 0 || x.due_date >= t) continue;
      const days = Math.max(0, x.late_days - s.grace_days); if (!days) continue;
      rows.push({ stage: x.stage, due_date: x.due_date, balance: x.balance, late_days: x.late_days, days_charged: days, interest: Math.round(x.balance * s.pct_pa / 100 * days / 365) });
    }
    return { rate: s, rows, total: rows.reduce((a, r) => a + r.interest, 0) };
  }
  @Perm('crm.receipts', 'crm.price.approve') @Post('crm/bookings/:id/interest/add') async addInterest(@Param('id') id: string, @Body() body: any, @User() u: AuthUser) {
    const d = pick(body, { amount: { type: 'number', required: true, min: 1 }, note: { type: 'string', maxLen: 120 } }); const b = await this.booking(idParam(id));
    await this.db.tx(async c => { await this.addCharge(c, b.id, `Late payment interest${d.note ? ` – ${d.note}` : ''}`, d.amount); await this.hist(c, b.id, 'charge', `Late payment interest ₹${Number(d.amount).toLocaleString('en-IN')} added`, u); });
    await this.audit.log(u, 'crm.interest.add', 'crm_bookings', b.id, null, d); return { ok: true };
  }
  @Perm('crm.bookings') @Post('crm/bookings/:id/addons') async addon(@Param('id') id: string, @Body() body: any, @User() u: AuthUser) {
    const d = pick(body, { name: { type: 'string', required: true, maxLen: 100 }, amount: { type: 'number', required: true, min: 1 } }); const b = await this.booking(idParam(id));
    if (b.status !== 'active') throw new BadRequestException('Booking is not active');
    await this.db.tx(async c => { await this.addCharge(c, b.id, `Add-on: ${d.name}`, d.amount); await this.hist(c, b.id, 'charge', `Add-on ${d.name} ₹${Number(d.amount).toLocaleString('en-IN')}`, u); });
    await this.audit.log(u, 'crm.addon', 'crm_bookings', b.id, null, d); return { ok: true };
  }

  /* ---------------- TDS 1% (s.194-IA) register + Form 16B */
  @Perm('crm.receipts', 'accounts.read') @Get('crm/tds') async tds() {
    const bs = await this.db.q(`SELECT b.id, b.buyer_name, b.phone, x.label unit, p.name project, (b.price-b.discount)::float net,
        COALESCE((SELECT sum(amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.mode <> 'Transfer' AND r.verified_at IS NOT NULL),0)::float paid,
        COALESCE((SELECT sum(amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.mode='TDS' AND r.verified_at IS NOT NULL),0)::float tds,
        (SELECT count(*)::int FROM crm_receipts r WHERE r.booking_id=b.id AND r.mode='TDS' AND r.form16b_file_id IS NULL) missing_16b
      FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects p ON p.id=x.project_id WHERE b.status='active' AND (b.price-b.discount) >= 5000000 ORDER BY b.id DESC`);
    return bs.map((b: any) => ({ ...b, expected_tds: Math.round(b.paid * 0.01), short: Math.max(0, Math.round(b.paid * 0.01 - b.tds)) }));
  }
  @Perm('crm.receipts', 'accounts.read') @Get('crm/tds/receipts') tdsReceipts(@Query('booking_id') bid: string) {
    return this.db.q(`SELECT r.id, r.receipt_no, r.paid_on, r.amount::float, r.reference, r.form16b_file_id, r.form16b_on FROM crm_receipts r WHERE r.booking_id=$1 AND r.mode='TDS' ORDER BY r.paid_on`, [idParam(bid)]);
  }
  @Perm('crm.receipts') @Post('crm/receipts/:rid/form16b') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 << 20 } }))
  async form16b(@Param('rid') rid: string, @UploadedFile() file: any, @User() u: AuthUser) {
    const r = await this.db.one(`SELECT * FROM crm_receipts WHERE id=$1 AND mode='TDS'`, [idParam(rid)]); if (!r) throw new NotFoundException('TDS receipt not found'); if (!file) throw new BadRequestException('File?');
    const f = await this.files.save(file, 'accounts', null, u);
    await this.db.q('UPDATE crm_receipts SET form16b_file_id=$2, form16b_on=$3 WHERE id=$1', [r.id, f.id, today()]);
    await this.hist(this.db, r.booking_id, 'tds', `Form 16B received for ${r.receipt_no}`, u); return { ok: true };
  }

  /* ---------------- GST part of the money (from the cost sheet) */
  @Perm('crm.receipts', 'crm.bookings', 'accounts.read') @Get('crm/bookings/:id/gst-split') async gst(@Param('id') id: string) {
    const b = await this.booking(idParam(id)); const cs: any = await costSheet(this.db.pool, b.id);
    const gst = (cs?.charges ?? []).reduce((a: number, x: any) => a + Number(x.gst_amount || 0), 0) + (cs?.charges ?? []).filter((x: any) => /gst/i.test(x.name)).reduce((a: number, x: any) => a + Number(x.amount || 0), 0);
    const total = Number(cs?.total ?? (b.price - b.discount));
    const received = Number((await this.db.one(`SELECT COALESCE(sum(amount),0)::float v FROM crm_receipts WHERE booking_id=$1 AND mode <> 'Transfer' AND verified_at IS NOT NULL`, [b.id])).v);
    const share = total ? gst / total : 0;
    return { total_cost: total, gst_total: Math.round(gst), received, gst_in_received: Math.round(received * share), note: 'GST part of money received is in the same ratio as in the cost sheet (an estimate for the statement, not a tax invoice).' };
  }

  /* ---------------- owner's daily report (text for WhatsApp; the owner sends it himself) */
  @Perm('reports.read', 'crm.receipts', 'crm.leads.all', 'attendance.read') @Get('reports/daily-text') async daily(@User() u: AuthUser, @Query('lang') lang?: string) {
    const en = lang === 'en'; const r: any = await runAgentTool('daily_report', { db: this.db, u, en, project: null });
    const text = String(r.reply).replace(/^.*?:\n/, '') + `\n– SDI HRMS, ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
    return { text, whatsapp: `https://wa.me/?text=${encodeURIComponent(text)}` };
  }
}

/** Amount still due on a booking (schedule incl. charges minus money received); used before handing over possession. */
export async function bookingDue(c: Q, bookingId: number) {
  const r = (await c.query(`SELECT COALESCE((SELECT sum(amount) FROM crm_booking_schedule WHERE booking_id=$1),0)::float s, COALESCE((SELECT sum(amount) FROM crm_receipts WHERE booking_id=$1 AND verified_at IS NOT NULL),0)::float rcv`, [bookingId])).rows[0];
  return Math.max(0, Math.round(r.s - r.rcv));
}
