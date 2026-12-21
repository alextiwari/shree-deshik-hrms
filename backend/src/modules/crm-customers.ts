import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Put, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import PDFDocument from 'pdfkit';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Files } from '../core/files';
import { Notify } from '../core/notify';
import { config } from '../core/config';
import { AuthUser, Perm, User, can } from '../core/auth';
import { guardRow, guardRows, fieldRights } from '../core/fields';
import { idParam, pick } from '../core/validate';
import { istDate } from './calc';
import { phone10, scheduleOf, verifiedSum } from './crm-lib';
import { costSheet } from './crm-charges';
import { bookingDue } from './booking-extras';

const EDIT_FIELDS = ['buyer_name', 'phone', 'buyer_email', 'buyer_address', 'buyer_dob', 'buyer_anniversary', 'owner_user_id', 'remarks'] as const;
type EditField = typeof EDIT_FIELDS[number];
/** Name, mobile and sales person change only by a sales manager; contact details also by the sales person of that booking or Accounts. */
const MANAGER_ONLY: EditField[] = ['buyer_name', 'phone', 'owner_user_id'];
const LABEL: Record<EditField, string> = { buyer_name: 'Name', phone: 'Mobile', buyer_email: 'Email', buyer_address: 'Address', buyer_dob: 'Date of birth', buyer_anniversary: 'Anniversary', owner_user_id: 'Sales person', remarks: 'Remarks' };
const XL_COLS: [string, EditField | null][] = [['Booking ID', null], ['Project', null], ['Unit', null], ['Name', 'buyer_name'], ['Mobile', 'phone'], ['Email', 'buyer_email'], ['Address', 'buyer_address'],
  ['Date of birth (YYYY-MM-DD)', 'buyer_dob'], ['Anniversary (YYYY-MM-DD)', 'buyer_anniversary'], ['Sales person email', 'owner_user_id'], ['Remarks', 'remarks']];
export const CUSTOMER_XL_COLS: [string, string | null][] = XL_COLS;

export const POSSESSION_DEFAULTS: [string, string][] = [
  ['legal', 'Sale deed'], ['legal', 'Allotment letter'], ['legal', 'Agreement for sale'], ['legal', 'Possession letter'], ['legal', 'BU / occupancy permission'], ['legal', 'Completion certificate'],
  ['legal', 'Approved plan'], ['legal', 'NOCs / approvals'],
  ['accounts', 'Payment ledger'], ['accounts', 'Receipts'], ['accounts', 'Final outstanding statement'], ['accounts', 'No dues certificate'], ['accounts', 'Final cost sheet'], ['accounts', 'Additional charges statement'],
  ['handover', 'Handover checklist'], ['handover', 'Key handover record'], ['handover', 'Meter readings'], ['handover', 'Fixtures and fittings checklist'], ['handover', 'Warranties and manuals'],
  ['handover', 'Snags resolved'], ['handover', 'Maintenance / society information'], ['handover', 'Customer acknowledgement'],
];
/** Documents the PDF maker can make from stored data. `approval` = default for "needs authorised approval before it is issued". */
export const DOC_KINDS: Record<string, { title: string; approval: boolean }> = {
  ledger_statement: { title: 'Payment ledger statement', approval: false },
  outstanding_statement: { title: 'Final outstanding statement', approval: true },
  no_dues: { title: 'No dues certificate', approval: true },
  possession_letter: { title: 'Possession letter', approval: true },
  handover_record: { title: 'Handover record', approval: false },
};
const iso = (v: any) => v == null || v === '' ? null : String(v instanceof Date ? v.toISOString() : v).slice(0, 10);
const money = (n: any) => '₹ ' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const dmy = (v: any) => { const s = iso(v); return s ? s.split('-').reverse().join('-') : '—'; };

/** #41 — Customer & booking management: dashboard, customer edit (one / bulk), possession checklist, PDF maker with approval, digital handover. */
@Controller()
export class CrmCustomersController {
  constructor(private db: Db, private audit: Audit, private files: Files, private notify: Notify) {}

  private all(u: AuthUser) { return can(u, 'crm.leads.all'); }
  private staff(u: AuthUser) { if (!['crm.bookings', 'crm.receipts', 'crm.leads.all', 'crm.possession'].some(p => can(u, p))) throw new ForbiddenException(); }
  /** Bookings this user may see: managers / Accounts / possession staff all, a sales person his own. */
  private scope(u: AuthUser, p: any[]) { if (this.all(u) || can(u, 'crm.receipts') || can(u, 'crm.possession')) return 'TRUE'; p.push(u.userId); return `b.owner_user_id=$${p.length}`; }
  private async booking(u: AuthUser, id: number) {
    const p: any[] = [id]; const sc = this.scope(u, p);
    const b = await this.db.one(`SELECT b.*, (b.price-b.discount)::float net, x.label unit, x.category property_type, x.config, x.area_sqft::float, x.project_id, pr.name project, pr.location
      FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects pr ON pr.id=x.project_id WHERE b.id=$1 AND ${sc}`, p);
    if (!b) throw new NotFoundException('Booking not found'); return b;
  }
  private async managers() { return (await this.db.q(`SELECT DISTINCT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND ('*' = ANY(r.permissions) OR 'crm.leads.all' = ANY(r.permissions))`)).map((x: any) => x.id); }
  private async withPerm(perm: string, except?: number) {
    return (await this.db.q(`SELECT DISTINCT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND ($1::int IS NULL OR u.id<>$1) AND ('*' = ANY(r.permissions) OR $2 = ANY(r.permissions)
      OR EXISTS (SELECT 1 FROM user_extra_roles ur JOIN roles r2 ON r2.id=ur.role_id WHERE ur.user_id=u.id AND $2 = ANY(r2.permissions)))`, [except ?? null, perm])).map((x: any) => x.id);
  }

