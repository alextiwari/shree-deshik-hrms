import { BadRequestException, Body, Controller, Get, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { Db, Q } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, Perm, User } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { istDate } from './calc';

/**
 * Accounts & finance – proper double entry.
 *  • Chart of accounts (editable), vouchers (journal / payment / receipt / contra / expense / sales / purchase) with lines; every voucher must balance (DB trigger).
 *  • Posted entries are never edited or deleted (DB trigger) – corrections are reversal vouchers.
 *  • Auto-posting: bookings, buyer receipts, refunds, supplier bills & payments, contractor RA bills, labour, contractor payments,
 *    expense reimbursements, payroll and partner commission payouts are posted automatically (idempotent; a changed / cancelled source is reversed and re-posted).
 *  • Reports: ledger (account or party), cash / bank book, trial balance, P&L (project-wise), balance sheet, GST, TDS, receivables, payables, cash flow, bank reconciliation, Excel export.
 */
export const VTYPES = ['journal', 'payment', 'receipt', 'contra', 'expense', 'sales', 'purchase'] as const;
const PREFIX: Record<string, string> = { journal: 'JV', payment: 'PV', receipt: 'RV', contra: 'CV', expense: 'EV', sales: 'SV', purchase: 'PU' };
const PARTIES = ['customer', 'supplier', 'contractor', 'partner', 'employee', 'loan_agent', 'other'];
const r2 = (n: any) => Math.round(Number(n || 0) * 100) / 100;
export type Line = { acc: string | number; dr?: number; cr?: number; pt?: string | null; pid?: number | null; pn?: string | null; proj?: number | null; note?: string | null };
export type Spec = { vtype: string; vdate: string; narration: string; project_id?: number | null; lines: Line[] };
const cashOr = (mode: any) => /cash/i.test(String(mode ?? '')) ? 'cash' : 'bank';