  // ================================================================ dashboard
  @Get('crm/bookings-dashboard') async dashboard(@Query() q: any, @User() u: AuthUser) {
    this.staff(u); const p: any[] = [istDate()]; const w = [`b.status='active'`, this.scope(u, p)];
    if (q.project_id) { p.push(idParam(q.project_id)); w.push(`x.project_id=$${p.length}`); }
    if (q.owner_user_id) { p.push(idParam(q.owner_user_id)); w.push(`b.owner_user_id=$${p.length}`); }
    const rows = await this.db.q(`SELECT b.id, b.buyer_name, b.phone, b.booked_on, b.loan_bank, b.loan_status, b.owner_user_id, x.label unit, x.category property_type, pr.id project_id, pr.name project,
        COALESCE(oe.first_name || ' ' || COALESCE(oe.last_name,''), ou.email) owner_name, (b.price-b.discount)::float net, rc.received,
        GREATEST(0, COALESCE((SELECT sum(s.amount) FROM crm_booking_schedule s WHERE s.booking_id=b.id AND (s.due_date <= $1::date OR s.demanded_at IS NOT NULL)),0) - rc.received)::float due_now,
        GREATEST(0, COALESCE((SELECT sum(s.amount) FROM crm_booking_schedule s WHERE s.booking_id=b.id AND s.due_date < $1::date),0) - rc.received)::float overdue,
        (SELECT min(s.due_date) FROM crm_booking_schedule s WHERE s.booking_id=b.id AND s.due_date >= $1::date) next_due,
        GREATEST(0, COALESCE((SELECT sum(s.amount) FROM crm_booking_schedule s WHERE s.booking_id=b.id AND (s.due_date <= $1::date + 30 OR s.demanded_at IS NOT NULL)),0) - rc.received)::float upto30,
        nx.next_stage, nx.next_stage_due, nx.next_amount, rc.receipts,
        COALESCE(h.status, 'not_started') handover
      FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects pr ON pr.id=x.project_id LEFT JOIN users ou ON ou.id=b.owner_user_id LEFT JOIN employees oe ON oe.id=ou.employee_id
        LEFT JOIN crm_handover h ON h.booking_id=b.id
        CROSS JOIN LATERAL (SELECT COALESCE(sum(r.amount) FILTER (WHERE r.verified_at IS NOT NULL),0)::float received, COALESCE(sum(r.amount) FILTER (WHERE r.verified_at IS NULL),0)::float pending_verification, count(*)::int receipts FROM crm_receipts r WHERE r.booking_id=b.id) rc
        LEFT JOIN LATERAL (SELECT z.stage next_stage, z.due_date next_stage_due, LEAST(z.amount, z.cum - rc.received)::float next_amount
          FROM (SELECT s.stage, s.due_date, s.amount, sum(s.amount) OVER (ORDER BY s.due_date NULLS LAST, s.seq) cum FROM crm_booking_schedule s WHERE s.booking_id=b.id) z
          WHERE z.cum > rc.received + 0.5 ORDER BY z.cum LIMIT 1) nx ON true
      WHERE ${w.join(' AND ')} ORDER BY pr.name, length(x.label), x.label LIMIT 2000`, p);
    // outstanding = due now (incl. late) + due in the next 30 days + later (schedule further out, milestones not raised, or no schedule)
    const r2 = (n: number) => Math.round(n * 100) / 100;
    for (const r of rows) { r.outstanding = r2(r.net - r.received); r.due_30 = r2(Math.max(0, Math.min(r.upto30, r.outstanding) - r.due_now)); r.later = r2(Math.max(0, r.outstanding - r.due_now - r.due_30)); delete r.upto30; }
    const group = (key: (r: any) => [string | number, string]) => {
      const m = new Map<string | number, any>();
      for (const r of rows) { const [k, name] = key(r); const g = m.get(k) ?? { id: k, name, bookings: 0, sale_value: 0, received: 0, outstanding: 0, due_now: 0, overdue: 0, due_30: 0, later: 0 }; g.bookings++; for (const f of ['net', 'received', 'outstanding', 'due_now', 'overdue', 'due_30', 'later']) g[f === 'net' ? 'sale_value' : f] += r[f]; m.set(k, g); }
      return [...m.values()].map(g => ({ ...g, collected_pct: g.sale_value ? Math.round(1000 * g.received / g.sale_value) / 10 : 0 })).sort((a, b) => b.sale_value - a.sale_value);
    };
    const sum = (f: string) => Math.round(rows.reduce((a: number, r: any) => a + r[f], 0) * 100) / 100;
    const projects = await this.db.q(`SELECT DISTINCT pr.id, pr.name FROM projects pr JOIN crm_units x ON x.project_id=pr.id JOIN crm_bookings b ON b.unit_id=x.id ORDER BY pr.name`);
    const people = this.all(u) || can(u, 'crm.receipts') ? await this.db.q(`SELECT DISTINCT u.id, COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), u.email) name FROM crm_bookings b JOIN users u ON u.id=b.owner_user_id LEFT JOIN employees e ON e.id=u.employee_id ORDER BY 2`) : [];
    const pay = fieldRights(u).payments;
    return { payments_hidden: !pay, totals: { active: rows.length, sale_value: sum('net'), received: pay ? sum('received') : null, outstanding: pay ? sum('outstanding') : null, due_now: pay ? sum('due_now') : null, overdue: pay ? sum('overdue') : null, due_30: pay ? sum('due_30') : null, later: pay ? sum('later') : null,
      overdue_count: rows.filter((r: any) => r.overdue > 0).length, loans_pending: rows.filter((r: any) => r.loan_bank && r.loan_status !== 'disbursed').length },
      rows: guardRows(u, rows), by_project: pay ? group(r => [r.project_id, r.project]) : [], by_salesperson: pay ? group(r => [r.owner_user_id ?? 0, r.owner_name ?? 'Not set']) : [], projects, people };
  }

  /** Ledger for staff: instalments, receipts, totals (same numbers the buyer sees). */
  @Get('crm/bookings/:id/ledger') async ledger(@Param('id') id: string, @User() u: AuthUser) {
    this.staff(u); if (!fieldRights(u).payments) throw new ForbiddenException('You cannot see payment details'); const b = await this.booking(u, idParam(id)); return this.ledgerOf(b);
  }
  private async ledgerOf(b: any) {
    const schedule = await scheduleOf(this.db.pool, b.id);
    const receipts = await this.db.q('SELECT id, receipt_no, paid_on, amount::float, mode, reference, verified_at IS NOT NULL verified FROM crm_receipts WHERE booking_id=$1 ORDER BY paid_on, id', [b.id]);
    const received = verifiedSum(receipts); const cs = await costSheet(this.db.pool, b.id);
    return { booking_id: b.id, net: b.net, received, outstanding: Math.round((b.net - received) * 100) / 100, due_now: schedule.filter((s: any) => ['due', 'overdue', 'part'].includes(s.state)).reduce((a: number, s: any) => a + s.balance, 0), schedule, receipts, cost_sheet: cs };
  }