@Injectable()
export class AccCore implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Accounts'); private timer: any; private busy = false;
  constructor(private db: Db) {}
  onModuleInit() { if (process.env.NODE_ENV !== 'test') this.timer = setInterval(() => this.sync().catch(e => this.log.warn(String(e))), 10 * 60000); }
  onModuleDestroy() { clearInterval(this.timer); }

  async settings() { const r = await this.db.one(`SELECT value FROM system_settings WHERE key='accounts'`); return { fy_start_month: 4, locked_until: null as string | null, auto_post: true, ...(r?.value ?? {}) }; }
  fy(date: string, start = 4) { const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7)); const s = m >= start ? y : y - 1; return start === 1 ? `${s}` : `${s}-${String((s + 1) % 100).padStart(2, '0')}`; }
  private async accId(c: Q, a: string | number) {
    if (typeof a === 'number') return a;
    const r = (await c.query('SELECT id FROM acc_accounts WHERE sys_key=$1 OR code=$1', [a])).rows[0]; if (!r) throw new BadRequestException(`Account "${a}" missing in chart of accounts`); return r.id as number;
  }

  /** Post one voucher inside the caller's transaction. */
  async post(c: Q, s: Spec, opt: { source?: string; sourceId?: number; userId?: number | null; reversalOf?: number } = {}) {
    if (!VTYPES.includes(s.vtype as any)) throw new BadRequestException('Unknown voucher type');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s.vdate ?? '')) throw new BadRequestException('Voucher date is required');
    if (!s.narration?.trim()) throw new BadRequestException('Narration is required');
    const st = await this.settings(); let vdate = s.vdate; let narration = s.narration.trim();
    if (st.locked_until && vdate <= st.locked_until) {
      if (!opt.source && !opt.reversalOf) throw new BadRequestException(`Books are locked up to ${st.locked_until} – use a date after that`);
      const d = new Date(st.locked_until + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); narration += ` (dated ${vdate}; posted in open period)`; vdate = d.toISOString().slice(0, 10);
    }
    const lines = s.lines.map(l => ({ ...l, dr: r2(l.dr), cr: r2(l.cr) })).filter(l => l.dr > 0 || l.cr > 0);
    for (const l of lines) { if (l.dr > 0 && l.cr > 0) throw new BadRequestException('A line is either debit or credit'); if (l.pt && !PARTIES.includes(l.pt)) throw new BadRequestException('Unknown party type'); }
    const d = r2(lines.reduce((a, l) => a + l.dr, 0)), cr = r2(lines.reduce((a, l) => a + l.cr, 0));
    if (lines.length < 2 || d <= 0 || d !== cr) throw new BadRequestException(`Debit (${d}) and credit (${cr}) must be equal and above zero`);
    const fy = this.fy(vdate, Number(st.fy_start_month) || 4); const pre = PREFIX[s.vtype];
    const n = (await c.query(`INSERT INTO acc_series(prefix, fy, n) VALUES ($1,$2,1) ON CONFLICT (prefix, fy) DO UPDATE SET n=acc_series.n+1 RETURNING n`, [pre, fy])).rows[0].n;
    const v = (await c.query(`INSERT INTO acc_vouchers(vno, vtype, vdate, project_id, narration, source, source_id, reversal_of, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [`${pre}/${fy}/${String(n).padStart(4, '0')}`, s.vtype, vdate, s.project_id ?? null, narration.slice(0, 600), opt.source ?? null, opt.sourceId ?? null, opt.reversalOf ?? null, opt.userId ?? null])).rows[0];
    for (const l of lines) await c.query(`INSERT INTO acc_lines(voucher_id, account_id, debit, credit, party_type, party_id, party_name, project_id, line_note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [v.id, await this.accId(c, l.acc), l.dr, l.cr, l.pt ?? null, l.pid ?? null, l.pn ?? null, l.proj ?? s.project_id ?? null, l.note ?? null]);
    return v;
  }
  async reverse(c: Q, id: number, reason: string, userId?: number | null) {
    const v = (await c.query('SELECT * FROM acc_vouchers WHERE id=$1 FOR UPDATE', [id])).rows[0]; if (!v) throw new NotFoundException('Voucher not found');
    if (v.status !== 'posted' || v.reversal_of) throw new BadRequestException('This voucher is already reversed (or is itself a reversal)');
    const ls = (await c.query('SELECT * FROM acc_lines WHERE voucher_id=$1', [id])).rows;
    const today = istDate(); const date = v.vdate instanceof Date ? v.vdate.toISOString().slice(0, 10) : String(v.vdate).slice(0, 10);
    const r = await this.post(c, { vtype: v.vtype, vdate: date > today ? date : today, project_id: v.project_id, narration: `Reversal of ${v.vno}: ${reason}`,
      lines: ls.map((l: any) => ({ acc: l.account_id as number, dr: Number(l.credit), cr: Number(l.debit), pt: l.party_type, pid: l.party_id, pn: l.party_name, proj: l.project_id, note: l.line_note })) }, { userId, reversalOf: id });
    await c.query(`UPDATE acc_vouchers SET status='reversed', reversed_by=$2 WHERE id=$1`, [id, r.id]);
    return r;
  }

  /** What each source row should be posted as (null = nothing / reverse what was posted). */
  private sources(): { key: string; sql: string; spec: (r: any) => Spec | null }[] {
    const D = (x: any) => (x instanceof Date ? x.toISOString() : String(x)).slice(0, 10);
    return [
      { key: 'crm_bookings', sql: `SELECT b.id, b.booked_on d, b.status, (b.price-b.discount)::float net, b.buyer_name, x.label, x.project_id, p.name project FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects p ON p.id=x.project_id`,
        spec: r => r.status !== 'active' ? null : { vtype: 'sales', vdate: D(r.d), project_id: r.project_id, narration: `Booking ${r.project} ${r.label} – ${r.buyer_name}`,
          lines: [{ acc: 'receivable', dr: r.net, pt: 'customer', pid: r.id, pn: r.buyer_name }, { acc: 'sales', cr: r.net }] } },
      { key: 'crm_receipts', sql: `SELECT r.id, r.paid_on d, r.amount::float amt, r.mode, r.receipt_no, r.reference, b.id bid, b.buyer_name, x.project_id, x.label FROM crm_receipts r JOIN crm_bookings b ON b.id=r.booking_id JOIN crm_units x ON x.id=b.unit_id WHERE r.verified_at IS NOT NULL`,
        spec: r => ({ vtype: 'receipt', vdate: D(r.d), project_id: r.project_id, narration: `Receipt ${r.receipt_no ?? r.id} from ${r.buyer_name} (${r.label}) – ${r.mode}${r.reference ? ' ' + r.reference : ''}`,
          lines: [{ acc: cashOr(r.mode), dr: r.amt }, { acc: 'receivable', cr: r.amt, pt: 'customer', pid: r.bid, pn: r.buyer_name }] }) },
      { key: 'crm_refunds', sql: `SELECT f.id, f.paid_on d, f.amount::float amt, f.mode, f.reason, b.id bid, b.buyer_name, x.project_id FROM crm_refunds f JOIN crm_bookings b ON b.id=f.booking_id JOIN crm_units x ON x.id=b.unit_id`,
        spec: r => ({ vtype: 'payment', vdate: D(r.d), project_id: r.project_id, narration: `Refund to ${r.buyer_name} – ${r.reason}`, lines: [{ acc: 'receivable', dr: r.amt, pt: 'customer', pid: r.bid, pn: r.buyer_name }, { acc: cashOr(r.mode), cr: r.amt }] }) },
      { key: 'supplier_bills', sql: `SELECT b.id, b.bill_date d, b.amount::float amt, b.gst_amount::float gst, b.tds_amount::float tds, b.bill_no, b.project_id, s.id sid, s.name FROM supplier_bills b JOIN suppliers s ON s.id=b.supplier_id`,
        spec: r => ({ vtype: 'purchase', vdate: D(r.d), project_id: r.project_id, narration: `Bill ${r.bill_no ?? '#' + r.id} – ${r.name}`,
          lines: [{ acc: 'purchases', dr: r.amt }, { acc: 'gst_input', dr: r.gst }, { acc: 'payable', cr: r2(r.amt + r.gst - r.tds), pt: 'supplier', pid: r.sid, pn: r.name }, { acc: 'tds_payable', cr: r.tds, pt: 'supplier', pid: r.sid, pn: r.name }] }) },
      { key: 'supplier_payments', sql: `SELECT p.id, p.paid_on d, p.amount::float amt, p.mode, p.reference, s.id sid, s.name, b.project_id FROM supplier_payments p JOIN suppliers s ON s.id=p.supplier_id LEFT JOIN supplier_bills b ON b.id=p.bill_id`,
        spec: r => ({ vtype: 'payment', vdate: D(r.d), project_id: r.project_id, narration: `Payment to ${r.name}${r.reference ? ' – ' + r.reference : ''}`, lines: [{ acc: 'payable', dr: r.amt, pt: 'supplier', pid: r.sid, pn: r.name }, { acc: cashOr(r.mode), cr: r.amt }] }) },
      { key: 'labour_attendance', sql: `SELECT l.id, l.work_date d, l.amount::float amt, l.workers, c.id cid, c.name, s.project_id FROM labour_attendance l JOIN contractors c ON c.id=l.contractor_id JOIN sites s ON s.id=l.site_id WHERE l.amount > 0`,
        spec: r => ({ vtype: 'journal', vdate: D(r.d), project_id: r.project_id, narration: `Labour ${r.workers} workers – ${r.name}`, lines: [{ acc: 'labour', dr: r.amt }, { acc: 'contractor_payable', cr: r.amt, pt: 'contractor', pid: r.cid, pn: r.name }] }) },
      { key: 'con_ra_bills', sql: `SELECT b.*, b.bill_date d, w.project_id, w.wo_no, c.id cid, c.name FROM con_ra_bills b JOIN con_work_orders w ON w.id=b.work_order_id JOIN contractors c ON c.id=w.contractor_id`,
        spec: r => !['approved', 'paid'].includes(r.status) ? null : { vtype: 'purchase', vdate: D(r.d), project_id: r.project_id, narration: `RA bill ${r.bill_no} – ${r.wo_no} – ${r.name}`,
          lines: [{ acc: 'labour', dr: Number(r.work_value) }, { acc: 'gst_input', dr: Number(r.gst_amount) }, { acc: 'contractor_payable', cr: r2(Number(r.net_payable) + Number(r.advance_recovery)), pt: 'contractor', pid: r.cid, pn: r.name },
            { acc: 'retention', cr: Number(r.retention_amount), pt: 'contractor', pid: r.cid, pn: r.name }, { acc: 'tds_payable', cr: Number(r.tds_amount), pt: 'contractor', pid: r.cid, pn: r.name }] } },
      { key: 'contractor_payments', sql: `SELECT p.id, p.paid_on d, p.amount::float amt, p.mode, p.project_id, c.id cid, c.name FROM contractor_payments p JOIN contractors c ON c.id=p.contractor_id`,
        spec: r => ({ vtype: 'payment', vdate: D(r.d), project_id: r.project_id, narration: `Payment to contractor ${r.name}`, lines: [{ acc: 'contractor_payable', dr: r.amt, pt: 'contractor', pid: r.cid, pn: r.name }, { acc: cashOr(r.mode), cr: r.amt }] }) },
      { key: 'reimbursement_payments', sql: `SELECT p.id, p.payment_date d, p.amount::float amt, p.method, c.claim_no, c.project_id, e.id eid, e.first_name || ' ' || COALESCE(e.last_name,'') name FROM reimbursement_payments p JOIN expense_claims c ON c.id=p.claim_id JOIN employees e ON e.id=c.employee_id`,
        spec: r => ({ vtype: 'expense', vdate: D(r.d), project_id: r.project_id, narration: `Expense claim ${r.claim_no} – ${r.name}`,
          lines: [{ acc: 'staff_exp', dr: r.amt, pt: 'employee', pid: r.eid, pn: r.name }, { acc: r.method === 'payroll' ? 'salary_payable' : cashOr(r.method), cr: r.amt, ...(r.method === 'payroll' ? { pt: 'employee', pid: r.eid, pn: r.name } : {}) }] }) },
      { key: 'payroll_runs', sql: `SELECT id, period, period_end d, status, total_gross::float g, total_deductions::float ded, total_net::float net FROM payroll_runs`,
        spec: r => !['approved', 'locked'].includes(r.status) || !(r.g > 0) ? null : { vtype: 'journal', vdate: D(r.d), narration: `Salary for ${r.period}`,
          lines: [{ acc: 'salary', dr: r.g }, { acc: 'salary_payable', cr: r.net }, { acc: 'payroll_deductions', cr: r2(r.g - r.net) }] } },
      { key: 'crm_partner_payouts', sql: `SELECT o.id, o.paid_on d, o.amount::float amt, o.reference, cp.id pid, cp.name, x.project_id FROM crm_partner_payouts o JOIN crm_partners cp ON cp.id=o.partner_id LEFT JOIN crm_bookings b ON b.id=o.booking_id LEFT JOIN crm_units x ON x.id=b.unit_id`,
        spec: r => ({ vtype: 'payment', vdate: D(r.d), project_id: r.project_id, narration: `Commission paid to ${r.name}${r.reference ? ' – ' + r.reference : ''}`, lines: [{ acc: 'commission', dr: r.amt, pt: 'partner', pid: r.pid, pn: r.name }, { acc: 'bank', cr: r.amt }] }) },
    ];
  }

  /** Bring the books in line with every money table. Safe to run any time; returns what changed. */
  async sync() {
    if (this.busy) return { posted: 0, reposted: 0, reversed: 0, errors: [] as string[] };
    this.busy = true; const out = { posted: 0, reposted: 0, reversed: 0, errors: [] as string[] };
    try {
      if (!(await this.settings()).auto_post) return out;
      for (const s of this.sources()) {
        const rows = await this.db.q(s.sql);
        const done = new Map((await this.db.q(`SELECT v.id, v.source_id, sum(l.debit)::float t FROM acc_vouchers v JOIN acc_lines l ON l.voucher_id=v.id WHERE v.source=$1 AND v.status='posted' AND v.reversal_of IS NULL GROUP BY v.id`, [s.key])).map((x: any) => [x.source_id, x]));
        const seen = new Set<number>();
        for (const r of rows) {
          seen.add(r.id); let spec: Spec | null; try { spec = s.spec(r); } catch { spec = null; }
          const exp = spec ? r2(spec.lines.reduce((a, l) => a + r2(l.dr), 0)) : 0; const have: any = done.get(r.id);
          if (spec && exp <= 0) spec = null;
          if (!spec && !have) continue; if (spec && have && Math.abs(have.t - exp) < 0.005) continue;
          try {
            await this.db.tx(async c => {
              if (have) await this.reverse(c, have.id, spec ? 'source changed – re-posted' : 'source cancelled', null);
              if (spec) await this.post(c, spec, { source: s.key, sourceId: r.id });
            });
            if (have && spec) out.reposted++; else if (spec) out.posted++; else out.reversed++;
          } catch (e: any) { if (out.errors.length < 20) out.errors.push(`${s.key} #${r.id}: ${e?.message ?? e}`); }
        }
        for (const [sid, have] of done) if (!seen.has(sid)) { try { await this.db.tx(c => this.reverse(c, (have as any).id, 'source removed', null)); out.reversed++; } catch (e: any) { out.errors.push(`${s.key} #${sid}: ${e?.message}`); } }
      }
    } finally { this.busy = false; }
    return out;
  }
}