  // ================================================================ customer edit (one)
  @Get('crm/customers/:id') async customer(@Param('id') id: string, @User() u: AuthUser) {
    this.staff(u); const b = await this.booking(u, idParam(id));
    const history = await this.db.q(`SELECT c.*, uu.email by_email FROM crm_customer_changes c LEFT JOIN users uu ON uu.id=c.by_user WHERE c.booking_id=$1 ORDER BY c.at DESC LIMIT 100`, [b.id]);
    return { ...guardRow(u, { phone: b.phone, buyer_email: b.buyer_email }), id: b.id, buyer_name: b.buyer_name, buyer_address: b.buyer_address, buyer_dob: iso(b.buyer_dob), buyer_anniversary: iso(b.buyer_anniversary),
      owner_user_id: b.owner_user_id, remarks: b.remarks, project: b.project, unit: b.unit, history, can_edit: this.editable(u, b),
      people: this.all(u) ? await this.db.q(`SELECT DISTINCT u.id, COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), u.email) name FROM users u JOIN roles r ON r.id=u.role_id LEFT JOIN employees e ON e.id=u.employee_id
        WHERE u.is_active AND ('crm.bookings' = ANY(r.permissions) OR 'crm.leads.own' = ANY(r.permissions) OR EXISTS (SELECT 1 FROM user_extra_roles ur JOIN roles r2 ON r2.id=ur.role_id WHERE ur.user_id=u.id AND ('crm.bookings' = ANY(r2.permissions) OR 'crm.leads.own' = ANY(r2.permissions)))) ORDER BY 2`) : [] };
  }
  private editable(u: AuthUser, b: any): EditField[] {
    const hidden = fieldRights(u).contact ? [] : ['phone', 'buyer_email']; return this.editable0(u, b).filter(f => !hidden.includes(f));
  }
  private editable0(u: AuthUser, b: any): EditField[] {
    if (this.all(u)) return [...EDIT_FIELDS];
    if (can(u, 'crm.receipts') || (can(u, 'crm.bookings') && b.owner_user_id === u.userId)) return EDIT_FIELDS.filter(f => !MANAGER_ONLY.includes(f));
    return [];
  }
  /** Checks one row of changes. Returns clean values, per-field changes, errors and warnings. Never touches money. */
  private async check(u: AuthUser, b: any, input: Record<string, any>, ownerByEmail?: Map<string, number>) {
    const errors: string[] = []; const warnings: string[] = []; const clean: Partial<Record<EditField, any>> = {}; const allowed = this.editable(u, b);
    for (const f of EDIT_FIELDS) {
      if (!(f in input)) continue; let v: any = input[f]; if (typeof v === 'string') v = v.trim(); if (v === '') v = null;
      if (f === 'buyer_name') { if (!v || String(v).length < 2) { errors.push('Name is required'); continue; } v = String(v).replace(/\s+/g, ' ').slice(0, 120); }
      if (f === 'phone') { const p = phone10(String(v ?? '')); if (p.length !== 10 || !/^[6-9]/.test(p)) { errors.push(`Mobile "${v ?? ''}" is not a valid 10-digit number`); continue; } v = p; }
      if (f === 'buyer_email' && v != null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v))) { errors.push(`Email "${v}" is not valid`); continue; }
      if ((f === 'buyer_dob' || f === 'buyer_anniversary') && v != null) {
        const s = typeof v === 'number' ? new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10) : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s)) || s > istDate()) { errors.push(`${LABEL[f]} "${v}" must be a past date as YYYY-MM-DD`); continue; } v = s;
      }
      if (f === 'owner_user_id' && v != null) {
        let uid = typeof v === 'number' ? v : Number(v);
        if (!Number.isInteger(uid) || uid <= 0) uid = ownerByEmail?.get(String(v).toLowerCase()) ?? (await this.db.one('SELECT id FROM users WHERE lower(email)=lower($1) AND is_active', [String(v)]))?.id;
        if (!uid || !(await this.db.one(`SELECT 1 FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=$1 AND u.is_active AND ('*' = ANY(r.permissions) OR 'crm.bookings' = ANY(r.permissions) OR 'crm.leads.own' = ANY(r.permissions)
            OR EXISTS (SELECT 1 FROM user_extra_roles ur JOIN roles r2 ON r2.id=ur.role_id WHERE ur.user_id=u.id AND ('crm.bookings' = ANY(r2.permissions) OR 'crm.leads.own' = ANY(r2.permissions))))`, [uid]))) { errors.push(`Sales person "${v}" was not found or has no sales rights`); continue; }
        v = uid;
      }
      if (f === 'remarks' && v != null) v = String(v).slice(0, 1000);
      if (f === 'buyer_address' && v != null) v = String(v).slice(0, 500);
      const old = f === 'buyer_dob' || f === 'buyer_anniversary' ? iso(b[f]) : b[f] ?? null;
      if (String(old ?? '') === String(v ?? '')) continue;
      if (!allowed.includes(f)) { errors.push(`You cannot change ${LABEL[f]}`); continue; }
      clean[f] = v;
    }
    if (clean.phone) {
      const other = await this.db.one(`SELECT b.buyer_name, x.label FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id WHERE b.phone=$1 AND b.id<>$2 AND b.status='active' AND lower(b.buyer_name)<>lower($3) LIMIT 1`, [clean.phone, b.id, clean.buyer_name ?? b.buyer_name]);
      if (other) warnings.push(`Mobile is also used by ${other.buyer_name} (unit ${other.label}) – they would share one buyer login`);
    }
    const changes = Object.entries(clean).map(([field, nv]) => ({ field, label: LABEL[field as EditField], old: field === 'buyer_dob' || field === 'buyer_anniversary' ? iso(b[field]) : b[field] ?? null, new: nv }));
    return { clean, changes, errors, warnings };
  }
  /** Applies checked values inside a transaction: booking row, buyer login mobile, change history. Money, unit and instalments are never changed here. */
  private async apply(c: any, u: AuthUser, b: any, clean: Record<string, any>, batch: string | null) {
    const k = Object.keys(clean); if (!k.length) return;
    await c.query(`UPDATE crm_bookings SET ${k.map((x, i) => `"${x}"=$${i + 2}`).join(', ')} WHERE id=$1`, [b.id, ...k.map(x => clean[x])]);
    for (const f of k) await c.query('INSERT INTO crm_customer_changes(booking_id, batch_id, field, old_value, new_value, by_user) VALUES ($1,$2,$3,$4,$5,$6)',
      [b.id, batch, f, (f === 'buyer_dob' || f === 'buyer_anniversary' ? iso(b[f]) : b[f]) == null ? null : String(f === 'buyer_dob' || f === 'buyer_anniversary' ? iso(b[f]) : b[f]), clean[f] == null ? null : String(clean[f]), u.userId]);
    if (clean.phone) {
      // the buyer login follows the new mobile when nobody else's active booking still uses the old one and the new one is free
      const old = phone10(b.phone); const still = await c.query(`SELECT 1 FROM crm_bookings WHERE phone=$1 AND status='active' AND id<>$2 LIMIT 1`, [old, b.id]);
      const taken = await c.query('SELECT 1 FROM users WHERE login_phone=$1 LIMIT 1', [clean.phone]);
      if (!still.rows.length && !taken.rows.length) await c.query(`UPDATE users SET login_phone=$2 WHERE login_phone=$1 AND role_id=(SELECT id FROM roles WHERE key='customer')`, [old, clean.phone]);
    }
  }
  @Patch('crm/customers/:id') async edit(@Param('id') id: string, @Body() body: any, @User() u: AuthUser) {
    this.staff(u); const b = await this.booking(u, idParam(id));
    if (b.status !== 'active') throw new ConflictException('This booking is cancelled');
    const r = await this.check(u, b, body ?? {});
    if (r.errors.length) throw new BadRequestException({ message: r.errors[0], errors: r.errors });
    if (!r.changes.length) return { ok: true, changes: [], warnings: r.warnings };
    await this.db.tx(c => this.apply(c, u, b, r.clean, null));
    await this.audit.log(u, 'crm.customer.update', 'crm_booking', b.id, Object.fromEntries(r.changes.map(x => [x.field, x.old])), r.clean);
    return { ok: true, changes: r.changes, warnings: r.warnings };
  }

  // ================================================================ bulk (table or Excel)
  @Get('crm/customers-bulk/template') async template(@Query('project_id') projectId: string, @User() u: AuthUser, @Res({ passthrough: true }) res: any) {
    this.staff(u); const p: any[] = []; const w = [`b.status='active'`, this.scope(u, p)];
    if (projectId) { p.push(idParam(projectId)); w.push(`x.project_id=$${p.length}`); }
    const rows = await this.db.q(`SELECT b.id, pr.name project, x.label unit, b.buyer_name, b.phone, b.buyer_email, b.buyer_address, b.buyer_dob, b.buyer_anniversary, ou.email owner_email, b.remarks
      FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects pr ON pr.id=x.project_id LEFT JOIN users ou ON ou.id=b.owner_user_id WHERE ${w.join(' AND ')} ORDER BY pr.name, length(x.label), x.label`, p);
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Customers');
    ws.addRow(XL_COLS.map(c => c[0])).font = { bold: true };
    for (const r of rows) ws.addRow([r.id, r.project, r.unit, r.buyer_name, r.phone, r.buyer_email ?? '', r.buyer_address ?? '', iso(r.buyer_dob) ?? '', iso(r.buyer_anniversary) ?? '', r.owner_email ?? '', r.remarks ?? '']);
    [11, 20, 10, 26, 13, 26, 34, 18, 18, 26, 30].forEach((wd, i) => { ws.getColumn(i + 1).width = wd; });
    ws.getColumn(5).numFmt = '@'; ws.views = [{ state: 'frozen', ySplit: 1 }];
    const help = wb.addWorksheet('How to fill');
    ['Change only the cells you want to update. Do not change Booking ID, Project or Unit.', 'Dates as YYYY-MM-DD (e.g. 1988-04-21). Mobile as 10 digits.',
      'Sales person = the email they log in with.', 'Upload this file back: you will see every change and every error before anything is saved.', 'Money, units and instalments are never changed by this file.'].forEach(t => help.addRow([t]));
    help.getColumn(1).width = 110;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', 'attachment; filename="customers-update.xlsx"');
    return new StreamableFile(Buffer.from(await wb.xlsx.writeBuffer()));
  }
  private async parseFile(file: any): Promise<any[]> {
    if (!file?.buffer?.length) throw new BadRequestException('Choose the Excel file');
    const wb = new ExcelJS.Workbook(); try { await wb.xlsx.load(file.buffer); } catch { throw new BadRequestException('This is not an Excel (.xlsx) file'); }
    const ws = wb.worksheets[0]; if (!ws) throw new BadRequestException('The file has no sheet');
    const head = (ws.getRow(1).values as any[]).slice(1).map(v => String(v ?? '').trim().toLowerCase());
    const idx = XL_COLS.map(([h]) => head.indexOf(h.toLowerCase()));
    if (idx[0] < 0) throw new BadRequestException('Column "Booking ID" not found – download the template first');
    const out: any[] = [];
    ws.eachRow((row, n) => {
      if (n === 1) return; const v = (i: number) => { if (i < 0) return undefined; const c = row.getCell(i + 1).value as any; return c && typeof c === 'object' && 'text' in c ? c.text : c && typeof c === 'object' && 'result' in c ? c.result : c; };
      const id = Number(v(idx[0])); if (!id && !XL_COLS.some((_, i) => v(idx[i]) != null && v(idx[i]) !== '')) return;
      const r: any = { row: n, booking_id: id };
      XL_COLS.forEach(([, f], i) => { if (f && idx[i] >= 0) { const x = v(idx[i]); r[f] = x instanceof Date ? x.toISOString().slice(0, 10) : x == null ? '' : x; } });
      out.push(r);
    });
    if (out.length > 2000) throw new BadRequestException('At most 2000 rows at a time');
    return out;
  }
  private async previewRows(u: AuthUser, rows: any[]) {
    const owners = new Map<string, number>((await this.db.q('SELECT id, lower(email) e FROM users WHERE is_active')).map((x: any) => [x.e, x.id]));
    const seenPhone = new Map<string, number>(); const seenId = new Set<number>(); const out: any[] = [];
    for (const [i, raw] of rows.entries()) {
      const row = raw.row ?? i + 1; const id = Number(raw.booking_id);
      const base = { row, booking_id: id || null, unit: null as string | null, project: null as string | null, buyer_name: null as string | null, changes: [] as any[], errors: [] as string[], warnings: [] as string[] };
      if (!id) { out.push({ ...base, errors: ['Booking ID is missing'] }); continue; }
      if (seenId.has(id)) { out.push({ ...base, errors: ['Same booking appears twice in this upload'] }); continue; } seenId.add(id);
      let b: any; try { b = await this.booking(u, id); } catch { out.push({ ...base, errors: ['Booking not found, or not yours'] }); continue; }
      if (b.status !== 'active') { out.push({ ...base, unit: b.unit, project: b.project, errors: ['Booking is cancelled'] }); continue; }
      const input: any = {}; for (const f of EDIT_FIELDS) if (f in raw && raw[f] !== undefined) input[f] = raw[f];
      if (input.owner_user_id === '') delete input.owner_user_id; // an empty sales person cell never removes the sales person
      if (input.buyer_name === '') delete input.buyer_name; if (input.phone === '') delete input.phone;
      const r = await this.check(u, b, input, owners);
      const ph = r.clean.phone ?? b.phone; const prev = seenPhone.get(ph);
      if (r.clean.phone && prev && prev !== id) r.errors.push(`Mobile ${ph} is given to two rows in this upload`); seenPhone.set(ph, id);
      out.push({ ...base, unit: b.unit, project: b.project, buyer_name: b.buyer_name, changes: r.changes, errors: r.errors, warnings: r.warnings, values: r.clean });
    }
    return { rows: out, valid: out.filter(r => !r.errors.length && r.changes.length).length, invalid: out.filter(r => r.errors.length).length, unchanged: out.filter(r => !r.errors.length && !r.changes.length).length };
  }
  /** Step 1: what would change. Accepts the filled Excel (multipart) or table rows (JSON: rows = [{ booking_id, field: value … }]). Nothing is saved. */
  @Post('crm/customers-bulk/preview') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 << 20 } }))
  async preview(@UploadedFile() file: any, @Body() body: any, @User() u: AuthUser) {
    this.staff(u); const rows = file ? await this.parseFile(file) : Array.isArray(body?.rows) ? body.rows : null;
    if (!rows?.length) throw new BadRequestException('Nothing to check'); if (rows.length > 2000) throw new BadRequestException('At most 2000 rows at a time');
    return { ...(await this.previewRows(u, rows)), source_rows: rows };
  }
  /** Step 2: after the person confirmed. Everything is checked again; only valid rows are saved, all in one batch that can be traced. */
  @Post('crm/customers-bulk/apply') async applyBulk(@Body() body: any, @User() u: AuthUser) {
    this.staff(u); if (body?.confirm !== true) throw new BadRequestException('Confirm the changes first');
    const rows = Array.isArray(body?.rows) ? body.rows : []; if (!rows.length) throw new BadRequestException('Nothing to save'); if (rows.length > 2000) throw new BadRequestException('At most 2000 rows at a time');
    const pv = await this.previewRows(u, rows); const batch = 'B' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(2).toString('hex').toUpperCase();
    let saved = 0;
    await this.db.tx(async c => {
      for (const r of pv.rows) if (!r.errors.length && r.changes.length) { const b = (await c.query('SELECT * FROM crm_bookings WHERE id=$1 FOR UPDATE', [r.booking_id])).rows[0]; await this.apply(c, u, b, r.values, batch); saved++; }
    });
    await this.audit.log(u, 'crm.customer.bulk_update', 'crm_booking', batch, null, { saved, invalid: pv.invalid, rows: rows.length });
    if (pv.invalid) await this.notify.send([u.userId], '⚠️ Customer update: some rows not saved', `${saved} saved, ${pv.invalid} with errors (batch ${batch}). Download the error report from the same screen.`, 'crm');
    return { batch, saved, invalid: pv.invalid, unchanged: pv.unchanged, errors: pv.rows.filter(r => r.errors.length).map(r => ({ row: r.row, booking_id: r.booking_id, unit: r.unit, errors: r.errors })) };
  }

  // ================================================================ possession checklist (per project / property type)
  private canConfigure(u: AuthUser) { if (!can(u, 'crm.inventory.manage') && !this.all(u)) throw new ForbiddenException('Only a sales manager / inventory manager can set the checklist'); }
  @Get('crm/projects/:id/possession-items') async items(@Param('id') id: string, @User() u: AuthUser) {
    this.staff(u); const pid = idParam(id);
    return { items: await this.db.q('SELECT * FROM crm_possession_items WHERE project_id=$1 ORDER BY category, seq, id', [pid]),
      property_types: (await this.db.q(`SELECT DISTINCT category FROM crm_units WHERE project_id=$1 AND category IS NOT NULL ORDER BY 1`, [pid])).map((r: any) => r.category) };
  }
  /** Fills the standard list once (every item "optional" – mark what is required, or not applicable, for this project). */
  @Post('crm/projects/:id/possession-items/defaults') async defaults(@Param('id') id: string, @User() u: AuthUser) {
    this.canConfigure(u); const pid = idParam(id);
    if (!(await this.db.one('SELECT 1 FROM projects WHERE id=$1', [pid]))) throw new NotFoundException('Project not found');
    if (await this.db.one('SELECT 1 FROM crm_possession_items WHERE project_id=$1', [pid])) throw new ConflictException('This project already has a checklist');
    for (const [i, [cat, title]] of POSSESSION_DEFAULTS.entries()) await this.db.q('INSERT INTO crm_possession_items(project_id, category, title, seq) VALUES ($1,$2,$3,$4)', [pid, cat, title, i]);
    await this.audit.log(u, 'crm.possession.defaults', 'project', pid); return this.items(id, u);
  }
  @Post('crm/projects/:id/possession-items') async addItem(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    this.canConfigure(u); const d = this.itemFields(b, false);
    const r = await this.db.one(`INSERT INTO crm_possession_items(project_id, property_type, category, title, requirement, buyer_visible, seq) VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7,(SELECT COALESCE(max(seq),0)+1 FROM crm_possession_items WHERE project_id=$1))) RETURNING *`,
      [idParam(id), d.property_type || null, d.category, d.title, d.requirement ?? 'optional', d.buyer_visible ?? true, d.seq ?? null]);
    await this.audit.log(u, 'create', 'crm_possession_items', r.id); return r;
  }
  @Put('crm/possession-items/:id') async editItem(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    this.canConfigure(u); const d = this.itemFields(b, true); const k = Object.keys(d); const it = await this.db.one('SELECT * FROM crm_possession_items WHERE id=$1', [idParam(id)]); if (!it) throw new NotFoundException();
    if (!k.length) return it; if ('property_type' in d) d.property_type = d.property_type || null;
    const r = await this.db.one(`UPDATE crm_possession_items SET ${k.map((x, i) => `"${x}"=$${i + 2}`).join(', ')} WHERE id=$1 RETURNING *`, [it.id, ...k.map(x => (d as any)[x])]);
    await this.audit.log(u, 'update', 'crm_possession_items', it.id, it, r); return r;
  }
  @Delete('crm/possession-items/:id') async delItem(@Param('id') id: string, @User() u: AuthUser) {
    this.canConfigure(u); const it = await this.db.one('SELECT * FROM crm_possession_items WHERE id=$1', [idParam(id)]); if (!it) throw new NotFoundException();
    if (await this.db.one(`SELECT 1 FROM crm_possession_status WHERE item_id=$1 AND status='done'`, [it.id])) throw new ConflictException('Some buyers already have this item done – mark it "not applicable" instead');
    await this.db.q('DELETE FROM crm_possession_items WHERE id=$1', [it.id]); await this.audit.log(u, 'delete', 'crm_possession_items', it.id, it); return { ok: true };
  }
  private itemFields(b: any, partial: boolean) {
    return pick(b, { category: { type: 'string', required: !partial, enum: ['legal', 'accounts', 'handover'] }, title: { type: 'string', required: !partial, maxLen: 120 },
      requirement: { type: 'string', enum: ['required', 'optional', 'na'] }, property_type: { type: 'string', maxLen: 60 }, buyer_visible: 'bool', seq: 'int' }, partial);
  }

  /** The checklist of one booking (only items for its project and property type, without "not applicable"), with handover, snags and made documents. */
  private async possessionOf(b: any, buyerView = false) {
    const items = await this.db.q(`SELECT i.id, i.category, i.title, i.requirement, i.buyer_visible, COALESCE(s.status,'pending') status, s.note, s.updated_at, s.document_id, d.title document_title, d.file_id, uu.email updated_by_email
      FROM crm_possession_items i LEFT JOIN crm_possession_status s ON s.item_id=i.id AND s.booking_id=$1 LEFT JOIN crm_documents d ON d.id=s.document_id LEFT JOIN users uu ON uu.id=s.updated_by
      WHERE i.project_id=$2 AND i.requirement <> 'na' AND (i.property_type IS NULL OR lower(i.property_type)=lower(COALESCE($3,''))) ${buyerView ? 'AND i.buyer_visible' : ''}
      ORDER BY array_position(ARRAY['legal','accounts','handover'], i.category), i.seq, i.id`, [b.id, b.project_id, b.property_type ?? null]);
    if (buyerView) for (const it of items) { if (it.document_id && !(await this.db.one('SELECT 1 FROM crm_documents WHERE id=$1 AND visible_to_buyer', [it.document_id]))) { it.document_id = null; it.file_id = null; it.document_title = null; } delete it.updated_by_email; }
    const handover = await this.db.one('SELECT * FROM crm_handover WHERE booking_id=$1', [b.id]) ?? { booking_id: b.id, status: 'not_started', keys: [], meters: [] };
    const snags = await this.db.q('SELECT * FROM crm_snags WHERE booking_id=$1 ORDER BY (status=\'open\') DESC, id DESC', [b.id]);
    const required = items.filter((i: any) => i.requirement === 'required'); const reqDone = required.filter((i: any) => i.status !== 'pending').length;
    return { items, handover, snags, summary: { required: required.length, required_done: reqDone, total: items.length, done: items.filter((i: any) => i.status !== 'pending').length, open_snags: snags.filter((s: any) => s.status === 'open').length } };
  }
  @Get('crm/bookings/:id/possession') async possession(@Param('id') id: string, @User() u: AuthUser) {
    this.staff(u); const b = await this.booking(u, idParam(id)); const p = await this.possessionOf(b);
    const docs = await this.db.q(`SELECT g.*, ru.email requested_by_email, du.email decided_by_email FROM crm_generated_docs g LEFT JOIN users ru ON ru.id=g.requested_by LEFT JOIN users du ON du.id=g.decided_by WHERE g.booking_id=$1 ORDER BY g.id DESC`, [b.id]);
    const documents = await this.db.q(`SELECT d.id, d.title, d.file_id, d.visible_to_buyer, d.created_at, (SELECT count(*)::int FROM crm_doc_views v WHERE v.document_id=d.id) views,
        (SELECT max(v.at) FROM crm_doc_views v WHERE v.document_id=d.id) last_viewed FROM crm_documents d WHERE d.booking_id=$1 ORDER BY d.id DESC`, [b.id]);
    return { ...p, generated: docs, documents, kinds: Object.entries(DOC_KINDS).map(([k, v]) => ({ kind: k, title: v.title })), approval_kinds: await this.approvalKinds() };
  }
  private canPossession(u: AuthUser, category?: string) {
    if (can(u, 'crm.possession') || this.all(u)) return;
    if (category === 'accounts' && can(u, 'crm.receipts')) return;
    throw new ForbiddenException('Possession rights needed');
  }
  @Put('crm/bookings/:id/possession/:itemId') async setItem(@Param('id') id: string, @Param('itemId') itemId: string, @Body() body: any, @User() u: AuthUser) {
    this.staff(u); const b = await this.booking(u, idParam(id));
    const it = await this.db.one('SELECT * FROM crm_possession_items WHERE id=$1 AND project_id=$2', [idParam(itemId), b.project_id]); if (!it) throw new NotFoundException('Checklist item not found for this project');
    this.canPossession(u, it.category);
    const d = pick(body, { status: { type: 'string', required: true, enum: ['pending', 'done', 'na'] }, document_id: 'int', note: { type: 'text', maxLen: 500 } });
    if (d.status === 'na' && it.requirement === 'required') throw new BadRequestException('This item is required for this project – it cannot be marked not applicable here');
    if (d.document_id && !(await this.db.one('SELECT 1 FROM crm_documents WHERE id=$1 AND booking_id=$2', [d.document_id, b.id]))) throw new BadRequestException('That document is not in this booking');
    const before = await this.db.one('SELECT * FROM crm_possession_status WHERE booking_id=$1 AND item_id=$2', [b.id, it.id]);
    await this.db.q(`INSERT INTO crm_possession_status(booking_id, item_id, status, document_id, note, updated_by, updated_at) VALUES ($1,$2,$3,$4,$5,$6,now())
      ON CONFLICT (booking_id, item_id) DO UPDATE SET status=$3, document_id=COALESCE($4, crm_possession_status.document_id), note=COALESCE($5, crm_possession_status.note), updated_by=$6, updated_at=now()`, [b.id, it.id, d.status, d.document_id ?? null, d.note ?? null, u.userId]);
    await this.audit.log(u, 'crm.possession.item', 'crm_booking', b.id, before, { item: it.title, ...d });
    return this.possessionOf(b);
  }
  @Put('crm/bookings/:id/handover') async handover(@Param('id') id: string, @Body() body: any, @User() u: AuthUser) {
    this.staff(u); this.canPossession(u); const b = await this.booking(u, idParam(id));
    const d = pick(body, { status: { type: 'string', enum: ['not_started', 'in_progress', 'ready', 'handed_over'] }, planned_on: 'date', handed_over_on: 'date', note: { type: 'text', maxLen: 1000 } });
    const keys = body?.keys === undefined ? undefined : this.list(body.keys, ['label', 'count'], 20); const meters = body?.meters === undefined ? undefined : this.list(body.meters, ['kind', 'number', 'reading'], 10);
    if (d.status === 'handed_over') {
      const p = await this.possessionOf(b);
      if (p.summary.required_done < p.summary.required) throw new ConflictException(`${p.summary.required - p.summary.required_done} required checklist item(s) are still pending`);
      if (p.summary.open_snags) throw new ConflictException(`${p.summary.open_snags} snag(s) are still open`);
      // possession only after the money is cleared – a manager can still hand over with a written reason
      const due = await bookingDue(this.db.pool, b.id);
      if (due > 0) {
        const why = typeof body?.dues_override_reason === 'string' ? body.dues_override_reason.trim() : '';
        if (!why || !(can(u, 'crm.price.approve') || can(u, '*'))) throw new ConflictException(`₹${due.toLocaleString('en-IN')} is still due on this booking – collect it first (or a manager hands over with a reason)`);
        await this.db.q('INSERT INTO crm_booking_history(booking_id, kind, summary, reason, by_user) VALUES ($1,$2,$3,$4,$5)', [b.id, 'possession', `Handed over with ₹${due.toLocaleString('en-IN')} still due`, why.slice(0, 300), u.userId]);
      }
    }
    const before = await this.db.one('SELECT * FROM crm_handover WHERE booking_id=$1', [b.id]);
    await this.db.q(`INSERT INTO crm_handover(booking_id, status, keys, meters, planned_on, handed_over_on, note, updated_by, updated_at) VALUES ($1, COALESCE($2,'not_started'), COALESCE($3::jsonb,'[]'), COALESCE($4::jsonb,'[]'), $5, $6, $7, $8, now())
      ON CONFLICT (booking_id) DO UPDATE SET status=COALESCE($2, crm_handover.status), keys=COALESCE($3::jsonb, crm_handover.keys), meters=COALESCE($4::jsonb, crm_handover.meters),
        planned_on=COALESCE($5, crm_handover.planned_on), handed_over_on=COALESCE($6, crm_handover.handed_over_on, CASE WHEN $2='handed_over' THEN $9::date END), note=COALESCE($7, crm_handover.note), updated_by=$8, updated_at=now()`,
      [b.id, d.status ?? null, keys ? JSON.stringify(keys) : null, meters ? JSON.stringify(meters) : null, d.planned_on ?? null, d.handed_over_on ?? null, d.note ?? null, u.userId, istDate()]);
    await this.audit.log(u, 'crm.handover', 'crm_booking', b.id, before, { ...d, keys, meters });
    if (d.status && d.status !== before?.status && ['ready', 'handed_over'].includes(d.status)) {
      const buyers = await this.buyers(b.phone);
      await this.notify.send(buyers, d.status === 'ready' ? '🔑 Your home is ready for handover' : '🔑 Handover done', d.status === 'ready' ? 'Open the app to see the handover checklist and confirm when you receive the keys.' : 'Please open the app and confirm the handover.', 'crm', { type: 'crm_booking', id: b.id });
    }
    return this.possessionOf(b);
  }
  private list(v: any, keys: string[], max: number) {
    if (!Array.isArray(v)) throw new BadRequestException('List expected'); if (v.length > max) throw new BadRequestException(`At most ${max} rows`);
    return v.map((x: any) => Object.fromEntries(keys.map(k => [k, x?.[k] == null ? null : String(x[k]).slice(0, 80)]))).filter((x: any) => Object.values(x).some(Boolean));
  }
  private buyers(phone: string) { return this.db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.login_phone=$1 AND r.key='customer' AND u.is_active`, [phone10(phone)]).then(r => r.map((x: any) => x.id)); }

  @Post('crm/bookings/:id/snags') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 << 20 } }))
  async addSnag(@Param('id') id: string, @UploadedFile() file: any, @Body() body: any, @User() u: AuthUser) {
    this.staff(u); this.canPossession(u); const b = await this.booking(u, idParam(id));
    const d = pick(body, { title: { type: 'string', required: true, maxLen: 160 }, location: { type: 'string', maxLen: 120 } });
    const f = file?.buffer?.length ? await this.files.save(file, 'crm', null, u) : null;
    const r = await this.db.one('INSERT INTO crm_snags(booking_id, title, location, photo_file_id, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING *', [b.id, d.title, d.location ?? null, f?.id ?? null, u.userId]);
    await this.audit.log(u, 'create', 'crm_snags', r.id); return r;
  }
  @Patch('crm/snags/:id') async snag(@Param('id') id: string, @Body() body: any, @User() u: AuthUser) {
    this.staff(u); this.canPossession(u); const s = await this.db.one('SELECT * FROM crm_snags WHERE id=$1', [idParam(id)]); if (!s) throw new NotFoundException();
    await this.booking(u, s.booking_id);
    const d = pick(body, { status: { type: 'string', required: true, enum: ['open', 'fixed', 'closed'] }, fixed_note: { type: 'text', maxLen: 500 } });
    const r = await this.db.one(`UPDATE crm_snags SET status=$2, fixed_note=COALESCE($3, fixed_note), fixed_by=CASE WHEN $2='open' THEN NULL ELSE $4::int END, fixed_at=CASE WHEN $2='open' THEN NULL ELSE now() END WHERE id=$1 RETURNING *`, [s.id, d.status, d.fixed_note ?? null, u.userId]);
    await this.audit.log(u, 'update', 'crm_snags', s.id, s, r); return r;
  }

  // ================================================================ PDF maker (approval for legal / final financial documents)
  private async approvalKinds(): Promise<string[]> {
    const v = (await this.db.one(`SELECT value FROM system_settings WHERE key='crm_doc_approval'`))?.value;
    return Array.isArray(v?.kinds) ? v.kinds : Object.entries(DOC_KINDS).filter(([, x]) => x.approval).map(([k]) => k);
  }
  @Put('settings/crm-doc-approval') async setApproval(@Body() b: any, @User() u: AuthUser) {
    if (!can(u, 'settings.manage')) throw new ForbiddenException();
    const d = pick(b, { kinds: { type: 'string[]', required: true } }); const bad = (d.kinds as string[]).filter(k => !DOC_KINDS[k]); if (bad.length) throw new BadRequestException(`Unknown document: ${bad.join(', ')}`);
    await this.db.q(`INSERT INTO system_settings(key, value, updated_by, updated_at) VALUES ('crm_doc_approval', $1, $2, now()) ON CONFLICT (key) DO UPDATE SET value=$1, updated_by=$2, updated_at=now()`, [{ kinds: d.kinds }, u.userId]);
    await this.audit.log(u, 'update', 'system_settings', 'crm_doc_approval', null, d); return { kinds: d.kinds };
  }
  @Post('crm/bookings/:id/generate') async generate(@Param('id') id: string, @Body() body: any, @User() u: AuthUser) {
    this.staff(u); const b = await this.booking(u, idParam(id)); if (b.status !== 'active') throw new ConflictException('This booking is cancelled');
    const d = pick(body, { kind: { type: 'string', required: true, enum: Object.keys(DOC_KINDS) } });
    if (d.kind === 'ledger_statement' || d.kind === 'outstanding_statement' || d.kind === 'no_dues') { if (!can(u, 'crm.receipts') && !this.all(u)) throw new ForbiddenException('Only Accounts or a sales manager can make payment documents'); }
    else this.canPossession(u);
    const led = await this.ledgerOf(b); const pos = await this.possessionOf(b);
    if (d.kind === 'no_dues' && led.outstanding > 0.5) throw new ConflictException(`₹${led.outstanding.toLocaleString('en-IN')} is still outstanding – a no dues certificate cannot be made`);
    if (d.kind === 'possession_letter' && led.outstanding > 0.5) throw new ConflictException('Outstanding amount must be zero before the possession letter');
    if (d.kind === 'handover_record' && !['ready', 'handed_over'].includes(pos.handover.status)) throw new ConflictException('Mark the handover as ready first');
    if (await this.db.one(`SELECT 1 FROM crm_generated_docs WHERE booking_id=$1 AND kind=$2 AND status='pending'`, [b.id, d.kind])) throw new ConflictException('This document is already waiting for approval');
    const needs = (await this.approvalKinds()).includes(d.kind);
    const snapshot = { booking: { id: b.id, buyer_name: b.buyer_name, phone: b.phone, address: b.buyer_address, project: b.project, location: b.location, unit: b.unit, property_type: b.property_type, config: b.config, area_sqft: b.area_sqft, booked_on: iso(b.booked_on), net: b.net },
      ledger: led, handover: pos.handover, items: pos.items.map((i: any) => ({ category: i.category, title: i.title, status: i.status })), snags: pos.snags.map((s: any) => ({ title: s.title, status: s.status })) };
    const g = await this.db.one(`INSERT INTO crm_generated_docs(booking_id, kind, needs_approval, requested_by, snapshot) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [b.id, d.kind, needs, u.userId, snapshot]);
    await this.audit.log(u, 'crm.document.request', 'crm_booking', b.id, null, { kind: d.kind, needs_approval: needs });
    if (!needs) return this.issue(g, u);
    await this.notify.send(await this.withPerm('crm.docs.approve', u.userId), `📄 Approve: ${DOC_KINDS[d.kind].title}`, `${b.buyer_name} · ${b.project} ${b.unit}. Open Sales CRM → Bookings → Documents to approve.`, 'crm', { type: 'crm_booking', id: b.id });
    return g;
  }
  @Get('crm/generated-docs') async pending(@Query('status') st: string, @User() u: AuthUser) {
    if (!can(u, 'crm.docs.approve') && !this.all(u) && !can(u, 'crm.receipts')) throw new ForbiddenException();
    return this.db.q(`SELECT g.id, g.kind, g.status, g.doc_no, g.requested_at, g.booking_id, g.reject_reason, ru.email requested_by_email, b.buyer_name, pr.name project, x.label unit
      FROM crm_generated_docs g JOIN crm_bookings b ON b.id=g.booking_id JOIN crm_units x ON x.id=b.unit_id JOIN projects pr ON pr.id=x.project_id LEFT JOIN users ru ON ru.id=g.requested_by
      WHERE g.status=$1 ORDER BY g.id DESC LIMIT 300`, [['pending', 'issued', 'rejected'].includes(st) ? st : 'pending']);
  }
  @Post('crm/generated-docs/:id/decide') async decide(@Param('id') id: string, @Body() body: any, @User() u: AuthUser) {
    if (!can(u, 'crm.docs.approve')) throw new ForbiddenException('Only an approver (Founder / Director / Admin) can approve buyer documents');
    const d = pick(body, { decision: { type: 'string', required: true, enum: ['approve', 'reject'] }, reason: { type: 'string', maxLen: 300 } });
    const g = await this.db.one('SELECT * FROM crm_generated_docs WHERE id=$1', [idParam(id)]); if (!g) throw new NotFoundException();
    if (g.status !== 'pending') throw new ConflictException('Already decided'); if (g.requested_by === u.userId) throw new ForbiddenException('You asked for this document – someone else must approve it');
    if (d.decision === 'reject') {
      if (!d.reason) throw new BadRequestException('Write why it is rejected');
      const r = await this.db.one(`UPDATE crm_generated_docs SET status='rejected', decided_by=$2, decided_at=now(), reject_reason=$3 WHERE id=$1 RETURNING *`, [g.id, u.userId, d.reason]);
      if (g.requested_by) await this.notify.send([g.requested_by], `↩️ ${DOC_KINDS[g.kind]?.title} rejected`, d.reason, 'crm', { type: 'crm_booking', id: g.booking_id });
      await this.audit.log(u, 'crm.document.reject', 'crm_booking', g.booking_id, null, { kind: g.kind, reason: d.reason }); return r;
    }
    await this.db.q('UPDATE crm_generated_docs SET decided_by=$2, decided_at=now() WHERE id=$1', [g.id, u.userId]);
    return this.issue({ ...g, decided_by: u.userId }, u);
  }
  /** Draws the PDF from the snapshot, stores it as a buyer document and marks it issued (document number + issue date). */
  private async issue(g: any, u: AuthUser) {
    const year = istDate().slice(0, 4); const docNo = `SDI/${g.kind.split('_').map((w: string) => w[0].toUpperCase()).join('')}/${year}/${String(g.id).padStart(5, '0')}`;
    const brand = await this.db.one('SELECT b.company_name, b.tagline, f.stored_name logo, f.mime_type FROM branding b LEFT JOIN files f ON f.id=b.logo_file_id WHERE b.id=1');
    const approver = g.decided_by ? await this.db.one(`SELECT COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), u.email) name FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.id=$1`, [g.decided_by]) : null;
    const buf = await this.render(g.kind, g.snapshot, docNo, istDate(), brand, approver?.name ?? null);
    const f = await this.files.save({ buffer: buf, originalname: `${docNo.replace(/\//g, '-')}.pdf` }, 'crm', null, u);
    const doc = await this.db.one('INSERT INTO crm_documents(booking_id, title, file_id, visible_to_buyer, uploaded_by) VALUES ($1,$2,$3,true,$4) RETURNING id', [g.booking_id, `${DOC_KINDS[g.kind].title} (${docNo})`, f.id, u.userId]);
    const r = await this.db.one(`UPDATE crm_generated_docs SET status='issued', doc_no=$2, issued_on=$3, file_id=$4, document_id=$5 WHERE id=$1 RETURNING *`, [g.id, docNo, istDate(), f.id, doc.id]);
    const b = await this.db.one('SELECT phone FROM crm_bookings WHERE id=$1', [g.booking_id]);
    await this.notify.send(await this.buyers(b.phone), '📄 New document', `${DOC_KINDS[g.kind].title} is ready in your app`, 'crm', { type: 'crm_booking', id: g.booking_id });
    if (g.requested_by && g.requested_by !== u.userId) await this.notify.send([g.requested_by], `✅ ${DOC_KINDS[g.kind].title} issued`, docNo, 'crm', { type: 'crm_booking', id: g.booking_id });
    await this.audit.log(u, 'crm.document.issue', 'crm_booking', g.booking_id, null, { kind: g.kind, doc_no: docNo });
    return r;
  }
  private render(kind: string, s: any, docNo: string, issued: string, brand: any, approver: string | null): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', margin: 46 }); const ch: Buffer[] = []; doc.on('data', c => ch.push(c)); doc.on('end', () => resolve(Buffer.concat(ch))); doc.on('error', reject);
      const dir = path.join(__dirname, '../../assets'); const hasF = fs.existsSync(path.join(dir, 'DejaVuSans.ttf'));
      if (hasF) { doc.registerFont('R', path.join(dir, 'DejaVuSans.ttf')); doc.registerFont('B', path.join(dir, 'DejaVuSans-Bold.ttf')); }
      const R = hasF ? 'R' : 'Helvetica', B = hasF ? 'B' : 'Helvetica-Bold'; const navy = '#14264B', orange = '#E06A37', grey = '#5B6680'; const W = doc.page.width;
      doc.rect(0, 0, W, 82).fill(navy);
      if (brand?.logo && /image\/(png|jpeg)/.test(brand.mime_type ?? '')) { try { doc.save(); doc.roundedRect(46, 12, 58, 58, 6).fill('#FFFFFF'); doc.restore(); doc.image(path.join(config.storageDir, brand.logo), 50, 16, { fit: [50, 50] }); } catch { /* no logo */ } }
      doc.fillColor('#FFFFFF').font(B).fontSize(16).text(brand?.company_name ?? 'Shree Deshik Infra', 116, 22); doc.font(R).fontSize(8.5).fillColor('#F2C9B5').text(brand?.tagline ?? '', 116, 44);
      doc.font(R).fontSize(8.5).fillColor('#FFFFFF').text(`No: ${docNo}`, 360, 26, { width: 190, align: 'right' }).text(`Date: ${dmy(issued)}`, 360, 40, { width: 190, align: 'right' });
      let y = 104; const bk = s.booking; const L = s.ledger;
      doc.fillColor(navy).font(B).fontSize(15).text(DOC_KINDS[kind].title.toUpperCase(), 46, y, { width: W - 92, align: 'center' }); y += 32;
      const kv = (k: string, v: string) => { doc.font(R).fontSize(9.5).fillColor(grey).text(k, 46, y, { width: 150 }); doc.font(B).fillColor('#16213A').text(v, 200, y, { width: W - 246 }); y += Math.max(15, doc.heightOfString(v, { width: W - 246 }) + 3); };
      kv('Buyer', bk.buyer_name); if (bk.address) kv('Address', bk.address); kv('Mobile', bk.phone);
      kv('Project / unit', `${bk.project} · ${bk.unit}${bk.property_type ? ` (${bk.property_type})` : ''}${bk.area_sqft ? ` · ${bk.area_sqft} sq ft` : ''}`); kv('Booked on', dmy(bk.booked_on)); kv('Agreement value', money(bk.net));
      y += 8;
      const table = (head: string[], rows: string[][], widths: number[]) => {
        const x0 = 46; const draw = (cells: string[], bold: boolean, fill?: string) => { const h = 18; if (fill) doc.rect(x0, y, widths.reduce((a, b) => a + b, 0), h).fill(fill); let x = x0; cells.forEach((c, i) => { doc.font(bold ? B : R).fontSize(8.5).fillColor(bold ? '#FFFFFF' : '#16213A').text(c, x + 4, y + 5, { width: widths[i] - 8, align: i >= cells.length - 3 && i > 0 && !bold ? 'right' : 'left', ellipsis: true, height: 10 }); x += widths[i]; }); y += h; };
        draw(head, true, navy); rows.forEach((r, i) => { if (y > 760) { doc.addPage(); y = 50; draw(head, true, navy); } draw(r, false, i % 2 ? '#F4F6FA' : undefined); });
      };
      if (kind === 'ledger_statement' || kind === 'outstanding_statement') {
        doc.font(B).fontSize(11).fillColor(orange).text('Instalments', 46, y); y += 16;
        table(['Stage', 'Due date', 'Amount', 'Paid', 'Balance'], L.schedule.map((r: any) => [r.stage, dmy(r.due_date), money(r.amount), money(r.paid), money(r.balance)]), [175, 75, 85, 85, 83]); y += 10;
        doc.font(B).fontSize(11).fillColor(orange).text('Payments received', 46, y); y += 16;
        table(['Receipt', 'Date', 'Mode', 'Reference', 'Amount'], L.receipts.map((r: any) => [r.receipt_no ?? '', dmy(r.paid_on), r.mode, r.reference ?? '', money(r.amount)]), [95, 75, 70, 180, 83]); y += 12;
        kv('Total received', money(L.received)); kv(kind === 'outstanding_statement' ? 'Final outstanding' : 'Outstanding', money(L.outstanding)); if (kind === 'ledger_statement') kv('Due now', money(L.due_now));
        if (L.cost_sheet?.government_charges) kv('Government charges (separate)', money(L.cost_sheet.government_charges));
      } else if (kind === 'no_dues') {
        y += 6; doc.font(R).fontSize(10.5).fillColor('#16213A').text(`This is to certify that, as per the records of ${brand?.company_name ?? 'the company'}, the buyer named above has paid ${money(L.received)} against the agreement value of ${money(bk.net)} for the unit mentioned above, and no amount is outstanding towards the agreement value as on ${dmy(issued)}.`, 46, y, { width: W - 92, align: 'justify', lineGap: 3 });
        y = doc.y + 10; doc.fontSize(8.5).fillColor(grey).text('Government charges, taxes, maintenance and any charges payable to other authorities are outside this certificate unless shown in the cost sheet.', 46, y, { width: W - 92 }); y = doc.y + 6;
      } else if (kind === 'possession_letter') {
        y += 6; doc.font(R).fontSize(10.5).fillColor('#16213A').text(`We are pleased to hand over possession of the unit mentioned above to the buyer${s.handover?.handed_over_on ? ` on ${dmy(s.handover.handed_over_on)}` : ''}. The buyer has inspected the unit and received the keys listed below.`, 46, y, { width: W - 92, align: 'justify', lineGap: 3 }); y = doc.y + 12;
      }
      if (kind === 'possession_letter' || kind === 'handover_record') {
        const keys = (s.handover?.keys ?? []) as any[]; const meters = (s.handover?.meters ?? []) as any[];
        doc.font(B).fontSize(11).fillColor(orange).text('Keys', 46, y); y += 16; table(['Key', 'Count'], keys.length ? keys.map(k => [k.label ?? '', String(k.count ?? '')]) : [['—', '']], [380, 123]); y += 10;
        doc.font(B).fontSize(11).fillColor(orange).text('Meter readings', 46, y); y += 16; table(['Meter', 'Number', 'Reading'], meters.length ? meters.map(m => [m.kind ?? '', m.number ?? '', m.reading ?? '']) : [['—', '', '']], [200, 180, 123]); y += 10;
        if (kind === 'handover_record') {
          const hi = (s.items ?? []).filter((i: any) => i.category === 'handover');
          doc.font(B).fontSize(11).fillColor(orange).text('Handover checklist', 46, y); y += 16; table(['Item', 'Status'], hi.length ? hi.map((i: any) => [i.title, i.status]) : [['—', '']], [380, 123]); y += 10;
          doc.font(B).fontSize(11).fillColor(orange).text('Snags', 46, y); y += 16; table(['Snag', 'Status'], (s.snags ?? []).length ? s.snags.map((x: any) => [x.title, x.status]) : [['None', '']], [380, 123]); y += 10;
          kv('Customer acknowledgement', s.handover?.customer_ack_at ? `Confirmed in the app on ${dmy(s.handover.customer_ack_at)}` : 'Not yet confirmed');
        }
      }
      if (y > 690) { doc.addPage(); y = 60; }
      y = Math.max(y + 30, 680);
      doc.font(R).fontSize(9).fillColor('#16213A').text(`For ${brand?.company_name ?? 'the company'}`, 46, y).text('Buyer', 380, y, { width: 170, align: 'right' });
      doc.moveTo(46, y + 50).lineTo(220, y + 50).strokeColor('#9AA3B5').stroke(); doc.moveTo(380, y + 50).lineTo(550, y + 50).stroke();
      doc.fontSize(8).fillColor(grey).text(approver ? `Approved by ${approver} – Authorised signatory` : 'Authorised signatory', 46, y + 55, { width: 200 }).text(bk.buyer_name, 380, y + 55, { width: 170, align: 'right' });
      doc.fontSize(7).fillColor(grey).text(`Made from the records in SDI HRMS on ${dmy(issued)} · ${docNo}`, 46, 800, { width: W - 92, align: 'center' });
      doc.end();
    });
  }

  // ================================================================ reports
  @Get('crm/possession-report') async report(@Query('project_id') projectId: string, @User() u: AuthUser) {
    this.staff(u); const p: any[] = []; const w = [`b.status='active'`, this.scope(u, p)]; if (projectId) { p.push(idParam(projectId)); w.push(`x.project_id=$${p.length}`); }
    const rows = await this.db.q(`SELECT b.id, b.buyer_name, pr.id project_id, pr.name project, x.label unit, COALESCE(h.status,'not_started') handover, h.planned_on, h.customer_ack_at,
        (SELECT count(*)::int FROM crm_possession_items i LEFT JOIN crm_possession_status s ON s.item_id=i.id AND s.booking_id=b.id WHERE i.project_id=pr.id AND i.requirement='required'
           AND (i.property_type IS NULL OR lower(i.property_type)=lower(COALESCE(x.category,''))) AND COALESCE(s.status,'pending')='pending') required_pending,
        (SELECT count(*)::int FROM crm_snags g WHERE g.booking_id=b.id AND g.status='open') open_snags
      FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects pr ON pr.id=x.project_id LEFT JOIN crm_handover h ON h.booking_id=b.id WHERE ${w.join(' AND ')} ORDER BY pr.name, length(x.label), x.label`, p);
    const byProject = new Map<number, any>();
    for (const r of rows) { const g = byProject.get(r.project_id) ?? { id: r.project_id, name: r.project, bookings: 0, handed_over: 0, ready: 0, in_progress: 0, docs_pending: 0, snags_open: 0 }; g.bookings++; if (r.handover in g) g[r.handover]++; if (r.required_pending) g.docs_pending++; g.snags_open += r.open_snags; byProject.set(r.project_id, g); }
    return { rows, by_project: [...byProject.values()] };
  }

  daily() { return possessionDaily(this.db, this.notify); }
  @Perm('settings.manage') @Post('jobs/possession-daily/run') runDaily() { return this.daily().then(n => ({ notified: n })); }

  // ================================================================ customer (buyer) side
  private async myBooking(u: AuthUser, id: number) {
    const ph = (await this.db.one('SELECT login_phone FROM users WHERE id=$1', [u.userId]))?.login_phone; if (!ph) throw new ForbiddenException('This login has no mobile number');
    const b = await this.db.one(`SELECT b.*, (b.price-b.discount)::float net, x.label unit, x.category property_type, x.project_id, pr.name project FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects pr ON pr.id=x.project_id
      WHERE b.id=$1 AND b.phone=$2 AND b.status='active'`, [id, ph]);
    if (!b) throw new ForbiddenException('Not your booking'); return b;
  }
  @Perm('customer.portal') @Get('customer/bookings/:id/possession') async myPossession(@Param('id') id: string, @User() u: AuthUser) {
    const b = await this.myBooking(u, idParam(id)); const p = await this.possessionOf(b, true);
    return { ...p, snags: p.snags.map((s: any) => ({ id: s.id, title: s.title, location: s.location, status: s.status, created_at: s.created_at, fixed_at: s.fixed_at, raised_by_customer: s.raised_by_customer })) };
  }
  @Perm('customer.portal') @Post('customer/bookings/:id/snags') async mySnag(@Param('id') id: string, @Body() body: any, @User() u: AuthUser) {
    const b = await this.myBooking(u, idParam(id)); const d = pick(body, { title: { type: 'string', required: true, maxLen: 160 }, location: { type: 'string', maxLen: 120 } });
    const r = await this.db.one('INSERT INTO crm_snags(booking_id, title, location, raised_by_customer, created_by) VALUES ($1,$2,$3,true,$4) RETURNING id, title, location, status, created_at', [b.id, d.title, d.location ?? null, u.userId]);
    await this.notify.send([...new Set([b.owner_user_id, ...(await this.withPerm('crm.possession'))].filter(Boolean))] as number[], `🔧 Buyer reported a problem: ${b.project} ${b.unit}`, `${b.buyer_name}: ${d.title}`, 'crm', { type: 'crm_booking', id: b.id });
    return r;
  }
  @Perm('customer.portal') @Post('customer/bookings/:id/handover-ack') async ack(@Param('id') id: string, @User() u: AuthUser) {
    const b = await this.myBooking(u, idParam(id)); const h = await this.db.one('SELECT * FROM crm_handover WHERE booking_id=$1', [b.id]);
    if (!h || !['ready', 'handed_over'].includes(h.status)) throw new ConflictException('The handover is not ready yet');
    if (h.customer_ack_at) return { ok: true, customer_ack_at: h.customer_ack_at };
    const r = await this.db.one('UPDATE crm_handover SET customer_ack_at=now(), customer_ack_by=$2 WHERE booking_id=$1 RETURNING customer_ack_at', [b.id, u.userId]);
    await this.audit.log(u, 'crm.handover.ack', 'crm_booking', b.id);
    await this.notify.send([...new Set([b.owner_user_id, ...(await this.withPerm('crm.possession'))].filter(Boolean))] as number[], `✅ Buyer confirmed handover: ${b.project} ${b.unit}`, b.buyer_name, 'crm', { type: 'crm_booking', id: b.id });
    return { ok: true, customer_ack_at: r.customer_ack_at };
  }
}

/** Daily: tell sales person + possession staff about handovers due in 7 days (or late) that still miss required documents or have open snags. */
export async function possessionDaily(db: Db, notify: Notify) {
  const today = istDate();
  const rows = await db.q(`SELECT b.id, b.buyer_name, b.owner_user_id, pr.name project, x.label unit, h.planned_on,
      (SELECT count(*)::int FROM crm_possession_items i LEFT JOIN crm_possession_status s ON s.item_id=i.id AND s.booking_id=b.id WHERE i.project_id=pr.id AND i.requirement='required' AND (i.property_type IS NULL OR lower(i.property_type)=lower(COALESCE(x.category,''))) AND COALESCE(s.status,'pending')='pending') pend,
      (SELECT count(*)::int FROM crm_snags g WHERE g.booking_id=b.id AND g.status='open') snags
    FROM crm_handover h JOIN crm_bookings b ON b.id=h.booking_id JOIN crm_units x ON x.id=b.unit_id JOIN projects pr ON pr.id=x.project_id
    WHERE b.status='active' AND h.status IN ('in_progress','ready') AND h.planned_on IS NOT NULL AND h.planned_on <= $1::date + 7`, [today]);
  const staff = (await db.q(`SELECT DISTINCT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND ('crm.possession' = ANY(r.permissions) OR EXISTS (SELECT 1 FROM user_extra_roles ur JOIN roles r2 ON r2.id=ur.role_id WHERE ur.user_id=u.id AND 'crm.possession' = ANY(r2.permissions)))`)).map((x: any) => x.id);
  let n = 0;
  for (const r of rows) {
    if (!r.pend && !r.snags) continue; n++;
    await notify.send([...new Set([r.owner_user_id, ...staff].filter(Boolean))] as number[], `🔑 Handover ${String(iso(r.planned_on)) < today ? 'late' : 'coming'}: ${r.project} ${r.unit}`, `${r.buyer_name}: ${r.pend ? `${r.pend} required document(s) pending` : ''}${r.pend && r.snags ? ', ' : ''}${r.snags ? `${r.snags} open snag(s)` : ''}`, 'crm', { type: 'crm_booking', id: r.id });
  }
  return n;
}