@Controller()
export class AccountsController {
  constructor(private db: Db, private audit: Audit, private acc: AccCore) {}
  private range(q: any) { const t = istDate(); const fs = 4; const y = Number(t.slice(0, 4)), m = Number(t.slice(5, 7)); const s = m >= fs ? y : y - 1;
    const from = /^\d{4}-\d{2}-\d{2}$/.test(q?.from ?? '') ? q.from : `${s}-04-01`, to = /^\d{4}-\d{2}-\d{2}$/.test(q?.to ?? '') ? q.to : t; if (from > to) throw new BadRequestException('From date is after To date'); return { from, to }; }

  // ---------------------------------------------------------------- chart of accounts
  @Perm('accounts.read') @Get('accounts/accounts') async accounts(@Query() q: any) {
    await this.acc.sync(); const to = /^\d{4}-\d{2}-\d{2}$/.test(q?.as_on ?? '') ? q.as_on : istDate();
    return this.db.q(`SELECT a.*, a.opening::float, (a.opening + COALESCE(sum(l.debit - l.credit),0))::float balance, count(l.id)::int entries
      FROM acc_accounts a LEFT JOIN acc_lines l ON l.account_id=a.id AND l.voucher_id IN (SELECT id FROM acc_vouchers WHERE vdate <= $1) GROUP BY a.id ORDER BY a.code`, [to]);
  }
  @Perm('accounts.manage') @Post('accounts/accounts') async addAccount(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { code: { type: 'string', required: true, max: 12 }, name: { type: 'string', required: true, max: 120 }, type: { type: 'string', required: true, enum: ['asset', 'liability', 'equity', 'income', 'expense'] }, is_bank: 'bool', is_cash: 'bool', opening: 'number', note: 'text' });
    if (await this.db.one('SELECT 1 FROM acc_accounts WHERE code=$1', [d.code])) throw new BadRequestException('This account code already exists');
    const r = await this.db.one('INSERT INTO acc_accounts(code, name, type, is_bank, is_cash, opening, note) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [d.code, d.name, d.type, d.is_bank ?? false, d.is_cash ?? false, d.opening ?? 0, d.note ?? null]);
    await this.audit.log(u, 'create', 'acc_accounts', r.id, null, r); return r;
  }
  @Perm('accounts.manage') @Patch('accounts/accounts/:id') async editAccount(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { name: { type: 'string', max: 120 }, is_active: 'bool', opening: 'number', note: 'text', is_bank: 'bool', is_cash: 'bool' }, true);
    const a = await this.db.one('SELECT * FROM acc_accounts WHERE id=$1', [idParam(id)]); if (!a) throw new NotFoundException('Account not found');
    if (d.is_active === false && a.sys_key) throw new BadRequestException('This account is used by automatic posting and cannot be deactivated');
    const k = Object.keys(d); if (!k.length) return a;
    const r = await this.db.one(`UPDATE acc_accounts SET ${k.map((x, i) => `${x}=$${i + 2}`).join(',')} WHERE id=$1 RETURNING *`, [a.id, ...k.map(x => d[x])]);
    await this.audit.log(u, 'update', 'acc_accounts', a.id, a, r); return r;
  }
  @Perm('accounts.read') @Get('accounts/settings') settings() { return this.acc.settings(); }
  @Perm('accounts.manage') @Put('accounts/settings') async saveSettings(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { fy_start_month: { type: 'int', min: 1, max: 12 }, locked_until: 'date', auto_post: 'bool' }, true); const old = await this.acc.settings();
    const v = { ...old, ...d, ...(b?.locked_until === null ? { locked_until: null } : {}) };
    await this.db.q(`INSERT INTO system_settings(key, value) VALUES ('accounts', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(v)]);
    await this.audit.log(u, 'update', 'system_settings', 'accounts', old, v); return v;
  }
  @Perm('accounts.post') @Post('accounts/sync') async sync(@User() u: AuthUser) { const r = await this.acc.sync(); await this.audit.log(u, 'sync', 'acc_vouchers', null, null, r); return r; }

  // ---------------------------------------------------------------- vouchers
  @Perm('accounts.read') @Get('accounts/vouchers') async vouchers(@Query() q: any) {
    await this.acc.sync(); const { from, to } = this.range(q); const p: any[] = [from, to]; const w = ['v.vdate BETWEEN $1 AND $2'];
    if (q.type && VTYPES.includes(q.type)) { p.push(q.type); w.push(`v.vtype=$${p.length}`); }
    if (Number(q.project_id)) { p.push(Number(q.project_id)); w.push(`v.project_id=$${p.length}`); }
    if (q.q) { p.push(`%${String(q.q).slice(0, 60)}%`); w.push(`(v.vno ILIKE $${p.length} OR v.narration ILIKE $${p.length})`); }
    if (q.source === 'manual') w.push('v.source IS NULL'); else if (q.source === 'auto') w.push('v.source IS NOT NULL');
    return this.db.q(`SELECT v.*, p.name project, (SELECT sum(debit)::float FROM acc_lines WHERE voucher_id=v.id) amount FROM acc_vouchers v LEFT JOIN projects p ON p.id=v.project_id WHERE ${w.join(' AND ')} ORDER BY v.vdate DESC, v.id DESC LIMIT 1000`, p);
  }
  @Perm('accounts.read') @Get('accounts/vouchers/:id') async voucher(@Param('id') id: string) {
    const v = await this.db.one(`SELECT v.*, p.name project, COALESCE(e.first_name, us.email) created_by_name FROM acc_vouchers v LEFT JOIN projects p ON p.id=v.project_id LEFT JOIN users us ON us.id=v.created_by LEFT JOIN employees e ON e.id=us.employee_id WHERE v.id=$1`, [idParam(id)]);
    if (!v) throw new NotFoundException('Voucher not found');
    v.lines = await this.db.q('SELECT l.*, l.debit::float, l.credit::float, a.code, a.name account FROM acc_lines l JOIN acc_accounts a ON a.id=l.account_id WHERE l.voucher_id=$1 ORDER BY l.id', [v.id]); return v;
  }
  @Perm('accounts.post') @Post('accounts/vouchers') async addVoucher(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { vtype: { type: 'string', required: true, enum: [...VTYPES] }, vdate: { type: 'date', required: true }, narration: { type: 'text', required: true }, project_id: 'int' });
    if (!Array.isArray(b?.lines) || b.lines.length < 2 || b.lines.length > 60) throw new BadRequestException('A voucher needs at least two lines');
    const lines: Line[] = b.lines.map((l: any, i: number) => { const x = pick(l, { account_id: { type: 'int', required: true }, debit: { type: 'money', min: 0 }, credit: { type: 'money', min: 0 }, party_type: { type: 'string', enum: PARTIES }, party_id: 'int', party_name: 'string', project_id: 'int', note: 'string' });
      if (!(Number(x.debit) > 0) === !(Number(x.credit) > 0)) throw new BadRequestException(`Line ${i + 1}: enter either a debit or a credit amount`);
      return { acc: x.account_id, dr: x.debit, cr: x.credit, pt: x.party_type, pid: x.party_id, pn: x.party_name, proj: x.project_id, note: x.note }; });
    for (const l of lines) { const a = await this.db.one('SELECT is_active FROM acc_accounts WHERE id=$1', [l.acc]); if (!a) throw new BadRequestException('Unknown account'); if (!a.is_active) throw new BadRequestException('An inactive account was selected'); }
    if (d.vtype === 'contra') { const bad = await this.db.one('SELECT 1 FROM acc_accounts WHERE id = ANY($1::int[]) AND NOT (is_bank OR is_cash)', [lines.map(l => l.acc)]); if (bad) throw new BadRequestException('A contra voucher moves money only between cash and bank accounts'); }
    const v = await this.db.tx(c => this.acc.post(c, { vtype: d.vtype, vdate: d.vdate, narration: d.narration, project_id: d.project_id, lines }, { userId: u.userId }));
    await this.audit.log(u, 'create', 'acc_vouchers', v.id, null, v); return this.voucher(String(v.id));
  }
  @Perm('accounts.manage') @Post('accounts/vouchers/:id/reverse') async reverse(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { reason: { type: 'text', required: true } }); const v = await this.db.one('SELECT source FROM acc_vouchers WHERE id=$1', [idParam(id)]);
    if (v?.source) throw new BadRequestException('This entry was posted automatically – cancel or correct it in its own module (booking, bill, payment …) and the books follow');
    const r = await this.db.tx(c => this.acc.reverse(c, idParam(id), d.reason, u.userId)); await this.audit.log(u, 'reverse', 'acc_vouchers', idParam(id), null, r); return r;
  }

  // ---------------------------------------------------------------- ledgers & books
  @Perm('accounts.read') @Get('accounts/ledger') async ledger(@Query() q: any) {
    await this.acc.sync(); const { from, to } = this.range(q); const p: any[] = [from, to]; const w: string[] = [];
    let acc: any = null; if (Number(q.account_id)) { acc = await this.db.one('SELECT * FROM acc_accounts WHERE id=$1', [Number(q.account_id)]); if (!acc) throw new NotFoundException('Account not found'); p.push(acc.id); w.push(`l.account_id=$${p.length}`); }
    else if (q.book === 'cash' || q.book === 'bank') w.push(`l.account_id IN (SELECT id FROM acc_accounts WHERE ${q.book === 'cash' ? 'is_cash' : 'is_bank'})`);
    if (q.party_type) { if (!PARTIES.includes(q.party_type)) throw new BadRequestException('Unknown party type'); p.push(q.party_type); w.push(`l.party_type=$${p.length}`); if (Number(q.party_id)) { p.push(Number(q.party_id)); w.push(`l.party_id=$${p.length}`); } }
    if (Number(q.project_id)) { p.push(Number(q.project_id)); w.push(`l.project_id=$${p.length}`); }
    if (!w.length) throw new BadRequestException('Choose an account, a book (cash / bank), a party or a project');
    const opening0 = acc ? Number(acc.opening) : q.book ? Number((await this.db.one(`SELECT COALESCE(sum(opening),0) o FROM acc_accounts WHERE ${q.book === 'cash' ? 'is_cash' : 'is_bank'}`))?.o ?? 0) : 0;
    const pb: any[] = [from, ...p.slice(2)]; const wb = w.map(x => x.replace(/\$(\d+)/g, (_, n) => `$${Number(n) - 1}`));
    const b0 = await this.db.one(`SELECT COALESCE(sum(l.debit - l.credit),0)::float b FROM acc_lines l JOIN acc_vouchers v ON v.id=l.voucher_id WHERE v.vdate < $1 AND ${wb.join(' AND ')}`, pb);
    const rows = await this.db.q(`SELECT l.id, v.id voucher_id, v.vno, v.vtype, v.vdate, v.narration, v.status, a.name account, l.debit::float, l.credit::float, l.party_type, l.party_name, l.cleared_on, p.name project
      FROM acc_lines l JOIN acc_vouchers v ON v.id=l.voucher_id JOIN acc_accounts a ON a.id=l.account_id LEFT JOIN projects p ON p.id=l.project_id WHERE v.vdate BETWEEN $1 AND $2 AND ${w.join(' AND ')} ORDER BY v.vdate, v.id, l.id LIMIT 5000`, p);
    let bal = r2(opening0 + Number(b0?.b ?? 0)); const opening = bal; for (const r of rows) { bal = r2(bal + r.debit - r.credit); r.balance = bal; }
    return { from, to, account: acc, opening, closing: bal, debit: r2(rows.reduce((a: number, r: any) => a + r.debit, 0)), credit: r2(rows.reduce((a: number, r: any) => a + r.credit, 0)), rows };
  }
  @Perm('accounts.read') @Get('accounts/parties') async parties(@Query('type') t: string) {
    await this.acc.sync(); if (t && !PARTIES.includes(t)) throw new BadRequestException('Unknown party type');
    return this.db.q(`SELECT l.party_type, l.party_id, max(l.party_name) party_name, sum(l.debit)::float debit, sum(l.credit)::float credit, sum(l.debit - l.credit)::float balance
      FROM acc_lines l WHERE l.party_type IS NOT NULL ${t ? 'AND l.party_type=$1' : ''} GROUP BY l.party_type, l.party_id ORDER BY abs(sum(l.debit - l.credit)) DESC LIMIT 2000`, t ? [t] : []);
  }

  // ---------------------------------------------------------------- statements
  private async balances(from: string | null, to: string, projectId?: number) {
    const p: any[] = [to]; let pw = ''; if (projectId) { p.push(projectId); pw = `AND l.project_id=$${p.length}`; }
    const fw = from ? (p.push(from), `$${p.length}`) : null;
    return this.db.q(`SELECT a.id, a.code, a.name, a.type, a.sys_key, ${projectId ? '0' : 'a.opening'}::float opening,
        COALESCE(sum(CASE WHEN ${fw ? `v.vdate < ${fw}` : 'false'} THEN l.debit - l.credit END),0)::float before,
        COALESCE(sum(CASE WHEN ${fw ? `v.vdate >= ${fw}` : 'true'} THEN l.debit END),0)::float debit,
        COALESCE(sum(CASE WHEN ${fw ? `v.vdate >= ${fw}` : 'true'} THEN l.credit END),0)::float credit
      FROM acc_accounts a LEFT JOIN acc_lines l ON l.account_id=a.id ${pw} LEFT JOIN acc_vouchers v ON v.id=l.voucher_id
      WHERE (l.id IS NULL OR v.vdate <= $1) GROUP BY a.id ORDER BY a.code`, p);
  }
  @Perm('accounts.read') @Get('accounts/trial-balance') async trial(@Query() q: any) {
    await this.acc.sync(); const { from, to } = this.range(q);
    const rows = (await this.balances(from, to)).map((a: any) => { const ob = r2(a.opening + a.before), cl = r2(ob + a.debit - a.credit); return { ...a, opening_balance: ob, closing: cl, closing_dr: cl > 0 ? cl : 0, closing_cr: cl < 0 ? -cl : 0 }; })
      .filter((a: any) => a.opening_balance || a.debit || a.credit);
    const t = { debit: r2(rows.reduce((s: number, r: any) => s + r.debit, 0)), credit: r2(rows.reduce((s: number, r: any) => s + r.credit, 0)), closing_dr: r2(rows.reduce((s: number, r: any) => s + r.closing_dr, 0)), closing_cr: r2(rows.reduce((s: number, r: any) => s + r.closing_cr, 0)) };
    return { from, to, rows, totals: t, balanced: Math.abs(t.debit - t.credit) < 0.01 };
  }
  @Perm('accounts.read') @Get('accounts/pl') async pl(@Query() q: any) {
    await this.acc.sync(); const { from, to } = this.range(q); const pid = Number(q.project_id) || undefined;
    const rows = (await this.balances(from, to, pid)).filter((a: any) => a.type === 'income' || a.type === 'expense');
    const income = rows.filter((a: any) => a.type === 'income').map((a: any) => ({ id: a.id, code: a.code, name: a.name, amount: r2(a.credit - a.debit) })).filter((a: any) => a.amount);
    const expense = rows.filter((a: any) => a.type === 'expense').map((a: any) => ({ id: a.id, code: a.code, name: a.name, amount: r2(a.debit - a.credit) })).filter((a: any) => a.amount);
    const ti = r2(income.reduce((s: number, a: any) => s + a.amount, 0)), te = r2(expense.reduce((s: number, a: any) => s + a.amount, 0));
    return { from, to, project_id: pid ?? null, income, expense, total_income: ti, total_expense: te, net_profit: r2(ti - te) };
  }
  @Perm('accounts.read') @Get('accounts/balance-sheet') async bs(@Query() q: any) {
    await this.acc.sync(); const to = /^\d{4}-\d{2}-\d{2}$/.test(q?.as_on ?? '') ? q.as_on : istDate();
    const rows = (await this.balances(null, to)).map((a: any) => ({ ...a, bal: r2(a.opening + a.debit - a.credit) }));
    const side = (t: string, sign: number) => rows.filter((a: any) => a.type === t && a.bal).map((a: any) => ({ id: a.id, code: a.code, name: a.name, amount: r2(sign * a.bal) }));
    const assets = side('asset', 1), liabilities = side('liability', -1), equity = side('equity', -1);
    const profit = r2(rows.filter((a: any) => a.type === 'income' || a.type === 'expense').reduce((s: number, a: any) => s - a.bal, 0));
    const ta = r2(assets.reduce((s: number, a: any) => s + a.amount, 0)), tl = r2(liabilities.reduce((s: number, a: any) => s + a.amount, 0) + equity.reduce((s: number, a: any) => s + a.amount, 0) + profit);
    return { as_on: to, assets, liabilities, equity, profit_to_date: profit, total_assets: ta, total_liabilities: tl, difference: r2(ta - tl) };
  }
  @Perm('accounts.read') @Get('accounts/gst') async gst(@Query() q: any) {
    await this.acc.sync(); const { from, to } = this.range(q);
    const rows = await this.db.q(`SELECT to_char(v.vdate,'YYYY-MM') AS month, COALESCE(sum(CASE WHEN a.sys_key='gst_input' THEN l.debit - l.credit END),0)::float input, COALESCE(sum(CASE WHEN a.sys_key='gst_output' THEN l.credit - l.debit END),0)::float output
      FROM acc_lines l JOIN acc_vouchers v ON v.id=l.voucher_id JOIN acc_accounts a ON a.id=l.account_id WHERE a.sys_key IN ('gst_input','gst_output') AND v.vdate BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 1`, [from, to]);
    for (const r of rows) r.net_payable = r2(r.output - r.input); return { from, to, rows, input: r2(rows.reduce((s: number, r: any) => s + r.input, 0)), output: r2(rows.reduce((s: number, r: any) => s + r.output, 0)) };
  }
  @Perm('accounts.read') @Get('accounts/tds') async tds(@Query() q: any) {
    await this.acc.sync(); const { from, to } = this.range(q);
    return { from, to, rows: await this.db.q(`SELECT l.party_type, l.party_id, max(l.party_name) party_name, sum(l.credit - l.debit)::float deducted, count(*)::int entries
      FROM acc_lines l JOIN acc_vouchers v ON v.id=l.voucher_id JOIN acc_accounts a ON a.id=l.account_id WHERE a.sys_key='tds_payable' AND v.vdate BETWEEN $1 AND $2 GROUP BY 1,2 ORDER BY 4 DESC`, [from, to]) };
  }
  @Perm('accounts.read') @Get('accounts/receivables') async receivables() {
    await this.acc.sync();
    return this.db.q(`SELECT b.id booking_id, b.buyer_name, b.phone, p.name project, x.label unit, b.status, (b.price-b.discount)::float net,
        COALESCE((SELECT sum(amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NOT NULL),0)::float received, COALESCE((SELECT sum(amount) FROM crm_refunds f WHERE f.booking_id=b.id),0)::float refunded,
        COALESCE((SELECT sum(l.debit - l.credit) FROM acc_lines l JOIN acc_accounts a ON a.id=l.account_id WHERE a.sys_key='receivable' AND l.party_type='customer' AND l.party_id=b.id),0)::float balance,
        (SELECT min(s.due_date) FROM crm_booking_schedule s WHERE s.booking_id=b.id AND s.due_date <= CURRENT_DATE) first_due
      FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects p ON p.id=x.project_id ORDER BY 10 DESC LIMIT 3000`);
  }
  @Perm('accounts.read') @Get('accounts/payables') async payables() {
    await this.acc.sync();
    return this.db.q(`SELECT l.party_type, l.party_id, max(l.party_name) party_name, sum(CASE WHEN a.sys_key IN ('payable','contractor_payable') THEN l.credit - l.debit ELSE 0 END)::float payable,
        sum(CASE WHEN a.sys_key='retention' THEN l.credit - l.debit ELSE 0 END)::float retention, sum(CASE WHEN a.sys_key='tds_payable' THEN l.credit - l.debit ELSE 0 END)::float tds
      FROM acc_lines l JOIN acc_accounts a ON a.id=l.account_id WHERE l.party_type IN ('supplier','contractor') GROUP BY 1,2 ORDER BY 4 DESC LIMIT 3000`);
  }
  @Perm('accounts.read') @Get('accounts/cashflow') async cashflow(@Query() q: any) {
    await this.acc.sync(); const { from, to } = this.range(q);
    const rows = await this.db.q(`SELECT to_char(v.vdate,'YYYY-MM') AS month, v.vtype, COALESCE(v.source,'manual') source, sum(l.debit)::float inflow, sum(l.credit)::float outflow
      FROM acc_lines l JOIN acc_vouchers v ON v.id=l.voucher_id JOIN acc_accounts a ON a.id=l.account_id WHERE (a.is_bank OR a.is_cash) AND v.vdate BETWEEN $1 AND $2 AND NOT (v.vtype='contra') GROUP BY 1,2,3 ORDER BY 1,2`, [from, to]);
    const months = new Map<string, { month: string; inflow: number; outflow: number; net: number }>();
    for (const r of rows) { const m = months.get(r.month) ?? { month: r.month, inflow: 0, outflow: 0, net: 0 }; m.inflow = r2(m.inflow + r.inflow); m.outflow = r2(m.outflow + r.outflow); m.net = r2(m.inflow - m.outflow); months.set(r.month, m); }
    return { from, to, months: [...months.values()], detail: rows };
  }
  @Perm('accounts.read') @Get('accounts/projects') async projectSummary(@Query() q: any) {
    await this.acc.sync(); const { from, to } = this.range(q);
    const rows = await this.db.q(`SELECT p.id, p.name, p.archived_at, COALESCE(sum(CASE WHEN a.type='income' THEN l.credit - l.debit END),0)::float income, COALESCE(sum(CASE WHEN a.type='expense' THEN l.debit - l.credit END),0)::float expense
      FROM projects p LEFT JOIN acc_lines l ON l.project_id=p.id LEFT JOIN acc_accounts a ON a.id=l.account_id LEFT JOIN acc_vouchers v ON v.id=l.voucher_id
      WHERE l.id IS NULL OR v.vdate BETWEEN $1 AND $2 GROUP BY p.id ORDER BY p.name`, [from, to]);
    for (const r of rows) r.profit = r2(r.income - r.expense); return rows;
  }

  // ---------------------------------------------------------------- bank reconciliation
  @Perm('accounts.read') @Get('accounts/bank-recon') async recon(@Query() q: any) {
    await this.acc.sync(); const acc = await this.db.one(`SELECT * FROM acc_accounts WHERE ${Number(q.account_id) ? 'id=$1' : 'is_bank AND $1::int IS NULL'} ORDER BY id LIMIT 1`, [Number(q.account_id) || null]);
    if (!acc) throw new NotFoundException('No bank account'); const to = /^\d{4}-\d{2}-\d{2}$/.test(q?.as_on ?? '') ? q.as_on : istDate();
    const book = await this.db.one('SELECT ($2::numeric + COALESCE(sum(l.debit - l.credit),0))::float b FROM acc_lines l JOIN acc_vouchers v ON v.id=l.voucher_id WHERE l.account_id=$1 AND v.vdate <= $3', [acc.id, acc.opening, to]);
    const open = await this.db.q(`SELECT l.id, v.vno, v.vdate, v.narration, l.debit::float, l.credit::float FROM acc_lines l JOIN acc_vouchers v ON v.id=l.voucher_id WHERE l.account_id=$1 AND l.cleared_on IS NULL AND v.vdate <= $2 ORDER BY v.vdate, l.id LIMIT 2000`, [acc.id, to]);
    const unclearedIn = r2(open.reduce((s: number, r: any) => s + r.debit, 0)), unclearedOut = r2(open.reduce((s: number, r: any) => s + r.credit, 0));
    return { account: acc, as_on: to, book_balance: r2(book?.b), uncleared_deposits: unclearedIn, uncleared_payments: unclearedOut, expected_bank_balance: r2(Number(book?.b) - unclearedIn + unclearedOut), uncleared: open };
  }
  @Perm('accounts.manage') @Post('accounts/bank-recon') async clear(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { line_ids: { type: 'int[]', required: true }, cleared_on: 'date', bank_ref: 'string' });
    if (!d.line_ids.length || d.line_ids.length > 500) throw new BadRequestException('Choose the entries that appear in the bank statement');
    const r = await this.db.q(`UPDATE acc_lines l SET cleared_on=$2, bank_ref=COALESCE($3, bank_ref) FROM acc_accounts a WHERE a.id=l.account_id AND (a.is_bank) AND l.id = ANY($1::int[]) RETURNING l.id`, [d.line_ids, b?.cleared_on === null ? null : (d.cleared_on ?? istDate()), d.bank_ref ?? null]);
    await this.audit.log(u, 'reconcile', 'acc_lines', null, null, { ids: r.map((x: any) => x.id), cleared_on: d.cleared_on }); return { updated: r.length };
  }

  // ---------------------------------------------------------------- Tally export (masters + vouchers, Tally Prime / ERP 9 XML import)
  @Perm('accounts.read') @Get('accounts/export-tally') async tally(@Query() q: any, @Res() res: any) {
    await this.acc.sync(); const { from, to } = this.range(q);
    const x = (v: any) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const accs = await this.db.q('SELECT * FROM acc_accounts WHERE is_active ORDER BY code');
    const lines = await this.db.q(`SELECT v.id, v.vno, v.vtype, v.vdate, v.narration, a.name account, a.sys_key, l.debit::float, l.credit::float, l.party_type, l.party_name FROM acc_vouchers v JOIN acc_lines l ON l.voucher_id=v.id JOIN acc_accounts a ON a.id=l.account_id
      WHERE v.vdate BETWEEN $1 AND $2 ORDER BY v.vdate, v.id, l.id`, [from, to]);
    // a customer / supplier / contractor line goes to the party's own ledger (Sundry Debtors / Creditors) so Tally shows party balances
    const partyLedger = (l: any) => l.party_name && ['receivable', 'payable', 'contractor_payable'].includes(l.sys_key) ? `${l.party_name}${l.party_type === 'customer' ? ' (buyer)' : ''}` : l.account;
    const group = (a: any) => a.is_cash ? 'Cash-in-Hand' : a.is_bank ? 'Bank Accounts' : a.type === 'equity' ? 'Capital Account' : a.type === 'income' ? (a.sys_key === 'sales' ? 'Sales Accounts' : 'Indirect Incomes')
      : a.type === 'expense' ? (a.sys_key === 'purchases' ? 'Purchase Accounts' : ['labour'].includes(a.sys_key) ? 'Direct Expenses' : 'Indirect Expenses') : a.sys_key?.startsWith('gst') || a.sys_key?.startsWith('tds') ? 'Duties & Taxes'
      : a.type === 'asset' ? 'Current Assets' : 'Current Liabilities';
    const parties = new Map<string, string>(); for (const l of lines) { const n = partyLedger(l); if (n !== l.account) parties.set(n, l.party_type === 'customer' ? 'Sundry Debtors' : 'Sundry Creditors'); }
    const ledger = (name: string, grp: string) => `<TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="${x(name)}" ACTION="Create"><NAME.LIST><NAME>${x(name)}</NAME></NAME.LIST><PARENT>${x(grp)}</PARENT><ISBILLWISEON>No</ISBILLWISEON></LEDGER></TALLYMESSAGE>`;
    const masters = [...accs.map((a: any) => ledger(a.name, group(a))), ...[...parties].map(([n, g]) => ledger(n, g))].join('\n');
    const vt: Record<string, string> = { journal: 'Journal', payment: 'Payment', receipt: 'Receipt', contra: 'Contra', expense: 'Payment', sales: 'Journal', purchase: 'Journal' };
    const byV = new Map<number, any[]>(); for (const l of lines) { if (!byV.has(l.id)) byV.set(l.id, []); byV.get(l.id)!.push(l); }
    const vouchers = [...byV.values()].map(ls => { const v = ls[0]; const d = (v.vdate instanceof Date ? v.vdate.toISOString() : String(v.vdate)).slice(0, 10).replace(/-/g, '');
      return `<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="${vt[v.vtype]}" ACTION="Create" OBJVIEW="Accounting Voucher View"><DATE>${d}</DATE><VOUCHERTYPENAME>${vt[v.vtype]}</VOUCHERTYPENAME><VOUCHERNUMBER>${x(v.vno)}</VOUCHERNUMBER><NARRATION>${x(v.narration)}</NARRATION><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>
${ls.map(l => `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${x(partyLedger(l))}</LEDGERNAME><ISDEEMEDPOSITIVE>${l.debit > 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><AMOUNT>${l.debit > 0 ? -l.debit : l.credit}</AMOUNT></ALLLEDGERENTRIES.LIST>`).join('')}</VOUCHER></TALLYMESSAGE>`; }).join('\n');
    const xml = `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>All Masters</REPORTNAME></REQUESTDESC><REQUESTDATA>\n${masters}\n</REQUESTDATA></IMPORTDATA><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC><REQUESTDATA>\n${vouchers}\n</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8'); res.setHeader('Content-Disposition', `attachment; filename="tally-${from}-to-${to}.xml"`); res.send(xml);
  }

  // ---------------------------------------------------------------- Excel export of any statement
  @Perm('accounts.read') @Get('accounts/export/:report') async export(@Param('report') rep: string, @Query() q: any, @Res() res: any) {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet(rep.slice(0, 30)); const head = (h: string[]) => { ws.addRow(h).font = { bold: true }; };
    if (rep === 'trial-balance') { const t = await this.trial(q); ws.addRow([`Trial balance ${t.from} to ${t.to}`]); head(['Code', 'Account', 'Type', 'Opening', 'Debit', 'Credit', 'Closing Dr', 'Closing Cr']); for (const r of t.rows) ws.addRow([r.code, r.name, r.type, r.opening_balance, r.debit, r.credit, r.closing_dr, r.closing_cr]); ws.addRow(['', 'Total', '', '', t.totals.debit, t.totals.credit, t.totals.closing_dr, t.totals.closing_cr]); }
    else if (rep === 'pl') { const t = await this.pl(q); ws.addRow([`Profit & loss ${t.from} to ${t.to}`]); head(['Income', 'Amount']); for (const r of t.income) ws.addRow([r.name, r.amount]); ws.addRow(['Total income', t.total_income]); ws.addRow([]); head(['Expense', 'Amount']); for (const r of t.expense) ws.addRow([r.name, r.amount]); ws.addRow(['Total expense', t.total_expense]); ws.addRow(['Net profit', t.net_profit]); }
    else if (rep === 'balance-sheet') { const t = await this.bs(q); ws.addRow([`Balance sheet as on ${t.as_on}`]); head(['Assets', 'Amount']); for (const r of t.assets) ws.addRow([r.name, r.amount]); ws.addRow(['Total assets', t.total_assets]); ws.addRow([]); head(['Liabilities & equity', 'Amount']); for (const r of [...t.liabilities, ...t.equity]) ws.addRow([r.name, r.amount]); ws.addRow(['Profit & loss to date', t.profit_to_date]); ws.addRow(['Total', t.total_liabilities]); }
    else if (rep === 'ledger') { const t = await this.ledger(q); ws.addRow([`Ledger ${t.account?.name ?? q.book ?? q.party_type ?? ''} ${t.from} to ${t.to}`]); head(['Date', 'Voucher', 'Narration', 'Account', 'Debit', 'Credit', 'Balance']); ws.addRow(['', '', 'Opening balance', '', '', '', t.opening]); for (const r of t.rows) ws.addRow([String(r.vdate).slice(0, 10), r.vno, r.narration, r.account, r.debit, r.credit, r.balance]); }
    else if (rep === 'receivables') { head(['Booking', 'Buyer', 'Phone', 'Project', 'Unit', 'Status', 'Net price', 'Received', 'Refunded', 'Balance']); for (const r of await this.receivables()) ws.addRow([r.booking_id, r.buyer_name, r.phone, r.project, r.unit, r.status, r.net, r.received, r.refunded, r.balance]); }
    else if (rep === 'payables') { head(['Type', 'Party', 'Payable', 'Retention', 'TDS']); for (const r of await this.payables()) ws.addRow([r.party_type, r.party_name, r.payable, r.retention, r.tds]); }
    else if (rep === 'vouchers') { head(['Date', 'Voucher', 'Type', 'Project', 'Narration', 'Amount', 'Status']); for (const r of await this.vouchers(q)) ws.addRow([String(r.vdate).slice(0, 10), r.vno, r.vtype, r.project, r.narration, r.amount, r.status]); }
    else if (rep === 'gst') { const t = await this.gst(q); head(['Month', 'GST input', 'GST output', 'Net payable']); for (const r of t.rows) ws.addRow([r.month, r.input, r.output, r.net_payable]); }
    else throw new BadRequestException('Unknown report');
    ws.columns.forEach(c => { c.width = 18; });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="${rep}-${istDate()}.xlsx"`);
    res.send(Buffer.from(await wb.xlsx.writeBuffer()));
  }
}
